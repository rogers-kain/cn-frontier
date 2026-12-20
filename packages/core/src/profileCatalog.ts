import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';

export const resourceRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const directory = join(resourceRoot, 'profiles');
export const capabilities = [
  'code', 'plan_tool', 'long_context', 'extract', 'audit_strict', 'cn_prose', 'vision_structured'
] as const;
export type Capability = (typeof capabilities)[number];
export interface Pricing {
  currency: string;
  hit: number;
  miss: number;
  output: number;
  lastVerifiedAt: string;
  sourceNote: string;
}
export interface Profile {
  schemaVersion: 1;
  family: string;
  verified: boolean;
  supportsToolCalling: boolean;
  supportsReasoning: boolean;
  supportsImageInput: boolean;
  supportsJsonMode: boolean;
  patches: {
    systemPatch: boolean;
    modePrefix: boolean;
    stripThinking: boolean;
    stripFence: boolean;
    closeContainers: boolean;
    safeCoercion: boolean;
    retryFeedback: boolean;
    compactContext: boolean;
    temperature: boolean;
  };
  modelVersion: string;
  snapshotAt: string;
  idPattern: string;
  capabilities: Capability[];
  constraints: {
    temperature: number | null;
    concurrency: number | null;
    rpm: number | null;
    notes: string;
    stripTags: string[];
  };
  systemPatch: string;
  prefixes: { strict: string; prose: string };
  repair: { stripFence: boolean; closeContainers: boolean; safeCoercion: boolean; maxRetries: number };
  context: { preserve: string[]; drop: 'oldest_first' };
  pricing: { unit: 'per_million_tokens'; sourceNote: string }
    & { [K in keyof Pricing]: Pricing[K] | null };
}

export function validDay(value: string) {
  return /^\d{4}-\d\d-\d\d$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

const ajv = new Ajv({ strict: true, ownProperties: true });
const validate = ajv.compile<Profile>(JSON.parse(readFileSync(join(directory, 'schema.json'), 'utf8')));
export function validateProfile(raw: unknown): Profile {
  if (!validate(raw)) throw new Error(`Invalid profile: ${ajv.errorsText(validate.errors)}`);
  const { sourceNote, unit, ...rates } = raw.pricing;
  const fields = Object.values(rates);
  if (fields.some(value => value === null) && fields.some(value => value !== null)) {
    throw new Error('Pricing must be complete or entirely unknown');
  }
  if (!validDay(raw.snapshotAt) || (rates.lastVerifiedAt !== null && !validDay(rates.lastVerifiedAt))) {
    throw new Error('Expected a calendar date (YYYY-MM-DD)');
  }
  // Only bounded prefix patterns are supported. No repetitions or lookarounds
  // from a profile feed can impose unbounded regex work during discovery.
  if (/[*+{}\\]|\(\?(?!:)|\)\?\?/.test(raw.idPattern)) throw new Error('Unsupported model ID pattern');
  try { new RegExp(raw.idPattern, 'i'); } catch { throw new Error('Invalid model ID pattern'); }
  return raw;
}

export function validateProfiles(dir = directory): Profile[] {
  const profiles = readdirSync(dir).sort().filter(f => f.endsWith('.json') && f !== 'schema.json')
    .map(f => validateProfile(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
  if (!profiles.length || new Set(profiles.map(p => p.family)).size !== profiles.length) {
    throw new Error('Profile directory must contain unique families');
  }
  return profiles;
}

function catalog(profiles: Profile[], local: Record<string, Profile>) {
  const patterns = profiles.map(p => ({ family: p.family, test: new RegExp(p.idPattern, 'i') }));
  return { profiles, local, patterns };
}
const defaults = catalog(validateProfiles(), {});
const scope = new AsyncLocalStorage<ReturnType<typeof catalog>>();
const active = () => scope.getStore() ?? defaults;
export const listProfiles = () => structuredClone(active().profiles);

/** Scoped overrides do not leak across nested or concurrent client requests. */
export function withProfiles<T>(profiles: Profile[], local: Record<string, Profile>, fn: () => T): T {
  const merged = new Map(active().profiles.map(p => [p.family, p]));
  const overlays = structuredClone(profiles).map(validateProfile);
  if (new Set(overlays.map(p => p.family)).size !== overlays.length) throw new Error('Duplicate profile family');
  for (const p of overlays) merged.set(p.family, p);
  const overrides = structuredClone(local);
  for (const p of Object.values(overrides)) validateProfile(p);
  return scope.run(catalog([...merged.values()], overrides), fn);
}

export const flashSnapshot = 'DeepSeek-V4.1-Flash-1214';
export const isFlash = (id:string) =>
  /^deepseek(?:-flash|-v4-flash(?:-vision-exp)?|-?v4[.]1-?flash(?:-1214)?)$/i.test(id.split('/').at(-1) ?? '');
export const isDeepSeekDirect = (url:string) => /^https:\/\/api[.]deepseek[.]com(?:\/v1)?\/?$/i.test(url);

export function profileFor(model: { family: string; id: string; version?:string; baseUrl?:string }): Profile {
  const local = active().local;
  const family = normalizeFamily(model.family);
  const profile = Object.hasOwn(local, model.id) && local[model.id].family === family
    ? local[model.id] : lookup(family);
  const out = structuredClone(profile);
  if (family==='deepseek') {
    out.modelVersion = model.version ?? model.id;
    if (/^deepseek-v4-pro(?:-|$)/i.test(model.id.split('/').at(-1) ?? '')) {
      out.supportsImageInput = false;
      out.capabilities = out.capabilities.filter(c=>c!=='vision_structured');
    }
    if (isFlash(model.id) && isDeepSeekDirect(model.baseUrl ?? '')) {
      out.modelVersion = model.version ?? flashSnapshot;
    }
  }
  return out;
}
const aliases = new Map([
  ['deepseekai', 'deepseek'], ['tongyi', 'qwen'], ['qwq', 'qwen'], ['qvq', 'qwen'],
  ['zhipu', 'glm'], ['chatglm', 'glm'], ['zai', 'glm'], ['moonshot', 'kimi'],
  ['moonshotai', 'kimi'], ['doubao', 'seed'], ['doubaoseed', 'seed'],
  ['tencenthunyuan', 'hunyuan'], ['hy', 'hunyuan'], ['ollama', 'local'], ['vllm', 'local']
]);

// Inspect the final slug, never the provider path, endpoint, credential or owner field.
export function isNonChat(id: string) {
  return /(?:^|[-_.:])(?:embeddings?|rerank(?:er)?|asr|tts|ocr|images?|video|audio|moderation|guard|whisper|ttsfast)(?:$|[-_.:0-9])/i
    .test(id.split('/').at(-1) ?? '');
}

export function inferFamily(id: string): string | undefined {
  if (id.length > 256 || isNonChat(id)) return;
  const { patterns } = active();
  const slug = id.split('/').at(-1) ?? '';
  const families = patterns.filter(p => p.test.test(slug));
  // Do not silently elevate ambiguous derivatives (e.g. R1-Distill-Qwen) to independent auditors.
  if (families.length !== 1 || families[0].family === 'local') return;
  const name = families[0].family;
  const tokens = slug.split(/[-_.:]/);
  if (tokens.some(token => patterns.some(p => p.family !== name && p.family !== 'local' && p.test.test(token)))) return;
  return name;
}

export function normalizeFamily(name: string): string {
  const lower = name.trim().toLowerCase();
  const canonical = aliases.get(lower.replace(/[\s._-]/g, '')) ?? inferFamily(lower) ?? lower;
  if (!active().profiles.some(p => p.family === canonical)) throw new Error('Unsupported family; declare the underlying family');
  return canonical;
}

export function lookup(family: string): Profile {
  const name = normalizeFamily(family);
  const profile = active().profiles.find(p => p.family === name);
  if (!profile) throw new Error('Missing profile');
  return profile;
}
