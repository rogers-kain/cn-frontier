import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assist, assistBrief, prepare, prepareBrief, type WorkPolicy } from '../packages/core/src/assist.js';
import { Session } from '../packages/core/src/engine.js';
import type { Config } from '../packages/core/src/profiles.js';
import { digest, minimumEnv } from '../packages/core/src/security.js';
import { withBudget, type BudgetOptions } from '../packages/core/src/spend.js';
import type { TaskInput } from '../packages/core/src/work.js';

const cli = fileURLToPath(new URL('../packages/adapters/src/cli.js', import.meta.url));
const ledger = {
  id: 'invoice', domain: 'ledger', level: 'routine', question: '把 1.005 元四舍五入到分。',
  fields: { total: 'number' },
} satisfies TaskInput;
const prices = {
  currency: 'CNY', hit: 1, miss: 1, output: 2, sourceNote: 'synthetic loopback', lastVerifiedAt: '2000-01-01',
};
// JSON escaping inserts backslashes before the quotes. Scan the decoded
// strings as well, including data nested in rows and proposed answers.
const quotedCredential = 'password="' + 'private-marker' + '"';

interface Request {
  model: string;
  stream: boolean;
  messages: { role: string; content: string }[];
  max_tokens?: number;
  max_completion_tokens?: number;
}

// One isolated workspace and one explicitly local endpoint per test. The server
// has no provider credentials, forwarder or fallback. A missing reply is an error.
async function loopback(t: TestContext, replies: object[], families = 2) {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-assist-'));
  const requests: Request[] = [];
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization) {
      res.writeHead(403).end();
      return;
    }
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    const request: Request = JSON.parse(raw);
    const response = replies[requests.length];
    requests.push(request);
    if (!response) { res.writeHead(500).end(); return; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      model: request.model, usage: { prompt_tokens: 80, completion_tokens: 20 },
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response) } }],
    }));
  });
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(cwd, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = 'http://127.0.0.1:' + address.port + '/v1';
  const config: Config = {
    dataLevel: 'confidential',
    models: ['qwen', 'deepseek', 'kimi'].slice(0, families).map(family => ({
      family, id: family + '-test', pricing: prices, local: true, baseUrl,
    })),
  };
  writeFileSync(join(cwd, '.cn-frontier.json'), JSON.stringify(config));
  const writeInput = (text: string) => writeFileSync(join(cwd, 'item.json'), text);
  writeInput('\uFEFF' + JSON.stringify(ledger));
  const limits: BudgetOptions = {
    path: join(cwd, 'meter.json'), currency: 'CNY', phase: 'assist', maxOutput: 512, maxCalls: 6, amount: 1,
  };
  const session = () => new Session(config, { retries: 0, timeoutMs: 20_000 });
  async function run(...args: string[]) {
    const child = spawn(process.execPath, [cli, 'assist', '--input', 'item.json', ...args], {
      cwd, env: minimumEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
    });
    let out = '', err = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { out += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { err += chunk; });
    const [code] = await once(child, 'close');
    return { code, out, err };
  }
  return { cwd, requests, limits, session, writeInput, run };
}

function inputs(requests: Request[]) {
  return requests.map(({ messages, stream }) => {
    assert.equal(stream, false);
    assert.deepEqual(messages.map(m => m.role), ['system', 'user']);
    return JSON.parse(messages[1].content);
  });
}

test('offline work uses execute by default and chooses the strategy from task and field types', () => {
  for (const domain of ['ledger', 'schedule', 'tables', 'decision', 'logic'] as const) {
    const plan = prepare({ ...ledger, domain });
    assert.equal(plan.mode, 'offline');
    assert.equal(plan.strategy, 'program', domain);
    assert.match(plan.system, /"body"/);
    assert.equal(plan.reviewPlanned, true);
    assert.deepEqual(plan.input, { id: ledger.id, question: ledger.question, fields: ledger.fields });
  }
  assert.equal(prepare({ ...ledger, domain: 'service', fields: { count: 'integer' } }).strategy, 'program');
  for (const domain of ['service', 'writing', 'reading'] as const) {
    assert.equal(prepare({ ...ledger, domain, fields: { note: 'string' } }).strategy, 'compute');
  }
  const balanced = prepare(ledger, undefined, 'efficiency', 'balanced');
  assert.equal(balanced.strategy, 'compute');
  assert.equal(balanced.reviewPlanned, false);
  assert.match(balanced.system, /round/);
  assert.equal(prepare({ ...ledger, rows: [{ x: 1 }] }, undefined, 'quality', 'balanced').strategy, 'program');
  assert.throws(() => prepare(ledger, undefined, 'quality', 'other' as WorkPolicy), /policy/);
  const contaminated = { ...ledger, expected: { total: 1.01 } };
  assert.throws(() => prepare(contaminated), /work item/);
  assert.throws(() => prepare({ ...ledger, question: quotedCredential }), /sensitive/i);
  assert.throws(() => prepare({ ...ledger, rows: [{ note: quotedCredential }] }), /sensitive/i);
});

test('quality computes two programs from the same clean task without sharing drafts or history', async t => {
  const task = {
    ...ledger, domain: 'tables', question: '按原序列出项目并汇总数量。',
    fields: { count: 'integer', names: 'string[]' }, rows: [{ name: '乙', n: 3 }, { name: '甲', n: 2 }],
  } satisfies TaskInput;
  const { requests, session, limits } = await loopback(t, [
    { body: 'return { count: rows.reduce((n,r) => n+r.n, 0), names: rows.map(r => r.name) }' },
    { body: 'let count = 0, names = []; for (const r of rows) { count += r.n; names.push(r.name) } return { count, names }' },
  ]);
  const { result, budget } = await withBudget(limits, () => assist(session(), task));
  const answer = { count: 5, names: ['乙', '甲'] };
  assert.deepEqual(result.answer, answer);
  assert.equal(result.policy, 'execute');
  assert.equal(result.tier, 2);
  assert.equal(result.resolution, 'agreement');
  assert.equal(result.reviewMode, 'cross_family');
  assert.deepEqual(result.disputed, []);
  assert.notEqual(result.author, result.reviewer);
  assert.deepEqual(requests.map(r => r.model), [result.author, result.reviewer]);
  const data = { id: task.id, question: task.question, fields: task.fields, rows: task.rows };
  assert.deepEqual(inputs(requests), [data, data]);
  assert.match(requests[1].messages[0].content, /独立解法/);
  assert.deepEqual(result.attempts, ['primary', 'independent'].map((stage, i) => ({
    stage, model: requests[i].model, strategy: 'program', status: 'valid', hash: digest(answer),
  })));
  assert.deepEqual([budget.calls, budget.unsettled, budget.heldOrCharged], [2, 0, 240 / 1e6]);
  assert.doesNotMatch(readFileSync(limits.path, 'utf8'), /rows\.reduce|项目|乙/);
});

test('balanced computes exact arithmetic before a third family adjudicates disputed fields', async t => {
  const task = {
    ...ledger, question: '1.005 元四舍五入到分，列出原序 A、B，并确认已税。',
    fields: { total: 'number', labels: 'string[]', taxed: 'boolean' },
  } satisfies TaskInput;
  const first = { total: 1.01, labels: ['B', 'A'], taxed: true };
  const second = { total: 1, labels: ['A', 'B'], taxed: true };
  const final = { total: 1.01, labels: ['A', 'B'], taxed: true };
  const { session, requests, limits } = await loopback(t, [
    { ...first, total: { expr: 'round(1.005,2)' } }, second, final,
  ], 3);
  const { result } = await withBudget(limits, () => assist(session(), task, 'quality', 'balanced'));
  assert.equal(result.policy, 'balanced');
  assert.equal(result.tier, 3);
  assert.equal(result.resolution, 'adjudicated');
  assert.equal(result.reviewMode, 'cross_family');
  assert.deepEqual(result.disputed, ['total', 'labels']);
  assert.deepEqual(result.answer, final);
  assert.ok('judge' in result);
  assert.deepEqual(requests.map(r => r.model), [result.author, result.reviewer, result.judge]);
  assert.equal(new Set(requests.map(r => r.model)).size, 3);
  const input = { id: task.id, question: task.question, fields: task.fields };
  assert.deepEqual(inputs(requests), [input, input, { task: input, candidates: [first, second] }]);
  assert.deepEqual(result.attempts.map(a => [a.stage, a.strategy, a.hash]), [
    ['primary', 'compute', digest(first)], ['independent', 'direct', digest(second)],
    ['adjudicate', 'direct', digest(final)],
  ]);
});

test('same-family review remains independent and explicitly degraded, even on agreement', async t => {
  const { session, requests, limits } = await loopback(t, [{ total: { expr: '101/100' } }, { total: 1.01 }], 1);
  const { result } = await withBudget(limits, () => assist(session(), ledger, 'quality', 'balanced'));
  assert.equal(result.author, result.reviewer);
  assert.equal(result.reviewMode, 'same_family_degraded');
  assert.equal(result.resolution, 'agreement');
  assert.equal(requests.length, 2);
  const [one, two] = inputs(requests);
  assert.deepEqual(one, two);
  assert.match(requests[1].messages[0].content, /独立解法/);
});

test('moderate efficiency retains review and omits oversized candidate pairs without trimming the task', async t => {
  const task = {
    ...ledger, domain: 'writing', level: 'moderate', fields: { text: 'string' }, question: '按原文保留最后一个字「好」。',
  } satisfies TaskInput;
  const { session, requests, limits } = await loopback(t, [
    { text: '甲'.repeat(4300) }, { text: '乙'.repeat(4300) }, { text: '好' },
  ]);
  const { result } = await withBudget(limits, () => assist(session(), task, 'efficiency'));
  assert.equal(result.resolution, 'independent_recompute');
  assert.equal(result.attempts.at(-1)?.stage, 'recompute');
  assert.deepEqual(result.answer, { text: '好' });
  assert.ok('recomputedBy' in result);
  assert.equal(result.recomputedBy, result.author);
  const data = { id: task.id, question: task.question, fields: task.fields };
  assert.deepEqual(inputs(requests), [data, data, data]);
  assert.match(requests[2].messages[0].content, /独立解法/);
});

test('sandbox rejection falls back once to a typed direct answer, with no evaluator diagnostics in results', async t => {
  const { session, requests, limits } = await loopback(t, [
    { body: 'throw Error("private-guest-marker")' }, { total: 1.01 },
  ]);
  const { result, budget } = await withBudget(limits, () => assist(session(), ledger, 'efficiency'));
  assert.equal(result.resolution, 'single');
  assert.equal(result.reviewMode, null);
  assert.equal(result.reviewer, null);
  assert.deepEqual(result.answer, { total: 1.01 });
  assert.equal(budget.calls, 2);
  assert.deepEqual(result.attempts.map(a => [a.stage, a.strategy, a.status]), [
    ['primary', 'program', 'invalid'], ['primary', 'direct', 'valid'],
  ]);
  assert(!Object.hasOwn(result.attempts[0], 'hash'));
  assert.doesNotMatch(JSON.stringify([result, requests[1]]) + readFileSync(limits.path, 'utf8'), /private-guest-marker/);
});

test('invalid program output and mistyped fallback never become an answer or retry indefinitely', async t => {
  const { session, requests, limits } = await loopback(t, [
    { body: 'return { total: 1.01, extra: true }' }, { total: '1.01' },
  ]);
  await assert.rejects(withBudget(limits, () => assist(session(), ledger, 'efficiency')), /no_usable_proposal/);
  assert.equal(requests.length, 2);
});

test('a sensitive proposal is discarded before review and omitted from the fallback request and ledger', async t => {
  const task = {
    ...ledger, domain: 'reading', question: '提取处理状态，原文为“已完成”。', fields: { state: 'string' },
  } satisfies TaskInput;
  const marker = 'sk-' + 'z'.repeat(24);
  const { session, requests, limits } = await loopback(t, [
    { state: marker }, { state: '已完成' }, { state: quotedCredential }, { state: '已完成' },
  ]);
  for (const expectedCalls of [2, 4]) {
    const { result } = await withBudget(limits, () => assist(session(), task, 'efficiency'));
    assert.deepEqual(result.answer, { state: '已完成' });
    assert.deepEqual(result.attempts.map(a => a.status), ['invalid', 'valid']);
    assert.equal(requests.length, expectedCalls);
    const evidence = JSON.stringify([requests, result]) + readFileSync(limits.path, 'utf8');
    assert(!evidence.includes(marker));
    assert.doesNotMatch(evidence, /private-marker/);
  }
});

test('no budget, inadequate money and exhausted call allowance block dispatch, including fallback', async t => {
  const { session, requests, limits } = await loopback(t, [{ body: 'return { total: Date.now() }' }]);
  const solve = () => assist(session(), ledger, 'efficiency');
  await assert.rejects(solve(), /cumulative budget/);
  await assert.rejects(withBudget({ ...limits, amount: 0.000001, path: limits.path + '.tiny' }, solve), /budget exhausted/);
  assert.equal(requests.length, 0);
  const one = { ...limits, maxCalls: 1 };
  await assert.rejects(withBudget(one, solve), /budget exhausted/);
  await assert.rejects(withBudget(one, solve), /budget exhausted/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].max_tokens ?? requests[0].max_completion_tokens, limits.maxOutput);
  assert(!existsSync(limits.path + '.lock'));
});

test('CLI assist defaults to an offline plan, rejects invalid options and protects private input', async t => {
  const { run, writeInput, requests, cwd } = await loopback(t, []);
  const offline = await run();
  assert.equal(offline.code, 0, offline.err);
  assert.equal(offline.err, '');
  const plan = JSON.parse(offline.out);
  assert.equal(plan.mode, 'offline');
  assert.equal(plan.strategy, 'program');
  assert.equal(plan.reviewPlanned, true);
  assert.equal(plan.input.question, ledger.question);
  assert(!Object.hasOwn(plan, 'answer'));
  for (const args of [
    ['--strategy', 'other'], ['--policy', 'cross_family'], ['--model', 'missing'],
    ['--max-calls', '1'], ['--mode', 'live', '--max-calls', '1'], ['--mode', 'live', '--max-budget', '1'],
  ]) {
    const result = await run(...args);
    assert.equal(result.code, 2, args.join(' '));
    assert.equal(result.out, '');
    assert.match(result.err, /strategy|flags|known model|max-budget|max-calls/);
  }
  const secret = 'sk-' + 'q'.repeat(23);
  const live = ['--mode', 'live', '--max-calls', '1', '--max-budget', '1'];
  for (const [text, args] of [
    ['{"private-marker":', []], [JSON.stringify({ ...ledger, question: 'private-marker ' + secret }), live],
    [JSON.stringify({ ...ledger, question: quotedCredential }), live],
  ] as const) {
    writeInput(text);
    const result = await run(...args);
    assert.equal(result.code, 2);
    assert.equal(result.out, '');
    assert.doesNotMatch(result.err, /private-marker/);
    assert(!result.err.includes(secret));
  }
  assert.equal(requests.length, 0);
  assert(!existsSync(join(cwd, '.cn-frontier', 'assist-spend.json')));
});

test('CLI live assist sends one local efficiency request and persists the cumulative call cap', async t => {
  const { run, requests, cwd } = await loopback(t, [{ total: { expr: 'round(1.005,2)' } }]);
  const args = ['--mode', 'live', '--strategy', 'balanced', '--goal', 'efficiency', '--model', 'qwen-test',
    '--max-calls', '1', '--max-budget', '1', '--max-output', '256'];
  const live = await run(...args);
  assert.equal(live.code, 0, live.err);
  const result = JSON.parse(live.out);
  assert.deepEqual([result.mode, result.policy, result.resolution, result.calls], ['live', 'balanced', 'single', 1]);
  assert.deepEqual([result.author, result.reviewer, result.reviewMode], ['qwen-test', null, null]);
  assert.deepEqual(result.answer, { total: 1.01 });
  assert.equal(result.attempts[0].strategy, 'compute');
  assert.equal(requests[0].model, result.author);
  assert.equal(requests[0].max_tokens, 256);
  assert.deepEqual(JSON.parse(live.err).budget, {
    currency: 'CNY', calls: 1, limit: 1, heldOrCharged: 120 / 1e6, unsettled: 0,
  });
  const path = join(cwd, '.cn-frontier', 'assist-spend.json');
  const before = readFileSync(path, 'utf8');
  assert.equal(JSON.parse(before).book.calls[0].phase, 'assist');
  assert(!before.includes(ledger.question));
  const again = await run(...args);
  assert.equal(again.code, 2);
  assert.match(again.err, /budget exhausted/);
  assert.equal(requests.length, 1);
  assert.equal(readFileSync(path, 'utf8'), before);
});

test('a natural brief is carried unchanged through planning, computation and independent review', async t => {
  const contract={domain:'ledger',level:'moderate',fields:{total:'integer'}};
  const {session,limits,requests}=await loopback(t,[contract,{body:'return {total:48*12}'},{body:'return {total:12*48}'}]);
  const text='订了48册书，单价12元，计算总价。';
  const {result}=await withBudget(limits,()=>assistBrief(session(),text));
  assert.deepEqual(requests.map(r=>r.messages[1].content).map((v,i)=>i?JSON.parse(v).question:v),[text,text,text]);
  assert.equal(result.resolution,'agreement');
  assert.ok('answer' in result);
  assert.deepEqual(result.answer,{total:576});
  assert.deepEqual(result.contract,contract);
  assert.throws(()=>prepareBrief(quotedCredential));
});

test('a planner may ask for a missing condition but cannot replace the brief or fabricate input rows',async t=>{
  const {session,limits,requests}=await loopback(t,[{clarification:'每人几份？'},
    {question:'changed',domain:'ledger',level:'routine',fields:{x:'integer'}}]);
  await withBudget(limits,async()=>{
    const answer=await assistBrief(session(),'帮我下单。');
    assert.equal(answer.resolution,'needs_input');
    assert.equal(requests.length,1);
    await assert.rejects(assistBrief(session(),'合计'),/schema_error/);
    assert.equal(requests.length,2);
  });
});
