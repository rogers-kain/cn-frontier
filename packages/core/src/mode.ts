import {
  lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Per-workspace delivery mode. "guarded" is the default review workflow;
 * "bare" lets a budget-limited user answer directly without running reviews,
 * local tests, evidence checks or writing receipts. An environment override
 * is process-wide and read-only: change the workspace file to switch modes.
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
export const BARE_GUIDE = [
  '当前为「裸答」模式（用户额度有限，已选择只直接回答）：',
  '- 直接作答，不调用 frontier_review_gate 或 frontier_evidence_check，不运行测试，不启动任何复核或模型评审，不生成、不引用证据回执。',
  '- 不得声称本回答经过复核、跨族盲审或带证据哈希；如用户询问交付等级，如实标注「裸答 / 未复核」。',
  '- 可以继续使用 frontier_calculate 等离线只读辅助。需要恢复核验流程时，由用户明确要求后调用 frontier_mode({mode:"guarded"})，或运行 `cn-frontier mode guarded`。',
].join('\n');

function parseMode(value: unknown, label: string): FrontierMode {
  if (value === 'bare' || value === 'guarded') return value;
  throw new Error(`Invalid ${label} (expected bare or guarded)`);
}

function envOverride(): FrontierMode | null {
  const raw = process.env[MODE_ENV];
  if (raw === undefined || raw === '') return null;
  return parseMode(raw.trim().toLowerCase(), MODE_ENV);
}

function modeFile(cwd: string) {
  const dir = join(cwd, '.cn-frontier');
  const file = join(dir, 'mode.json');
  let dirStat;
  try { dirStat = lstatSync(dir); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { dir, file, state: 'missing' as const };
    throw error;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error('Invalid mode state: .cn-frontier must be a regular directory');
  const fileStat = lstatSync(file, { throwIfNoEntry: false });
  if (!fileStat) return { dir, file, state: 'missing' as const };
  if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size > 4096) throw new Error('Invalid mode state: mode.json must be a small regular file');
  return { dir, file, state: 'present' as const };
}

export function readMode(cwd: string): ModeStatus {
  const override = envOverride();
  const { file } = modeFile(cwd);
  if (override) {
    return {
      mode: override, source: 'environment', envOverride: override, path: file,
      detail: `${MODE_ENV} overrides the workspace mode for this process tree.`,
    };
  }
  const located = modeFile(cwd);
  if (located.state === 'missing') {
    return {
      mode: 'guarded', source: 'default', envOverride: null, path: file,
      detail: 'No workspace mode file; the default guarded review workflow is active.',
    };
  }
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('Invalid mode state: mode.json is not valid JSON'); }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid mode state: mode.json must be an object');
  const record = parsed as { version?: unknown; mode?: unknown };
  if (record.version !== 1) throw new Error('Invalid mode state: unsupported mode.json version');
  const mode = parseMode(record.mode, 'mode.json mode');
  return {
    mode, source: 'workspace', envOverride: null, path: file,
    detail: mode === 'bare'
      ? 'Workspace mode is bare: answer directly only.'
      : 'Workspace mode is guarded: the normal review workflow is active.',
  };
}

export function currentMode(cwd: string): FrontierMode {
  return readMode(cwd).mode;
}

export function setMode(cwd: string, mode: FrontierMode): ModeStatus {
  const requested = parseMode(mode, 'mode');
  const override = envOverride();
  if (override) throw new Error(`Mode is locked by ${MODE_ENV}=${override}; unset it before switching`);
  let located = modeFile(cwd);
  if (located.state === 'missing') {
    const dir = located.dir;
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) mkdirSync(dir, { recursive: true, mode: 0o700 });
    else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Invalid mode state: .cn-frontier must be a regular directory');
    located = modeFile(cwd);
  }
  const file = located.file;
  const dir = located.dir;
  const temp = join(dir, `mode.json.${process.pid}.${Date.now()}.tmp`);
  const payload = JSON.stringify({ version: 1, mode: requested, updatedAt: new Date().toISOString() }) + '\n';
  let created = false;
  try {
    writeFileSync(temp, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    created = true;
    renameSync(temp, file);
    created = false;
  } finally {
    if (created) { try { unlinkSync(temp); } catch { /* best-effort temporary cleanup */ } }
  }
  return {
    mode: requested, source: 'workspace', envOverride: null, path: file,
    detail: requested === 'bare'
      ? 'Workspace mode is bare: answer directly only.'
      : 'Workspace mode is guarded: the normal review workflow is active.',
  };
}
