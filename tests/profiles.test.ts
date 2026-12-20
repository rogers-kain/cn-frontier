import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  compactContext, compile, doctor, inferFamily, initConfig, listProfiles, liveConfig, loadConfig,
  normalizeFamily, repairJson, route, stripThinking, validateConfig, validateProfile, validateProfiles,
  profileFor, withProfiles, withPresets,
  type Config, type Model
} from '../packages/core/src/profiles.js';

// The Node test runner isolates this file in its own process. Do not consult any developer keys.
process.env = { TEMP: tmpdir(), TMP: tmpdir(), TMPDIR: tmpdir(), NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT };

function temp(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'cnf-profile-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
function set(t: TestContext, name: string, value?: string) {
  const original = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  });
}
async function http(t: TestContext, handle: RequestListener) {
  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return `http://127.0.0.1:${addr.port}`;
}
function entry(id: string, family: string): Model {
  return { id, family, baseUrl: 'https://example.com/v1', apiKeyEnv: 'CNF_MOCK_API_KEY' };
}
const deepseek = entry('Pro/deepseek-ai/DeepSeek-V4-Flash', 'DeepSeek-AI');
const qwen = entry('Qwen/Qwen3.5-32B', 'Qwen');
const glm = entry('ZHIPU/GLM-5.4', 'chatglm');
function config(...models: Model[]): Config {
  return { models, dataLevel: 'public' };
}

test('profiles are strict, have explicit unknown rates, and return isolated snapshots', () => {
  const rows = validateProfiles();
  assert.equal(rows.length, 8);
  assert.ok(rows.every(p => !p.verified && p.pricing.miss === null));
  assert.throws(() => validateProfile({ ...rows[0], foo: 12 }));
  assert.throws(() => validateProfile({ ...rows[0], repair: { ...rows[0].repair, maxRetries: 10 } }));
  assert.throws(() => validateProfile({ ...rows[0], pricing: { ...rows[0].pricing, miss: 0 } }));
  assert.throws(() => validateProfile({ ...rows[0], snapshotAt: '2027-02-29' }));
  const first = listProfiles()[0];
  first.family = 'test';
  assert.notEqual(listProfiles()[0].family, 'test');
});

test('mapping inspects the slug, filters non-chat models and declines ambiguous derivatives', () => {
  for (const [id, family] of [
    ['Pro/deepseek-ai/DeepSeek-R1', 'deepseek'], ['Qwen/Qwen2.5-Coder-32B-Instruct', 'qwen'],
    ['moonshot-v1-32k', 'kimi'], ['kimi/kimi-k3.1-pro', 'kimi'], ['ZHIPU/GLM-5.4', 'glm'],
    ['MiniMax/MiniMax-M4', 'minimax'], ['doubao-seed-1-6', 'seed'], ['hunyuan-T1', 'hunyuan']
  ]) assert.equal(inferFamily(id), family);
  for (const id of ['qwen-image-3.0', 'qwen-audio-3.1-asr', 'Qwen/Qwen3-Embedding-8B',
    'ep-opaque', 'Qwen/other', 'DeepSeek-R1-Distill-Qwen-32B', 'misleading-qwen']) {
    assert.equal(inferFamily(id), undefined);
  }
  assert.equal(normalizeFamily('moonshot-ai'), 'kimi');
  assert.equal(normalizeFamily('Z.ai'), 'glm');
  assert.equal(normalizeFamily('DeepSeek-R1'), 'deepseek');
  assert.throws(() => normalizeFamily('unknown'));
});

test('tier 1 aliases across credentials or hosts remain same-family degraded', () => {
  const second = { ...entry('deepseek-r1', 'deepseek'), baseUrl: 'https://standalone.example.com', apiKeyEnv: 'ANOTHER_API_KEY' };
  const plan = route(config(deepseek, second), 'code', 'high');
  assert.equal(plan.tier, 1);
  assert.equal(plan.reviewMode, 'same_family_degraded');
  assert.equal(plan.author.family, plan.reviewer.family);
  const opaque = { id: 'opaque', family: 'local', baseUrl: 'http://localhost:1234/v1', local: true };
  assert.equal(route(config(opaque, qwen), 'code', 'high').tier, 1);
});

test('Flash 1214 resolves only on the official endpoint and cannot be counted twice',async t=>{
  const url='https://api.deepseek.com';
  for (const id of ['deepseekv4.1flash','deepseek-v4.1-flash','DeepSeek-V4.1-Flash-1214',
    'deepseek-v4-flash','deepseek-v4-flash-vision-exp','deepseek-flash']) {
    const cwd=temp(t);
    const {config:single}=await initConfig(cwd,{mode:'single',model:id,baseUrl:url});
    assert.deepEqual(single,loadConfig(cwd));
    const m=single.models[0];
    assert.equal(m.id,'deepseek-flash');
    assert.equal(m.version,'DeepSeek-V4.1-Flash-1214');
    assert.equal(m.speedClass,'fast');
    assert.equal(doctor(single).models[0].version,m.version);
    assert.equal(route(single,'code','high').reviewMode,'same_family_degraded');
    assert.equal(profileFor(m).supportsImageInput,true);
    const gateway=validateConfig(config(entry(id,'deepseek'))).models[0];
    assert.equal(gateway.id,id);
    assert.equal(gateway.version,undefined);
  }
  const direct={...entry('deepseek-flash','deepseek'),baseUrl:url+'/v1'};
  assert.throws(()=>validateConfig(config(direct,{...direct,id:'deepseek-v4-flash'})),/Duplicate/);
});

test('Flash and Pro share family, select by cost goal and image support, and require another family for cross-review',()=>{
  const flash=entry('deepseekv4.1flash','deepseek');
  const pro=entry('deepseek-v4-pro','deepseek');
  const pair=config(pro,flash);
  assert.equal(route(pair,'mechanical','low','efficiency').author.id,flash.id);
  const high=route(pair,'refactor','high','efficiency');
  assert.equal(high.author.id,pro.id);
  assert.equal(high.tier,1);
  assert.equal(high.reviewMode,'same_family_degraded');
  assert.equal(profileFor(pro).supportsImageInput,false);
  assert.equal(route(pair,'vision_structured','high').author.id,flash.id);
  assert.throws(()=>route(config(pro),'vision','high'),/image-capable/);
  const two=route(config(pro,flash,qwen),'refactor','high');
  assert.equal(two.tier,2);
  assert.equal(two.reviewMode,'cross_family');
  assert.equal(two.reviewer.family,'qwen');
});

test('shared endpoint and key allow tier 2 blind review and tier 3 specialists', () => {
  const two = route(config(deepseek, qwen), 'code', 'high');
  assert.equal(two.tier, 2);
  assert.equal(two.reviewMode, 'cross_family');
  assert.equal(two.reviewer.family, 'qwen');
  assert.deepEqual(two.experts, {});
  const full = route(config(qwen, glm, deepseek), 'code', 'high');
  assert.equal(full.tier, 3);
  assert.equal(Object.keys(full.experts).length, 7);
  assert.equal(full.author.family, 'deepseek');
  assert.equal(full.experts.extract?.family, 'qwen');
  assert.equal(full.experts.plan_tool?.family, 'glm');
  assert.equal(full.reviewer.family, 'qwen');
});

test('configuration rejects credentials, family mismatches, bad origins and partial prices', () => {
  const bad = new URL('https://example.org');
  bad.username = 'user';
  bad.password = 'pass';
  for (const baseUrl of [bad.href, 'https://example.org/v1?auth=123',
    'https://example.org/v1#frag','http://example.org', 'https://example.org/../v1', 'file:///tmp/a']) {
    assert.throws(() => validateConfig(config({ ...deepseek, baseUrl })));
  }
  for (const data of [
    { apiKey: 'test' }, { family: 'qwen' }, { local: true }, { apiKeyEnv: 'HOME' },
    { id: 'qwen-tts', family: 'qwen' }, { pricing: { miss: 10 } },
    { id: 'qwen3:cloud', family: 'qwen', baseUrl: 'http://localhost/v1', local: true }
  ]) assert.throws(() => validateConfig({ models: [{ ...deepseek, ...data }], dataLevel: 'public' }));
  const pricing = { currency: 'CNY', hit: 0, miss: 0, output: 0, lastVerifiedAt: '2026-01-01', sourceNote: 'test' };
  assert.equal(validateConfig(config({ ...deepseek, pricing })).models[0].pricing?.currency, 'CNY');
  assert.throws(() => validateConfig(config(deepseek, deepseek)));
});

test('doctor separates declared and locally usable models; confidential cannot escape loopback', t => {
  set(t, 'CNF_MOCK_API_KEY');
  const cfg = config(deepseek, qwen, glm);
  assert.equal(doctor(cfg).configuredTier, 3);
  assert.equal(doctor(cfg).tier, null);
  assert.throws(() => liveConfig(cfg));
  set(t, 'CNF_MOCK_API_KEY', 'synthetic-value');
  assert.equal(doctor(cfg).tier, 3);
  assert.equal(doctor(config(deepseek)).recommended?.family, 'qwen');
  assert.doesNotMatch(JSON.stringify(doctor(cfg)), /synthetic-value/);
  cfg.dataLevel = 'confidential';
  assert.throws(() => liveConfig(cfg));
  cfg.models.push({ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://[::1]:11434/v1' });
  assert.equal(liveConfig(cfg).models.length, 1);
});

test('compile changes host dialect and task mode without inventing sampling settings', () => {
  const code = compile(config(qwen), 'opencode', 'code', 'high');
  const prose = compile(config(qwen), 'claude-code', 'cn_prose', 'low');
  assert.match(code.prompt, /AGENTS\.md/);
  assert.match(prose.prompt, /CLAUDE\.md/);
  assert.equal(code.mode, 'strict');
  assert.equal(prose.mode, 'prose');
  assert.deepEqual(code.parameters, { stream: false });
  assert.match(code.prompt, /同源/);
});

test('compression preserves contract, keeps latest complete turns and fails closed on overflow', () => {
  const contract = { requirement: '修复', acceptance: ['检查'], prohibitions: ['不删测试'] };
  const fixed = JSON.stringify(contract);
  assert.equal(compactContext(contract, ['old', 'new'], fixed.length + 4), fixed + '\nnew');
  assert.throws(() => compactContext(contract, [], fixed.length - 1), /context_overflow/);
});

test('repairs fenced, truncated nested arguments without corrupting strings or private metadata', () => {
  assert.equal(stripThinking(' <think>\nprivate</think> <analysis>hidden</analysis>\n ok '), 'ok');
  assert.equal(stripThinking('<think>unfinished'), '');
  const data = { nested: [{ text: '中文 " } [ \\ <think>literal</think>' }] };
  const fenced = '<think>hidden</think>\n```json\n' + JSON.stringify(data).slice(0, -3) + '\n```';
  assert.deepEqual(repairJson(fenced), data);
  for (const v of ['{"x":"abc', '{"x":', '{"a":1,"\\u0061":2}', '{"x":1,',
    '{"__proto__":{}}', '[1e900]', '[9007199254740993]', '[}', '['.repeat(100)]) {
    assert.throws(() => repairJson(v), /tool_error/);
  }
});

test('only lossless coercion with a trusted nested tool schema', () => {
  const schema = {
    type: 'array', items: {
      type: 'object', properties: { n: { type: 'integer' }, b: { type: 'boolean' } },
      required: ['n', 'b'], additionalProperties: false
    }
  };
  assert.deepEqual(repairJson('[{"n":"2","b":"false"}]', schema), [{ n: 2, b: false }]);
  for (const n of ['02', '2.1', 'true', '9e20', '9007199254740992']) {
    assert.throws(() => repairJson(JSON.stringify([{ n, b: true }]), schema), /schema_error/);
  }
  assert.throws(() => repairJson('[{"n":1,"b":true,"extra":0}]', schema));
});

test('init single local is offline, preserves existing env template and never overwrites config', async t => {
  const cwd = temp(t);
  writeFileSync(join(cwd, '.env.example'), 'KEEP=\n');
  await initConfig(cwd, { mode: 'single', local: true, baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:8b' });
  const cfg = loadConfig(cwd);
  assert.equal(cfg.models[0].baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(cfg.models[0].family, 'qwen');
  assert.equal(readFileSync(join(cwd, '.env.example'), 'utf8'), 'KEEP=\n');
  await assert.rejects(initConfig(cwd, { mode: 'single' }), /overwrite/);
});

test('aggregator discovery uses one loopback request and imports only chat family slugs', async t => {
  const cwd = temp(t);
  const seen: string[] = [];
  const url = await http(t, (req, res) => {
    seen.push(`${req.url} ${req.headers.authorization}`);
    res.end(JSON.stringify({ data: ['Qwen-Embedding', 'qwen4-max', 'qwen3', 'deepseek-flash',
      'glm-5.4', 'unknown', 'Kimi/opaque'].map(id => ({ id })) }));
  });
  set(t, 'CN_FRONTIER_AGGREGATOR_API_KEY', 'synthetic-value');
  set(t, 'CN_FRONTIER_AGGREGATOR_BASE_URL', url);
  const result = await initConfig(cwd, { mode: 'aggregator' });
  assert.equal(result.discovery, 'matched');
  assert.equal(result.config.models.length, 3);
  assert.equal(doctor(loadConfig(cwd)).tier, 3);
  assert.deepEqual(seen, ['/v1/models Bearer ' + 'synthetic-value']);
  for (const f of ['.cn-frontier.json', '.env.example']) {
    assert.doesNotMatch(readFileSync(join(cwd, f), 'utf8'), /synthetic-value/);
  }
});

test('discovery refuses redirects and gracefully falls back; explicit mapping overrides probes', async t => {
  const seen: string[] = [];
  const url = await http(t, (req, res) => {
    seen.push(req.url || '');
    res.writeHead(302, { location: '/forbidden' }).end();
  });
  const opts = { mode: 'aggregator', baseUrl: url, local: true, probe: true } as const;
  assert.equal((await initConfig(temp(t), opts)).discovery, 'fallback_template');
  const manual = await initConfig(temp(t), { ...opts, models: 'deepseek=ep-x,kimi=ep-y' });
  assert.equal(route(manual.config, 'code', 'low').tier, 2);
  assert.equal((await initConfig(temp(t), { ...opts, probe: false })).discovery, 'not_requested');
  assert.deepEqual(seen, ['/v1/models']);
});

test('environment configuration and direct multi staging never copy secret values', async t => {
  for (const k of ['CN_FRONTIER_AGGREGATOR_API_KEY', 'DEEPSEEK_API_KEY', 'ZHIPU_API_KEY',
    'MOONSHOT_API_KEY', 'OLLAMA_BASE_URL', 'VLLM_BASE_URL', 'QWEN_BASE_URL']) set(t, k);
  set(t, 'DASHSCOPE_API_KEY', 'synthetic-value');
  const cwd = temp(t);
  assert.equal(loadConfig(cwd).models[0].family, 'qwen');
  const result = await initConfig(cwd, { mode: 'multi', models: 'deepseek=deepseek-flash,qwen=qwen4-max' });
  assert.equal(result.config.models.length, 2);
  assert.equal(liveConfig(result.config).models.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-value/);
});

test('efficiency routes mechanical work to fast models; complex or high-risk tasks force escalation', () => {
  const cfg = config(entry('deepseek-pro', 'deepseek'), entry('deepseek-flash', 'deepseek'), qwen);
  const fast = route(cfg, 'mechanical', 'medium', 'efficiency');
  assert.equal(fast.author.id, 'deepseek-flash');
  assert.equal(fast.complexity, 'simple');
  assert.equal(fast.reviewRequired, false);
  for (const [task, risk] of [['mechanical', 'high'], ['refactor', 'low'], ['audit_strict', 'medium']]) {
    const result = compile(cfg, 'ci', task, risk, 'efficiency');
    assert.equal(result.routing.author.id, 'deepseek-pro');
    assert.equal(result.routing.reviewRequired, true);
    assert.match(result.prompt, /强制复审/);
    assert.equal(result.routing.reviewMode, 'cross_family');
  }
  const opaque = config({ ...entry('ep-light', 'kimi'), speedClass: 'fast' },
    { ...entry('ep-powerful', 'kimi'), speedClass: 'flagship' });
  assert.equal(route(opaque, 'code', 'high').author.id, 'ep-powerful');
  assert.equal(route(opaque, 'code', 'low', 'efficiency').author.id, 'ep-light');
});

test('validated family and local overrides compile in isolated concurrent async scopes', async () => {
  const model = { ...qwen, family: 'qwen' };
  const baseline = profileFor(model);
  const family = { ...baseline, systemPatch: 'family-patch' };
  const local = { ...baseline, systemPatch: 'local-patch', supportsImageInput: false };
  const read = () => compile(config(model), 'ci', 'code', 'medium');
  const [specific, common, conflict] = await Promise.all([
    withProfiles([family], { [model.id]: local }, async () => { await Promise.resolve(); return read(); }),
    withProfiles([family], {}, async () => { await Promise.resolve(); return read(); }),
    withProfiles([family], { [model.id]: profileFor(glm) }, async () => read())
  ]);
  assert.match(specific.prompt, /local-patch/);
  assert.equal(specific.profile.supportsImageInput, false);
  assert.match(common.prompt, /family-patch/);
  assert.match(conflict.prompt, /family-patch/);
  assert.deepEqual(read().profile, baseline);
  assert.throws(() => withProfiles([family, family], {}, read));
  assert.throws(() => validateProfile({ ...family, patches: {} }));
});

test('per-patch A/B switches preserve strict JSON checks and immutable context', () => {
  const p = profileFor(qwen);
  p.constraints.temperature = 0.2;
  const run = () => withProfiles([p], {}, () => compile(config(qwen), 'ci', 'code', 'low'));
  assert.equal(run().parameters.temperature, 0.2);
  p.patches.temperature = false;
  p.patches.systemPatch = false;
  assert.equal(run().parameters.temperature, undefined);
  assert.equal(run().prompt.includes(p.systemPatch), false);
  assert.equal(run().prompt.includes(p.prefixes.strict), true);
  p.patches.modePrefix = false;
  assert.equal(run().prompt.includes(p.prefixes.strict), false);
  p.patches.stripThinking = false;
  assert.equal(stripThinking('<think>a</think>b', p), '<think>a</think>b');
  p.patches.stripFence = false;
  assert.throws(() => repairJson('```json\n{}\n```', undefined, p));
  p.patches.closeContainers = false;
  assert.throws(() => repairJson('[1', undefined, p));
  p.patches.safeCoercion = false;
  assert.throws(() => repairJson('"1"', { type: 'integer' }, p));
  p.patches.compactContext = false;
  const contract = { requirement: 'A', acceptance: [], prohibitions: [] };
  assert.throws(() => compactContext(contract, ['B'], JSON.stringify(contract).length, p));
});

test('scoped preset pack changes generated templates without changing bundled defaults', async t => {
  const pack = JSON.parse(readFileSync(new URL('../../presets/aggregators.json', import.meta.url), 'utf8'));
  pack.presets.siliconflow.models = { qwen: 'qwen-custom' };
  const run = () => initConfig(temp(t), { mode: 'aggregator', baseUrl: 'https://api.siliconflow.cn', probe: false });
  const current = await withPresets(pack, run);
  assert.equal(current.config.models[0].id, 'qwen-custom');
  assert.notEqual((await run()).config.models[0].id, 'qwen-custom');
});

test('a gateway credential alone never picks a destination, even with an explicit probe flag', async t => {
  set(t, 'CN_FRONTIER_AGGREGATOR_API_KEY', 'future-gateway');
  set(t, 'CN_FRONTIER_AGGREGATOR_BASE_URL');
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network'); });
  const generated = await initConfig(temp(t), { mode: 'aggregator', probe: true });
  assert.equal(network.mock.callCount(), 0);
  assert.equal(generated.discovery, 'fallback_template');
  assert.equal(doctor(generated.config).configuredTier, 3);
  assert.ok(doctor(generated.config).models.every(m => m.readiness === 'placeholder'));
  assert.throws(() => liveConfig(generated.config));
});

test('opaque single aliases never acquire a guessed family', async t => {
  const model = 'ep-user-provided-id';
  await assert.rejects(initConfig(temp(t), { mode: 'single', model }), /--family/);
  const pinned = await initConfig(temp(t), { mode: 'single', model, family: 'qwen' });
  assert.equal(pinned.config.models[0].family, 'qwen');
  const local = await initConfig(temp(t), { mode: 'single', model, local: true });
  assert.equal(local.config.models[0].family, 'local');
});

test('non-billable diagnostics perform presence checks without retrieving key values', t => {
  const cwd = temp(t);
  const env = process.env;
  process.env = new Proxy({ DEEPSEEK_API_KEY: 'mock' }, {
    get(target, prop, receiver) {
      if (prop === 'DEEPSEEK_API_KEY') throw new Error('Secret read');
      return Reflect.get(target, prop, receiver);
    }
  });
  t.after(() => { process.env = env; });
  const cfg = loadConfig(cwd);
  assert.equal(doctor(cfg).tier, 1);
  assert.equal(liveConfig(cfg).models[0].family, 'deepseek');
});
