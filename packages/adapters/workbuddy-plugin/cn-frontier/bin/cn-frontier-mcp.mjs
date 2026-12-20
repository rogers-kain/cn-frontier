#!/usr/bin/env node
// Official WorkBuddy local plugin launcher. WorkBuddy starts Agent Plugin MCP
// servers in the plugin directory, so this launcher resolves the explicitly
// bound project, verifies it, and passes it as the MCP runtime's cwd and trust
// root. It writes only protocol traffic (inherited stdio), never stdout logs.
import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function fail(message) {
  process.stderr.write('[cn-frontier WorkBuddy plugin] ' + message + '\n');
  process.exit(2);
}

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dataHome = process.env.CN_FRONTIER_HOME || join(homedir(), '.cn-frontier');
const bindingPath = join(dataHome, 'workbuddy-workspace.json');

function readSmallFile(file, label) {
  const stat = lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 4096) throw new Error(label + ' must be a small regular file');
  return JSON.parse(readFileSync(file, 'utf8'));
}

let binding = null;
try {
  binding = readSmallFile(bindingPath, 'workspace binding');
} catch (error) {
  if (error && error.code !== 'ENOENT') fail('Invalid workspace binding. Re-run `cn-frontier workbuddy-bind --dir <project>`.');
}
if (binding) {
  const valid = binding.version === 1 && typeof binding.workspace === 'string' &&
    isAbsolute(binding.workspace) && !binding.workspace.includes('\0') &&
    (binding.reviewMode === undefined || binding.reviewMode === 'fixture' || binding.reviewMode === 'live');
  if (!valid) fail('Invalid workspace binding. Re-run `cn-frontier workbuddy-bind --dir <project>`.');
}

const requested = process.env.CN_FRONTIER_WORKSPACE || (binding ? binding.workspace : null);
if (!requested) {
  fail('No WorkBuddy workspace is bound. Run `cn-frontier workbuddy-bind --dir <project>` in a project that already has `.cn-frontier.json`, then start a new conversation or reconnect the connector.');
}
let workspace;
try {
  workspace = realpathSync(requested);
  if (!lstatSync(workspace).isDirectory()) throw new Error('not a directory');
} catch {
  fail('The bound WorkBuddy workspace is missing or unreadable. Re-run `cn-frontier workbuddy-bind --dir <project>`.');
}
const reviewMode = process.env.CN_FRONTIER_REVIEW_MODE || (binding ? binding.reviewMode : undefined) || 'fixture';
if (reviewMode !== 'fixture' && reviewMode !== 'live') fail('Invalid CN_FRONTIER_REVIEW_MODE (expected fixture or live).');

const runtime = join(pluginRoot, 'runtime');
const cli = join(runtime, 'dist', 'packages', 'adapters', 'src', 'cli.js');
try {
  const stat = lstatSync(cli);
  if (!stat.isFile()) throw new Error('not a file');
} catch {
  fail('The bundled cn-frontier runtime is missing. Reinstall the plugin with `node scripts/install-workbuddy-plugin.mjs`.');
}

const child = spawn(process.execPath, [cli, 'mcp'], {
  cwd: workspace,
  env: {
    ...process.env,
    CN_FRONTIER_TRUSTED_ROOT: workspace,
    CN_FRONTIER_REVIEW_MODE: reviewMode,
  },
  stdio: 'inherit',
  windowsHide: true,
});
child.on('error', () => fail('Failed to start the bundled cn-frontier MCP runtime.'));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { try { child.kill(signal); } catch { /* child already exited */ } });
}
child.on('exit', (code, signal) => {
  if (signal) { process.kill(process.pid, signal); return; }
  process.exit(code === null ? 1 : code);
});
