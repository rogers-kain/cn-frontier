import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoEvidenceCheck, deliveryStatus, stampForReviewResult } from '../packages/core/src/delivery.js';
import { invoke } from '../packages/adapters/src/tools.js';

function repo(t: TestContext, withTests = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'cnf-delivery-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'cn-frontier-test');
  writeFileSync(join(cwd, '.gitignore'), '.cn-frontier/\nnode_modules/\n');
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
  return { cwd, git };
}

test('fixture gate seals a receipt that binds the reviewed code and test files; stale or altered evidence degrades to 裸答', async t => {
  const { cwd, git } = repo(t);
  appendFileSync(join(cwd, 'src', 'calc.js'), '// touched\n');
  const result = await invoke('frontier_review_gate', { requirement: 'addition stays correct' }, cwd, 'mcp') as unknown as {
    status: string; reviewMode: string; receipt?: { mode: string; reviewMode: string; receiptHash: string; evidence: { hashes: Record<string, string> } };
  };
  assert.equal(result.status, 'PASSED');
  assert.equal(result.reviewMode, 'same_family_degraded');
  assert.ok(result.receipt);
  assert.equal(result.receipt.mode, 'fixture');
  assert.equal(result.receipt.reviewMode, 'same_family_degraded');
  assert.deepEqual(Object.keys(result.receipt.evidence.hashes), ['src/calc.test.js']);
  const receiptFile = join(cwd, '.cn-frontier', 'receipts.jsonl');
  assert.equal(readFileSync(receiptFile, 'utf8').trim().split('\n').length, 1);

  const full = deliveryStatus(cwd);
  assert.equal(full.tier, 'hashed');
  assert.equal(full.label, '带证据哈希');
  assert.equal(full.review, 'self');
  assert.equal(full.reviewLabel, '单族自查');
  assert.equal(full.fullVerified, true);
  assert.equal(full.receiptHash, result.receipt.receiptHash);
  assert.match(full.detail ?? '', /单族自查/);
  const quick = deliveryStatus(cwd, { full: false });
  assert.equal(quick.tier, 'self');
  assert.equal(quick.fullVerified, false);
  assert.equal(quick.review, 'self');

  // Untracked source means the bound workspace is not actually what was checked.
  writeFileSync(join(cwd, 'src', 'extra.js'), 'exports.x=1;\n');
  assert.equal(deliveryStatus(cwd).tier, 'bare');
  assert.equal(deliveryStatus(cwd).reason, 'untracked_source');
  rmSync(join(cwd, 'src', 'extra.js'));

  // Changing reviewed code after the receipt makes the hash binding stale.
  appendFileSync(join(cwd, 'src', 'calc.js'), '// later edit\n');
  const stale = deliveryStatus(cwd);
  assert.equal(stale.tier, 'bare');
  assert.equal(stale.label, '裸答');
  assert.equal(stale.reviewLabel, '未复核');
  assert.equal(stale.reason, 'code_changed');

  // A receipt whose content was edited no longer matches its own digest.
  git('checkout', '--', 'src/calc.js');
  appendFileSync(join(cwd, 'src', 'calc.js'), '// touched\n');
  assert.equal(deliveryStatus(cwd).tier, 'hashed');
  const lines = readFileSync(receiptFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  lines[0].evidence.tests = 999;
  writeFileSync(receiptFile, JSON.stringify(lines[0]) + '\n');
  const altered = deliveryStatus(cwd);
  assert.equal(altered.tier, 'bare');
  assert.equal(altered.reason, 'receipt_hash_mismatch');
});

test('autoEvidenceCheck runs only tracked Node tests, skips when no tests or a current receipt exists, and never upgrades a failing check', async t => {
  const noTests = repo(t, false);
  appendFileSync(join(noTests.cwd, 'src', 'calc.js'), '// edited\n');
  const skipped = await autoEvidenceCheck(noTests.cwd);
  assert.equal(skipped.ran, false);
  assert.equal(skipped.reason, 'no_related_tests');
  assert.equal(skipped.stamp.tier, 'bare');
  assert.equal(skipped.stamp.label, '裸答');

  const { cwd } = repo(t);
  appendFileSync(join(cwd, 'src', 'calc.js'), '// passing change\n');
  const checked = await autoEvidenceCheck(cwd);
  assert.equal(checked.ran, true);
  assert.equal(checked.stamp.tier, 'hashed');
  assert.equal(checked.stamp.review, 'self');
  assert.equal(checked.stamp.reviewLabel, '单族自查');
  assert.equal(deliveryStatus(cwd).tier, 'hashed');

  const again = await autoEvidenceCheck(cwd);
  assert.equal(again.ran, false);
  assert.equal(again.reason, 'receipt_current');
  assert.equal(again.stamp.tier, 'hashed');

  // A failing test after an earlier valid receipt must re-run and surface 裸答.
  appendFileSync(join(cwd, 'src', 'calc.js'), 'exports.add=(a,b)=>a+b+1;\n');
  const failed = await autoEvidenceCheck(cwd);
  assert.equal(failed.ran, true);
  assert.equal(failed.stamp.tier, 'bare');
  assert.equal(failed.stamp.label, '裸答');
  assert.equal(failed.stamp.review, 'none');
  assert.equal(failed.stamp.reviewLabel, '未复核');
  assert.equal(deliveryStatus(cwd).tier, 'bare');
});

test('stamp helpers never promote live/same-family results to cross-family review', () => {
  const bare = stampForReviewResult(process.cwd(), { status: 'REJECTED', reason: 'tests_failed' });
  assert.equal(bare.tier, 'bare');
  assert.equal(bare.label, '裸答');
  const liveSelf = stampForReviewResult(process.cwd(), {
    status: 'PASSED', mode: 'live', reviewMode: 'same_family_degraded', assessment: { verdict: 'pass' },
  });
  assert.equal(liveSelf.tier, 'bare');
  assert.equal(liveSelf.label, '裸答');
});
