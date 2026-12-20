#!/usr/bin/env node
// Real DSH launcher, bundle loader, Cordis, model transport, tool calls and
// Git checks. Both model turns are generated locally. No account is required.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = join(root, 'packages/adapters/dsh-plugin');
const windows = process.platform === 'win32';
const home = mkdtempSync(join(tmpdir(), 'cn-frontier-dsh-'));
const cwd = join(home, 'repo');
const session = join(home, 'dsh');
const env = {};
for (const key of ['PATH', 'SystemRoot', 'ComSpec', 'PATHEXT', 'WINDIR', 'LANG']) {
  if (process.env[key]) env[key] = process.env[key];
}
Object.assign(env, {
  HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local'),
  TEMP: home, TMP: home, TMPDIR: home, XDG_CONFIG_HOME: join(home, 'config'),
  XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'),
  DSH_HOME: session, DSH_TELEMETRY_DISABLED: '1', CN_FRONTIER_TRUSTED_ROOT: cwd,
  // Exercise the real review transport exclusively against the ephemeral
  // confidential, loopback-only configuration created below.
  CN_FRONTIER_REVIEW_MODE: 'live', CN_FRONTIER_AUTHOR_ID: 'deepseek-flash', CI: 'true', NO_COLOR: '1',
  COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0', COREPACK_DEFAULT_TO_LATEST: '0',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0',
  NPM_CONFIG_OFFLINE: 'true', NPM_CONFIG_IGNORE_SCRIPTS: 'true',
  NPM_CONFIG_CACHE: join(home, 'cache'), NPM_CONFIG_UPDATE_NOTIFIER: 'false',
  NO_PROXY: 'localhost,127.0.0.1', HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1',
});
// Use already-cached pnpm on Corepack installations. No registry bootstrap.
const corepack = process.env.COREPACK_HOME ?? (windows
  ? join(process.env.LOCALAPPDATA ?? '', 'node', 'corepack')
  : join(process.env.XDG_CACHE_HOME ?? join(process.env.HOME ?? '', '.cache'), 'node/corepack'));
if (existsSync(corepack)) env.COREPACK_HOME = corepack;

async function run(program, args) {
  const script = windows && program === 'dsh';
  let argv = args;
  let childEnv = env;
  if (script) {
    // Only fixed literals cross cmd.exe. Pass the repository path as one
    // quoted environment expansion even with spaces or parentheses.
    const safeArgs = args.map(arg => {
      if (arg === bundle) return '"%CN_FRONTIER_BUNDLE%"';
      assert.match(arg, /^[a-zA-Z0-9_.-]+$/);
      return arg;
    });
    childEnv = { ...env, CN_FRONTIER_BUNDLE: bundle };
    argv = ['/d', '/v:off', '/s', '/c', 'dsh ' + safeArgs.join(' ')];
  }
  const child = spawn(script ? env.ComSpec ?? 'cmd.exe' : program, argv, {
    cwd, env: childEnv, windowsHide: true, windowsVerbatimArguments: script,
    stdio: ['ignore', 'pipe', 'pipe'], detached: !windows,
  });
  let out = '', err = '';
  child.stdout.setEncoding('utf8').on('data', data => { out = (out + data).slice(-1_000_000); });
  child.stderr.setEncoding('utf8').on('data', data => { err = (err + data).slice(-30_000); });
  const timer = setTimeout(() => {
    if (!child.pid || child.exitCode !== null) return;
    if (windows) spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true, stdio: 'ignore', env,
    }).on('error', () => child.kill());
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); } }
  }, 60_000);
  try {
    const [code] = await once(child, 'close');
    const label = program + ' ' + args.map(arg => arg === bundle ? '<local-bundle>' : arg).join(' ');
    console.log(label + ' exit=' + code);
    if (code !== 0) {
      const diagnostic = (err + '\n' + out).replaceAll(env.DEEPSEEK_API_KEY, '[REDACTED]');
      throw new Error(label + ' failed\n' + diagnostic.slice(-2000));
    }
    return out;
  } finally { clearTimeout(timer); }
}

function message(res, body, call, seq) {
  const event = (type, payload) => {
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...payload }) + '\n\n');
  };
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  event('message_start', { message: {
    type: 'message', id: 'fixture_' + seq, role: 'assistant', model: body.model, content: [],
    usage: { input_tokens: 1, output_tokens: 0 }, stop_reason: null, stop_sequence: null,
  } });
  const block = call ? { type: 'tool_use', id: 'call_' + seq, name: call.name, input: {} }
    : { type: 'text', text: '' };
  event('content_block_start', { index: 0, content_block: block });
  const delta = call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.args) }
    : { type: 'text_delta', text: 'CN_FRONTIER_SMOKE_COMPLETE' };
  event('content_block_delta', { index: 0, delta });
  event('content_block_stop', { index: 0 });
  event('message_delta', {
    delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 },
  });
  event('message_stop', {});
  res.end();
}

const checks = [
  { name: 'frontier_compile_profile', args: { task: 'code' } },
  { name: 'frontier_review_gate', args: { requirement: 'Return the sum of two integers.', policy: 'cross_family' } },
];
let turns = [];
let reviews = [];
const server = createServer(async (req, res) => {
  try {
    const path = req.url?.split('?')[0];
    if (req.method !== 'POST' || !['/v1/messages','/v1/chat/completions'].includes(path) || turns.length > 3) {
      res.writeHead(400).end();
      return;
    }
    let data = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 4_000_000) throw new Error('oversized');
    }
    const body = JSON.parse(data);
    if (path === '/v1/chat/completions') {
      reviews.push(body);
      const content = JSON.stringify({
        verdict: 'pass', blockingIssues: [], evidenceRefs: ['diff', 'hashes', 'tests', 'exitCode'], confidence: 1,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, choices: [{ message: { role: 'assistant', content } }] }));
      return;
    }
    // The host may schedule an independent session-title generation request.
    if (!body.tools?.length) {
      message(res, body, undefined, 0);
      return;
    }
    turns.push(body);
    message(res, body, checks[turns.length - 1], turns.length);
  } catch { res.writeHead(400).end(); }
});

const test = `import test from 'node:test';
import assert from 'node:assert/strict';
import { add } from './add.mjs';
test('adds signed integers', () => assert.equal(add(-2, 5), 3));
`;
const save = (file, text) => writeFileSync(join(cwd, file), text);
async function exercise(label, source, spec, expected, reason) {
  save('add.mjs', source);
  save('add.test.mjs', spec);
  turns = [];
  reviews = [];
  const log = await run('dsh', ['headless', '--json', 'cn-frontier-' + label]);
  assert.equal(turns.length, 3, 'Expected compile, review, completion');
  const first = turns[0];
  const exposed = new Set(first.tools.map(tool => tool.name));
  for (const call of checks) assert(exposed.has(call.name), 'Missing host tool ' + call.name);
  assert(JSON.stringify(first.system).includes('[cn-frontier]'), 'Missing systemPrompt hook');
  const results = turns.slice(1).map((turn, i) => turn.messages.flatMap(row => Array.isArray(row.content) ? row.content : [])
    .find(block => block.type === 'tool_result' && block.tool_use_id === 'call_' + (i + 1)));
  assert(results.every(Boolean), 'Missing or mismatched host tool result');
  const output = results.map(block => {
    assert(!block.is_error, 'Host rejected the tool call');
    const data = typeof block.content === 'string' ? block.content : block.content.map(c => c.text).join('');
    return JSON.parse(data);
  });
  assert(output[0].prompt.length > 0, 'Missing compiled profile');
  assert.equal(output[1].status, expected);
  assert.equal(output[1].reason, reason);
  assert.equal(output[1].authorSource, 'declared');
  assert.equal(output[1].reviewMode, 'cross_family');
  assert.equal(reviews.length, label === 'pass' ? 1 : 0, 'Checks must precede blind review');
  if (reviews.length) {
    assert.equal(reviews[0].model, 'qwen3:8b');
    assert.deepEqual(reviews[0].messages.map(m => m.role), ['system', 'user']);
    const packet = JSON.parse(reviews[0].messages[1].content);
    assert.deepEqual(Object.keys(packet).sort(), ['diff', 'evidence', 'requirement']);
    assert.match(packet.diff, /add\.mjs/);
    assert.equal(packet.requirement, checks[1].args.requirement);
    assert.equal(packet.evidence.tests, 1);
    assert.equal(packet.evidence.exitCode, 0);
  }
  assert.match(log, /CN_FRONTIER_SMOKE_COMPLETE/);
  const trace = readFileSync(join(cwd, '.cn-frontier/review.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  assert.equal(trace.at(-1).result.status, expected);
  const { tests, failed, skipped, exitCode } = trace.at(-1).result.evidence;
  console.log(JSON.stringify({ label, expected, reason, tests, failed, skipped, exitCode, mockReviews: reviews.length }));
}

try {
  assert(existsSync(join(root, 'dist/packages/adapters/src/dsh.js')), 'Build cn-frontier first');
  mkdirSync(cwd);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = 'http://127.0.0.1:' + server.address().port;
  env.DEEPSEEK_BASE_URL = endpoint;
  env.DEEPSEEK_API_KEY = 'sk-' + randomUUID().replaceAll('-', '');
  const version = (await run('dsh', ['--version'])).trim();
  console.log('DSH ' + version + ' · DEMO / FIXTURE — NOT LIVE BENCHMARK');
  await run('dsh', ['plugin', '--profile', 'headless', 'add', bundle, '--offline', '--ignore-scripts']);
  const config = await run('dsh', ['headless', '--dump-config']);
  assert.match(config, /dsh-cn-frontier/);
  const profile = JSON.parse(readFileSync(join(session, 'profiles/headless/package.json'), 'utf8'));
  assert(profile.dsh.profile.bundles.includes('dsh-cn-frontier'));
  save('.cn-frontier.json', JSON.stringify({
    dataLevel: 'confidential', models: [
      { id: 'deepseek-flash', family: 'deepseek', local: true, baseUrl: endpoint + '/v1' },
      { id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: endpoint + '/v1' },
    ],
  }));
  save('add.test.mjs', test);
  save('add.mjs', 'export const add = (a, b) => a - b;\n');
  await run('git', ['init', '--quiet']);
  await run('git', ['-c', 'core.autocrlf=false', 'add', 'add.mjs', 'add.test.mjs']);
  await run('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'baseline']);
  const correct = 'export const add = (a, b) => a + b;\n';
  await exercise('pass', correct, test, 'PASSED', 'review_approved');
  await exercise('tamper', correct, test.replace('assert.equal(add(-2, 5), 3)', 'assert.ok(true)'), 'REJECTED', 'test_hash_mismatch');
  await exercise('fail', 'export const add = (a, b) => b - a;\n', test, 'REJECTED', 'tests_failed');
  console.log('REAL_HOST_SMOKE_PASSED · loopback model and mock reviewer only');
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(home, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 });
}
