import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bindWorkbuddyWorkspace, readWorkbuddyBinding, workbuddyBindingStatus,
  workbuddyDoctor, workbuddyInstalled, WORKBUDDY_MARKETPLACE, WORKBUDDY_PLUGIN_NAME,
} from '../packages/adapters/src/workbuddyDoctor.js';
import { installWorkbuddyPlugin } from '../packages/adapters/src/workbuddySetup.js';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const template = join(packageRoot, 'packages', 'adapters', 'workbuddy-plugin', WORKBUDDY_PLUGIN_NAME);
const CLI = join(packageRoot, 'dist', 'packages', 'adapters', 'src', 'cli.js');
const LOCAL_MODEL = JSON.stringify({
  dataLevel: 'public',
  models: [{ id: 'qwen3:8b', family: 'qwen', local: true, baseUrl: 'http://127.0.0.1:11434/v1' }],
});

test('WorkBuddy plugin template follows the official local plugin layout', () => {
  const manifest = JSON.parse(readFileSync(join(template, '.codebuddy-plugin', 'plugin.json'), 'utf8')) as {
    name: string; version: string; extensions: Record<string, { schemaVersion: string; display: Record<string, unknown>; connectors: Record<string, unknown>[] }>;
  };
  assert.equal(manifest.name, WORKBUDDY_PLUGIN_NAME);
  assert.equal(manifest.extensions['ai.workbuddy']!.schemaVersion, '1.0.0');
  assert.equal(manifest.extensions['ai.workbuddy']!.connectors[0]!.id, 'cn-frontier.frontier');
  assert(Array.isArray(manifest.extensions['ai.workbuddy']!.connectors));
  const mcp = JSON.parse(readFileSync(join(template, 'mcp.json'), 'utf8')) as { $schema: string; mcpServers: Record<string, { type: string; command: string; args: string[]; cwd: string }> };
  assert.equal(mcp.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.equal(mcp.mcpServers.frontier!.type, 'stdio');
  assert.equal(mcp.mcpServers.frontier!.command, 'node');
  assert.deepEqual(mcp.mcpServers.frontier!.args, ['${PLUGIN_ROOT}/bin/cn-frontier-mcp.mjs']);
  assert.equal(mcp.mcpServers.frontier!.cwd, '${PLUGIN_DATA}');
  assert(existsSync(join(template, 'bin', 'cn-frontier-mcp.mjs')));
  assert(existsSync(join(template, 'ai.workbuddy', 'assets', 'icon.svg')));
  const skill = readFileSync(join(template, 'skills', WORKBUDDY_PLUGIN_NAME, 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\nname: cn-frontier\ndescription: .+\n---/);
  assert.match(skill, /裸答/);
  assert.match(skill, /frontier_delivery_stamp/);
  assert.match(skill, /not offer plugin hooks or a chat-badge slot/i);
});

test('WorkBuddy official plugin install, binding, doctor layers and launcher MCP round trip', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cn-frontier-wb-plugin-'));
  const prior = { workspace: process.env.CN_FRONTIER_WORKSPACE, mode: process.env.CN_FRONTIER_MODE, trusted: process.env.CN_FRONTIER_TRUSTED_ROOT };
  delete process.env.CN_FRONTIER_WORKSPACE;
  delete process.env.CN_FRONTIER_MODE;
  delete process.env.CN_FRONTIER_TRUSTED_ROOT;
  t.after(() => {
    for (const [key, value] of [['CN_FRONTIER_WORKSPACE', prior.workspace], ['CN_FRONTIER_MODE', prior.mode], ['CN_FRONTIER_TRUSTED_ROOT', prior.trusted]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
  const configDir = join(root, 'workbuddy-config');
  const home = join(root, 'cn-home');
  const project = join(root, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, '.cn-frontier.json'), LOCAL_MODEL);

  assert.equal(workbuddyInstalled(configDir).status, 'not_installed');
  assert.throws(() => bindWorkbuddyWorkspace(join(root, 'missing'), { home }), /missing or unreadable/);
  const empty = join(root, 'empty');
  mkdirSync(empty);
  assert.throws(() => bindWorkbuddyWorkspace(empty, { home }), /\.cn-frontier\.json/);

  const bound = bindWorkbuddyWorkspace(project, { home, reviewMode: 'fixture' });
  assert.equal(bound.reviewMode, 'fixture');
  assert.equal(readWorkbuddyBinding(join(home, 'workbuddy-workspace.json'))!.workspace, bound.workspace);
  assert.equal(workbuddyBindingStatus(join(home, 'workbuddy-workspace.json')).status, 'ok');

  const installed = installWorkbuddyPlugin(packageRoot, { configDir, workspace: project, reviewMode: 'live', home });
  assert.equal(installed.status, 'ok');
  assert.equal(installed.version, '0.4.0');
  assert.equal(installed.registered, true);
  assert.equal(installed.binding.reviewMode, 'live');
  assert.equal(readWorkbuddyBinding(join(home, 'workbuddy-workspace.json'))!.reviewMode, 'live');
  const pluginDir = installed.pluginDir;
  assert.equal(pluginDir, join(configDir, 'plugins', 'marketplaces', WORKBUDDY_MARKETPLACE, WORKBUDDY_PLUGIN_NAME));
  assert(existsSync(join(pluginDir, 'runtime', 'dist', 'packages', 'adapters', 'src', 'cli.js')));
  assert(existsSync(join(pluginDir, 'runtime', 'profiles')));
  assert(existsSync(join(pluginDir, 'runtime', 'node_modules', 'ajv', 'package.json')));
  assert(existsSync(join(pluginDir, 'runtime', 'node_modules', 'quickjs-emscripten-core', 'package.json')));
  assert(existsSync(join(pluginDir, 'runtime', 'node_modules', '@jitl', 'quickjs-wasmfile-release-sync', 'package.json')));
  const marketplace = JSON.parse(readFileSync(join(configDir, 'plugins', 'marketplaces', WORKBUDDY_MARKETPLACE, '.codebuddy-plugin', 'marketplace.json'), 'utf8')) as { plugins: { name: string; source: string; version: string }[] };
  assert.deepEqual(marketplace.plugins.map(p => ({ name: p.name, source: p.source, version: p.version })), [{ name: 'cn-frontier', source: './cn-frontier', version: '0.4.0' }]);

  const ready = workbuddyInstalled(configDir);
  assert.equal(ready.status, 'incomplete');
  assert.equal(ready.registered, true);
  assert.equal(ready.installedInHost, false);
  assert(ready.mcp && ready.skill && ready.launcher && ready.runtime);
  assert(ready.issues.some(issue => /not installed\/enabled/.test(issue)));

  // Reinstall/update preserves marketplace content and replaces the plugin directory.
  writeFileSync(join(pluginDir, 'stale-marker.txt'), 'old');
  const upgraded = installWorkbuddyPlugin(packageRoot, { configDir, home });
  assert.equal(upgraded.binding.status, 'ok');
  assert(!existsSync(join(pluginDir, 'stale-marker.txt')));
  assert.equal(JSON.parse(readFileSync(join(configDir, 'plugins', 'marketplaces', WORKBUDDY_MARKETPLACE, '.codebuddy-plugin', 'marketplace.json'), 'utf8')).plugins.length, 1);

  // Simulate the host's installed cache entry; doctor then reports all files.
  const cacheDir = join(configDir, 'plugins', 'cache', WORKBUDDY_MARKETPLACE, WORKBUDDY_PLUGIN_NAME, '0.4.0');
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(join(configDir, 'plugins'), { recursive: true });
  writeFileSync(join(configDir, 'plugins', 'installed_plugins.json'), JSON.stringify({
    version: 2, plugins: { [`${WORKBUDDY_PLUGIN_NAME}@${WORKBUDDY_MARKETPLACE}`]: [{ scope: 'user', installPath: cacheDir, version: '0.4.0' }] },
  }));
  assert.equal(workbuddyInstalled(configDir).status, 'ok');

  const report = await workbuddyDoctor({ cwd: project, configDir, home });
  assert.equal(report.installed.status, 'ok');
  assert.equal(report.binding.status, 'ok');
  assert.equal(report.binding.reviewMode, 'live');
  assert.equal(report.configured.status, 'ok');
  assert.equal(report.configured.workspace, bound.workspace);
  assert.equal(report.connected.status, 'not_probed');

  const env: NodeJS.ProcessEnv = { ...process.env, CN_FRONTIER_HOME: home, PLUGIN_DATA: join(root, 'plugin-data') };
  delete env.CN_FRONTIER_WORKSPACE;
  delete env.CN_FRONTIER_MODE;
  delete env.CN_FRONTIER_TRUSTED_ROOT;
  delete env.CN_FRONTIER_REVIEW_MODE;
  const input = [
    { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'workbuddy-plugin-test', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { jsonrpc: '2.0', id: 2, method: 'prompts/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'frontier_mode', arguments: { mode: 'status' } } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n';
  const connected = spawnSync(process.execPath, [join(pluginDir, 'bin', 'cn-frontier-mcp.mjs')], {
    cwd: root, input, env, encoding: 'utf8', timeout: 25_000, windowsHide: true,
  });
  assert.equal(connected.status, 0, JSON.stringify({
    status: connected.status, signal: connected.signal, error: connected.error?.message,
    stderr: String(connected.stderr ?? '').slice(0, 1200), stdout: String(connected.stdout ?? '').slice(0, 1200),
  }));
  const frames = connected.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(frames.length, 4);
  assert.equal(frames[1].result.tools.length, 10);
  assert(frames[1].result.tools.some((tool: { name: string }) => tool.name === 'frontier_mode'));
  assert.equal(frames[2].result.prompts.length, 5);
  assert.equal(frames[3].result.structuredContent.mode, 'guarded');

  // A different bound workspace is used, not the launcher's own cwd.
  const cliEnv = { ...env, WORKBUDDY_CONFIG_DIR: configDir };
  const status = JSON.parse(execFileSync(process.execPath, [CLI, 'mode', 'status'], { cwd: project, env: cliEnv, encoding: 'utf8' })) as { mode: string };
  assert.equal(status.mode, 'guarded');
  const doctor = JSON.parse(execFileSync(process.execPath, [CLI, 'doctor', '--target', 'workbuddy'], { cwd: project, env: cliEnv, encoding: 'utf8' })) as {
    workbuddy: { installed: { status: string }; binding: { status: string }; configured: { status: string; workspace: string }; connected: { status: string } };
  };
  assert.equal(doctor.workbuddy.installed.status, 'ok');
  assert.equal(doctor.workbuddy.binding.status, 'ok');
  assert.equal(doctor.workbuddy.configured.status, 'ok');
  assert.equal(doctor.workbuddy.configured.workspace, bound.workspace);
  assert.equal(doctor.workbuddy.connected.status, 'not_probed');
});
