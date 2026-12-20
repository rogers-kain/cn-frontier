import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Per-workspace delivery mode. "guarded" is the default review workflow;
 * "bare" lets a budget-limited user answer directly without running reviews,
 * local tests, evidence checks or writing receipts. An environment override
 * is process-wide and read-only: change the workspace file to switch modes.
 *
 * The preferred location is `<workspace>/.cn-frontier/mode.json`. Some
 * sessions run in a read-only workspace root (for example the DSH desktop
 * app opened in the user's home parent directory), so when the workspace
 * cannot create its state directory the mode is kept in a per-user location
 * keyed by the canonical workspace path. Reads check both places.
 */
export type FrontierMode = 'bare' | 'guarded';
export type ModeSource = 'environment' | 'workspace' | 'default';
export type ModeStatus = {
  mode: FrontierMode;
  source: ModeSource;
  envOverride: FrontierMode | null;
  path: string;
  detail: string;
};

export const MODE_ENV = 'CN_FRONTIER_MODE';
export const MODE_STATE_ENV = 'CN_FRONTIER_STATE_DIR';
export const BARE_GUIDE = [
  '当前为「裸答」模式（用户额度有限，已选择只直接回答）：',
  '- 直接作答，不调用 frontier_review_gate、frontier_review_answer 或 frontier_evidence_check，不运行测试，不启动任何复核或模型评审，不生成、不引用证据回执。',
  '- 不得声称本回答经过复核、跨族盲审或带证据哈希；如用户询问交付等级，如实标注「裸答 / 未复核」。',
  '- 可以继续使用 frontier_calculate 等离线只读辅助。需要恢复核验流程时，由用户明确要求后调用 frontier_mode({mode:"guarded"})，或运行 `cn-frontier mode guarded`。',
].join('\n');

type Located = { dir: string; file: string; state: 'missing' | 'present'; dirExists: boolean; fallback: boolean };

function parseMode(value: unknown, label: string): FrontierMode {
  if (value === 'bare' || value === 'guarded') return value;
  throw new Error(`Invalid ${label} (expected bare or guarded)`);
}

function envOverride(): FrontierMode | null {
  const raw = process.env[MODE_ENV];
  if (raw === undefined || raw === '') return null;
  return parseMode(raw.trim().toLowerCase(), MODE_ENV);
}

function inspectLocation(dir: string, fallback: boolean): Located {
  const file = join(dir, 'mode.json');
  let dirStat;
  try { dirStat = lstatSync(dir); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { dir, file, state: 'missing', dirExists: false, fallback };
    }
    throw error;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error('Invalid mode state: .cn-frontier must be a regular directory');
  const fileStat = lstatSync(file, { throwIfNoEntry: false });
  if (!fileStat) return { dir, file, state: 'missing', dirExists: true, fallback };
  if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size > 4096) throw new Error('Invalid mode state: mode.json must be a small regular file');
  return { dir, file, state: 'present', dirExists: true, fallback };
}

function localLocation(cwd: string): Located {
  return inspectLocation(join(cwd, '.cn-frontier'), false);
}

/** Per-user state directory for a workspace whose own root cannot hold `.cn-frontier`. */
export function fallbackStateDirectory(cwd: string): string {
  const configured = process.env[MODE_STATE_ENV];
  const root = configured && configured.trim() ? resolve(configured) : join(homedir(), '.cn-frontier');
  let canonical = resolve(cwd);
  try { canonical = realpathSync(cwd); } catch { /* an unresolved path still gets a stable key below */ }
  const key = createHash('sha256').update(canonical).digest('hex').slice(0, 24);
  return join(root, 'workspaces', key);
}

function fallbackLocation(cwd: string): Located {
  return inspectLocation(fallbackStateDirectory(cwd), true);
}

function readLocated(located: Located): FrontierMode {
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(located.file, 'utf8')); }
  catch { throw new Error('Invalid mode state: mode.json is not valid JSON'); }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid mode state: mode.json must be an object');
  const record = parsed as { version?: unknown; mode?: unknown };
  if (record.version !== 1) throw new Error('Invalid mode state: unsupported mode.json version');
  return parseMode(record.mode, 'mode.json mode');
}

function modeDetail(mode: FrontierMode, located: Located): string {
  const base = mode === 'bare'
    ? 'Workspace mode is bare: answer directly only.'
    : 'Workspace mode is guarded: the normal review workflow is active.';
  return located.fallback ? base + ' Stored in the per-user state directory because the workspace root is not writable.' : base;
}

function isPermissionError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'EPERM' || code === 'EACCES' || code === 'EROFS';
}

function writeLocated(located: Located, requested: FrontierMode): void {
  let stat = lstatSync(located.dir, { throwIfNoEntry: false });
  if (!stat) {
    mkdirSync(located.dir, { recursive: true, mode: 0o700 });
    stat = lstatSync(located.dir, { throwIfNoEntry: false });
  }
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Invalid mode state: .cn-frontier must be a regular directory');
  const temp = join(located.dir, `mode.json.${process.pid}.${Date.now()}.tmp`);
  const payload = JSON.stringify({ version: 1, mode: requested, updatedAt: new Date().toISOString() }) + '\n';
  let created = false;
  try {
    writeFileSync(temp, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    created = true;
    renameSync(temp, located.file);
    created = false;
  } finally {
    if (created) { try { unlinkSync(temp); } catch { /* best-effort temporary cleanup */ } }
  }
}

export function readMode(cwd: string): ModeStatus {
  const override = envOverride();
  if (override) {
    return {
      mode: override, source: 'environment', envOverride: override, path: join(cwd, '.cn-frontier', 'mode.json'),
      detail: `${MODE_ENV} overrides the workspace mode for this process tree.`,
    };
  }
  const local = localLocation(cwd);
  const fallback = local.state === 'present' ? null : fallbackLocation(cwd);
  const located = local.state === 'present' ? local : fallback && fallback.state === 'present' ? fallback : null;
  if (!located) {
    return {
      mode: 'guarded', source: 'default', envOverride: null, path: local.file,
      detail: 'No workspace mode file; the default guarded review workflow is active.',
    };
  }
  const mode = readLocated(located);
  return {
    mode, source: 'workspace', envOverride: null, path: located.file,
    detail: modeDetail(mode, located),
  };
}

export function currentMode(cwd: string): FrontierMode {
  return readMode(cwd).mode;
}

export function setMode(cwd: string, mode: FrontierMode): ModeStatus {
  const requested = parseMode(mode, 'mode');
  const override = envOverride();
  if (override) throw new Error(`Mode is locked by ${MODE_ENV}=${override}; unset it before switching`);
  const local = localLocation(cwd);
  let target: Located;
  if (local.state === 'present') target = local;
  else {
    const fallback = fallbackLocation(cwd);
    if (fallback.state === 'present') target = fallback;
    else if (local.dirExists) target = local;
    else {
      try {
        mkdirSync(local.dir, { recursive: true, mode: 0o700 });
        target = local;
      } catch (error) {
        if (!isPermissionError(error)) throw error;
        target = fallback;
      }
    }
  }
  try {
    writeLocated(target, requested);
  } catch (error) {
    // Never fail a switch just because the workspace root is read-only. Only
    // an absent local state may fall back: if a local mode.json already exists
    // it must stay authoritative so a later read cannot see a stale mode.
    if (local.state === 'present' || target.fallback || !isPermissionError(error)) throw error;
    target = fallbackLocation(cwd);
    writeLocated(target, requested);
  }
  return {
    mode: requested, source: 'workspace', envOverride: null, path: target.file,
    detail: modeDetail(requested, target),
  };
}
