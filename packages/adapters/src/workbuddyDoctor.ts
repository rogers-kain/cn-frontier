import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import {
  dshConfigured, probeDshConnectivity,
  type DshConfigured, type DshConnected,
} from './dshDoctor.js';

export const WORKBUDDY_PLUGIN_NAME = 'cn-frontier';
export const WORKBUDDY_MARKETPLACE = 'workbuddy-plugins-local';
export type WorkbuddyReviewMode = 'fixture' | 'live';
export type WorkbuddyBinding = {
  version: 1;
  workspace: string;
  reviewMode: WorkbuddyReviewMode;
  updatedAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readObject(file: string): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return isRecord(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function workbuddyConfigDir(): string {
  return process.env.WORKBUDDY_CONFIG_DIR || join(homedir(), '.workbuddy');
}

/** Shared with the standalone WorkBuddy plugin launcher. */
export function cnFrontierHome(): string {
  return process.env.CN_FRONTIER_HOME || join(homedir(), '.cn-frontier');
}

export function workbuddyBindingPath(): string {
  return join(cnFrontierHome(), 'workbuddy-workspace.json');
}

/**
 * The binding is one explicit project for the installed WorkBuddy plugin.
 * WorkBuddy's official local plugin format starts MCP servers in the plugin
 * directory, not the conversation workspace, so the CLI records the project
 * the launcher should trust. An env override can point the launcher elsewhere.
 */
export function readWorkbuddyBinding(file = workbuddyBindingPath()): WorkbuddyBinding | null {
  let stat;
  try { stat = lstatSync(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 4096) throw new Error('Invalid WorkBuddy workspace binding');
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('Invalid WorkBuddy workspace binding JSON'); }
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.workspace !== 'string' || !isAbsolute(raw.workspace) || raw.workspace.includes('\0')) {
    throw new Error('Invalid WorkBuddy workspace binding');
  }
  const reviewMode = raw.reviewMode === undefined ? 'fixture' : raw.reviewMode;
  if (reviewMode !== 'fixture' && reviewMode !== 'live') throw new Error('Invalid WorkBuddy binding reviewMode');
  return {
    version: 1,
    workspace: raw.workspace,
    reviewMode,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export function bindWorkbuddyWorkspace(
  cwd: string,
  options: { reviewMode?: WorkbuddyReviewMode; home?: string } = {},
): WorkbuddyBinding & { path: string } {
  if (options.reviewMode !== undefined && options.reviewMode !== 'fixture' && options.reviewMode !== 'live') {
    throw new Error('Invalid review mode (expected fixture or live)');
  }
  let workspace: string;
  try {
    workspace = realpathSync(resolve(cwd));
    if (!lstatSync(workspace).isDirectory()) throw new Error();
  } catch {
    throw new Error('Workspace directory is missing or unreadable');
  }
  const configFile = join(workspace, '.cn-frontier.json');
  try {
    const configStat = lstatSync(configFile);
    if (configStat.isSymbolicLink() || !configStat.isFile()) throw new Error();
  } catch {
    throw new Error('Workspace has no regular .cn-frontier.json; run `cn-frontier init` in the project first');
  }
  const home = options.home ?? cnFrontierHome();
  let previous: WorkbuddyBinding | null = null;
  const file = join(home, 'workbuddy-workspace.json');
  try { previous = readWorkbuddyBinding(file); } catch { previous = null; }
  const reviewMode = options.reviewMode ?? previous?.reviewMode ?? 'fixture';
  let dirStat;
  try { dirStat = lstatSync(home); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    mkdirSync(home, { recursive: true, mode: 0o700 });
    dirStat = lstatSync(home);
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error('Invalid cn-frontier home directory');
  const existing = lstatSync(file, { throwIfNoEntry: false });
  if (existing && (existing.isSymbolicLink() || !existing.isFile() || existing.size > 4096)) {
    throw new Error('Invalid WorkBuddy workspace binding');
  }
  const binding: WorkbuddyBinding = {
    version: 1, workspace, reviewMode, updatedAt: new Date().toISOString(),
  };
  const temporary = join(home, `workbuddy-workspace.${process.pid}.${Date.now()}.tmp`);
  let created = false;
  try {
    writeFileSync(temporary, JSON.stringify(binding) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    created = true;
    renameSync(temporary, file);
    created = false;
  } finally {
    if (created) { try { unlinkSync(temporary); } catch { /* best-effort cleanup */ } }
  }
  return { ...binding, path: file };
}

export type WorkbuddyInstalled = {
  status: 'ok' | 'not_installed' | 'incomplete' | 'invalid';
  configDir: string;
  marketplaceDir: string;
  path: string;
  version: string | null;
  registered: boolean;
  installedInHost: boolean;
  mcp: boolean;
  skill: boolean;
  launcher: boolean;
  runtime: boolean;
  issues: string[];
};

function marketplaceRegisters(marketplaceDir: string, name: string): boolean {
  const marketplace = readObject(join(marketplaceDir, '.codebuddy-plugin', 'marketplace.json'));
  if (!marketplace || !Array.isArray(marketplace.plugins)) return false;
  return marketplace.plugins.some(entry => isRecord(entry) && entry.name === name && entry.source === `./${name}`);
}

function hostHasPlugin(configDir: string, name: string): boolean {
  const plugins = readObject(join(configDir, 'plugins', 'installed_plugins.json'));
  if (!plugins || !isRecord(plugins.plugins)) return false;
  const entries = plugins.plugins[`${name}@${WORKBUDDY_MARKETPLACE}`];
  return Array.isArray(entries) && entries.some(entry => isRecord(entry) && typeof entry.installPath === 'string' && existsSync(entry.installPath));
}

/**
 * Inspect only local plugin metadata and files. This never launches
 * WorkBuddy and never reads its accounts, cookies or conversation data.
 */
export function workbuddyInstalled(configDir = workbuddyConfigDir()): WorkbuddyInstalled {
  const marketplaceDir = join(configDir, 'plugins', 'marketplaces', WORKBUDDY_MARKETPLACE);
  const pluginDir = join(marketplaceDir, WORKBUDDY_PLUGIN_NAME);
  const base: WorkbuddyInstalled = {
    status: 'not_installed', configDir, marketplaceDir, path: pluginDir, version: null,
    registered: marketplaceRegisters(marketplaceDir, WORKBUDDY_PLUGIN_NAME), installedInHost: false,
    mcp: false, skill: false, launcher: false, runtime: false, issues: [],
  };
  let dirStat;
  try { dirStat = lstatSync(pluginDir); }
  catch { dirStat = undefined; }
  if (!dirStat) {
    return {
      ...base,
      status: base.registered ? 'incomplete' : 'not_installed',
      issues: base.registered ? ['local marketplace entry exists but the plugin directory is missing'] : ['WorkBuddy cn-frontier plugin is not installed in the local marketplace'],
    };
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return { ...base, status: 'invalid', issues: ['WorkBuddy local plugin path is not a regular directory'] };
  }
  const manifest = readObject(join(pluginDir, '.codebuddy-plugin', 'plugin.json'));
  if (!manifest || manifest.name !== WORKBUDDY_PLUGIN_NAME) {
    return { ...base, status: 'invalid', issues: ['WorkBuddy plugin.json is missing or has an unexpected name'] };
  }
  const version = typeof manifest.version === 'string' ? manifest.version : null;
  const mcp = readObject(join(pluginDir, 'mcp.json'));
  const servers = mcp && isRecord(mcp.mcpServers) ? mcp.mcpServers : {};
  const frontier = isRecord(servers.frontier) ? servers.frontier : null;
  const args = frontier && Array.isArray(frontier.args) ? frontier.args : [];
  const mcpOk = Boolean(frontier && frontier.type === 'stdio' && frontier.command === 'node' &&
    args.includes('${PLUGIN_ROOT}/bin/cn-frontier-mcp.mjs'));
  const skillOk = existsSync(join(pluginDir, 'skills', WORKBUDDY_PLUGIN_NAME, 'SKILL.md'));
  const launcherOk = existsSync(join(pluginDir, 'bin', 'cn-frontier-mcp.mjs'));
  const runtimeOk = existsSync(join(pluginDir, 'runtime', 'dist', 'packages', 'adapters', 'src', 'cli.js')) &&
    existsSync(join(pluginDir, 'runtime', 'profiles'));
  const registered = marketplaceRegisters(marketplaceDir, WORKBUDDY_PLUGIN_NAME);
  const installedInHost = hostHasPlugin(configDir, WORKBUDDY_PLUGIN_NAME);
  const issues: string[] = [];
  if (!mcpOk) issues.push('mcp.json does not declare the official stdio frontier connector');
  if (!skillOk) issues.push('WorkBuddy skill is missing');
  if (!launcherOk) issues.push('plugin launcher bin/cn-frontier-mcp.mjs is missing');
  if (!runtimeOk) issues.push('bundled cn-frontier runtime is missing; rebuild/reinstall the plugin');
  if (!registered) issues.push('plugin is not registered in the local marketplace');
  if (!installedInHost) issues.push('plugin is not installed/enabled in the WorkBuddy host yet; install or refresh it in the plugin market');
  return {
    ...base, version, registered, installedInHost, mcp: mcpOk, skill: skillOk,
    launcher: launcherOk, runtime: runtimeOk, issues,
    status: issues.length ? 'incomplete' : 'ok',
  };
}

export type WorkbuddyBindingStatus = {
  status: 'ok' | 'missing' | 'invalid';
  path: string;
  workspace: string | null;
  reviewMode: WorkbuddyReviewMode | null;
  detail: string;
};

export function workbuddyBindingStatus(file = workbuddyBindingPath()): WorkbuddyBindingStatus {
  try {
    const binding = readWorkbuddyBinding(file);
    if (!binding) {
      return { status: 'missing', path: file, workspace: null, reviewMode: null, detail: 'No WorkBuddy workspace binding. Run `cn-frontier workbuddy-bind --dir <project>`.' };
    }
    let ok = false;
    try { ok = lstatSync(binding.workspace).isDirectory(); } catch { ok = false; }
    if (!ok) {
      return { status: 'invalid', path: file, workspace: binding.workspace, reviewMode: binding.reviewMode, detail: 'Bound workspace directory is missing or unreadable' };
    }
    return { status: 'ok', path: file, workspace: binding.workspace, reviewMode: binding.reviewMode, detail: 'The official WorkBuddy plugin will start its MCP server in this workspace.' };
  } catch {
    return { status: 'invalid', path: file, workspace: null, reviewMode: null, detail: 'WorkBuddy workspace binding is invalid' };
  }
}

export type WorkbuddyConfigured = DshConfigured & { workspace: string | null };
export type WorkbuddyDoctorReport = {
  installed: WorkbuddyInstalled;
  binding: WorkbuddyBindingStatus;
  configured: WorkbuddyConfigured;
  connected: DshConnected;
};

/**
 * Three independent layers for the WorkBuddy plugin: files/registration,
 * project binding and credentials, then an optional live probe. Installed
 * does not imply configured; configured does not imply a request succeeds.
 */
export async function workbuddyDoctor(options: {
  cwd: string; probe?: boolean; model?: string; timeoutMs?: number; configDir?: string; home?: string;
}): Promise<WorkbuddyDoctorReport> {
  const installed = workbuddyInstalled(options.configDir);
  const bindingFile = options.home ? join(options.home, 'workbuddy-workspace.json') : workbuddyBindingPath();
  const binding = workbuddyBindingStatus(bindingFile);
  const workspace = binding.status === 'ok' ? binding.workspace : null;
  const configured = { ...dshConfigured(workspace ?? options.cwd), workspace };
  const base = { installed, binding, configured };
  if (!options.probe) {
    return {
      ...base,
      connected: {
        status: 'not_probed', requested: false,
        note: 'Not probed. Run `cn-frontier doctor --target workbuddy --probe` to send one minimal model request (may incur a small charge).',
      },
    };
  }
  if (!workspace) {
    return { ...base, connected: { status: 'skipped', requested: true, reason: 'workspace_not_bound' } };
  }
  if (configured.status !== 'ok') {
    return { ...base, connected: { status: 'skipped', requested: true, reason: 'no_usable_model' } };
  }
  return {
    ...base,
    connected: await probeDshConnectivity(workspace, { model: options.model, timeoutMs: options.timeoutMs }),
  };
}
