import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { invoke, instructions, tools } from './tools.js';
import { readLocalProfiles } from '../../core/src/maintenanceFiles.js';
import { withInstalled } from './update.js';
import {
  autoEvidenceCheck, bareStamp, stampForReviewResult, workspaceFingerprint,
  type DeliveryStamp,
} from '../../core/src/delivery.js';
import { BARE_GUIDE, currentMode, readMode, setMode, type ModeStatus } from '../../core/src/mode.js';
import { stampForAnswerResult, type AnswerReviewResult } from '../../core/src/answer.js';

export const name = 'cn-frontier';
export const inject = ['tools', 'systemPrompt'];

// The compiled module can be loaded from a checkout or from the installed
// package; in both layouts four levels up is the cn-frontier root that owns
// the bundled profiles.
const PACKAGE_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const BLOCKED_TEXT = JSON.stringify({ status: 'BLOCKED', reason: 'Tool unavailable. Check arguments and run cn-frontier doctor.' });
const UNAVAILABLE_TEXT = '[cn-frontier] Configuration unavailable. Run cn-frontier doctor. Review is blocked.';

// Structural subset of the DSH 0.3 Cordis services. Raw registrations use
// JSON Schema directly. The shared validators run again before each execution.
// The workspace/agent services are optional so the plugin also loads on older
// hosts that only expose tools and systemPrompt.
interface HostTool {
  name: string;
  description: string;
  parameters: object;
  output: {
    schema: { type: 'string' };
    render: (args: unknown, value: string) => { type: 'text'; text: string }[];
  };
  execute: (args: unknown, exec: {
    signal: AbortSignal;
    agent?: { readonly session?: unknown };
  }) => Promise<string>;
}
interface SectionContext { session?: unknown }
interface WorkspaceService {
  get: (session: unknown) => string | undefined;
  host?: (session: unknown) => unknown;
}
interface AgentsService {
  currentInitiator?: () => { readonly session?: unknown } | undefined;
}
interface SessionsService {
  get?: (id: string) => unknown;
}
interface PromptSection {
  name: string;
  order: number;
  interpolate: false;
  text: string | ((context?: SectionContext) => string);
  retirement: string;
}
interface Context {
  tools: { register: (tool: HostTool) => void };
  systemPrompt: { section: (entry: PromptSection) => void };
  effect?: (callback: () => unknown, label?: string) => unknown;
  get?: (name: string, strict?: boolean) => unknown;
  on?: (event: string, handler: (...args: never[]) => unknown, options?: { prepend?: boolean }) => unknown;
  webServer?: WebServerService;
  connection?: ConnectionService;
  sessions?: SessionsService;
}

interface WebRequest { url?: string; method?: string }
interface WebResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}
interface WebServerService {
  register: (route: { kind: 'exact'; path: string; handler: (req: WebRequest, res: WebResponse) => unknown }) => unknown;
}
interface ConnectionService { requestRejection?: (req: unknown) => unknown }
interface SessionLike { id?: unknown }
interface TurnRecord { stamp: DeliveryStamp; fingerprint: string | null }

const DELIVERY_PATH = '/cn-frontier/delivery';
const MODE_PATH = '/cn-frontier/mode';

function sendJson(res: WebResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

function modePayload(status: ModeStatus) {
  // Never expose the absolute state-file path over the browser route.
  return {
    ok: true, mode: status.mode, source: status.source, envOverride: status.envOverride,
    canSwitch: status.envOverride === null, detail: status.detail,
  };
}

function trusted(cwd: string) {
  const root = process.env.CN_FRONTIER_TRUSTED_ROOT;
  try { return Boolean(root && isAbsolute(root) && realpathSync(root) === realpathSync(cwd)); }
  catch { return false; }
}

/** Read an optional Cordis service without making it a hard dependency. */
function service<T>(ctx: Context, key: string): T | undefined {
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get(key, false);
      if (value !== undefined) return value as T;
    }
  } catch { /* an older/minimal host may not implement ctx.get */ }
  try { return (ctx as unknown as Record<string, unknown>)[key] as T | undefined; }
  catch { return undefined; }
}

/** Run registrations inside the plugin lifecycle when Cordis provides it. */
function scoped(ctx: Context, label: string, register: () => void) {
  if (typeof ctx.effect === 'function') ctx.effect(register, label);
  else register();
}

export function apply(ctx: Context) {
  const workspace = service<WorkspaceService>(ctx, 'workingDirectory');
  const agents = service<AgentsService>(ctx, 'agents');
  const webServer = service<WebServerService>(ctx, 'webServer');
  const connection = service<ConnectionService>(ctx, 'connection');
  const sessions = service<SessionsService>(ctx, 'sessions');
  const sessionBound = Boolean(workspace && typeof workspace.get === 'function');
  // Per-session turn evidence for the desktop badge. This is intentionally
  // in-memory: a host restart starts with no stamp for an old answer, and the
  // badge must say 裸答 rather than borrow a receipt from an earlier turn.
  const anonymousIds = new WeakMap<object, string>();
  let anonymousSeq = 0;
  const currentTurn = new Map<string, number>();
  const turnStart = new Map<string, { fingerprint: string | null }>();
  const turnRecords = new Map<string, TurnRecord>();
  const stamps = new Map<string, DeliveryStamp>();
  const sid = (session: unknown): string => {
    if (!session || typeof session !== 'object') return '';
    const value = (session as SessionLike).id;
    if (typeof value === 'string' && value) return value;
    let assigned = anonymousIds.get(session);
    if (!assigned) { assigned = `anonymous-${++anonymousSeq}`; anonymousIds.set(session, assigned); }
    return assigned;
  };

  // The DSH Desktop host is one long-lived process shared by sessions, so
  // process.cwd() is the profile directory and never the user's project. Bind
  // every prompt assembly and tool call to the calling session's local
  // workspace instead. A remote execution host is not this filesystem.
  function sessionCwd(agent?: { readonly session?: unknown }): string | null {
    try {
      let current = agent?.session ? agent : agents?.currentInitiator?.();
      const session = current?.session;
      if (!session) return null;
      if (typeof workspace?.host === 'function' && workspace.host(session)) return null;
      const cwd = workspace?.get(session);
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) return null;
      // An explicit root remains an allow-list when operators pin one. Without
      // it the local workspace selected in the host session is the opt-in.
      const root = process.env.CN_FRONTIER_TRUSTED_ROOT;
      if (root && !trusted(cwd)) return null;
      return cwd;
    } catch { return null; }
  }

  function contractText(cwd: string) {
    try {
      if (currentMode(cwd) === 'bare') return '[cn-frontier] ' + BARE_GUIDE;
      return '[cn-frontier] ' + withInstalled(cwd, readLocalProfiles(cwd), () => instructions(cwd, 'dsh', {}).prompt) +
        '\nUse frontier_review_gate before claiming completion. A fixture never certifies a live review.' +
        '\nAfter code edits with related tests, run frontier_evidence_check. Before final delivery, run frontier_delivery_stamp and state its level honestly: 裸答 / 单族自查 / 跨族盲审 / 带证据哈希. A missing or stale receipt is 裸答; never present a fixture as a cross-family review.' +
        '\n复核模式下的回答级复核（每一轮回答都必须执行）：在给出最终答复前，把准备交付的完整答复正文放进 frontier_review_answer 的 answer 字段，requirement 填用户原始要求的要点，等待真实返回。只有 status=PASSED、reviewMode=cross_family 且 receipt 非空时，才能在答复里写「跨族盲审」或「交付等级：跨族盲审」；返回 REJECTED 时按 blockingIssues 修改草稿并重新送审；返回 SKIPPED/BLOCKED（含无可用异族模型、缺密钥、网络失败）时如实写「裸答 · 未复核」并说明原因。未调用该工具或未获通过的回答，界面徽标会如实显示「裸答 · 未复核」，不得与之矛盾。';
    } catch { return UNAVAILABLE_TEXT; }
  }

  function executeWith(cwdAtApply: string | null, tool: (typeof tools)[number], args: unknown, exec: {
    signal: AbortSignal; agent?: { readonly session?: unknown };
  }) {
    const signal = exec.signal;
    signal.throwIfAborted();
    return (async () => {
      try {
        let cwd: string | null;
        if (sessionBound) cwd = sessionCwd(exec.agent);
        else if (trusted(cwdAtApply!) && process.cwd() === cwdAtApply) cwd = cwdAtApply;
        else cwd = null;
        if (!cwd) throw new Error('Workspace unavailable');
        const result = await withInstalled(cwd, readLocalProfiles(cwd), () => invoke(tool.name, args, cwd, 'dsh'));
        signal.throwIfAborted();
        if (tool.name === 'frontier_review_gate' || tool.name === 'frontier_evidence_check') {
          const session = sid(exec.agent?.session);
          const turn = currentTurn.get(session);
          if (turn !== undefined && result && typeof result === 'object') {
            const value = result as { stamp?: DeliveryStamp };
            const stamp = tool.name === 'frontier_evidence_check' && value.stamp
              ? value.stamp : stampForReviewResult(cwd, result as unknown as Parameters<typeof stampForReviewResult>[1]);
            turnRecords.set(`${session}:${turn}`, { stamp, fingerprint: workspaceFingerprint(cwd) });
          }
        } else if (tool.name === 'frontier_review_answer' && result && typeof result === 'object') {
          // Answer-level review: bind this turn's badge to the real review
          // outcome. PASSED needs a valid sealed answer receipt; REJECTED,
          // SKIPPED and BLOCKED record a bare stamp with the concrete reason.
          const session = sid(exec.agent?.session);
          const turn = currentTurn.get(session);
          if (turn !== undefined) {
            const stamp = stampForAnswerResult(cwd, result as unknown as AnswerReviewResult);
            turnRecords.set(`${session}:${turn}`, { stamp, fingerprint: workspaceFingerprint(cwd) });
          }
        } else if (tool.name === 'frontier_mode' && result && typeof result === 'object') {
          const value = result as { mode?: unknown; changed?: unknown };
          const session = sid(exec.agent?.session);
          const turn = currentTurn.get(session);
          if (turn !== undefined && value.changed === true) {
            const key = `${session}:${turn}`;
            if (value.mode === 'bare') turnRecords.set(key, { stamp: bareStamp('bare_mode'), fingerprint: workspaceFingerprint(cwd) });
            else if (value.mode === 'guarded') turnRecords.delete(key);
          }
        }
        return JSON.stringify(result);
      } catch {
        signal.throwIfAborted();
        return BLOCKED_TEXT;
      }
    })();
  }

  function registerTool(cwdAtApply: string | null, tool: (typeof tools)[number]) {
    scoped(ctx, 'cn-frontier: ' + tool.name, () => ctx.tools.register({
      name: tool.name, description: tool.description, parameters: tool.inputSchema,
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        return executeWith(cwdAtApply, tool, args, exec);
      },
    }));
  }

  if (sessionBound) {
    scoped(ctx, 'cn-frontier: delivery workflow', () => {
      const on = ctx.on?.bind(ctx);
      if (!on) return;
      on('session/event', (session: unknown, event: { type?: string; data?: { turn?: number } }) => {
        if (event?.type !== 'turn/start' || typeof event.data?.turn !== 'number') return;
        const sessionId = sid(session);
        if (!sessionId) return;
        const turn = event.data.turn;
        currentTurn.set(sessionId, turn);
        const cwd = sessionCwd({ session });
        turnStart.set(`${sessionId}:${turn}`, { fingerprint: cwd ? workspaceFingerprint(cwd) : null });
      });
      on('agent/turn-stopping', async ({ agent, turn }: { agent?: { readonly session?: unknown }; turn?: number }) => {
        if (!agent || typeof turn !== 'number') return;
        const sessionId = sid(agent.session);
        if (!sessionId) return;
        const key = `${sessionId}:${turn}`;
        const cwd = sessionCwd(agent as { session?: unknown });
        if (!cwd) { stamps.set(key, bareStamp('no_workspace')); turnStart.delete(key); turnRecords.delete(key); return; }
        try {
          let mode: 'bare' | 'guarded';
          try { mode = currentMode(cwd); } catch { stamps.set(key, bareStamp('mode_unreadable')); return; }
          if (mode === 'bare') { stamps.set(key, bareStamp('bare_mode')); return; }
          const endFingerprint = workspaceFingerprint(cwd);
          const start = turnStart.get(key);
          const changed = Boolean(start && start.fingerprint !== endFingerprint);
          const recorded = turnRecords.get(key);
          let stamp: DeliveryStamp;
          if (recorded && recorded.stamp.reason !== 'bare_mode' && recorded.fingerprint === endFingerprint) {
            stamp = recorded.stamp;
          } else if (changed) {
            const checked = await autoEvidenceCheck(cwd, {
              requirement: 'Automatic post-change evidence check at turn end. Fixture local tests only; not a live cross-family review.',
            });
            try { stamp = currentMode(cwd) === 'bare' ? bareStamp('bare_mode') : checked.stamp; }
            catch { stamp = bareStamp('mode_unreadable'); }
          } else {
            stamp = bareStamp('no_evidence_generated');
          }
          stamps.set(key, stamp);
        } catch {
          stamps.set(key, bareStamp('workspace_unreadable'));
        } finally {
          turnStart.delete(key);
          turnRecords.delete(key);
        }
      });
    });
    if (webServer && typeof webServer.register === 'function') {
      scoped(ctx, 'cn-frontier: delivery route', () => webServer.register({
        kind: 'exact', path: DELIVERY_PATH,
        handler: (req: WebRequest, res: WebResponse) => {
          try {
            const rejection = typeof connection?.requestRejection === 'function' ? connection.requestRejection(req) : undefined;
            if (rejection !== undefined) { res.statusCode = typeof rejection === 'number' ? rejection : 403; res.end(); return; }
            if ((req.method ?? 'GET') !== 'GET') {
              res.statusCode = 405; res.setHeader('allow', 'GET'); res.end(); return;
            }
            const url = new URL(req.url ?? DELIVERY_PATH, 'http://127.0.0.1');
            const sessionId = url.searchParams.get('session') ?? '';
            const turn = Number(url.searchParams.get('turn'));
            const stamp = sessionId && Number.isSafeInteger(turn) ? stamps.get(`${sessionId}:${turn}`) : undefined;
            sendJson(res, 200, { ok: true, stamp: stamp ?? bareStamp('no_evidence_generated') });
          } catch {
            sendJson(res, 500, { ok: false, stamp: bareStamp('no_workspace') });
          }
        },
      }));
      scoped(ctx, 'cn-frontier: mode route', () => webServer.register({
        kind: 'exact', path: MODE_PATH,
        handler: (req: WebRequest, res: WebResponse) => {
          try {
            const rejection = typeof connection?.requestRejection === 'function' ? connection.requestRejection(req) : undefined;
            if (rejection !== undefined) { res.statusCode = typeof rejection === 'number' ? rejection : 403; res.end(); return; }
            const method = (req.method ?? 'GET').toUpperCase();
            if (method !== 'GET' && method !== 'POST') {
              res.statusCode = 405; res.setHeader('allow', 'GET, POST'); res.end(); return;
            }
            const url = new URL(req.url ?? MODE_PATH, 'http://127.0.0.1');
            const sessionId = url.searchParams.get('session') ?? '';
            let session: unknown;
            try { session = sessionId && typeof sessions?.get === 'function' ? sessions.get(sessionId) : undefined; }
            catch { session = undefined; }
            // Resolve through the host's live session registry. A caller-supplied
            // path is never accepted, and remote workspaces are not local files.
            const cwd = session ? sessionCwd({ session }) : null;
            if (!cwd) { sendJson(res, 404, { ok: false, error: 'session_unavailable' }); return; }
            if (method === 'GET') { sendJson(res, 200, modePayload(readMode(cwd))); return; }
            const requested = url.searchParams.get('mode');
            if (requested !== 'bare' && requested !== 'guarded') {
              sendJson(res, 400, { ok: false, error: 'invalid_mode' }); return;
            }
            const before = readMode(cwd);
            let status: ModeStatus;
            try { status = setMode(cwd, requested); }
            catch (error) {
              const locked = before.envOverride !== null;
              sendJson(res, locked ? 409 : 500, {
                ok: false, error: locked ? 'mode_locked' : 'mode_unavailable',
                detail: error instanceof Error ? error.message : 'Mode could not be changed.',
                ...(locked ? { mode: before.mode, canSwitch: false } : {}),
              });
              return;
            }
            // Switch the current answer immediately: bare always shows 裸答,
            // and returning to guarded never resurrects an older stamp.
            const currentTurnId = currentTurn.get(sid(session));
            if (currentTurnId !== undefined) {
              const key = `${sid(session)}:${currentTurnId}`;
              if (status.mode === 'bare') {
                turnRecords.set(key, { stamp: bareStamp('bare_mode'), fingerprint: workspaceFingerprint(cwd) });
                stamps.set(key, bareStamp('bare_mode'));
              } else {
                turnRecords.delete(key);
                stamps.delete(key);
              }
            }
            sendJson(res, 200, { ...modePayload(status), changed: before.mode !== status.mode });
          } catch {
            sendJson(res, 500, { ok: false, error: 'mode_unavailable' });
          }
        },
      }));
    }
    scoped(ctx, 'cn-frontier: contract section', () => ctx.systemPrompt.section({
      name: 'cn-frontier:contract', order: 210, interpolate: false,
      text: (context) => {
        try {
          const session = context?.session;
          // Prompt registry inspection has no calling session. It is not a
          // conversation: show the bundled contract, never another project's.
          if (!session) return contractText(PACKAGE_ROOT);
          const cwd = sessionCwd({ session });
          return cwd ? contractText(cwd) : UNAVAILABLE_TEXT;
        } catch { return UNAVAILABLE_TEXT; }
      },
      retirement: 'The cn-frontier review and model rules have been removed.',
    }));
    for (const tool of tools) registerTool(null, tool);
    return;
  }

  // Single-project hosts (dsh headless and the structural unit-test host): the
  // process cwd is the project. A persistent profile can be reused by unrelated
  // projects, so stay inert outside the explicitly trusted root.
  const cwd = process.cwd();
  if (!trusted(cwd)) return;
  const text = contractText(cwd);
  ctx.systemPrompt.section({
    name: 'cn-frontier:contract', order: 210, interpolate: false, text,
    retirement: 'The cn-frontier review and model rules have been removed.',
  });
  for (const tool of tools) registerTool(cwd, tool);
}
