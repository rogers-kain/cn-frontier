import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transform } from '../packages/core/src/transform.js';

const failure = { name: 'Error', message: 'Table transform rejected' };

test('table transform supports ordinary JS grouping, filtering, copied sorting and Unicode data', async () => {
  const rows = [
    { team: '一部', amount: 280, settled: true },
    { team: '二部', amount: 920, settled: true },
    { team: '一部', amount: 250, settled: true },
    { team: '三部', amount: 999, settled: false }
  ];
  const result = await transform(rows, `
    const totals = new Map();
    const paid = rows.filter(r => r.settled);
    for (const r of paid) totals.set(r.team, (totals.get(r.team) ?? 0) + r.amount);
    const rank = [...totals].sort((a,b) => b[1] - a[1]).map(([team,total]) => ({ team, total }));
    return { rank, total: paid.reduce((s,r) => s+r.amount,0), pending: rows.length > paid.length };
  `);
  assert.deepEqual(result, {
    rank: [{ team: '二部', total: 920 }, { team: '一部', total: 530 }], total: 1450, pending: true
  });
  const text = '📊\n"quoted"\\\u0000\${ in data }; throw Error() //';
  assert.deepEqual(await transform([{ text }], 'return { text: rows[0].text, cells: [false,null,"",1.25] }'),
    { text, cells: [false, null, '', 1.25] });
});

test('input is recursively frozen and cannot be sorted or edited in place', async () => {
  const rows = [{ cells: [{ amount: 1 }] }, { cells: [] }];
  const before = structuredClone(rows);
  assert.deepEqual(await transform(rows, `
    return { all: [rows, rows[0], rows[0].cells, rows[0].cells[0]].every(Object.isFrozen) };
  `), { all: true });
  await assert.rejects(transform(rows, 'rows.sort((a,b) => a.cells.length-b.cells.length); return {}'), failure);
  await assert.rejects(transform(rows, 'rows[0].cells[0].amount++; return {}'), failure);
  assert.deepEqual(rows, before);
});

test('guest has no ambient host, network, clock, random source or dynamic function constructor', async () => {
  assert.deepEqual(await transform([], `
    const missing = ['process','require','module','Buffer','console','WebAssembly','fetch',
      'XMLHttpRequest','WebSocket','Deno','Bun','performance','setTimeout','crypto',
      'Date','Proxy','Function','eval','Promise'].every(key => typeof globalThis[key] === 'undefined');
    return { missing, random: typeof Math.random, ctor: typeof (()=>{}).constructor, receiver: typeof this };
  `), { missing: true, random: 'undefined', ctor: 'undefined', receiver: 'undefined' });
  await assert.rejects(transform([], 'return { t: Date.now() }'), failure);
  await assert.rejects(transform([], 'return { t: Math.random() }'), failure);
  await assert.rejects(transform([], 'import("node:fs"); return {}'), failure);
});

test('guest output must be a bounded plain JSON record with no silently lost data', async () => {
  for (const body of [
    'return []', 'return null', 'return { missing: undefined }', 'return { n: 0/0 }',
    'return { n: 9007199254740992 }', 'return { get value() { return 1 } }',
    'return { toJSON() { return {} } }', 'return { cells: [1,,3] }', 'return { m: new Map() }',
    'return { x: { ["__proto__"]: 1 } }', 'const a = {}; a.self = a; return a',
    'return { large: "列".repeat(22000) }'
  ]) await assert.rejects(transform([], body), failure);
});

test('runtime errors, parse failures, memory exhaustion and loops fail closed without affecting later jobs', async () => {
  for (const body of [
    'throw Error(rows[0].privateText)', 'return { "private-source": ',
    'const t = "x".repeat(32*1024*1024); return { size: t.length }', 'while (true) {}'
  ]) {
    await assert.rejects(transform([{ privateText: 'private-cell' }], body), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, failure.message);
      assert.doesNotMatch(String(error.stack), /private-cell|private-source|table\.js/);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
  assert.deepEqual(await transform([], 'return { ok: true }'), { ok: true });
});

test('invalid or excessive input is rejected without accessing getters, proxies or serialization hooks', async () => {
  let touched = false;
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const proxy = new Proxy({}, { ownKeys() { touched = true; return []; } });
  for (const row of [
    cyclic, proxy, { get cell() { touched = true; return 1; } },
    { toJSON() { touched = true; return {}; } }, { cell: new Date(0) },
    { cell: Number.POSITIVE_INFINITY }, { cell: BigInt(1) }, { cell: Symbol('x') },
    { cell: Array(3) }, { cell: undefined }, { constructor: 'hidden' }, { x: '列'.repeat(90000) }
  ]) await assert.rejects(transform([row], 'return {}'), failure);
  assert.equal(touched, false);
  for (const body of ['  ', '\0', '/**/' + ' '.repeat(8192), '//列' + '列'.repeat(2800)]) {
    await assert.rejects(transform([], body), failure);
  }
  await assert.rejects(transform(Array(4097).fill({}), 'return {}'), failure);
  await assert.rejects(transform([null] as unknown as Record<string, unknown>[], 'return {}'), failure);
});
