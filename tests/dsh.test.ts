import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, inject, name } from '../packages/adapters/src/dsh.js';

type Context = Parameters<typeof apply>[0];

function host() {
  const definitions: Parameters<Context['tools']['register']>[0][] = [];
  const sections: Parameters<Context['systemPrompt']['section']>[0][] = [];
  apply({
    tools: { register: tool => definitions.push(tool) },
    systemPrompt: { section: entry => sections.push(entry) },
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
  assert.match(sections[0].text, /frontier_review_gate/);
  assert.equal(new Set(definitions.map(t => t.name)).size, 5);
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
  assert.match(host().sections[0].text, /Review is blocked/);
  assert.equal(JSON.parse(await compile.execute({}, exec)).status, 'BLOCKED');
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  assert.equal(JSON.parse(await definitions[0].execute({}, exec)).status, 'BLOCKED');
});
