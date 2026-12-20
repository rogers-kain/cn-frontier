import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { clean, digest, redact, sha } from './security.js'
import { inferFamily, isNonChat, listProfiles, normalizeFamily, validateProfile, type Profile } from './profileCatalog.js'
import { loadConfig } from './profileConfig.js'

export type Location = { cwd: string; dir?: string }
export type ShareOptions = Location & { profile: string }

function scan(text: string) {
  if (redact(text) !== text || /\[REDACTED\]/i.test(text)) {
    throw new Error('Secret scan blocked the file. Remove private fields before export.')
  }
}

function read(file: string): unknown {
  // Only the explicitly selected JSON file, never environment files, links or a repository tree.
  if (!file.toLowerCase().endsWith('.json') || /^\.env/i.test(basename(file)) ||
      !lstatSync(file).isFile() || lstatSync(file).size > 1_048_576) throw new Error('Expected regular JSON file')
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  scan(text)
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new Error('Invalid maintenance JSON') }
  if (JSON.stringify(value) !== JSON.stringify(clean(value))) throw new Error('Secret scan blocked decoded field')
  return value
}

export function save(file: string, value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n'
  scan(text)
  const folder = dirname(file)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  if (!lstatSync(folder).isDirectory()) throw new Error('Output directory must not be a link')
  const temporary = join(folder, '.' + randomUUID() + '.tmp')
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: 'wx' })
    renameSync(temporary, file)
  } finally {
    rmSync(temporary, { force: true })
  }
}

export function output(options: Location, kind: string) {
  return resolve(options.cwd, options.dir ?? join('.cn-frontier', 'maintenance', kind))
}

export function localPath(cwd: string, modelId: string) {
  return join(cwd, 'local-profiles', sha(modelId) + '.json')
}

export function persistLocal(cwd: string, modelId: string, profile: Profile) {
  const file = localPath(cwd, modelId)
  if (existsSync(file)) {
    if (!lstatSync(dirname(file)).isDirectory()) throw new Error('Local profile folder must not be a link')
    const previous = validateProfile(read(file))
    save(join(cwd, 'local-profiles', 'history', sha(modelId), digest(previous) + '.json'), previous)
  }
  save(file, validateProfile(profile))
}

export function readLocalProfiles(cwd: string): Record<string, Profile> {
  const folder = join(cwd, 'local-profiles')
  if (!existsSync(folder)) return {}
  if (!lstatSync(folder).isDirectory()) throw new Error('Local profile directory must not be a link')
  const result: Record<string, Profile> = Object.create(null)
  for (const model of loadConfig(cwd).models) {
    const file = localPath(cwd, model.id)
    if (!existsSync(file)) continue
    const profile = validateProfile(read(file))
    if (profile.verified || profile.family !== model.family || profile.modelVersion !== (model.version ?? model.id) ||
        Object.hasOwn(result, model.id)) throw new Error('Stale or ambiguous local model profile, re-probe explicitly')
    result[model.id] = profile
  }
  return result
}

export const today = () => new Date().toISOString().slice(0, 10)

type Change = 'added' | 'changed' | 'retired'
type Offer = { id: string; version: string; family: string; previousId?: string }

function slug(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9./_:+@-]{0,255}$/i.test(value) ||
      value.endsWith('/') || value.includes('://')) throw new Error('Invalid catalog identifier')
  return value
}

function offers(value: unknown): Offer[] {
  const input = value as { data?: unknown; models?: unknown } | null
  const items = Array.isArray(input) ? input : input?.data ?? input?.models
  if (!Array.isArray(items) || items.length > 10000) throw new Error('Expected a bounded model inventory')
  const result: Offer[] = []
  const seen = new Set<string>()
  for (const raw of items as unknown[]) {
    const item = typeof raw === 'string' ? { id: raw } : raw
    if (!item || typeof item !== 'object' || !('id' in item)) throw new Error('Missing model ID')
    const id = slug(item.id)
    if (isNonChat(id)) continue
    const previousId = 'previousId' in item ? slug(item.previousId) : undefined
    const inferred = inferFamily(id)
    const family = 'family' in item && typeof item.family === 'string'
      ? normalizeFamily(item.family) : inferred ?? 'local'
    if (inferred && family !== inferred) throw new Error('Conflicting family in supply catalog')
    if (seen.has(id)) throw new Error('Duplicate model inventory entry')
    seen.add(id)
    result.push({ id, family, previousId, version: 'version' in item ? slug(item.version) : id })
  }
  if (!result.length) throw new Error('Empty chat inventory cannot establish retirement')
  return result
}

/** A local, complete inventory is required. Missing IDs only create review candidates. */
export async function watch(options: Location & { catalog: string }) {
  const supply = offers(read(resolve(options.cwd, options.catalog)))
  const templates = listProfiles()
  const previous = new Map(templates.filter(p => p.family !== 'local').map(p => [p.modelVersion, p]))
  const found = new Set<string>()
  const dir = output(options, 'watch')
  const drafts: { id: string; kind: Change; family: string; file: string; verified: false }[] = []
  const pending: { file: string; profile: Profile }[] = []
  function stage(kind: Change, id: string, version: string, base: Profile) {
    const profile = structuredClone(base)
    profile.verified = false
    profile.snapshotAt = today()
    profile.modelVersion = version
    profile.constraints.notes = '供给目录 ' + kind + '，须人工确认模型别名、能力、计价及实际可用性。'
    profile.pricing = { unit: 'per_million_tokens', hit: null, miss: null, output: null,
      currency: null, lastVerifiedAt: null, sourceNote: 'Pending manual price review' }
    const file = kind + '-' + sha(id) + '.json'
    drafts.push({ id, kind, family: profile.family, file, verified: false })
    pending.push({ file, profile: validateProfile(profile) })
  }
  for (const model of supply) {
    const prior = model.previousId ?? model.id
    const existing = previous.get(prior)
    if (model.previousId && !existing) throw new Error('Unknown catalog predecessor')
    if (existing) {
      if (existing.family !== model.family || found.has(prior)) throw new Error('Ambiguous catalog lineage')
      found.add(prior)
      if (model.version !== existing.modelVersion || model.id !== prior) {
        stage('changed', model.id, model.version, existing)
      }
    } else {
      const base = templates.find(p => p.family === model.family)
      if (!base) throw new Error('No compatible family template')
      stage('added', model.id, model.version, base)
    }
  }
  for (const [id, base] of previous) if (!found.has(id)) stage('retired', id, id, base)
  const summary = { source: 'local_inventory', inventoryDigest: digest(supply), drafts }
  for (const entry of pending) save(join(dir, entry.file), entry.profile)
  save(join(dir, 'watch.json'), summary)
  return summary
}

function patchesSvg(original: Profile, profile: Profile): string {
  // All labels are constrained by the schema. No user-supplied prose, active content or model IDs.
  const labels = Object.keys(original.patches).sort() as (keyof Profile['patches'])[]
  const rows = labels.map((name, index) => {
    const y = 94 + 28 * index
    const cell = (x: number, on: boolean) =>
      `<rect x="${x}" y="${y - 16}" width="70" height="21" rx="5" fill="${on ? '#087755' : '#536579'}"/>` +
      `<text x="${x + 35}" y="${y}" text-anchor="middle" fill="white">${on ? 'ON' : 'OFF'}</text>`
    return `<text x="24" y="${y}">${name}</text>` +
      cell(245, original.patches[name]) + cell(365, profile.patches[name])
  })
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 470 366" role="img">',
    '<title>Review draft · patch switches</title><rect width="470" height="366" fill="#f5f8fc"/>',
    '<g font-family="sans-serif" font-size="14" fill="#12233d">',
    '<text x="24" y="29" font-size="17" font-weight="bold">Patch review · ' + profile.family + '</text>',
    '<text x="248" y="61">Current</text><text x="370" y="61">Draft</text>', ...rows,
    '<text x="24" y="349">UNVERIFIED · PENDING_LIVE_RUN</text></g></svg>',
  ].join('\n')
}

async function bundle(options: ShareOptions, operation: string) {
  const profile = validateProfile(read(resolve(options.cwd, options.profile)))
  const current = listProfiles().find(p => p.family === profile.family)
  if (!current) throw new Error('Unknown profile family')
  profile.verified = false
  const dir = output(options, operation)
  const files = {
    'profile.json': JSON.stringify(profile, null, 2) + '\n',
    'patches.svg': patchesSvg(current, profile),
    'PR.md': [
      '# Review profile changes for ' + profile.family, '',
      'This is an unverified draft. Live validation remains PENDING_LIVE_RUN.', '',
      '![Review patch switches](./patches.svg)', '',
      '- [ ] Check model identity, license and date-stamped price source.',
      '- [ ] Review the profile diff, capability declarations and security scan.',
      '- [ ] Attach independent A/B repeats, fixture results and approved live evidence.',
      '- [ ] Require human approval before merging. Keep credentials out of this PR.', '',
    ].join('\n'),
  }
  const hashes = Object.fromEntries(Object.entries(files).map(([name, body]) => [name, sha(body)]))
  const manifest = { schemaVersion: 1, operation, verified: false, previous: digest(current), hashes }
  for (const body of Object.values(files)) scan(body)
  for (const [name, content] of Object.entries(files)) save(join(dir, name), content)
  save(join(dir, 'bundle.json'), manifest)
  return manifest
}

export const proposeUpdate = (options: ShareOptions) => bundle(options, 'propose-update')
export const exportProfile = (options: ShareOptions) => bundle(options, 'export-profile')
