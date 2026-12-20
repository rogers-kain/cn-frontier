import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minimumEnv } from '../packages/core/src/security.js';

const cli = fileURLToPath(new URL('../packages/adapters/src/cli.js', import.meta.url));

function repo(t: TestContext, withTests = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'cnf-deliverycli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'cn-frontier-test');
  writeFileSync(join(cwd, '.gitignore'), '.cn-frontier/\n');
  writeFileSync(join(cwd, '.cn-frontier.json'), JSON.stringify({
    dataLevel: 'public', models: [{ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
  }));
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'src', 'calc.js'), 'exports.add=(a,b)=>a+b;\n');
  if (withTests) {
    writeFileSync(join(cwd, 'src', 'calc.test.js'),
      "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('./calc.js');test('add',()=>assert.equal(add(2,3),5));\n");
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  return { cwd };
}

function run(cwd: string, args: string[]) {
  const env = { ...minimumEnv(), CN_FRONTIER_TRUSTED_ROOT: cwd };
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  let json: { ran?: boolean; reason?: string; review?: { status: string }; stamp: { tier: string; label: string; reviewLabel: string; detail: string } } | undefined;
  try { json = JSON.parse(result.stdout) as NonNullable<typeof json>; } catch { /* runner inherits stdio; callers inspect exit code instead */ }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, json };
}

test('CLI exposes evidence-check, stamp and delivery-check with honest exit codes', t => {
  const { cwd } = repo(t);
  appendFileSync(join(cwd, 'src', 'calc.js'), '// passing change\n');
  const checked = run(cwd, [cli, 'evidence-check']);
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(checked.json!.ran, true);
  assert.equal(checked.json!.stamp.tier, 'hashed');
  assert.equal(checked.json!.stamp.reviewLabel, '单族自查');
  assert.equal(checked.json!.review!.status, 'PASSED');

  const current = run(cwd, [cli, 'evidence-check']);
  assert.equal(current.status, 0, current.stderr);
  assert.equal(current.json!.ran, false);
  assert.equal(current.json!.reason, 'receipt_current');
  assert.equal(current.json!.stamp.tier, 'hashed');

  const stamp = run(cwd, [cli, 'stamp']);
  assert.equal(stamp.status, 0, stamp.stderr);
  assert.equal(stamp.json!.stamp.tier, 'hashed');
  assert.equal(run(cwd, [cli, 'delivery-check']).status, 0);

  // Any change after the receipt makes the pre-delivery gate refuse (exit 1).
  appendFileSync(join(cwd, 'src', 'calc.js'), 'exports.add=(a,b)=>a+b+1;\n');
  const stale = run(cwd, [cli, 'delivery-check']);
  assert.equal(stale.status, 1);
  assert.equal(stale.json!.stamp.tier, 'bare');
  assert.equal(stale.json!.stamp.label, '裸答');

  const failed = run(cwd, [cli, 'evidence-check']);
  assert.equal(failed.status, 1);
  assert.equal(failed.json!.ran, true);
  assert.equal(failed.json!.stamp.tier, 'bare');
  assert.match(failed.json!.stamp.detail, /未通过|失败|测试|过期|不够/);

  const noTests = repo(t, false);
  appendFileSync(join(noTests.cwd, 'src', 'calc.js'), '// edited\n');
  const skipped = run(noTests.cwd, [cli, 'evidence-check']);
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.json!.ran, false);
  assert.equal(skipped.json!.reason, 'no_related_tests');
  assert.equal(skipped.json!.stamp.tier, 'bare');
  const gate = run(noTests.cwd, [cli, 'delivery-check']);
  assert.equal(gate.status, 1);
  assert.equal(gate.json!.stamp.label, '裸答');
});
