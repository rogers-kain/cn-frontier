import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculate, computeFields } from '../packages/core/src/calculator.js';

test('decimal arithmetic keeps exact values through precedence, signs and cancellation', () => {
  const cases: [string, number][] = [
    ['.1 + 0.20', 0.3], ['0.3 - .1 - .2', 0], ['(1 / 3) * 3', 1], ['1/7', 1 / 7],
    [' 10 - 4 * -2 + 18 / 3 / 2 ', 21], ['-(-3 + 2) * 5', 5], ['10 - 4 - 2', 4],
    ['2 * (3 + 4) / (1 - 2)', -14], ['1--2', 3], ['-0', 0], ['12345678912345678 / 1000000', 12345678912.345678],
    ['sum(240.50, -20, 12*3, -0.5)', 256], ['round(1130000/(1+13/100),2)', 1000000],
    ['min(2, abs(-0.03), max(1, 2.2))', 0.03], ['max(-3, -8, -4)', -3],
    ['floor(-1/3)', -1], ['ceil(-1/3)', 0], ['ceil(11/5)', 3], ['floor(3.0)', 3],
    ['ceil((.1+.2)*10)', 3], ['max(-.3, -.2-.1)', -0.3]
  ];
  for (const [expression, expected] of cases) assert.equal(calculate(expression), expected, expression);
});

test('round uses exact halves away from zero, including negative precision and carry', () => {
  for (const [input, result] of [
    ['1.005,2', 1.01], ['-1.005,2', -1.01], ['9.995,2', 10], ['-2.5', -3],
    ['0.5', 1], ['-0.49', 0], ['125,-1', 130], ['-125,-1', -130],
    ['1/6, 1+2', 0.167], ['0.0000000000000000005,18', 1e-18],
    ['2.674999999999999999,2', 2.67], ['2.675,2', 2.68]
  ] as const) assert.equal(calculate('round(' + input + ')'), result, input);
  // Exhaust the half-cent cases in a small financial ledger in both directions.
  for (let cents = -100; cents <= 100; cents++) {
    const mills = cents * 10 + (cents < 0 ? -5 : 5);
    const expected = (cents + (cents < 0 ? -1 : 1)) / 100;
    assert.equal(calculate('round(' + mills + '/1000,2)'), expected);
  }
});

test('invalid expression syntax and non-arithmetic capabilities are rejected in full', () => {
  for (const input of [
    '', ' ', '.', '2 3', '(3', '1)', '2(3)', '1,2', 'sum()', 'sum(1,)', 'sum(,1)',
    'abs(1,2)', 'round(1,2,3)', 'floor()', 'ceil(2) tail', '1.2.3', '12+', '--',
    '1e5', '0x10', '3%2', '2**3', '2^3', 'NaN', 'Infinity', 'x=2', '2;3',
    'Math.min(1,2)', 'constructor()', '__proto__', 'process.exit()', '3/* */', '1\u0000'
  ]) assert.throws(() => calculate(input), SyntaxError, input);
  assert.throws(() => calculate(23 as unknown as string), TypeError);
});

test('division by zero, unsafe results, arbitrary precision and resource exhaustion fail closed', () => {
  assert.equal(calculate('9007199254740991'), Number.MAX_SAFE_INTEGER);
  assert.equal(calculate('9007199254740992 - 1'), Number.MAX_SAFE_INTEGER);
  assert.equal(calculate('('.repeat(32) + '1' + ')'.repeat(32)), 1);
  assert.equal(calculate('1+'.repeat(256) + '1'), 257);
  assert.equal(calculate('sum(' + Array(64).fill('1').join(',') + ')'), 64);
  for (const input of [
    '1/0', '0/(0.3-.2-.1)', '1/(1-1)', 'round(2,1/3)', 'round(2,-19)', 'round(2,19)',
    '9007199254740992', '-9007199254740992', '9007199254740991.01', '9007199254740990.01',
    '9'.repeat(33), '0'.repeat(33), ' '.repeat(2048) + '1',
    '('.repeat(33) + '1' + ')'.repeat(33), '-'.repeat(33) + '1',
    '1+'.repeat(257) + '1', 'sum(' + Array(65).fill('1').join(',') + ')',
    '1/' + Array(6).fill('9'.repeat(32)).join('/')
  ]) assert.throws(() => calculate(input), RangeError, input);
});

test('field expansion is shallow, preserves data strings, leaves input untouched and never merges object keys', () => {
  const input = {
    total: { expr: 'sum(1.2,2.3)' }, raw: '1+2', nested: { amount: { expr: '3+1' } },
    rows: [{ expr: 'round(2.575,2)' }, false, null, 0, '1+1', [{ expr: '1+2' }]],
    annotated: { expr: '1/0', note: 'ordinary data' }, malformed: { expr: 2 },
    ['__proto__']: { expr: '2+2' }
  };
  const before = structuredClone(input);
  const output = computeFields(input);
  assert.deepEqual(input, before);
  assert.deepEqual(output, { ...input, total: 3.5, rows: [2.58, false, null, 0, '1+1', [{ expr: '1+2' }]], ['__proto__']: 4 });
  assert.equal(Object.getPrototypeOf(output), Object.prototype);
  assert.throws(() => computeFields({ total: { expr: '1+2' }, rows: [{ expr: '2/0' }] }), /Division by zero/);
});

test('calendar arithmetic uses half-open Gregorian dates and rejects ambiguity', () => {
  const days = (args:string)=>calculate('days('+args+')',{calendar:true});
  assert.equal(days('4,26,5,12'),16);
  assert.equal(days('5,7,5,7'),0);
  assert.equal(days('1,12,31,2,1,1'),1);
  assert.equal(days('2024,2,28,2024,3,1'),2);
  assert.equal(days('1900,2,28,1900,3,1'),1);
  assert.equal(days('2000,2,28,2000,3,1'),2);
  assert.equal(days('2025,3,8,2025,3,10'),2);
  for (const args of ['1,1','2,28,3,1','2,29,3,2','12,31,1,1','0,1,2,1','4,31,5,1',
    '1,1.5,2,1','2023,2,29,2023,3,1','2024,1,1,2023,12,31','9999,1,1,10000,1,1']) {
    assert.throws(()=>days(args),args);
  }
  assert.throws(()=>computeFields({total:{expr:'days(1,1,1,2)'}}),SyntaxError);
});

test('field expansion bounds aggregate work even when expressions are individually small', () => {
  assert.throws(() => computeFields({ items: Array(257).fill({ expr: '0' }) }), RangeError);
  assert.throws(() => computeFields({ items: Array(17).fill({ expr: ' '.repeat(2047) + '0' }) }), RangeError);
});
