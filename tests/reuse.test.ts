import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareReuse, reuse } from '../packages/core/src/reuse.js';
import { digest } from '../packages/core/src/security.js';

const task = {
  id: 'units', domain: 'logic', level: 'routine', question: '按顺序返回启用的件数，并求和。',
  fields: { units: 'integer[]', total: 'integer' },
  examples: [
    { rows: [], output: { units: [], total: 0 } },
    { rows: [{ n: 3, active: true }, { n: 2, active: true }], output: { units: [3, 2], total: 5 } }
  ]
};
const program = 'const units=rows.filter(r=>r.active).map(r=>r.n);return {units,total:units.reduce((a,b)=>a+b,0)};\r\n';
const approved = prepareReuse(task, program);
const marker = 'sk-' + 'w'.repeat(24);

test('reuse digest locks the entire normalized contract and exact source, preserving array and string order', async () => {
  const sorted = {
    domain: task.domain,
    examples: [
      { output: { total: 0, units: [] }, rows: [] },
      { output: { total: 5, units: [3, 2] }, rows: [{ active: true, n: 3 }, { active: true, n: 2 }] }
    ],
    fields: { total: 'integer', units: 'integer[]' },
    id: task.id, level: task.level, question: task.question
  };
  assert.deepEqual(approved, { sha256: digest({ program, task: sorted }) });
  assert.deepEqual(prepareReuse(sorted, program), approved);
  for (const changed of [
    { ...task, id: 'other' }, { ...task, level: 'moderate' }, { ...task, question: task.question + ' ' },
    { ...task, fields: { ...task.fields, total: 'number' } },
    { ...task, examples: task.examples.toReversed() },
    { ...task, examples: [{ rows: [], output: { units: [], total: 1 } }] },
    { ...task, examples: [{ ...task.examples[1], rows: task.examples[1].rows.toReversed() }] }
  ]) await assert.rejects(reuse(changed, program, [], approved.sha256), /hash mismatch/);
  for (const code of [program.trim(), program.replace('\r\n', '\n'), program + ' ']) {
    await assert.rejects(reuse(task, code, [], approved.sha256), /hash mismatch/);
  }
  for (const hash of ['', approved.sha256.slice(1), approved.sha256 + '\n', '0'.repeat(64)]) {
    await assert.rejects(reuse(task, program, [], hash), /hash mismatch/);
  }
});

test('reuse runs verified programs offline on fresh or empty rows and snapshots inputs before awaiting', async () => {
  const clone = structuredClone(task);
  const rows = [{ n: 7, active: true }, { n: 4, active: false }, { n: -1, active: true }];
  const pending = reuse(clone, program, rows, approved.sha256);
  rows[0].n = 900;
  clone.examples[1].output.total = 999;
  const shared = { mode: 'offline', calls: 0, reviewMode: null, ...approved, publicCases: 2 };
  assert.deepEqual(await pending, { ...shared, answer: { total: 6, units: [7, -1] } });
  assert.deepEqual(await reuse(task, program, [], approved.sha256),
    { ...shared, answer: { total: 0, units: [] } });
});

test('reuse rejects non-public contracts, sensitive data, oversize inputs and invalid table shapes', async () => {
  const { examples, ...plain } = task;
  for (const input of [
    null, plain, { ...task, examples: [] }, { ...task, domain: 'writing' }, { ...task, hidden: [] },
    { ...task, examples: [...examples, { rows: [], output: { units: [], total: 1 } }] },
    { ...task, rows: [{ n: 1 }] }, { ...task, question: marker }, { ...task, question: '测'.repeat(7999) },
    { ...task, examples: [{ ...examples[0], rows: [{ note: marker }] }] }
  ]) assert.throws(() => prepareReuse(input, program), { message: 'Invalid or sensitive reuse contract' });
  for (const code of [false, {}, '', ' ', 'a\0b', '测'.repeat(2731), program + '//' + marker]) {
    assert.throws(() => prepareReuse(task, code), { message: 'Invalid or sensitive reuse contract' });
  }
  for (const rows of [
    null, {}, '[]', [null], [[]], [{}], [{ n: Infinity }], [{ n: Number.MAX_SAFE_INTEGER + 1 }],
    [{ n: 'a'.repeat(23500) }], Array(501).fill({ n: 1 }), [{ note: marker }], [{ n: [1] }],
    [{ constructor: 1 }], [{ 'bad key': 1 }], [{ note: 'password="' + 'private-cell' + '"' }]
  ]) await assert.rejects(reuse(task, program, rows, approved.sha256), { message: 'Invalid or sensitive reuse rows' });
});

test('reuse never invokes host accessors, proxy traps or serialization hooks from non-JSON inputs', async () => {
  let hits = 0;
  function trap(): never { hits++; throw Error('private-host-diagnostic'); }
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  const exotic = [
    { n: undefined }, { n: NaN }, { n: 1n }, { n: Symbol() }, { n: () => 1 }, cycle,
    { n: 1, toJSON: trap }, { n: 1, [Symbol()]: 2 }, new Date(),
    new Proxy({ n: 1 }, { ownKeys: trap, getPrototypeOf: trap, get: trap }),
    Object.defineProperty({}, 'n', { get: trap, enumerable: true }),
    Object.defineProperty({ n: 1 }, 'hidden', { value: 2 })
  ];
  const augmented = Object.assign([], { extra: 1 });
  for (const rows of [augmented, new Array(1), ...exotic.map(v => [v])]) {
    assert.throws(() => prepareReuse({ ...task, examples: [{ ...task.examples[0], rows }] }, program),
      { message: 'Invalid or sensitive reuse contract' });
    await assert.rejects(reuse(task, program, rows, approved.sha256), { message: 'Invalid or sensitive reuse rows' });
  }
  assert.equal(hits, 0);
});

test('an approved digest cannot bypass a later failing public case or guest isolation', async () => {
  for (const code of [
    'return {units:[],total:0}', 'return {units:[2,3],total:5}',
    'throw Error("private-guest-diagnostic")', 'return process.env', 'rows.push({});' + program
  ]) {
    const lock = prepareReuse(task, code);
    await assert.rejects(reuse(task, code, [], lock.sha256), {
      message: 'Reuse public example rejected'
    });
  }
});

test('reuse checks the final result separately and suppresses malformed or sensitive guest output', async () => {
  const label = { ...task, fields: { text: 'string' }, examples: [{ rows: [], output: { text: '空' } }] };
  for (const bad of [
    'return {text:1}', 'return {text:"ok", extra:1}', 'return {text:"sk-"+"w".repeat(24)}',
    'throw Error("private-result-diagnostic")'
  ]) {
    const code = 'if(!rows.length)return {text:"空"};' + bad;
    const lock = prepareReuse(label, code);
    await assert.rejects(reuse(label, code, [{ n: 1 }], lock.sha256), { message: 'Reuse result rejected' });
  }
});
