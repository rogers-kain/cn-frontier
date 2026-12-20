import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { prepare } from '../../core/src/assist.js';
import { calculate } from '../../core/src/calculator.js';
import { listProfiles, route, compile, loadConfig, liveConfig, type Model } from '../../core/src/profiles.js';
import { repairJson } from '../../core/src/profileTools.js';
import { review } from '../../core/src/review.js';
import { clean, redact } from '../../core/src/security.js';
import { checkTask } from '../../core/src/work.js';
import { autoEvidenceCheck, bareStamp, deliveryStatus, DELIVERY_GUIDE } from '../../core/src/delivery.js';
import { reviewAnswer } from '../../core/src/answer.js';
import { BARE_GUIDE, currentMode, readMode, setMode, type FrontierMode, type ModeStatus } from '../../core/src/mode.js';
import { notice as watermark, readSnapshot } from '../../gapbench/src/trace.js';

const task = { type: 'string', enum: [
  'code', 'plan_tool', 'long_context', 'extract', 'audit_strict', 'cn_prose', 'vision_structured',
] };
const risk = { type: 'string', enum: ['low', 'medium', 'high'] };
const goal = { type: 'string', enum: ['quality', 'efficiency'] };
const client = { type: 'string', enum: ['dsh', 'workbuddy', 'opencode', 'cline', 'claude-code', 'ci', 'mcp', 'generic'] };

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[] = []) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
  };
}

export const tools = [
  tool('frontier_route_task', 'Plan author and reviewer families from configured models.', { task, risk, goal }),
  tool('frontier_compile_profile', 'Compile task instructions and model overrides.', { task, risk, goal, client }),
  tool('frontier_review_gate', 'Run tracked tests in this trusted Git workspace, then review its diff. Fixture is offline and cannot attest live approval.', {
    requirement: { type: 'string', minLength: 1, maxLength: 8192, pattern: '\\S' },
    risk, policy: { type: 'string', enum: ['auto', 'cross_family'] },
  }, ['requirement']),
  tool('frontier_evidence_check', 'Run the deterministic local evidence check once for this workspace when tracked Node tests exist. Records a sealed receipt on pass. Fixture only: never calls a model and never claims cross-family approval.', {
    risk,
  }),
  tool('frontier_delivery_stamp', 'Check whether this workspace currently has a valid evidence receipt bound to its code and tests. Reports 裸答 / 单族自查 / 跨族盲审 / 带证据哈希. Do not claim a higher level than the returned stamp.', {}),
  tool('frontier_review_answer', 'Live cross-family review of a draft answer before delivery. Sends the exact answer text to a configured model from another family; only a passing verdict seals an answer receipt bound to the answer hash. Never uses fixture or a same-family model; SKIPPED/BLOCKED/REJECTED never count as reviewed.', {
    answer: { type: 'string', minLength: 1, maxLength: 120000, pattern: '\\S' },
    requirement: { type: 'string', maxLength: 8192 },
  }, ['answer']),
  tool('frontier_mode', 'Inspect or switch this workspace delivery mode. "bare" = answer directly only (no reviews, tests or evidence receipts); "guarded" = normal review workflow; "status" (default) only reports. The workspace setting applies to later turns until switched back.', {
    mode: { type: 'string', enum: ['bare', 'guarded', 'status'] },
  }),
  tool('frontier_list_profiles', 'List bundled family profiles and verification status.', {}),
  tool('frontier_run_bench_summary', 'Summarize a saved local benchmark. Never starts a new run.', {
    mode: { type: 'string', enum: ['fixture', 'live'] },
  }),
];

// The existing DSH registration uses tools. These extra contracts belong to MCP.
export const mcpTools = [
  ...tools,
  tool('frontier_calculate', 'Offline decimal arithmetic. Returns {value}. Supports + - * /, parentheses, sum, min, max, abs, ceil, floor and round(x[, digits]) with halves away from zero. For elapsed calendar days [start,end), use days(Y,M,D,Y,M,D) or days(M,D,M,D) within one year if leap day cannot affect the result.', {
    expression: { type: 'string', minLength: 1, maxLength: 2048, pattern: '\\S' },
  }, ['expression']),
  tool('frontier_prepare_work', 'Validate one work item and return an offline protocol, without calling a provider or executing code. Pass strict JSON text with id, domain, level, question, fields and optional rows. See daily_work for the format. No secrets.', {
    item: { type: 'string', minLength: 1, maxLength: 23500, pattern: '\\S' },
  }, ['item']),
];

const ajv = new Ajv({ ownProperties: true });
const validators = new Map(mcpTools.map(t => [t.name, ajv.compile<Record<string,string>>(t.inputSchema)]));
export function validArguments(name: string, args: unknown): args is Record<string,string> {
  return validators.get(name)?.(args) === true;
}

function workProtocol(item: string) {
  try {
    if (Buffer.byteLength(item) > 23500 || redact(item) !== item) throw new Error();
    // Demand valid JSON before applying the shared duplicate-key, depth,
    // prototype and numeric checks. No fences or repaired input are accepted.
    JSON.parse(item);
    const task = repairJson(item);
    checkTask(task);
    if (JSON.stringify(clean(task)) !== JSON.stringify(task)) throw new Error();
    return prepare(task,undefined,'quality','balanced');
  } catch {
    // SyntaxError from JSON.parse may contain fragments of the user's item.
    throw new Error('Invalid or sensitive work item');
  }
}

function summary(cwd: string, mode: string) {
  // The caller supplies an enum, never a filename. Reject link traversal at
  // every component, including a symlinked .cn-frontier directory.
  let file = cwd;
  for (const component of ['.cn-frontier', mode, 'snapshot.json']) {
    file = join(file, component);
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || (component === 'snapshot.json'
      ? !stat.isFile() || stat.size > 64 * 1024 * 1024
      : !stat.isDirectory())) throw new Error('Invalid snapshot path');
  }
  const snapshot = readSnapshot(file);
  if (snapshot.mode !== mode) throw new Error('Invalid snapshot mode');
  const arms = new Map<string, Record<string,number>>();
  for (const row of snapshot.results) {
    if (!isRecord(row) || typeof row.arm !== 'string' ||
        !['single-baseline','orchestrated-kit','frontier-ref'].includes(row.arm) ||
        typeof row.status !== 'string' || !['PASSED','BLOCKED','REJECTED','SKIPPED'].includes(row.status)) {
      throw new Error('Invalid snapshot result');
    }
    const counts = arms.get(row.arm) ?? { PASSED: 0, BLOCKED: 0, REJECTED: 0, SKIPPED: 0 };
    counts[row.status]++;
    arms.set(row.arm, counts);
  }
  return { mode, ...(mode === 'fixture' && { watermark }), arms: Object.fromEntries(arms),
    integrity: mode === 'fixture' ? 'checksum' : 'signature_unpinned' };
}

export function isRecord(value: unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const model = ({ id, family }: Model) => ({ id, family });
function routing({ author, reviewer, tier, reviewMode, experts, goal, complexity, reviewRequired }: ReturnType<typeof route>) {
  const specialists = Object.fromEntries(Object.entries(experts).map(([role, m]) => [role, model(m)]));
  return { author: model(author), reviewer: model(reviewer), tier, reviewMode, experts: specialists, goal, complexity, reviewRequired };
}

function assertLocal(file: string, directory = false) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1)) {
    throw new Error('Expected regular workspace artifact');
  }
}

function configuration(cwd: string) {
  assertLocal(join(cwd, '.cn-frontier.json'));
  const config = loadConfig(cwd);
  return process.env.CN_FRONTIER_REVIEW_MODE === 'live' ? liveConfig(config) : config;
}

export function instructions(cwd: string, clientId: string, input: Record<string,string>) {
  const result = compile(configuration(cwd), input.client ?? clientId, input.task ?? 'code',
    input.risk ?? 'medium', input.goal === 'efficiency' ? 'efficiency' : 'quality');
  if (currentMode(cwd) === 'bare') {
    return clean({ mode: 'bare', prompt: BARE_GUIDE, parameters: result.parameters, tuning: result.tuning, routing: routing(result.routing) });
  }
  return clean({ mode: 'guarded', prompt: result.prompt + '\n\n' + DELIVERY_GUIDE, parameters: result.parameters, tuning:result.tuning, routing: routing(result.routing) });
}

function modeView(status: ModeStatus) {
  return { mode: status.mode, source: status.source, envOverride: status.envOverride, detail: status.detail };
}

// Only validators and the local process own policy. In particular, model
// arguments never select cwd, shell commands, file paths or live credentials.
export async function invoke(name: string, args: unknown, cwd: string, clientId: 'mcp' | 'dsh') {
  if (!validArguments(name, args) || (clientId === 'dsh' && !tools.some(t => t.name === name))) {
    throw new Error('Invalid tool arguments');
  }
  switch (name) {
    case 'frontier_mode': {
      const target = (args.mode ?? 'status') as 'bare' | 'guarded' | 'status';
      if (target === 'status') return clean({ ...modeView(readMode(cwd)), changed: false });
      try {
        const status = setMode(cwd, target as FrontierMode);
        return clean({ ...modeView(status), changed: status.mode === target });
      } catch (error) {
        return clean({ changed: false, error: error instanceof Error ? error.message : 'Cannot switch mode', ...modeView(readMode(cwd)) });
      }
    }
    case 'frontier_calculate':
      if (redact(args.expression) !== args.expression) throw new Error('Invalid expression');
      return { value: calculate(args.expression, {calendar:true}) };
    case 'frontier_prepare_work':
      return workProtocol(args.item);
    case 'frontier_list_profiles':
      return { profiles: listProfiles().map(({family, verified, capabilities}) => ({family, verified, capabilities})) };
    case 'frontier_route_task':
      if (currentMode(cwd) === 'bare') {
        return clean({ mode: 'bare', label: '裸答', reviewMode: 'none', reviewRequired: false, detail: BARE_GUIDE });
      }
      return clean(routing(route(configuration(cwd), args.task ?? 'code', args.risk ?? 'medium',
        args.goal === 'efficiency' ? 'efficiency' : 'quality')));
    case 'frontier_compile_profile':
      return instructions(cwd, clientId, args);
    case 'frontier_run_bench_summary':
      return summary(cwd, args.mode ?? 'fixture');
    case 'frontier_evidence_check': {
      try {
        if (currentMode(cwd) === 'bare') {
          return clean({ mode: 'bare', ran: false, reason: 'bare_mode', skipped: true, stamp: bareStamp('bare_mode') });
        }
      } catch {
        return clean({ mode: 'unreadable', ran: false, reason: 'mode_unreadable', skipped: true, stamp: bareStamp('mode_unreadable') });
      }
      assertLocal(join(cwd, '.cn-frontier.json'));
      assertLocal(join(cwd, '.cn-frontier'), true);
      assertLocal(join(cwd, '.cn-frontier', 'review.jsonl'));
      assertLocal(join(cwd, '.cn-frontier', 'receipts.jsonl'));
      const checked = await autoEvidenceCheck(cwd, { risk: (args.risk ?? 'medium') as 'low' | 'medium' | 'high' });
      return clean({ ran: checked.ran, reason: checked.reason, stamp: checked.stamp });
    }
    case 'frontier_delivery_stamp': {
      try {
        if (currentMode(cwd) === 'bare') return clean({ mode: 'bare', stamp: bareStamp('bare_mode') });
      } catch {
        return clean({ mode: 'unreadable', stamp: bareStamp('mode_unreadable') });
      }
      assertLocal(join(cwd, '.cn-frontier'), true);
      assertLocal(join(cwd, '.cn-frontier', 'receipts.jsonl'));
      return clean({ mode: 'guarded', stamp: deliveryStatus(cwd, { full: true }) });
    }
    case 'frontier_review_answer': {
      try {
        if (currentMode(cwd) === 'bare') {
          return clean({ mode: 'live', status: 'SKIPPED', reason: 'bare_mode', reviewMode: 'none', receipt: null });
        }
      } catch {
        return clean({ mode: 'live', status: 'SKIPPED', reason: 'mode_unreadable', reviewMode: 'none', receipt: null });
      }
      const result = await reviewAnswer({ cwd, answer: args.answer, requirement: args.requirement ?? '' });
      return clean(result);
    }
    case 'frontier_review_gate': {
      try {
        if (currentMode(cwd) === 'bare') {
          return clean({ mode: 'bare', blocked: true, status: 'SKIPPED', reason: 'bare_mode', reviewMode: 'none', receipt: null });
        }
      } catch {
        return clean({ mode: 'unreadable', blocked: true, status: 'SKIPPED', reason: 'mode_unreadable', reviewMode: 'none', receipt: null });
      }
      const mode = process.env.CN_FRONTIER_REVIEW_MODE ?? 'fixture';
      if (mode !== 'live' && mode !== 'fixture') throw new Error('Invalid review mode');
      assertLocal(join(cwd, '.cn-frontier.json'));
      assertLocal(join(cwd, '.cn-frontier'), true);
      assertLocal(join(cwd, '.cn-frontier', 'review.jsonl'));
      const authorId = process.env.CN_FRONTIER_AUTHOR_ID;
      const result = await review({
        cwd, mode, authorId, requirement: args.requirement, risk: args.risk ?? 'medium',
        policy: args.policy === 'cross_family' ? 'cross_family' : 'auto',
      });
      const authorSource = authorId ? 'declared' : 'assumed_from_route';
      return clean({ mode, ...(mode === 'fixture' && { watermark }), authorSource, status: result.status,
        reason: result.reason, reviewMode: result.reviewMode, receipt: result.receipt ?? null });
    }
    default:
      throw new Error('Unknown tool');
  }
}
