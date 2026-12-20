import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, minimumEnv } from '../packages/core/src/security.js';
import { notice } from '../packages/gapbench/src/trace.js';

const entry = fileURLToPath(new URL('../packages/adapters/src/mcp.js', import.meta.url));
const rpc = (method: string, id?: string | number, params?: object) => ({ jsonrpc: '2.0', id, method, params });
const init = (protocolVersion: string) => rpc('initialize', 'start', {
  protocolVersion, clientInfo: { name: 'cn-frontier-probe', version: '1.0' }, capabilities: {},
});
const ready = rpc('notifications/initialized');
const call = (id: number, name: string, args: object = {}) => rpc('tools/call', id, { name, arguments: args });

function send(cwd: string, ...frames: (string | object)[]) {
  return sendWithEnv(cwd,minimumEnv(),...frames);
}

function sendWithEnv(cwd: string, env: NodeJS.ProcessEnv, ...frames: (string | object)[]) {
  const input = frames.map(frame => typeof frame === 'string' ? frame : JSON.stringify(frame)).join('\r\n') + '\r\n';
  const child = spawnSync(process.execPath, [entry], {
    cwd, env, input, encoding: 'utf8', windowsHide: true, timeout: 12_000,
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
  return child.stdout.trim().split('\n').map(line => JSON.parse(line));
}

test('isolated host MCP exposes only the calculator and rejects direct calls to hidden tools and prompts', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cnf-calc-only-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  const env = {...minimumEnv(),CN_FRONTIER_TRUSTED_ROOT:cwd,CN_FRONTIER_MCP_CALCULATOR_ONLY:'1'};
  const frames = sendWithEnv(cwd,env,init('2025-11-25'),ready,
    rpc('tools/list',0), rpc('prompts/list',1), rpc('prompts/get',2,{name:'daily_work'}),
    call(3,'frontier_list_profiles'),call(4,'frontier_route_task'),call(5,'frontier_compile_profile'),
    call(6,'frontier_run_bench_summary'),call(7,'frontier_review_gate',{requirement:'private-marker'}),
    call(8,'frontier_prepare_work',{item:'{}'}),
    call(9,'frontier_calculate',{expression:'2+2',command:'private-marker'}),
    call(10,'frontier_calculate',{expression:'round(2.675,2)+days(2024,2,28,2024,3,1)'}),
    rpc('ping',11));
  assert.deepEqual(frames.map(f=>f.id),['start',0,1,2,3,4,5,6,7,8,9,10,11]);
  assert.deepEqual(frames[0].result.capabilities,{tools:{listChanged:false}});
  assert.deepEqual(frames[1].result.tools.map((tool:{name:string})=>tool.name),['frontier_calculate']);
  assert.deepEqual(frames.slice(2,4).map(f=>f.error.code),[-32601,-32601]);
  for (const frame of frames.slice(4,11)) assert.equal(frame.error.code,-32602);
  assert.deepEqual(frames[11].result.structuredContent,{value:4.68});
  assert.deepEqual(JSON.parse(frames[11].result.content[0].text),{value:4.68});
  assert.deepEqual(frames[12].result,{});
  assert.doesNotMatch(JSON.stringify(frames),/private-marker/);
  assert.deepEqual(readdirSync(cwd),[]);
});

test('MCP stdio negotiates, advertises all ten tools, serves offline calls and confines paths', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-rpc-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const endpoint = { baseUrl: 'https://gateway.invalid/v1', apiKeyEnv: 'GATE_API_KEY' };
  writeFileSync(join(cwd, '.cn-frontier.json'), JSON.stringify({ dataLevel: 'public', models: [
    { ...endpoint, family: 'deepseek', id: 'deepseek-flash' },
    { ...endpoint, family: 'qwen', id: 'qwen3' },
  ] }));
  const fixture = join(cwd, '.cn-frontier', 'fixture');
  mkdirSync(fixture, { recursive: true });
  const snapshot = {
    v: 1, watermark: notice, mode: 'fixture', plans: ['alpha'],
    results: [{ id: 'alpha', arm: 'orchestrated-kit', status: 'PASSED', task: 'alpha', extra: 'private-field' }],
  };
  writeFileSync(join(fixture, 'snapshot.json'), JSON.stringify({ ...snapshot, checksum: digest(snapshot) }));
  const messages = send(cwd,
    init('2025-11-25'), ready, rpc('tools/list', 0), call(1, 'frontier_list_profiles'),
    call(2, 'frontier_route_task', { task: 'code', risk: 'high' }),
    call(3, 'frontier_compile_profile', { client: 'cline', task: 'cn_prose' }),
    call(4, 'frontier_run_bench_summary'), call(5, 'frontier_review_gate', { requirement: '原始需求' }),
    call(6, 'frontier_review_gate', { requirement: 'x', command: ['node'] }),
    call(7, 'frontier_run_bench_summary', { mode: '../elsewhere' }),
    call(8, 'frontier_review_gate', { requirement: 'x', cwd: '..' }),
    call(9, 'frontier_review_gate', { requirement: 'x', mode: 'live' }),
    call(10, 'frontier_run_bench_summary', { mode: 'live' }),
    rpc('ping', 'end'),
  );
  assert.deepEqual(messages.map(m => m.id), ['start',0,1,2,3,4,5,6,7,8,9,10,'end']);
  const [started, listed, catalog, plan, compiled, summary, gate, ...tail] = messages;
  assert.equal(started.result.protocolVersion, '2025-11-25');
  assert.equal(started.result.serverInfo.name, 'cn-frontier');
  assert.equal(started.result.serverInfo.version, '0.4.0');
  assert.deepEqual(listed.result.tools.map((item: {name:string}) => item.name).sort(), [
    'frontier_calculate', 'frontier_compile_profile', 'frontier_delivery_stamp', 'frontier_evidence_check', 'frontier_list_profiles',
    'frontier_mode', 'frontier_prepare_work', 'frontier_review_answer', 'frontier_review_gate',
    'frontier_route_task', 'frontier_run_bench_summary',
  ]);
  assert(catalog.result.structuredContent.profiles.length >= 8);
  assert.equal(plan.result.structuredContent.reviewMode, 'cross_family');
  assert.match(compiled.result.structuredContent.prompt, /工作区/);
  assert.deepEqual(JSON.parse(compiled.result.content[0].text), compiled.result.structuredContent);
  assert.match(summary.result.structuredContent.watermark, /NOT LIVE BENCHMARK/);
  assert.equal(summary.result.structuredContent.arms['orchestrated-kit'].PASSED, 1);
  assert.equal(gate.result.structuredContent.status, 'BLOCKED'); // No Git repository.
  for (const reply of tail.slice(0, 4)) assert.equal(reply.error.code, -32602);
  assert.equal(tail[4].result.isError, true);
  assert.deepEqual(tail[5].result, {});
  assert.doesNotMatch(JSON.stringify(messages), /private-field|GATE_API_KEY|gateway\.invalid/);
  writeFileSync(join(fixture, 'snapshot.json'), JSON.stringify({ ...snapshot, checksum: 'invalid' }));
  const [, tampered] = send(cwd, init('2025-11-25'), ready, call(1, 'frontier_run_bench_summary'));
  assert.equal(tampered.result.isError, true);
});

test('MCP framing recovers from bad requests, ignores notifications and negotiates older versions', () => {
  const replies = send(tmpdir(), '{', 'x'.repeat(270_000), rpc('tools/list', 1),
    init('2025-06-18'), ready, rpc('unknown'), rpc('unknown', 2),
    call(3, 'missing_tool'), call(4, 'frontier_review_gate', { requirement: '   ' }),
    rpc('ping', 5));
  assert.equal(replies.length, 8);
  assert.deepEqual(replies.slice(0,3).map(m => m.error.code), [-32700, -32600, -32002]);
  assert.equal(replies[3].result.protocolVersion, '2025-06-18');
  assert.deepEqual(replies.slice(4,7).map(m => m.error.code), [-32601, -32602, -32602]);
  assert.equal(replies[7].id, 5);
});

test('MCP prompts/list and prompts/get compile five user templates without running the tools', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-prompts-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const names = ['compile_strict_audit', 'compile_cn_prose', 'blind_review_checklist', 'task_triage', 'daily_work'];
  const secret = 'sk-' + 'x'.repeat(24);
  const [initReply, listing, ...results] = send(cwd,
    init('2099-01-01'), ready, rpc('prompts/list', 1),
    ...names.map((name, i) => rpc('prompts/get', i + 2, { name, arguments: { requirement: '校验附录 ' + secret } })),
    rpc('prompts/get', 7, { name: 'bogus' }),
    rpc('prompts/get', 8, { name: 'task_triage', arguments: { command: 'forge' } }),
    rpc('prompts/get', 9, { name: 'daily_work', arguments: { requirement: 'x'.repeat(8001) } }),
    rpc('prompts/get', 10, { name: 'daily_work', arguments: { mode: 'live' } }),
  );
  assert.equal(initReply.result.protocolVersion, '2025-11-25');
  assert.deepEqual(initReply.result.capabilities.prompts, { listChanged: false });
  assert.deepEqual(listing.result.prompts.map((p: {name:string}) => p.name), names);
  for (const [i, match] of [/计量单位/, /中文长文/, /EvidenceBundle/, /frontier_route_task/, /frontier_prepare_work/].entries()) {
    const [{ role, content }] = results[i].result.messages;
    assert.equal(role, 'user');
    assert.equal(content.type, 'text');
    assert.match(content.text, match);
    assert.match(content.text, /校验附录/);
    assert(!content.text.includes(secret));
  }
  const daily = results[4].result.messages[0].content.text;
  for (const expected of [/frontier_calculate/, /独立复核/, /禁止联网、付费调用、运行代码/, /仅作数据/]) {
    assert.match(daily, expected);
  }
  assert.deepEqual(results.slice(5).map(r => r.error.code), [-32602, -32602, -32602, -32602]);
  assert.deepEqual(readdirSync(cwd), []);
});

test('MCP daily work returns a protocol and exact arithmetic offline, without loading workspace configuration', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-work-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, '.cn-frontier.json'), 'invalid on purpose');
  const task = { id: 'sale', domain: 'ledger', level: 'routine', question: '三件，每件 12.5 元。合计多少元？', fields: { total: 'number' } };
  const rows = [{ amount: 12.5 }, { amount: 25 }];
  const [, amount, rounded, compute, program] = send(cwd, init('2025-11-25'), ready,
    call(1, 'frontier_calculate', { expression: '0.1+0.2' }),
    call(2, 'frontier_calculate', { expression: 'round(-1.005,2)' }),
    call(3, 'frontier_prepare_work', { item: JSON.stringify(task) }),
    call(4, 'frontier_prepare_work', { item: JSON.stringify({ ...task, rows, domain: 'tables' }) }));
  for (const reply of [amount, rounded, compute, program]) {
    assert.deepEqual(JSON.parse(reply.result.content[0].text), reply.result.structuredContent);
    assert.equal(reply.result.isError, undefined);
  }
  assert.deepEqual(amount.result.structuredContent, { value: 0.3 });
  assert.deepEqual(rounded.result.structuredContent, { value: -1.01 });
  const protocol = compute.result.structuredContent;
  assert.equal(protocol.mode, 'offline');
  assert.equal(protocol.strategy, 'compute');
  assert.equal(protocol.reviewPlanned, true);
  assert.match(protocol.system, /round/);
  assert.deepEqual(protocol.input, { id: task.id, question: task.question, fields: task.fields });
  assert.equal(program.result.structuredContent.mode, 'offline');
  assert.equal(program.result.structuredContent.strategy, 'program');
  assert.deepEqual(program.result.structuredContent.input.rows, rows);
  assert.deepEqual(readdirSync(cwd), ['.cn-frontier.json']);
});

test('MCP can price elapsed days and rejects yearless leap-day ambiguity', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-dates-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const [, fee, ambiguous] = send(cwd, init('2025-11-25'), ready,
    call(1, 'frontier_calculate', { expression: 'max(days(4,26,5,12)-3,0)*1.35' }),
    call(2, 'frontier_calculate', { expression: 'days(2,28,3,1)' }));
  assert.deepEqual(fee.result.structuredContent,{value:17.55});
  assert.equal(ambiguous.result.isError,true);
});

test('MCP daily tools reject non-strict JSON, secret values and execution options without echoing input', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-deny-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const secret = 'sk-' + 'q'.repeat(21);
  const task = { id: 'refund', domain: 'ledger', level: 'routine', question: 'private-marker', fields: { n: 'number' } };
  const valid = JSON.stringify(task);
  const invalidArguments = [
    call(1, 'frontier_calculate', {}), call(2, 'frontier_calculate', { expression: '1'.repeat(2049) }),
    call(3, 'frontier_calculate', { expression: '1', code: 'private-marker' }),
    call(4, 'frontier_prepare_work', { item: task }), call(5, 'frontier_prepare_work', { item: ' '.repeat(23501) + valid }),
    call(6, 'frontier_prepare_work', { item: valid, mode: 'live' }),
  ];
  const invalidItems = [
    valid.slice(0, -1), '```json\n' + valid + '\n```', valid + 'private-marker', '[]',
    valid.replace('"n":', '"\\u006e":"string","n":'),
    JSON.stringify({ ...task, fields: { n: 'unknown' } }),
    JSON.stringify({ ...task, rows: [{ n: 9007199254740992 }] }),
    JSON.stringify({ ...task, body: 'private-marker' }),
    JSON.stringify({ ...task, question: '列'.repeat(7999) }),
    JSON.stringify({ ...task, rows: [{ name: secret }] }).replace('sk-', '\\u0073k-'),
    JSON.stringify({ ...task, question: 'password="' + 'private-marker' + '"' }),
  ];
  const [, ...replies] = send(cwd, init('2025-11-25'), ready, ...invalidArguments,
    ...invalidItems.map((item, i) => call(7 + i, 'frontier_prepare_work', { item })),
    call(30, 'frontier_calculate', { expression: '1/0' }),
    call(31, 'frontier_calculate', { expression: 'private-marker' }),
    call(32, 'frontier_calculate', { expression: secret }), rpc('ping', 33));
  assert.equal(replies.length, invalidArguments.length + invalidItems.length + 4);
  for (const reply of replies.slice(0, invalidArguments.length)) assert.equal(reply.error.code, -32602);
  for (const reply of replies.slice(invalidArguments.length, -1)) {
    assert.equal(reply.result.isError, true);
    assert.equal(reply.result.structuredContent, undefined);
  }
  assert.deepEqual(replies.at(-1).result, {});
  assert(!JSON.stringify(replies).includes(secret));
  assert.doesNotMatch(JSON.stringify(replies), /private-marker|refund|SyntaxError|\.ts:|\.js:/);
  assert.deepEqual(readdirSync(cwd), []);
});
