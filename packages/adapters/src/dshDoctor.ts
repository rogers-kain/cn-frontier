import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Failure, Session } from '../../core/src/engine.js';
import { doctor, liveConfig, loadConfig, route } from '../../core/src/profiles.js';

/** The desktop package name is shared by the bundle manifest and the doctor. */
export const DSH_DESKTOP_PACKAGE = 'dsh-cn-frontier-desktop';

export type DshInstalled = {
  status: 'ok' | 'not_installed' | 'incomplete' | 'profile_missing' | 'invalid';
  profile: string;
  dependency: string | null;
  version: string | null;
  bundleListed: boolean;
  resolved: boolean;
  client: boolean;
  issues: string[];
};

export type DshConfigured = {
  status: 'ok' | 'missing_key' | 'invalid';
  source: 'project_config' | 'environment';
  configuredTier: number | null;
  configuredFamilies: string[] | null;
  tier: number | null;
  reviewMode: string;
  configuredReviewMode: string | null;
  models: { id: string; family: string; readiness: string; apiKeyEnv: string | null }[];
};

export type DshConnected = {
  status: 'ok' | 'failed' | 'skipped' | 'not_probed';
  requested: boolean;
  model?: string;
  family?: string;
  latencyMs?: number | null;
  returnedModel?: string | null;
  calls?: number;
  error?: string;
  detail?: string;
  reason?: string;
  note?: string;
};

export type DshDoctorReport = {
  installed: DshInstalled;
  configured: DshConfigured;
  connected: DshConnected;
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

function patchDeclares(file: string): boolean {
  try {
    const text = readFileSync(file, 'utf8');
    const escaped = DSH_DESKTOP_PACKAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('^\\s*name:\\s*[\'"]?' + escaped + '[\'"]?\\s*$', 'm').test(text);
  } catch {
    return false;
  }
}

/**
 * Inspect only the profile metadata and installed package. This never starts
 * DSH and never reads provider credentials.
 */
export function dshInstalled(profileName?: string): DshInstalled {
  const profile = profileName || process.env.DSH_PROFILE || 'desktop';
  const base: DshInstalled = {
    status: 'not_installed',
    profile,
    dependency: null,
    version: null,
    bundleListed: false,
    resolved: false,
    client: false,
    issues: [],
  };
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const profileDir = join(home, 'profiles', profile);
  if (!existsSync(profileDir)) {
    return { ...base, status: 'profile_missing', issues: ['DSH profile directory was not found'] };
  }
  const manifest = readObject(join(profileDir, 'package.json'));
  if (!manifest) {
    return { ...base, status: 'invalid', issues: ['DSH profile package.json is unreadable'] };
  }
  const dependencies = isRecord(manifest.dependencies) ? manifest.dependencies : {};
  const declared = dependencies[DSH_DESKTOP_PACKAGE];
  const dependency = typeof declared === 'string' ? declared : null;
  const dsh = isRecord(manifest.dsh) ? manifest.dsh : {};
  const profileMeta = isRecord(dsh.profile) ? dsh.profile : {};
  const bundleListed = Array.isArray(profileMeta.bundles) && profileMeta.bundles.includes(DSH_DESKTOP_PACKAGE);

  const packageDir = join(profileDir, 'node_modules', DSH_DESKTOP_PACKAGE);
  const installed = readObject(join(packageDir, 'package.json'));
  const version = installed && typeof installed.version === 'string' ? installed.version : null;
  const issues: string[] = [];
  let bundleOk = false;
  let client = false;
  if (!dependency) issues.push('profile dependencies do not declare ' + DSH_DESKTOP_PACKAGE);
  if (!bundleListed) issues.push('profile dsh.profile.bundles does not list ' + DSH_DESKTOP_PACKAGE);
  if (!installed) {
    issues.push('desktop bundle is not resolvable in the profile node_modules');
  } else {
    const meta = isRecord(installed.dsh) ? installed.dsh : {};
    const bundle = isRecord(meta.bundle) ? meta.bundle : {};
    const patch = typeof bundle.patch === 'string' ? bundle.patch : null;
    const patchFile = patch ? join(packageDir, patch) : null;
    bundleOk = Boolean(patchFile && existsSync(patchFile) && patchDeclares(patchFile));
    if (!bundleOk) issues.push('desktop bundle patch is missing or malformed');
    const clientMeta = isRecord(meta.client) ? meta.client : {};
    client = clientMeta.platform === 'web' && Array.isArray(clientMeta.inject) &&
      existsSync(join(packageDir, 'client.js'));
    if (!client) issues.push('desktop UI client is missing or not declared for web');
    const main = typeof installed.main === 'string' ? installed.main : null;
    if (!main || !existsSync(join(packageDir, main))) issues.push('compiled Cordis entry is missing');
  }
  if (issues.length) {
    return {
      ...base,
      status: dependency || installed ? 'incomplete' : 'not_installed',
      dependency,
      version,
      bundleListed,
      resolved: Boolean(installed),
      client,
      issues,
    };
  }
  return {
    ...base,
    status: 'ok',
    dependency,
    version,
    bundleListed,
    resolved: true,
    client,
    issues: [],
  };
}

/** Key presence and validated configuration, without sending a request. */
export function dshConfigured(cwd: string): DshConfigured {
  const hasProjectConfig = existsSync(join(cwd, '.cn-frontier.json'));
  const source: DshConfigured['source'] = hasProjectConfig ? 'project_config' : 'environment';
  try {
    const loaded = loadConfig(cwd);
    const report = doctor(loaded);
    const models = report.models.map(m => ({
      id: m.id,
      family: m.family,
      readiness: m.readiness,
      apiKeyEnv: m.apiKeyEnv,
    }));
    const usable = models.some(m => m.readiness === 'configured_not_probed');
    return {
      status: usable ? 'ok' : 'missing_key',
      source,
      configuredTier: report.configuredTier,
      configuredFamilies: report.configuredFamilies,
      tier: report.tier,
      reviewMode: report.reviewMode,
      configuredReviewMode: report.configuredReviewMode,
      models,
    };
  } catch {
    return {
      status: 'invalid',
      source,
      configuredTier: null,
      configuredFamilies: null,
      tier: null,
      reviewMode: 'unavailable',
      configuredReviewMode: null,
      models: [],
    };
  }
}

function safeDetail(failure: Failure): string {
  const detail = failure.message.startsWith(failure.kind + ': ')
    ? failure.message.slice(failure.kind.length + 2) : '';
  return /^[a-z][a-z0-9_]{0,63}$/.test(detail) ? detail : 'probe_failed';
}

/**
 * Send exactly one minimal chat completion to the configured routed author.
 * Success is a non-empty assistant response; the reply body is not returned or
 * persisted. Failure exposes only a stable fault class and a safe detail code.
 */
export async function probeDshConnectivity(
  cwd: string,
  options: { model?: string; timeoutMs?: number } = {},
): Promise<DshConnected> {
  let config;
  try {
    config = liveConfig(loadConfig(cwd));
  } catch {
    return { status: 'skipped', requested: true, reason: 'no_usable_model' };
  }
  const selected = options.model
    ? config.models.find(m => m.id === options.model)
    : route(config, 'code', 'low').author;
  if (!selected) {
    return { status: 'skipped', requested: true, reason: 'model_not_configured_or_not_usable' };
  }
  const session = new Session(config, { timeoutMs: options.timeoutMs ?? 30_000, retries: 0 });
  try {
    const answer = await session.ask(
      selected,
      'You are a connectivity probe. Reply with the single word OK and nothing else.',
      'Connectivity probe. Reply OK.',
      raw => raw.trim(),
      { max_tokens: 512, temperature: 0 },
      '',
      true,
    );
    const entry = session.entries.at(-1);
    if (!answer) {
      return {
        status: 'failed',
        requested: true,
        model: selected.id,
        family: selected.family,
        calls: session.entries.length,
        error: 'empty_response',
      };
    }
    return {
      status: 'ok',
      requested: true,
      model: selected.id,
      family: selected.family,
      latencyMs: entry?.ms ?? null,
      returnedModel: entry?.returnedModel ?? null,
      calls: session.entries.length,
    };
  } catch (error) {
    const failure = error instanceof Failure ? error : null;
    return {
      status: 'failed',
      requested: true,
      model: selected.id,
      family: selected.family,
      calls: session.entries.length,
      error: failure ? failure.kind : 'probe_failed',
      ...(failure ? { detail: safeDetail(failure) } : {}),
    };
  }
}

/**
 * Three independent layers: installed bundle, configured credentials and an
 * optional live connectivity probe. A positive lower layer never upgrades a
 * higher one; only an explicit --probe sends one minimal model request.
 */
export async function dshDoctor(
  options: { cwd: string; profile?: string; probe?: boolean; model?: string; timeoutMs?: number },
): Promise<DshDoctorReport> {
  const installed = dshInstalled(options.profile);
  const configured = dshConfigured(options.cwd);
  if (!options.probe) {
    return {
      installed,
      configured,
      connected: {
        status: 'not_probed',
        requested: false,
        note: 'Not probed. Run `cn-frontier doctor --target dsh --probe` to send one minimal model request (may incur a small charge).',
      },
    };
  }
  if (configured.status !== 'ok') {
    return {
      installed,
      configured,
      connected: { status: 'skipped', requested: true, reason: 'no_usable_model' },
    };
  }
  return {
    installed,
    configured,
    connected: await probeDshConnectivity(options.cwd, { model: options.model, timeoutMs: options.timeoutMs }),
  };
}
