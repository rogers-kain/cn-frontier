import assert from 'node:assert/strict';
import test from 'node:test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { apply, inject, name } from '../packages/adapters/src/dsh.js';

type Context = Parameters<typeof apply>[0];
type Section = Parameters<Context['systemPrompt']['section']>[0];

function rendered(section: Section, session?: object) {
  return typeof section.text === 'function' ? section.text(session ? { session } : {}) : section.text;
}

function host() {
  const definitions: Parameters<Context['tools']['register']>[0][] = [];
  const sections: Parameters<Context['systemPrompt']['section']>[0][] = [];
  apply({
    tools: { register: (tool: Parameters<Context['tools']['register']>[0]) => definitions.push(tool) },
    systemPrompt: { section: (entry: Section) => sections.push(entry) },
  });
  return { definitions, sections };
}

test('DSH linked manifest declares a bundle layer and resolves the compiled Cordis entry', async () => {
  const dir = new URL('../../packages/adapters/dsh-plugin/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'));
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  const patch = readFileSync(new URL(pkg.dsh.bundle.patch, dir), 'utf8');
  assert.match(patch, /^- insert:/);
  assert(patch.includes('name: ' + pkg.name));
  const plugin = await import(new URL(pkg.main, dir).href);
  assert.equal(plugin.apply, apply);
  assert.equal(plugin.name, name);
  assert.deepEqual(plugin.inject, inject);
});

test('DSH stays inert outside the opted-in project, registers namespaced tools and rejects unsafe arguments', async t => {
  const original = process.cwd();
  const prior = process.env.CN_FRONTIER_TRUSTED_ROOT;
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-cordis-'));
  t.after(() => {
    process.chdir(original);
    if (prior === undefined) delete process.env.CN_FRONTIER_TRUSTED_ROOT;
    else process.env.CN_FRONTIER_TRUSTED_ROOT = prior;
    rmSync(cwd, { recursive: true, force: true });
  });
  process.chdir(cwd);
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  assert.deepEqual(host(), { definitions: [], sections: [] });
  process.env.CN_FRONTIER_TRUSTED_ROOT = original;
  assert.equal(host().definitions.length, 0);
  process.env.CN_FRONTIER_TRUSTED_ROOT = cwd;
  const config = join(cwd, '.cn-frontier.json');
  writeFileSync(config, JSON.stringify({
    dataLevel: 'public', models: [{ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
  }));
  const { definitions, sections } = host();
  assert.equal(sections.length, 1);
  assert.equal(sections[0].interpolate, false);
  assert.match(rendered(sections[0]), /frontier_review_gate/);
  assert.equal(new Set(definitions.map(t => t.name)).size, 9);
  assert(definitions.some(tool => tool.name === 'frontier_mode'));
  assert(definitions.every(tool => tool.name.startsWith('frontier_')));
  const compile = definitions.find(tool => tool.name === 'frontier_compile_profile')!;
  const review = definitions.find(tool => tool.name === 'frontier_review_gate')!;
  const exec = { signal: new AbortController().signal };
  const result = await compile.execute({}, exec);
  assert.equal(JSON.parse(result).routing.reviewMode, 'same_family_degraded');
  assert.deepEqual(compile.output.render({}, result), [{ type: 'text', text: result }]);
  const denied = await review.execute({ requirement: 'x', command: ['node'] }, exec);
  assert.equal(JSON.parse(denied).status, 'BLOCKED');
  assert.equal(JSON.parse(await compile.execute({ client: '../' }, exec)).status, 'BLOCKED');
  await assert.rejects(compile.execute({}, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  writeFileSync(config, '{');
  assert.match(rendered(host().sections[0]), /Review is blocked/);
  assert.equal(JSON.parse(await compile.execute({}, exec)).status, 'BLOCKED');
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  assert.equal(JSON.parse(await definitions[0].execute({}, exec)).status, 'BLOCKED');
});

function sessionHost() {
  const definitions: Parameters<Context['tools']['register']>[0][] = [];
  const sections: Section[] = [];
  const directories = new Map<object, string>();
  const hosts = new Map<object, unknown>();
  let initiator: { session?: object } | undefined;
  apply({
    tools: { register: (tool: Parameters<Context['tools']['register']>[0]) => definitions.push(tool) },
    systemPrompt: { section: (entry: Section) => sections.push(entry) },
    workingDirectory: {
      get: (session: unknown) => directories.get(session as object),
      host: (session: unknown) => hosts.get(session as object),
    },
    agents: { currentInitiator: () => initiator },
    effect: (callback: () => unknown) => callback(),
  } as unknown as Context);
  return {
    definitions, sections,
    bind(session: object, directory: string, host?: unknown) {
      directories.set(session, directory);
      if (host !== undefined) hosts.set(session, host);
    },
    initiate(session?: object) { initiator = session ? { session } : undefined; },
  };
}

test('DSH Desktop binds prompts and tool calls to each local session workspace', async t => {
  const prior = process.env.CN_FRONTIER_TRUSTED_ROOT;
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  const root = mkdtempSync(join(tmpdir(), 'cn-frontier-desktop-'));
  t.after(() => {
    if (prior === undefined) delete process.env.CN_FRONTIER_TRUSTED_ROOT;
    else process.env.CN_FRONTIER_TRUSTED_ROOT = prior;
    rmSync(root, { recursive: true, force: true });
  });
  const alpha = join(root, 'alpha');
  const beta = join(root, 'beta');
  mkdirSync(alpha);
  mkdirSync(beta);
  const config = (dir: string, model: string, family: string) => writeFileSync(join(dir, '.cn-frontier.json'), JSON.stringify({
    dataLevel: 'public',
    models: [{ id: model, family, local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
  }));
  config(alpha, 'qwen3:8b', 'qwen');
  config(beta, 'deepseek-flash', 'deepseek');

  // The host process cwd is the DSH profile, not any of these workspaces.
  assert.notEqual(resolve(process.cwd()), resolve(alpha));
  const sessionA = {};
  const sessionB = {};
  const sessionRemote = {};
  const sessionMissing = {};
  const h = sessionHost();
  h.bind(sessionA, alpha);
  h.bind(sessionB, beta);
  h.bind(sessionRemote, alpha, { kind: 'ssh', authority: 'build-host' });

  assert.equal(h.definitions.length, 9);
  assert.equal(new Set(h.definitions.map(tool => tool.name)).size, 9);
  assert.equal(h.sections.length, 1);
  assert.equal(typeof h.sections[0].text, 'function');
  const promptA = rendered(h.sections[0], sessionA);
  const promptB = rendered(h.sections[0], sessionB);
  assert.match(promptA, /frontier_review_gate/);
  assert.doesNotMatch(promptA, /Review is blocked/);
  assert.match(promptB, /frontier_review_gate/);
  assert.notEqual(promptA, promptB);
  assert.equal(typeof rendered(h.sections[0]), 'string');
  assert.match(rendered(h.sections[0]), /frontier_review_gate/);

  const compile = h.definitions.find(tool => tool.name === 'frontier_compile_profile')!;
  const signal = new AbortController().signal;
  const run = (session?: object) => compile.execute({}, { signal, agent: session ? { session } : undefined });
  const resultA = JSON.parse(await run(sessionA));
  const resultB = JSON.parse(await run(sessionB));
  assert.equal(resultA.routing.reviewMode, 'same_family_degraded');
  assert.equal(resultB.routing.reviewMode, 'same_family_degraded');
  assert.match(JSON.stringify(resultA), /qwen3:8b/);
  assert.match(JSON.stringify(resultB), /deepseek-flash/);

  // Some host calls omit exec.agent; use the initiating agent of this run.
  h.initiate(sessionB);
  assert.equal(JSON.parse(await run()).routing.reviewMode, 'same_family_degraded');
  h.initiate(undefined);
  assert.equal(JSON.parse(await run()).status, 'BLOCKED');

  // Remote execution hosts do not share this process's filesystem.
  assert.equal(JSON.parse(await run(sessionRemote)).status, 'BLOCKED');
  assert.match(rendered(h.sections[0], sessionRemote), /Review is blocked/);
  assert.equal(JSON.parse(await run(sessionMissing)).status, 'BLOCKED');
  assert.equal(JSON.parse(await run({})).status, 'BLOCKED');

  // When an operator explicitly pins a root, other session workspaces are inert.
  process.env.CN_FRONTIER_TRUSTED_ROOT = beta;
  assert.equal(JSON.parse(await run(sessionA)).status, 'BLOCKED');
  assert.match(rendered(h.sections[0], sessionA), /Review is blocked/);
  assert.equal(JSON.parse(await run(sessionB)).routing.reviewMode, 'same_family_degraded');
  assert.doesNotMatch(rendered(h.sections[0], sessionB), /Review is blocked/);
});

test('DSH delivery hooks run evidence only for changed turns, keep unverified turns 裸答, and serve per-session badges', async t => {
  const prior = process.env.CN_FRONTIER_TRUSTED_ROOT;
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  const root = mkdtempSync(join(tmpdir(), 'cn-frontier-dsh-delivery-'));
  t.after(() => {
    if (prior === undefined) delete process.env.CN_FRONTIER_TRUSTED_ROOT;
    else process.env.CN_FRONTIER_TRUSTED_ROOT = prior;
    rmSync(root, { recursive: true, force: true });
  });
  const makeRepo = (name: string) => {
    const dir = join(root, name);
    mkdirSync(join(dir, 'src'), { recursive: true });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'cn-frontier-test');
    writeFileSync(join(dir, '.gitignore'), '.cn-frontier/\n');
    writeFileSync(join(dir, '.cn-frontier.json'), JSON.stringify({
      dataLevel: 'public', models: [{ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
    }));
    writeFileSync(join(dir, 'src', 'calc.js'), 'exports.add=(a,b)=>a+b;\n');
    writeFileSync(join(dir, 'src', 'calc.test.js'),
      "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('./calc.js');test('add',()=>assert.equal(add(2,3),5));\n");
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    return dir;
  };
  const alpha = makeRepo('alpha');
  const beta = makeRepo('beta');
  const sessionA = { id: 'session-a' };
  const sessionB = { id: 'session-b' };
  const definitions: Parameters<Context['tools']['register']>[0][] = [];
  const listeners = new Map<string, ((...args: unknown[]) => unknown)[]>();
  const routes: { path: string; handler: (req: { url?: string; method?: string; blocked?: boolean }, res: {
    statusCode: number; headers: Record<string, string>; setHeader: (k: string, v: string) => void; end: (body?: string) => void;
  }) => unknown }[] = [];
  const directories = new Map<object, string>([[sessionA, alpha], [sessionB, beta]]);
  const host = {
    tools: { register: (tool: Parameters<Context['tools']['register']>[0]) => definitions.push(tool) },
    systemPrompt: { section: () => undefined } as unknown as Context['systemPrompt'],
    workingDirectory: { get: (session: unknown) => directories.get(session as object) },
    agents: { currentInitiator: () => undefined },
    effect: (callback: () => unknown) => callback(),
    on: (event: string, handler: (...args: never[]) => unknown) => {
      const list = listeners.get(event) ?? [];
      list.push(handler as (...args: unknown[]) => unknown);
      listeners.set(event, list);
    },
    webServer: { register: (route: unknown) => { routes.push(route as typeof routes[number]); } },
    connection: { requestRejection: (req: unknown) => (req as { blocked?: boolean }).blocked ? 403 : undefined },
    sessions: { get: (id: string) => id === 'session-a' ? sessionA : id === 'session-b' ? sessionB : undefined },
  };
  apply(host as unknown as Context);
  const emit = async (event: string, payload: unknown) => {
    for (const handler of listeners.get(event) ?? []) await handler(payload);
  };
  // The session/event listener receives (session, event); keep that signature explicit here.
  const actualStart = async (session: object, turn: number) => {
    for (const handler of listeners.get('session/event') ?? []) await (handler as unknown as (s: object, e: object) => unknown)(session, { type: 'turn/start', data: { turn } });
  };
  const stop = (session: object, turn: number) => emit('agent/turn-stopping', { agent: { session }, turn });
  const signal = new AbortController().signal;
  const call = async (name: string, args: object, session: object) => {
    const tool = definitions.find(entry => entry.name === name)!;
    return JSON.parse(await tool.execute(args, { signal, agent: { session } })) as { stamp: { tier: string; label: string; reviewLabel: string; reason?: string }; ran?: boolean; status?: string };
  };
  const request = (url: string, method = 'GET', blocked = false) => {
    let body = '';
    const res = {
      statusCode: 0, headers: {} as Record<string, string>,
      setHeader(name: string, value: string) { this.headers[name] = value; },
      end(chunk?: string) { body = chunk ?? ''; },
    };
    const req = { url, method, blocked };
    routes.find(route => route.path === '/cn-frontier/delivery')!.handler(req, res);
    return { statusCode: res.statusCode, headers: res.headers, body: body ? JSON.parse(body) : null };
  };
  assert.equal(routes.length, 2);
  assert.deepEqual(routes.map(route => route.path).sort(), ['/cn-frontier/delivery', '/cn-frontier/mode']);

  // Turn 1, session A: edit, run the explicit evidence tool, get a hashed 单族自查 badge.
  await actualStart(sessionA, 1);
  await actualStart(sessionB, 1);
  appendFileSync(join(alpha, 'src', 'calc.js'), '// passing change\n');
  const checked = await call('frontier_evidence_check', {}, sessionA);
  assert.equal(checked.ran, true);
  assert.equal(checked.stamp.tier, 'hashed');
  await stop(sessionA, 1);
  await stop(sessionB, 1);
  const badgeA = request('/cn-frontier/delivery?session=session-a&turn=1');
  assert.equal(badgeA.statusCode, 200);
  assert.equal(badgeA.body.stamp.tier, 'hashed');
  assert.equal(badgeA.body.stamp.label, '带证据哈希');
  assert.equal(badgeA.body.stamp.reviewLabel, '单族自查');
  assert.equal(request('/cn-frontier/delivery?session=session-b&turn=1').body.stamp.tier, 'bare');
  assert.equal(request('/cn-frontier/delivery?session=session-b&turn=1').body.stamp.label, '裸答');
  assert.equal(request('/cn-frontier/delivery?session=session-a&turn=99').body.stamp.tier, 'bare');
  assert.equal(request('/cn-frontier/delivery?session=session-a&turn=1', 'POST').statusCode, 405);
  assert.equal(request('/cn-frontier/delivery?session=session-a&turn=1', 'GET', true).statusCode, 403);

  // Turn 2, session A: a passing review_gate result is also recorded for the badge.
  await actualStart(sessionA, 2);
  appendFileSync(join(alpha, 'src', 'calc.js'), '// passing change two\n');
  const gate = await call('frontier_review_gate', { requirement: 'addition stays correct' }, sessionA);
  assert.equal(gate.status, 'PASSED');
  await stop(sessionA, 2);
  const badge2 = request('/cn-frontier/delivery?session=session-a&turn=2');
  assert.equal(badge2.body.stamp.tier, 'hashed');
  assert.equal(badge2.body.stamp.reviewLabel, '单族自查');

  // Turn 3: the model breaks the code AFTER its earlier evidence check. The turn
  // end hook must re-run the fixture itself and refuse to show the stale receipt.
  await actualStart(sessionA, 3);
  appendFileSync(join(alpha, 'src', 'calc.js'), '// passing change three\n');
  assert.equal((await call('frontier_evidence_check', {}, sessionA)).stamp.tier, 'hashed');
  appendFileSync(join(alpha, 'src', 'calc.js'), 'exports.add=(a,b)=>a+b+1;\n');
  await stop(sessionA, 3);
  const badge3 = request('/cn-frontier/delivery?session=session-a&turn=3');
  assert.equal(badge3.body.stamp.tier, 'bare');
  assert.equal(badge3.body.stamp.label, '裸答');
  assert.equal(badge3.body.stamp.reviewLabel, '未复核');
  // Session B's untouched turn 1 badge stays bare after all of A's activity.
  assert.equal(request('/cn-frontier/delivery?session=session-b&turn=1').body.stamp.tier, 'bare');
});

test('DSH bare mode skips automatic review, shows 裸答 and switching back restores evidence', async t => {
  const prior = process.env.CN_FRONTIER_TRUSTED_ROOT;
  const priorMode = process.env.CN_FRONTIER_MODE;
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  delete process.env.CN_FRONTIER_MODE;
  const root = mkdtempSync(join(tmpdir(), 'cn-frontier-dsh-bare-'));
  t.after(() => {
    if (prior === undefined) delete process.env.CN_FRONTIER_TRUSTED_ROOT;
    else process.env.CN_FRONTIER_TRUSTED_ROOT = prior;
    if (priorMode === undefined) delete process.env.CN_FRONTIER_MODE;
    else process.env.CN_FRONTIER_MODE = priorMode;
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'cn-frontier-test');
  writeFileSync(join(repo, '.gitignore'), '.cn-frontier/\n');
  writeFileSync(join(repo, '.cn-frontier.json'), JSON.stringify({
    dataLevel: 'public', models: [{ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
  }));
  writeFileSync(join(repo, 'src', 'calc.js'), 'exports.add=(a,b)=>a+b;\n');
  writeFileSync(join(repo, 'src', 'calc.test.js'),
    "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('./calc.js');test('add',()=>assert.equal(add(2,3),5));\n");
  git('add', '-A');
  git('commit', '-q', '-m', 'base');

  const session = { id: 'bare-session' };
  const definitions: Parameters<Context['tools']['register']>[0][] = [];
  const sections: Section[] = [];
  const listeners = new Map<string, ((...args: unknown[]) => unknown)[]>();
  const routes: { path: string; handler: (req: { url?: string; method?: string; blocked?: boolean }, res: {
    statusCode: number; headers: Record<string, string>; setHeader: (k: string, v: string) => void; end: (body?: string) => void;
  }) => unknown }[] = [];
  const host = {
    tools: { register: (tool: Parameters<Context['tools']['register']>[0]) => definitions.push(tool) },
    systemPrompt: { section: (section: Section) => sections.push(section) } as unknown as Context['systemPrompt'],
    workingDirectory: { get: (target: unknown) => target === session ? repo : undefined },
    agents: { currentInitiator: () => undefined },
    effect: (callback: () => unknown) => callback(),
    on: (event: string, handler: (...args: never[]) => unknown) => {
      const list = listeners.get(event) ?? [];
      list.push(handler as (...args: unknown[]) => unknown);
      listeners.set(event, list);
    },
    webServer: { register: (route: unknown) => { routes.push(route as typeof routes[number]); } },
    connection: { requestRejection: (req: unknown) => (req as { blocked?: boolean }).blocked ? 403 : undefined },
    sessions: { get: (id: string) => id === session.id ? session : undefined },
  };
  apply(host as unknown as Context);
  const start = async (turn: number) => {
    for (const handler of listeners.get('session/event') ?? []) {
      await (handler as unknown as (s: object, e: object) => unknown)(session, { type: 'turn/start', data: { turn } });
    }
  };
  const stop = async (turn: number) => {
    for (const handler of listeners.get('agent/turn-stopping') ?? []) {
      await (handler as unknown as (e: object) => unknown)({ agent: { session }, turn });
    }
  };
  const signal = new AbortController().signal;
  const call = async (toolName: string, args: object) => {
    const tool = definitions.find(entry => entry.name === toolName)!;
    return JSON.parse(await tool.execute(args, { signal, agent: { session } })) as Record<string, unknown>;
  };
  const badge = (turn: number) => {
    let body = '';
    const res = {
      statusCode: 0, headers: {} as Record<string, string>,
      setHeader(name: string, value: string) { this.headers[name] = value; },
      end(chunk?: string) { body = chunk ?? ''; },
    };
    routes.find(route => route.path === '/cn-frontier/delivery')!.handler({ url: `/cn-frontier/delivery?session=bare-session&turn=${turn}`, method: 'GET' }, res);
    return (JSON.parse(body) as { stamp: { tier: string; label: string; reason: string } }).stamp;
  };
  const modeRequest = (method: string, mode?: string, blocked = false) => {
    let body = '';
    const res = {
      statusCode: 0, headers: {} as Record<string, string>,
      setHeader(name: string, value: string) { this.headers[name] = value; },
      end(chunk?: string) { body = chunk ?? ''; },
    };
    const query = `/cn-frontier/mode?session=bare-session` + (mode !== undefined ? `&mode=${mode}` : '');
    routes.find(route => route.path === '/cn-frontier/mode')!.handler({ url: query, method, blocked }, res);
    return { statusCode: res.statusCode, headers: res.headers, body: body ? JSON.parse(body) as Record<string, unknown> : null };
  };

  await start(1);
  appendFileSync(join(repo, 'src', 'calc.js'), '// bare change\n');
  const switched = await call('frontier_mode', { mode: 'bare' });
  assert.deepEqual({ mode: switched.mode, changed: switched.changed }, { mode: 'bare', changed: true });
  assert.match(rendered(sections[0], session), /当前为「裸答」模式/);
  // The desktop button reads and changes the same workspace mode over the
  // session-bound host route; the badge refreshes immediately in both directions.
  const modeBare = modeRequest('GET');
  assert.deepEqual([modeBare.statusCode, modeBare.body?.mode, modeBare.body?.source, modeBare.body?.canSwitch], [200, 'bare', 'workspace', true]);
  assert.equal(Object.prototype.hasOwnProperty.call(modeBare.body, 'path'), false);
  const backToGuarded = modeRequest('POST', 'guarded');
  assert.deepEqual([backToGuarded.statusCode, backToGuarded.body?.mode, backToGuarded.body?.changed], [200, 'guarded', true]);
  assert.deepEqual({ tier: badge(1).tier, label: badge(1).label, reason: badge(1).reason }, { tier: 'bare', label: '裸答', reason: 'no_evidence_generated' });
  const backToBare = modeRequest('POST', 'bare');
  assert.deepEqual([backToBare.statusCode, backToBare.body?.mode, backToBare.body?.changed], [200, 'bare', true]);
  assert.deepEqual({ tier: badge(1).tier, label: badge(1).label, reason: badge(1).reason }, { tier: 'bare', label: '裸答', reason: 'bare_mode' });
  assert.equal(modeRequest('POST', 'always').statusCode, 400);
  assert.equal(modeRequest('DELETE').statusCode, 405);
  assert.equal(modeRequest('GET', undefined, true).statusCode, 403);
  let unknownBody = '';
  const unknownRes = {
    statusCode: 0, headers: {} as Record<string, string>,
    setHeader(name: string, value: string) { this.headers[name] = value; },
    end(chunk?: string) { unknownBody = chunk ?? ''; },
  };
  routes.find(route => route.path === '/cn-frontier/mode')!.handler({ url: '/cn-frontier/mode?session=missing', method: 'GET' }, unknownRes);
  assert.equal(unknownRes.statusCode, 404);
  assert.deepEqual(JSON.parse(unknownBody), { ok: false, error: 'session_unavailable' });
  const skipped = await call('frontier_evidence_check', {});
  assert.equal(skipped.ran, false);
  assert.equal((skipped.stamp as { tier: string }).tier, 'bare');
  assert.equal((await call('frontier_review_gate', { requirement: 'must not run' })).status, 'SKIPPED');
  await stop(1);
  assert.deepEqual({ tier: badge(1).tier, label: badge(1).label, reason: badge(1).reason }, { tier: 'bare', label: '裸答', reason: 'bare_mode' });
  assert.equal(readFileSync(join(repo, 'src', 'calc.js'), 'utf8').includes('bare change'), true);

  await start(2);
  const restored = await call('frontier_mode', { mode: 'guarded' });
  assert.deepEqual({ mode: restored.mode, changed: restored.changed }, { mode: 'guarded', changed: true });
  assert.match(rendered(sections[0], session), /frontier_review_gate/);
  // An environment override locks the switch: the route refuses and leaves the
  // effective mode untouched instead of pretending the click worked.
  process.env.CN_FRONTIER_MODE = 'bare';
  const lockedGet = modeRequest('GET');
  assert.deepEqual([lockedGet.body?.mode, lockedGet.body?.source, lockedGet.body?.canSwitch], ['bare', 'environment', false]);
  const lockedPost = modeRequest('POST', 'guarded');
  assert.deepEqual([lockedPost.statusCode, lockedPost.body?.ok, lockedPost.body?.error, lockedPost.body?.mode, lockedPost.body?.canSwitch], [409, false, 'mode_locked', 'bare', false]);
  delete process.env.CN_FRONTIER_MODE;
  assert.equal(modeRequest('GET').body?.mode, 'guarded');
  appendFileSync(join(repo, 'src', 'calc.js'), '// guarded change\n');
  const checked = await call('frontier_evidence_check', {});
  assert.equal(checked.ran, true);
  assert.equal((checked.stamp as { tier: string }).tier, 'hashed');
  await stop(2);
  assert.equal(badge(2).tier, 'hashed');
});
