import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { workbuddy } from '../packages/adapters/src/workbuddy.js';
import { profileFor, type Config } from '../packages/core/src/profiles.js';
import { minimumEnv } from '../packages/core/src/security.js';

const options = { task: 'code', risk: 'high' };
const config: Config = {
  dataLevel: 'public',
  models: [
    { id: 'deepseek-flash', family: 'deepseek', baseUrl: 'https://endpoint.invalid/v1', apiKeyEnv: 'GATE_API_KEY' },
    { id: 'qwen3:8b', family: 'qwen', baseUrl: 'http://127.0.0.1:11434/v1', local: true },
  ],
};

function workspace(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'cn-frontier-workbuddy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, dir: join(root, 'drafts'), modelsPath: join(root, 'models.json') };
}

test('WorkBuddy export creates two connector examples and a credential-free model patch only', t => {
  const { dir, modelsPath } = workspace(t);
  const result = workbuddy(config, dir, options);
  assert.equal(result.dryRun, true);
  assert.equal(result.comparedExisting, false);
  assert.equal(result.applied, false);
  assert(!existsSync(modelsPath));
  for (const scope of ['project','user']) {
    const connector = JSON.parse(readFileSync(join(dir, 'connector.' + scope + '.json'), 'utf8'));
    const server = connector.mcpServers['cn-frontier-' + scope];
    assert.equal(server.type, 'stdio');
    assert.equal(server.env.CN_FRONTIER_REVIEW_MODE, 'fixture');
    assert.equal(server.cwd, process.cwd());
    assert.equal(server.cwd, server.env.CN_FRONTIER_TRUSTED_ROOT);
    assert.equal(server.args[1], 'mcp');
  }
  const raw = readFileSync(join(dir, 'models.json.patch'), 'utf8');
  assert.doesNotMatch(raw, /apiKey|GATE_API_KEY/i);
  const patch = JSON.parse(raw);
  assert.equal(patch.models[0].url, 'https://endpoint.invalid/v1/chat/completions');
  const profile = profileFor(config.models[0]);
  assert.equal(patch.models[0].supportsImages, profile.supportsImageInput);
  assert.equal(patch.models[0].supportsToolCall, profile.supportsToolCalling);
  assert.equal(patch.models[0].supportsReasoning, profile.supportsReasoning);
  assert.equal(patch.metadata[0].maxInputTokens, null);
  assert.throws(() => workbuddy(config, dir, { ...options, apply: true }), /models-path/);
});

test('WorkBuddy distinguishes V4.1 Flash image support from V4 Pro text-only capabilities',t=>{
  const {dir}=workspace(t);
  const models=['deepseek-v4.1-flash','deepseek-v4-pro'].map(id=>({
    id,baseUrl:'https://api.deepseek.com',family:'deepseek',apiKeyEnv:'DEEPSEEK_API_KEY'
  }));
  workbuddy({dataLevel:'public',models},dir,options);
  const patch=JSON.parse(readFileSync(join(dir,'models.json.patch'),'utf8'));
  assert.equal(patch.models[0].id,'deepseek-flash');
  assert.equal(patch.models[0].supportsImages,true);
  assert.equal(patch.models[1].supportsImages,false);
});

test('WorkBuddy dry run emits an additive diff. Explicit apply backs up byte-exact input and is idempotent', t => {
  const { dir, modelsPath } = workspace(t);
  const marker = 'synthetic-' + 'q'.repeat(18);
  const original = '\uFEFF{\r\n"unknown":[1234567890123456789012345],"availableModels":["old"],' +
    '"models":[{"id":"deepseek-flash","name":"custom","apiKey":"' + marker +
    '","url":"https://endpoint.invalid/v1/chat/completions","supportsToolCall":false}]\r\n}';
  writeFileSync(modelsPath, original);
  const preview = workbuddy(config, dir, { ...options, modelsPath });
  assert(preview.diff.length >= 1);
  assert(!JSON.stringify(preview).includes(marker));
  assert.equal(readFileSync(modelsPath, 'utf8'), original);
  const applied = workbuddy(config, dir, { ...options, modelsPath, apply: true });
  assert.equal(applied.applied, true);
  assert(applied.backup);
  assert.equal(readFileSync(applied.backup, 'utf8'), original);
  const actual = readFileSync(modelsPath, 'utf8');
  assert(actual.includes('"unknown":[1234567890123456789012345]'));
  const merged = JSON.parse(actual.replace(/^\uFEFF/, ''));
  assert.equal(merged.models[0].apiKey, marker);
  assert.equal(merged.models[0].name, 'custom');
  assert.equal(merged.models[0].supportsToolCall, false);
  assert.equal(typeof merged.models[0].supportsImages, 'boolean');
  assert.deepEqual(merged.availableModels, ['old']);
  assert.equal(merged.models[1].id, 'qwen3:8b');
  assert.equal(merged.models[1].apiKey, undefined);
  assert(!JSON.stringify(applied).includes(marker));
  assert(!readFileSync(join(dir, 'models.json.patch'), 'utf8').includes(marker));
  const again = workbuddy(config, dir, { ...options, modelsPath, apply: true });
  assert.deepEqual(again.diff, []);
  assert.equal(again.applied, false);
  assert.equal(readFileSync(modelsPath, 'utf8'), actual);
});

test('WorkBuddy refuses ambiguous versions, unknown schemas, duplicate keys, links and credential rebinding', t => {
  const { root, dir, modelsPath } = workspace(t);
  const tryApply = () => workbuddy(config, dir, { ...options, modelsPath, apply: true });
  for (const original of [
    '{"version":88,"models":[]}', '{"models":{}}', '{"models":[],"models":[]}',
    '{"models":[{"id":"a"},{"id":"A"}]}', '{"models":[{"id":"a","id":"b"}]}', '{"broken":"field",',
  ]) {
    writeFileSync(modelsPath, original);
    assert.throws(tryApply, /Unsupported models.json structure/);
    assert.equal(readFileSync(modelsPath, 'utf8'), original);
  }
  const old = { id: 'deepseek-flash', apiKey: 'x'.repeat(12) };
  writeFileSync(modelsPath, JSON.stringify({ models: [old] }));
  const result = tryApply();
  assert.equal(result.conflicts, 1);
  assert.deepEqual(JSON.parse(readFileSync(modelsPath, 'utf8')).models[0], old);
  linkSync(modelsPath, join(root, 'second-name'));
  assert.throws(tryApply, /non-linked/);
  const alias = join(root, 'linked');
  symlinkSync(dir, alias, 'junction');
  assert.throws(() => workbuddy(config, join(alias, 'sub'), options), /Unsafe/);
});

test('WorkBuddy confidential exports exclude remote endpoints and refuse conflicting draft edits', t => {
  const { dir } = workspace(t);
  const strict: Config = { ...config, dataLevel: 'confidential' };
  const preview = workbuddy(strict, dir, options);
  assert(!JSON.stringify(preview).includes('endpoint.invalid'));
  assert(!readFileSync(join(dir, 'models.json.patch'), 'utf8').includes('endpoint.invalid'));
  const rules = join(dir, 'RULES.md');
  writeFileSync(rules, 'existing');
  assert.throws(() => workbuddy(strict, dir, options), /Keep existing drafts/);
  assert.equal(readFileSync(rules, 'utf8'), 'existing');
});

test('WorkBuddy connector command reaches CLI MCP, lists tools and prompts, and rejects a different workspace', t => {
  const { dir, root } = workspace(t);
  const prior = process.cwd();
  process.chdir(root);
  try {
    writeFileSync(join(root, '.cn-frontier.json'), JSON.stringify(config));
    workbuddy(config, dir, { ...options, task: 'audit_strict' });
  } finally { process.chdir(prior); }
  assert.match(readFileSync(join(dir, 'RULES.md'), 'utf8'), /frontier_calculate/);
  const { mcpServers } = JSON.parse(readFileSync(join(dir, 'connector.project.json'), 'utf8'));
  const server = mcpServers['cn-frontier-project'];
  const input = [
    { jsonrpc: '2.0', id: 0, method: 'initialize', params: {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'connector-test', version: '1' },
    } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { jsonrpc: '2.0', id: 2, method: 'prompts/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: {
      name: 'frontier_route_task', arguments: { goal: 'efficiency', risk: 'low', task: 'extract' },
    } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n';
  const launch = (cwd: string) => spawnSync(server.command as string, server.args as string[], {
    cwd, input, env: { ...minimumEnv(), ...server.env }, encoding: 'utf8', timeout: 20_000, windowsHide: true,
  });
  const connected = launch(server.cwd);
  assert.equal(connected.status, 0, connected.stderr);
  const frames = connected.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(frames[1].result.tools.length, 10);
  assert.equal(frames[2].result.prompts.length, 5);
  assert.equal(frames[3].result.structuredContent.reviewRequired, false);
  const denied = launch(dir);
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /outside the selected workspace/);
});
