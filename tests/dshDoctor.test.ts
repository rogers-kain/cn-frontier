import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DSH_DESKTOP_PACKAGE, dshConfigured, dshDoctor, dshInstalled, probeDshConnectivity } from '../packages/adapters/src/dshDoctor.js';

async function withEnv<T>(name: string, value: string | undefined, run: () => Promise<T> | T): Promise<T> {
  const had = Object.hasOwn(process.env, name);
  const prior = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try { return await run(); }
  finally {
    if (had && prior !== undefined) process.env[name] = prior;
    else delete process.env[name];
  }
}

async function withModelServer<T>(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void, run: (baseUrl: string, requests: string[]) => Promise<T>): Promise<T> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push(body);
      handler(req, res, body);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  try { return await run(`http://127.0.0.1:${address.port}/v1`, requests); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

function reply(res: ServerResponse, content: string, status = 200) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({
    id: 'probe', model: 'probe-upstream',
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
    usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
  }));
}

test('DSH doctor reports installed bundle, configured keys and connected probe independently', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cn-frontier-dsh-doctor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'project');
  mkdirSync(project);
  const home = join(root, 'dsh-home');
  await withEnv('DSH_HOME', home, () => {
    assert.equal(dshInstalled('desktop').status, 'profile_missing');
    const profileDir = join(home, 'profiles', 'desktop');
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop', dependencies: {}, dsh: { profile: { bundles: [] } },
    }));
    assert.equal(dshInstalled('desktop').status, 'not_installed');
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop',
      dependencies: { [DSH_DESKTOP_PACKAGE]: 'link:somewhere' },
      dsh: { profile: { bundles: [DSH_DESKTOP_PACKAGE] } },
    }));
    const packageDir = join(profileDir, 'node_modules', DSH_DESKTOP_PACKAGE);
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
      name: DSH_DESKTOP_PACKAGE, version: '0.4.0', type: 'module', main: './index.js',
      dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-conversation'] } },
    }));
    writeFileSync(join(packageDir, 'index.js'), 'export {};\n');
    writeFileSync(join(packageDir, 'cordis.patch.yml'), '- insert:\n    - id: cn-frontier\n      name: dsh-cn-frontier-desktop\n');
    writeFileSync(join(packageDir, 'client.js'), 'window.__ModuleLoader__.load({});\n');
    const good = dshInstalled('desktop');
    assert.equal(good.status, 'ok');
    assert.equal(good.version, '0.4.0');
    assert.equal(good.client, true);
    assert.equal(good.bundleListed, true);
    assert.deepEqual(good.issues, []);

    rmSync(join(packageDir, 'client.js'));
    const incomplete = dshInstalled('desktop');
    assert.equal(incomplete.status, 'incomplete');
    assert.equal(incomplete.client, false);
    assert(incomplete.issues.some(issue => /UI client/.test(issue)));
  });

  await withEnv('DEEPSEEK_API_KEY', undefined, () => {
    const missing = dshConfigured(project);
    assert.equal(missing.status, 'missing_key');
    assert(missing.models.every(model => model.readiness === 'missing_key'));
  });
  const keyCanary = ['synthetic', 'doctor', 'marker'].join('-');
  await withEnv('DEEPSEEK_API_KEY', keyCanary, () => {
    const configured = dshConfigured(project);
    assert.equal(configured.status, 'ok');
    assert.equal(configured.source, 'environment');
    assert.equal(configured.tier, 1);
    assert.equal(configured.models[0].readiness, 'configured_not_probed');
    assert.doesNotMatch(JSON.stringify(configured), new RegExp(keyCanary));

    writeFileSync(join(project, '.cn-frontier.json'), JSON.stringify({
      dataLevel: 'public',
      models: [{
        id: 'probe-model', family: 'deepseek', baseUrl: 'https://example.invalid/v1', apiKeyEnv: 'CN_FRONTIER_TEST_API_KEY',
      }],
    }));
    const placeholder = dshConfigured(project);
    assert.equal(placeholder.source, 'project_config');
    assert.equal(placeholder.status, 'missing_key');
    writeFileSync(join(project, '.cn-frontier.json'), '{');
    assert.equal(dshConfigured(project).status, 'invalid');
    rmSync(join(project, '.cn-frontier.json'));
  });
});

test('DSH connectivity probe makes one minimal real request and exposes no reply body or key', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cn-frontier-dsh-probe-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'dsh-home');

  await withEnv('DSH_HOME', home, async () => {
    const deliver = (baseUrl: string) => writeFileSync(join(root, '.cn-frontier.json'), JSON.stringify({
      dataLevel: 'public',
      models: [{ id: 'probe-model', family: 'deepseek', local: true, baseUrl }],
    }));
    await withModelServer((_req, res) => reply(res, 'OK synthetic-response-secret'), async (baseUrl, requests) => {
      deliver(baseUrl);
      const before = await dshDoctor({ cwd: root });
      assert.equal(before.installed.status, 'profile_missing');
      assert.equal(before.configured.status, 'ok');
      assert.equal(before.connected.status, 'not_probed');
      assert.equal(requests.length, 0);

      const report = await dshDoctor({ cwd: root, probe: true, model: 'probe-model' });
      const body = JSON.parse(requests[0]) as { max_tokens: number; temperature: number; model: string; messages: { content: string }[] };
      assert.equal(requests.length, 1);
      assert.equal(body.model, 'probe-model');
      assert.equal(body.max_tokens, 512);
      assert.equal(body.temperature, 0);
      assert.match(body.messages[1].content, /Connectivity probe/);
      assert.equal(report.connected.status, 'ok');
      assert.equal(report.connected.model, 'probe-model');
      assert.equal(report.connected.calls, 1);
      assert.equal(report.connected.returnedModel, 'probe-upstream');
      assert.doesNotMatch(JSON.stringify(report), /synthetic-response-secret/);
    });
    await withModelServer((_req, res) => {
      res.statusCode = 401;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'bad synthetic-provider-secret' } }));
    }, async (baseUrl, requests) => {
      deliver(baseUrl);
      const report = await dshDoctor({ cwd: root, probe: true });
      assert.equal(requests.length, 1);
      assert.equal(report.connected.status, 'failed');
      assert.equal(report.connected.error, 'auth_error');
      assert.equal(report.connected.calls, 1);
      assert.doesNotMatch(JSON.stringify(report), /synthetic-provider-secret/);
    });
    deliver('https://probe-model.example.invalid/v1');
    assert.equal((await dshDoctor({ cwd: root, probe: true })).connected.status, 'skipped');
    rmSync(join(root, '.cn-frontier.json'));
  });

  await withEnv('DEEPSEEK_API_KEY', undefined, async () => {
    const missing = await probeDshConnectivity(root);
    assert.equal(missing.status, 'skipped');
    assert.equal(missing.reason, 'no_usable_model');
  });
});
