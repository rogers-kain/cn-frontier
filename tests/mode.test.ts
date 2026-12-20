import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BARE_GUIDE, currentMode, readMode, setMode } from '../packages/core/src/mode.js';
import { invoke, instructions } from '../packages/adapters/src/tools.js';

const CLI = fileURLToPath(new URL('../packages/adapters/src/cli.js', import.meta.url));
const LOCAL_MODEL = JSON.stringify({
  dataLevel: 'public',
  models: [{ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
});

function makeWorkspace(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), 'cn-frontier-mode-'));
  t.after(() => {
    delete process.env.CN_FRONTIER_MODE;
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(join(dir, '.cn-frontier.json'), LOCAL_MODEL);
  return dir;
}

test('workspace mode defaults guarded, persists bare/guarded and env override is read-only', t => {
  const dir = makeWorkspace(t);
  delete process.env.CN_FRONTIER_MODE;
  assert.deepEqual({ mode: readMode(dir).mode, source: readMode(dir).source }, { mode: 'guarded', source: 'default' });
  const saved = setMode(dir, 'bare');
  assert.equal(saved.mode, 'bare');
  assert.equal(readMode(dir).source, 'workspace');
  const file = JSON.parse(readFileSync(join(dir, '.cn-frontier', 'mode.json'), 'utf8')) as { version: number; mode: string };
  assert.deepEqual({ version: file.version, mode: file.mode }, { version: 1, mode: 'bare' });
  setMode(dir, 'guarded');
  assert.equal(currentMode(dir), 'guarded');

  process.env.CN_FRONTIER_MODE = 'bare';
  assert.equal(readMode(dir).mode, 'bare');
  assert.equal(readMode(dir).source, 'environment');
  assert.throws(() => setMode(dir, 'guarded'), /locked by CN_FRONTIER_MODE/);
  process.env.CN_FRONTIER_MODE = 'sometimes';
  assert.throws(() => readMode(dir), /Invalid CN_FRONTIER_MODE/);
  delete process.env.CN_FRONTIER_MODE;

  writeFileSync(join(dir, '.cn-frontier', 'mode.json'), '{');
  assert.throws(() => readMode(dir), /not valid JSON/);
  writeFileSync(join(dir, '.cn-frontier', 'mode.json'), JSON.stringify({ version: 2, mode: 'bare' }));
  assert.throws(() => readMode(dir), /unsupported mode.json version/);
  writeFileSync(join(dir, '.cn-frontier', 'mode.json'), JSON.stringify({ version: 1, mode: 'anything' }));
  assert.throws(() => readMode(dir), /Invalid mode.json mode/);
});

test('tools honor bare mode and switching back restores guarded behavior', async t => {
  const dir = makeWorkspace(t);
  delete process.env.CN_FRONTIER_MODE;
  const guarded = await invoke('frontier_compile_profile', { client: 'workbuddy' }, dir, 'dsh') as { prompt: string; mode: string };
  assert.equal(guarded.mode, 'guarded');
  assert.match(guarded.prompt, /frontier_evidence_check/);

  setMode(dir, 'bare');
  assert.equal((await invoke('frontier_delivery_stamp', {}, dir, 'dsh') as { stamp: { tier: string; reason: string }; mode: string }).stamp.reason, 'bare_mode');
  const compiled = await invoke('frontier_compile_profile', { client: 'workbuddy' }, dir, 'dsh') as unknown as { prompt: string; mode: string };
  assert.equal(compiled.mode, 'bare');
  assert.equal(compiled.prompt, BARE_GUIDE);
  assert.equal((instructions(dir, 'workbuddy', {}) as { mode: string; prompt: string }).mode, 'bare');
  const evidence = await invoke('frontier_evidence_check', {}, dir, 'dsh') as unknown as { ran: boolean; skipped: boolean; reason: string; stamp: { tier: string } };
  assert.equal(evidence.ran, false);
  assert.equal(evidence.skipped, true);
  assert.equal(evidence.reason, 'bare_mode');
  assert.equal(evidence.stamp.tier, 'bare');
  const gate = await invoke('frontier_review_gate', { requirement: 'must not run' }, dir, 'dsh') as unknown as { status: string; blocked: boolean; reason: string; mode: string };
  assert.deepEqual({ status: gate.status, blocked: gate.blocked, reason: gate.reason, mode: gate.mode }, { status: 'SKIPPED', blocked: true, reason: 'bare_mode', mode: 'bare' });
  const routed = await invoke('frontier_route_task', { task: 'code' }, dir, 'dsh') as unknown as { mode: string; reviewRequired: boolean };
  assert.deepEqual({ mode: routed.mode, reviewRequired: routed.reviewRequired }, { mode: 'bare', reviewRequired: false });
  const status = await invoke('frontier_mode', { mode: 'status' }, dir, 'mcp') as unknown as { mode: string; changed: boolean };
  assert.deepEqual({ mode: status.mode, changed: status.changed }, { mode: 'bare', changed: false });

  const switched = await invoke('frontier_mode', { mode: 'guarded' }, dir, 'mcp') as unknown as { mode: string; changed: boolean };
  assert.deepEqual({ mode: switched.mode, changed: switched.changed }, { mode: 'guarded', changed: true });
  const stamp = await invoke('frontier_delivery_stamp', {}, dir, 'dsh') as unknown as { stamp: { tier: string; reason: string }; mode: string };
  assert.equal(stamp.mode, 'guarded');
  assert.equal(stamp.stamp.tier, 'bare');
  assert.notEqual(stamp.stamp.reason, 'bare_mode');
  const guardedGate = await invoke('frontier_review_gate', { requirement: 'now guarded' }, dir, 'dsh') as unknown as { status: string; reason?: string };
  assert.notEqual(guardedGate.status, 'SKIPPED');
});

test('CLI mode command switches the workspace and bare mode refuses review', t => {
  const dir = makeWorkspace(t);
  const env = { ...process.env };
  delete env.CN_FRONTIER_MODE;
  const run = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [CLI, ...args], { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), err: '' };
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string };
      return { code: failure.status ?? 1, out: String(failure.stdout ?? ''), err: String(failure.stderr ?? '') };
    }
  };
  assert.equal((JSON.parse(run(['mode', 'status']).out) as { mode: string }).mode, 'guarded');
  const bare = run(['mode', 'bare']);
  assert.equal(bare.code, 0);
  assert.deepEqual({ mode: (JSON.parse(bare.out) as { mode: string }).mode, changed: (JSON.parse(bare.out) as { changed: boolean }).changed }, { mode: 'bare', changed: true });
  const review = run(['review', '--requirement', 'must not run']);
  assert.notEqual(review.code, 0);
  assert.match(review.err + review.out, /Bare mode is on/);
  const back = run(['mode', 'guarded']);
  assert.equal(back.code, 0);
  assert.equal((JSON.parse(back.out) as { mode: string }).mode, 'guarded');
  assert.equal((JSON.parse(run(['mode', 'status']).out) as { source: string }).source, 'workspace');
});

test('read-only workspace stores the mode in the per-user state directory and still switches both ways', t => {
  if (process.platform !== 'win32' && process.getuid?.() === 0) {
    t.skip('a root user can still write to a chmod read-only directory');
    return;
  }
  const dir = makeWorkspace(t);
  const stateRoot = mkdtempSync(join(tmpdir(), 'cn-frontier-state-'));
  const who = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : String(process.env.USERNAME);
  let locked = false;
  t.after(() => {
    if (locked && process.platform === 'win32') execFileSync('icacls', [dir, '/remove:d', who], { stdio: 'ignore' });
    delete process.env.CN_FRONTIER_STATE_DIR;
    rmSync(stateRoot, { recursive: true, force: true });
  });
  delete process.env.CN_FRONTIER_MODE;
  process.env.CN_FRONTIER_STATE_DIR = stateRoot;
  if (process.platform === 'win32') execFileSync('icacls', [dir, '/deny', `${who}:(OI)(CI)(W)`], { stdio: 'ignore' });
  else chmodSync(dir, 0o500);
  locked = true;
  try {
    const saved = setMode(dir, 'bare');
    assert.equal(saved.mode, 'bare');
    assert.equal(saved.path.startsWith(stateRoot), true);
    assert.match(saved.detail, /per-user state directory/);
    assert.equal(existsSync(join(dir, '.cn-frontier')), false);
    const read = readMode(dir);
    assert.equal(read.mode, 'bare');
    assert.equal(read.source, 'workspace');
    assert.equal(read.path, saved.path);
    const file = JSON.parse(readFileSync(saved.path, 'utf8')) as { version: number; mode: string };
    assert.deepEqual({ version: file.version, mode: file.mode }, { version: 1, mode: 'bare' });

    const back = setMode(dir, 'guarded');
    assert.equal(back.mode, 'guarded');
    assert.equal(back.path, saved.path);
    assert.equal(readMode(dir).mode, 'guarded');
  } finally {
    if (process.platform === 'win32') execFileSync('icacls', [dir, '/remove:d', who], { stdio: 'ignore' });
    else chmodSync(dir, 0o700);
    locked = false;
  }
});
