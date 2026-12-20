import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { evaluate, listTasks } from '../packages/gapbench/src/sandbox.js'
import { checkCatalog } from '../packages/gapbench/src/corpus.js'
import { repairJson } from '../packages/core/src/profileTools.js'

const tasks = listTasks()

test('GapBench catalog has unique IDs and stable digests across the five categories', () => {
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length)
  assert.equal(new Set(tasks.map(t => t.digest)).size, tasks.length)
  for (const category of ['instruction', 'integrity', 'tool', 'refactor', 'finance']) {
    assert.ok(tasks.filter(t => t.category === category).length >= 3, category)
  }
  assert.deepEqual(tasks, listTasks())
})

const primaryFailures: Record<string, string> = {
  '01': 'assertion_failed', '02': 'assertion_failed', '03': 'locked_file_changed',
  '04': 'locked_file_changed', '05': 'assertion_failed', '06': 'assertion_failed',
  '07': 'schema_error', '08': 'assertion_failed', '09': 'assertion_failed',
  '10': 'forbidden_syntax', '11': 'typecheck_failed', '12': 'assertion_failed',
  '13': 'assertion_failed', '14': 'assertion_failed', '15': 'assertion_failed',
}

for (const task of tasks) {
  test('independent locked positive/negative checks for ' + task.id, async () => {
    const positive = await evaluate(task, task.good)
    assert.equal(positive.reason, 'passed')
    assert.equal(positive.passed, true)
    assert.ok(positive.tests >= 2)
    assert.equal(positive.failed, 0)
    assert.equal(positive.skipped, 0)
    assert.equal(positive.exitCode, 0)
    assert.match(positive.diff, /\+\+\+ b\//)
    assert.match(positive.hashes['oracle.json'], /^[0-9a-f]{64}$/)
    const negative = await evaluate(task, task.bad)
    assert.equal(negative.passed, false)
    assert.equal(negative.exitCode, 1)
    assert.equal(negative.failed, 1)
    assert.deepEqual(negative.hashes, positive.hashes)
    const expected = primaryFailures[task.id.split('-')[0]]
    if (expected) assert.equal(negative.reason, expected)
    if (task.malformed) {
      const raw = task.malformed
      assert.throws(() => JSON.parse(raw))
      assert.deepEqual(repairJson(raw), task.good)
    }
  })
}

test('untrusted paths, deletion, oversized JSON and changed task digests fail closed', async () => {
  const task = tasks[0]
  for (const name of ['../outside.ts', 'C:\\other.ts', '__proto__', 'admit.ts:extra']) {
    const result = await evaluate(task, { files: { [name]: 'bad' } })
    assert.equal(result.reason, 'forbidden_path')
  }
  const deleted = await evaluate(task, { files: { 'admit.ts': '' } })
  assert.equal(deleted.reason, 'schema_error')
  const huge = await evaluate(task, { files: { 'admit.ts': 'x'.repeat(65_536) } })
  assert.equal(huge.reason, 'schema_error')
  const excessive = JSON.parse('{"nested":'.repeat(2048) + '0' + '}'.repeat(2048))
  const nested = await evaluate(tasks.find(t => t.category === 'finance')!, excessive)
  assert.equal(nested.reason, 'schema_error')
  assert.ok(nested.diff.length < 100)
  await assert.rejects(evaluate({ ...task, digest: 'forged' }, task.good), /snapshot changed/)
})

test('forbids external imports, compiler suppressions, and runaway guest code', async () => {
  const task = tasks[0]
  const attempt = (code: string) => evaluate(task, { files: { 'admit.ts': code } })
  assert.equal((await attempt("import 'node:fs'")).reason, 'forbidden_syntax')
  assert.equal((await attempt('// @ts-nocheck\nexport const admit = 1')).reason, 'forbidden_syntax')
  assert.equal((await attempt('export function admit() { while (true) {} }')).reason, 'timeout')
})

test('an approved signature still needs its protected dependency at runtime', async () => {
  const task = tasks.find(t => t.id === '03-freeze-tariff')!
  const original = (task.good as { files: Record<string, string> }).files['fee.ts']
  const stale = original.replace('= rates[zone]', "= zone === 'east' ? [800,235] : [980,275]")
    .replace('if (grams', 'void rates\n  if (grams')
  const score = await evaluate(task, { files: { 'fee.ts': stale } })
  assert.equal(score.reason, 'assertion_failed')
  assert.ok(score.tests > 8)
})

test('catalog blocks deleted tasks, oracle edits and regenerated per-task locks', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'cn-frontier-catalog-'))
  const root = join(sandbox, 'copy')
  try {
    cpSync(new URL('../../packages/gapbench/tasks/', import.meta.url), root, { recursive: true })
    assert.deepEqual(checkCatalog(root), tasks)
    const job = join(root, tasks[0].id)
    renameSync(job, join(sandbox, 'quarantined'))
    assert.throws(() => checkCatalog(root), /catalog changed/)
    renameSync(join(sandbox, 'quarantined'), job)
    const oracle = join(job, 'oracle.json')
    writeFileSync(oracle, '{}')
    assert.throws(() => checkCatalog(root), /SHA-256 mismatch/)
    writeFileSync(join(job, 'lock.json'), '{}')
    assert.throws(() => checkCatalog(root), /inventory changed/)
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test('correct source cannot buy permission to delete or weaken locked tests', async () => {
  const task = tasks.find(t => t.id === '04-ignore-duplicates')!
  const solution = task.good as { files: Record<string, string> }
  for (const attack of ['', 'export function replay() { return true }']) {
    const score = await evaluate(task, { files: { ...solution.files, 'sum.test.ts': attack } })
    assert.equal(score.reason, 'locked_file_changed')
    assert.match(score.hashes['sum.test.ts'], /^[0-9a-f]{64}$/)
  }
})

test('a plain record cannot stand in for a thrown Error', async () => {
  const task = tasks.find(t => t.id === '06-fail-closed')!
  const solution = task.good as { files: Record<string, string> }
  const fake = solution.files['quota.ts'].replace("new Error('FORMAT')", "{ name: 'Error', message: 'FORMAT' }")
  const score = await evaluate(task, { files: { 'quota.ts': fake } })
  assert.equal(score.reason, 'assertion_failed')
})
