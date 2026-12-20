import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { flashSnapshot, inferFamily, isDeepSeekDirect, isFlash, isNonChat, normalizeFamily, resourceRoot, validDay, type Pricing } from './profileCatalog.js';
import { redact } from './security.js';

export interface Model {
  id: string;
  family: string;
  baseUrl: string;
  apiKeyEnv?: string;
  local?: boolean;
  speedClass?: 'fast' | 'balanced' | 'flagship';
  version?: string;
  pricing?: Pricing;
  cacheHitCeiling?: boolean;
}
export interface Config {
  models: Model[];
  reference?: Model;
  dataLevel: 'public' | 'internal' | 'sensitive' | 'confidential';
}
export interface InitOptions {
  mode: 'single' | 'multi' | 'aggregator';
  baseUrl?: string;
  model?: string;
  family?: string;
  models?: string;
  apiKeyEnv?: string;
  local?: boolean;
  probe?: boolean;
  dataLevel?: Config['dataLevel'];
}

function object(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(k => !keys.includes(k))) {
    throw new Error('Invalid configuration or unexpected field; never store credentials here');
  }
}
function safe(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 2048
    && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value) && redact(value) === value;
}
function validatePrice(raw: unknown) {
  object(raw, ['currency', 'hit', 'miss', 'output', 'lastVerifiedAt', 'sourceNote']);
  if (!safe(raw.currency) || !/^[A-Z]{3}$/.test(raw.currency)
    || !safe(raw.lastVerifiedAt) || !validDay(raw.lastVerifiedAt)
    || !safe(raw.sourceNote)
    || [raw.hit, raw.miss, raw.output].some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
    throw new Error('Incomplete rate card; use per-million-token rates and a dated source');
  }
  return raw as unknown as Pricing;
}

export function isLoopback(baseUrl: string) {
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname); }
  catch { return false; }
}
function endpoint(base: unknown, aggregator = false): string {
  if (!safe(base) || !/^https?:\/\/[a-z0-9._:[\]-]+(?:\/[a-z0-9._~/-]*)?$/i.test(base)
    || /\/\.{1,2}(?:\/|$)/.test(base)) throw new Error('Invalid baseUrl; omit credentials and query strings');
  let url: URL;
  try { url = new URL(base); } catch { throw new Error('Invalid baseUrl'); }
  if (url.protocol !== 'https:' && !isLoopback(base)) throw new Error('HTTPS required outside loopback');
  const path = url.pathname.replace(/\/+$/, '');
  return url.origin + (path || (aggregator ? '/v1' : ''));
}

function checkKeyEnv(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Z][A-Z0-9_]{0,80}_API_KEY$/.test(value)) {
    throw new Error('Use an environment variable name ending in _API_KEY');
  }
}
function validId(value: unknown): value is string {
  return safe(value) && /^[a-z0-9][a-z0-9./_:+@-]{0,255}$/i.test(value)
    && !value.endsWith('/') && !isNonChat(value);
}
function model(raw: unknown, reference = false): Model {
  object(raw, ['id', 'family', 'baseUrl', 'apiKeyEnv', 'local', 'version', 'pricing', 'speedClass', 'cacheHitCeiling']);
  if (!validId(raw.id) || !safe(raw.family)) throw new Error('Expected a chat model ID and family');
  const baseUrl = endpoint(raw.baseUrl);
  const family = reference ? raw.family.toLowerCase() : normalizeFamily(raw.family);
  if (raw.local !== undefined && typeof raw.local !== 'boolean') throw new Error('Invalid local flag');
  if (raw.local && (!isLoopback(baseUrl) || /(?:^|[-:])cloud(?:$|[-:])/i.test(raw.id))) {
    throw new Error('Local requires a trusted loopback deployment with local weights');
  }
  const inferred = inferFamily(raw.id);
  if (!reference && ((inferred && inferred !== family) || (family === 'local' && !raw.local))) {
    throw new Error('Declared family conflicts with the model ID or deployment');
  }
  const result: Model = { id: raw.id, family, baseUrl };
  // Only the official API maps the release name to this rolling alias.
  // Preserve third-party deployment names byte-for-byte.
  if (!reference && family==='deepseek' && isFlash(raw.id)) {
    result.speedClass = 'fast';
    if (!raw.id.includes('/') && isDeepSeekDirect(baseUrl)) {
      result.id = 'deepseek-flash';
      result.version = flashSnapshot;
    }
  }
  if (raw.speedClass !== undefined) {
    const speed = raw.speedClass;
    if (speed !== 'fast' && speed !== 'balanced' && speed !== 'flagship') throw new Error('Invalid speedClass');
    result.speedClass = speed;
  }
  if (raw.apiKeyEnv !== undefined) {
    checkKeyEnv(raw.apiKeyEnv);
    result.apiKeyEnv = raw.apiKeyEnv;
  }
  if (raw.local !== undefined) result.local = raw.local;
  if (raw.version !== undefined) {
    if (!safe(raw.version)) throw new Error('Invalid version');
    result.version = raw.version;
  }
  if (raw.pricing !== undefined) result.pricing = validatePrice(raw.pricing);
  if (raw.cacheHitCeiling !== undefined) {
    if (typeof raw.cacheHitCeiling !== 'boolean' || !result.pricing || result.pricing.hit !== result.pricing.miss) {
      throw Error('Uncertain cache pricing requires the full input rate as ceiling');
    }
    result.cacheHitCeiling = raw.cacheHitCeiling;
  }
  return result;
}

export function validateConfig(raw: unknown): Config {
  object(raw, ['models', 'reference', 'dataLevel']);
  if (!Array.isArray(raw.models) || !raw.models.length || raw.models.length > 256) {
    throw new Error('Expected 1 to 256 model mappings');
  }
  const models = raw.models.map(m => model(m));
  if (new Set(models.map(m => JSON.stringify([m.baseUrl, m.id.toLowerCase()]))).size !== models.length) {
    throw new Error('Duplicate model endpoint mapping');
  }
  const { dataLevel } = raw;
  if (dataLevel !== 'public' && dataLevel !== 'internal' && dataLevel !== 'sensitive' && dataLevel !== 'confidential') {
    throw new Error('Invalid dataLevel');
  }
  const result: Config = { models, dataLevel };
  if (raw.reference !== undefined) result.reference = model(raw.reference, true);
  return result;
}

export function unavailable(m: Model, level: Config['dataLevel']): string | undefined {
  if (level === 'confidential' && (!m.local || !isLoopback(m.baseUrl))) return 'cloud_forbidden';
  if (/REPLACE-/i.test(m.id) || new URL(m.baseUrl).hostname.endsWith('.invalid')) return 'placeholder';
  if (m.apiKeyEnv ? !Object.hasOwn(process.env, m.apiKeyEnv) : !m.local) return 'missing_key';
  return;
}
export function liveConfig(raw: Config): Config {
  const config = validateConfig(raw);
  const models = config.models.filter(m => !unavailable(m, config.dataLevel));
  if (!models.length) throw new Error('No usable models; check keys, local deployment and dataLevel');
  const result: Config = { models, dataLevel: config.dataLevel };
  if (config.reference && !unavailable(config.reference, config.dataLevel)) result.reference = config.reference;
  return result;
}

const vendors = [
  ['deepseek', 'deepseek-flash', 'https://api.deepseek.com', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL'],
  ['qwen', 'qwen4-max', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'DASHSCOPE_API_KEY', 'QWEN_BASE_URL'],
  ['glm', 'glm-5.4', 'https://open.bigmodel.cn/api/paas/v4', 'ZHIPU_API_KEY', 'GLM_BASE_URL'],
  ['kimi', 'kimi-k3.1-pro', 'https://api.moonshot.cn/v1', 'MOONSHOT_API_KEY', 'KIMI_BASE_URL']
] as const;
function direct() {
  return vendors.map(([family, id, baseUrl, apiKeyEnv, env]) => ({
    family, id, baseUrl: process.env[env] || baseUrl, apiKeyEnv
  }));
}
function localModel(url?: string, id = 'qwen3:8b', family?: string): Model {
  const baseUrl = endpoint(url || process.env.OLLAMA_BASE_URL || process.env.VLLM_BASE_URL || 'http://127.0.0.1:11434', true);
  return { id, family: family || inferFamily(id) || 'local', baseUrl, local: true };
}

const aggregatorUrl = 'CN_FRONTIER_AGGREGATOR_BASE_URL';
const aggregatorKey = 'CN_FRONTIER_AGGREGATOR_API_KEY';
type Preset = { baseUrl: string; models: Record<string, string> };
const { presets: bundled }: { presets: Record<string, Preset> } =
  JSON.parse(readFileSync(join(resourceRoot, 'presets', 'aggregators.json'), 'utf8'));
const presetScope = new AsyncLocalStorage<Record<string, Preset>>();
const availablePresets = () => presetScope.getStore() ?? bundled;
/** Call only after the update verifier has authenticated and validated the preset pack. */
export function withPresets<T>(value: unknown, fn: () => T): T {
  object(value, ['schemaVersion', 'mapping', 'presets']);
  if (!value.presets || typeof value.presets !== 'object') throw new Error('Missing preset pack');
  for (const key of Object.keys(bundled)) {
    if (!Object.hasOwn(value.presets, key)) throw new Error('Incomplete preset pack');
  }
  return presetScope.run(structuredClone(value.presets) as Record<string, Preset>, fn);
}
function presetFor(baseUrl: string) {
  const presets = availablePresets();
  const host = new URL(baseUrl).hostname;
  if (host.endsWith('.maas.aliyuncs.com') || host.startsWith('dashscope.')) return presets.bailian;
  if (host === new URL(presets.ark.baseUrl).hostname) return presets.ark;
  if (host === new URL(presets.siliconflow.baseUrl).hostname) return presets.siliconflow;
  return presets.oneapi;
}
function mappings(input: string) {
  return input.split(',').map(pair => {
    const [family, id, ...extra] = pair.split('=').map(x => x.trim());
    if (!family || !id || extra.length) throw new Error('Expected e.g. --models deepseek=foo,qwen=bar');
    return { family: normalizeFamily(family), id };
  });
}

function aggregate(options: InitOptions): Model[] {
  const presets = availablePresets();
  // A key alone conveys no destination. A preset update must never select a recipient implicitly.
  const explicitUrl = options.baseUrl || process.env[aggregatorUrl];
  const baseUrl = endpoint(explicitUrl || (options.local ? 'http://127.0.0.1:11434' : 'https://oneapi.example.invalid'), true);
  const apiKeyEnv = options.apiKeyEnv || aggregatorKey;
  const chosen = options.models ? mappings(options.models) :
    Object.entries((explicitUrl ? presetFor(baseUrl) : presets.oneapi).models).map(([family, id]) => ({ family, id }));
  return chosen.map(m => options.local ? { ...m, baseUrl, local: true, apiKeyEnv: options.apiKeyEnv } : { ...m, baseUrl, apiKeyEnv });
}

function initial(options: InitOptions): Model[] {
  const defaults = direct();
  if (options.mode === 'aggregator') return aggregate(options);
  if (options.mode === 'multi') {
    if (!options.models) return defaults;
    return mappings(options.models).map(({ family, id }) => {
      const vendor = defaults.find(m => m.family === family);
      if (!vendor) throw new Error('For additional direct endpoints edit .cn-frontier.json');
      return { ...vendor, id };
    });
  }
  if (options.local) return [{ ...localModel(options.baseUrl, options.model, options.family), apiKeyEnv: options.apiKeyEnv }];
  const known = options.family ? normalizeFamily(options.family) : inferFamily(options.model || '');
  if (options.model && !known) throw new Error('Opaque or ambiguous model ID; provide --family');
  const fallback = known ? defaults.find(m => m.family === known) :
    defaults.find(m => Object.hasOwn(process.env, m.apiKeyEnv)) ?? defaults[0];
  if (!fallback && !(known && options.model && options.baseUrl && options.apiKeyEnv)) {
    throw new Error('Provide --model, --family, --base-url and --api-key-env for this deployment');
  }
  return [{
    family: known || fallback!.family, id: options.model || fallback!.id,
    baseUrl: options.baseUrl || fallback!.baseUrl, apiKeyEnv: options.apiKeyEnv || fallback!.apiKeyEnv
  }];
}

export function loadConfig(cwd: string): Config {
  const path = join(cwd, '.cn-frontier.json');
  if (existsSync(path)) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); }
    catch { throw new Error('Cannot read .cn-frontier.json as JSON'); }
    return validateConfig(raw);
  }
  const models: Model[] = direct().filter(m => Object.hasOwn(process.env, m.apiKeyEnv));
  if (process.env[aggregatorUrl] && Object.hasOwn(process.env, aggregatorKey)) models.push(...aggregate({ mode: 'aggregator' }));
  if (process.env.OLLAMA_BASE_URL || process.env.VLLM_BASE_URL) models.push(localModel());
  return validateConfig({ dataLevel: 'public', models: models.length ? models : [direct()[0]] });
}

// Never retry discovery against another host and never copy a response body into diagnostics.
async function discover(sample: Model, level: Config['dataLevel']): Promise<Model[]> {
  if (unavailable({ ...sample, id: 'discovery' }, level)) return [];
  const key = sample.apiKeyEnv ? process.env[sample.apiKeyEnv] : undefined;
  if (sample.apiKeyEnv && !key?.trim()) return [];
  const response = await fetch(`${sample.baseUrl}/models`, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(5000), redirect: 'error'
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return [];
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const data of response.body) {
    bytes += data.byteLength;
    if (bytes > 1_048_576) return [];
    chunks.push(Buffer.from(data));
  }
  const raw = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {data?: unknown};
  if (!Array.isArray(raw.data)) return [];
  const found = new Map<string, Model>();
  for (const item of raw.data as unknown[]) {
    if (!item || typeof item !== 'object' || !('id' in item) || !validId(item.id)) continue;
    const family = inferFamily(item.id);
    if (!family || found.has(family) || (key && item.id.includes(key))) continue;
    found.set(family, { ...sample, family, id: item.id });
  }
  return [...found.values()];
}

export async function initConfig(cwd: string, options: InitOptions) {
  const file = join(cwd, '.cn-frontier.json');
  if (existsSync(file)) throw new Error('.cn-frontier.json exists; refusing to overwrite');
  const config = validateConfig({ models: initial(options), dataLevel: options.dataLevel ?? 'public' });
  let discovery = 'not_requested';
  const auto = !options.baseUrl && Boolean(process.env[aggregatorUrl]);
  if (options.mode === 'aggregator' && !options.models && (options.probe ?? auto)) {
    const explicit = Boolean(options.baseUrl || process.env[aggregatorUrl]);
    const models = explicit ? await discover(config.models[0], config.dataLevel).catch(() => []) : [];
    if (models.length) {
      config.models = validateConfig({ ...config, models }).models;
      discovery = 'matched';
    } else discovery = 'fallback_template';
  }
  const template = join(cwd, '.env.example');
  if (!existsSync(template)) {
    let text = readFileSync(join(resourceRoot, '.env.example'), 'utf8');
    if (options.apiKeyEnv && !text.includes(`${options.apiKeyEnv}=`)) {
      checkKeyEnv(options.apiKeyEnv);
      text += `\n${options.apiKeyEnv}=\n`;
    }
    writeFileSync(template, text, { flag: 'wx' });
  }
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { config, discovery };
}
