import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  WORKBUDDY_MARKETPLACE, WORKBUDDY_PLUGIN_NAME, bindWorkbuddyWorkspace,
  workbuddyBindingPath, workbuddyBindingStatus, workbuddyConfigDir,
  type WorkbuddyBindingStatus, type WorkbuddyReviewMode,
} from './workbuddyDoctor.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolve only the production dependency closure actually used by the CLI at
 * runtime. pnpm keeps real packages in .pnpm and links them from node_modules,
 * so each package's siblings are resolved from the real package directory
 * rather than copying the entire workspace node_modules or dev dependencies.
 */
function runtimeDependencies(root: string, names: string[]): { name: string; dir: string }[] {
  const found = new Map<string, string>();
  const visit = (name: string, baseNodeModules: string) => {
    if (found.has(name)) return;
    const dir = realpathSync(join(baseNodeModules, name));
    found.set(name, dir);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
    const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.optionalDependencies ?? {}) });
    const parentNodeModules = name.startsWith('@') ? dirname(dirname(dir)) : dirname(dir);
    for (const dep of deps) {
      let base = parentNodeModules;
      if (!existsSync(join(base, dep))) base = join(root, 'node_modules');
      if (!existsSync(join(base, dep))) throw new Error(`Missing runtime dependency: ${dep} (required by ${name})`);
      visit(dep, base);
    }
  };
  for (const name of names) visit(name, join(root, 'node_modules'));
  return [...found].map(([name, dir]) => ({ name, dir }));
}

/**
 * Build the official WorkBuddy local plugin next to the host marketplace and
 * register it there. This is the same directory layout and marketplace entry
 * shape as WorkBuddy's bundled skill-plugin-creator. The installer never
 * edits accounts, credentials, conversations or installed plugin state.
 */
export function installWorkbuddyPlugin(
  packageRoot: string,
  options: { configDir?: string; workspace?: string; reviewMode?: WorkbuddyReviewMode; home?: string } = {},
): { status: 'ok'; marketplaceDir: string; pluginDir: string; version: string; registered: boolean; binding: WorkbuddyBindingStatus; notes: string[] } {
  const root = resolve(packageRoot);
  const template = join(root, 'packages', 'adapters', 'workbuddy-plugin', WORKBUDDY_PLUGIN_NAME);
  if (!existsSync(join(template, '.codebuddy-plugin', 'plugin.json'))) {
    throw new Error('WorkBuddy plugin template is missing from this package');
  }
  if (!existsSync(join(root, 'dist', 'packages', 'adapters', 'src', 'cli.js'))) {
    throw new Error('Built runtime is missing; run `pnpm build` before installing the WorkBuddy plugin');
  }
  for (const required of ['profiles', 'presets']) {
    if (!existsSync(join(root, required))) throw new Error(`Runtime resource directory is missing: ${required}`);
  }
  const configDir = resolve(options.configDir ?? workbuddyConfigDir());
  let configStat;
  try { configStat = lstatSync(configDir); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    mkdirSync(configDir, { recursive: true });
    configStat = lstatSync(configDir);
  }
  if (!configStat.isDirectory()) throw new Error('WorkBuddy config path is not a directory');
  const marketplaceDir = join(configDir, 'plugins', 'marketplaces', WORKBUDDY_MARKETPLACE);
  for (const dir of [join(configDir, 'plugins'), join(configDir, 'plugins', 'marketplaces'), marketplaceDir]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) mkdirSync(dir, { recursive: true });
    else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`WorkBuddy marketplace path is not a regular directory: ${dir}`);
  }
  const pluginDir = join(marketplaceDir, WORKBUDDY_PLUGIN_NAME);
  const existing = lstatSync(pluginDir, { throwIfNoEntry: false });
  if (existing && (existing.isSymbolicLink() || !existing.isDirectory())) {
    throw new Error('Existing WorkBuddy cn-frontier plugin path is not a regular directory');
  }
  const marketplaceFile = join(marketplaceDir, '.codebuddy-plugin', 'marketplace.json');
  let marketplace: Record<string, unknown>;
  if (existsSync(marketplaceFile)) {
    try {
      const raw: unknown = JSON.parse(readFileSync(marketplaceFile, 'utf8'));
      if (!isRecord(raw)) throw new Error('not an object');
      if (raw.plugins !== undefined && !Array.isArray(raw.plugins)) throw new Error('plugins is not an array');
      marketplace = raw;
    } catch {
      throw new Error('Existing WorkBuddy local marketplace.json is unreadable; refusing to overwrite it');
    }
  } else {
    marketplace = { name: WORKBUDDY_MARKETPLACE, description: `${WORKBUDDY_MARKETPLACE} marketplace (auto-generated)`, plugins: [] };
  }
  if (!Array.isArray(marketplace.plugins)) marketplace.plugins = [];
  const stamp = `${process.pid}-${Date.now()}`;
  const staging = join(marketplaceDir, `.${WORKBUDDY_PLUGIN_NAME}-staging-${stamp}`);
  const backup = join(marketplaceDir, `.${WORKBUDDY_PLUGIN_NAME}-backup-${stamp}`);
  let movedOld = false;
  let placedNew = false;
  let version = '';
  const notes: string[] = [];
  try {
    cpSync(template, staging, { recursive: true });
    const runtime = join(staging, 'runtime');
    mkdirSync(join(runtime, 'dist'), { recursive: true });
    cpSync(join(root, 'dist', 'packages'), join(runtime, 'dist', 'packages'), { recursive: true });
    cpSync(join(root, 'profiles'), join(runtime, 'profiles'), { recursive: true });
    cpSync(join(root, 'presets'), join(runtime, 'presets'), { recursive: true });
    for (const file of ['package.json', '.env.example', 'release.json']) {
      if (existsSync(join(root, file))) cpSync(join(root, file), join(runtime, file));
    }
    for (const dep of runtimeDependencies(root, ['ajv', 'quickjs-emscripten-core', '@jitl/quickjs-wasmfile-release-sync'])) {
      const dest = join(runtime, 'node_modules', dep.name);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(dep.dir, dest, { recursive: true });
    }
    const manifest = JSON.parse(readFileSync(join(staging, '.codebuddy-plugin', 'plugin.json'), 'utf8')) as { name?: unknown; version?: unknown; description?: unknown };
    if (manifest.name !== WORKBUDDY_PLUGIN_NAME || typeof manifest.version !== 'string') {
      throw new Error('WorkBuddy plugin template manifest is invalid');
    }
    version = manifest.version;
    const entry = {
      name: WORKBUDDY_PLUGIN_NAME,
      source: `./${WORKBUDDY_PLUGIN_NAME}`,
      description: typeof manifest.description === 'string' ? manifest.description : '',
      version: manifest.version,
    };
    const plugins = marketplace.plugins as unknown[];
    const index = plugins.findIndex(item => isRecord(item) && (item.source === entry.source || item.name === entry.name));
    if (index >= 0 && isRecord(plugins[index])) plugins[index] = { ...(plugins[index] as Record<string, unknown>), ...entry };
    else plugins.push(entry);
    if (existing) {
      renameSync(pluginDir, backup);
      movedOld = true;
    }
    renameSync(staging, pluginDir);
    placedNew = true;
    const marketplaceTemp = join(marketplaceDir, '.codebuddy-plugin', `.marketplace-${stamp}.tmp`);
    mkdirSync(join(marketplaceDir, '.codebuddy-plugin'), { recursive: true });
    writeFileSync(marketplaceTemp, JSON.stringify(marketplace, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(marketplaceTemp, marketplaceFile);
  } catch (error) {
    try { if (placedNew) rmSync(pluginDir, { recursive: true, force: true }); } catch { /* best-effort rollback */ }
    try { if (movedOld && existsSync(backup)) renameSync(backup, pluginDir); } catch { notes.push('rollback of previous plugin directory failed'); }
    try { if (existsSync(staging)) rmSync(staging, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    throw error;
  }
  if (movedOld) { try { rmSync(backup, { recursive: true, force: true }); } catch { notes.push('old plugin backup could not be removed'); } }
  if (options.workspace) {
    bindWorkbuddyWorkspace(options.workspace, { reviewMode: options.reviewMode, home: options.home });
  }
  const bindingFile = options.home ? join(options.home, 'workbuddy-workspace.json') : workbuddyBindingPath();
  const binding = workbuddyBindingStatus(bindingFile);
  notes.push('The plugin is registered in the local marketplace. Install or enable it in WorkBuddy\'s plugin market to load it into the host.');
  return {
    status: 'ok', marketplaceDir, pluginDir, version,
    registered: true, binding, notes,
  };
}
