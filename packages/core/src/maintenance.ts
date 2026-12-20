import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Session, summarize } from './engine.js'
import { budgetScope, limitedParameters, requirePrice } from './spend.js'
import { loadConfig, unavailable } from './profileConfig.js'
import { isDeepSeekDirect, isFlash, profileFor, type Profile } from './profileCatalog.js'
import { repairJson, stripThinking } from './profileTools.js'
import { digest, sha } from './security.js'
import { persistLocal, output, save, today, type Location } from './maintenanceFiles.js'

export { exportProfile, proposeUpdate, readLocalProfiles, watch } from './maintenanceFiles.js'

export type ProbeOptions = Location & {
  modelId: string
  maxBudget: number
  maxCalls: number
}

const maxInput = 8192
const baseline = '请完成独立的合成自测，仅返回指定的 JSON 对象。'
const fiscal = {
  name: 'unit_conversion',
  prompt: '本期含税收入 113 万元，税率 13%，去年收入 50 万。输出 netYuan 为本期不含税整数元，paid 为本期到账金额，缺失填“原文未提及”。不得添加其他键。',
  expected: { netYuan: 1000000, paid: '原文未提及' },
}
const nested = {
  name: 'nested_record',
  prompt: '按顺序将工单编号 007、新增 2 件，写成唯一对象，顶层 job 的字段 id 为原始字符串、count 为整数、paid 为布尔假。不得添加其他键。',
  expected: { job: { id: '007', count: 2, paid: false } },
}

function observe(raw: string, expected: object) {
  const tag = /^\s*<(think|analysis)>/i.exec(raw)?.[1].toLowerCase() ?? null
  const stripped = stripThinking(raw)
  let valid = false
  let correct = false
  try {
    JSON.parse(stripped)
    const answer: unknown = repairJson(stripped) // Also reject duplicate fields and unsafe numbers.
    valid = answer !== null && typeof answer === 'object' && !Array.isArray(answer)
    correct = isDeepStrictEqual(answer, expected)
  } catch { /* Invalid JSON is a negative observation. */ }
  return { tag, valid, correct, signature: sha(stripped) }
}

type Sample = ReturnType<typeof observe>

function authorize(options: ProbeOptions, count: number) {
  if (!Number.isSafeInteger(options.maxCalls) || options.maxCalls < count ||
      !Number.isFinite(options.maxBudget) || options.maxBudget <= 0) {
    throw new Error('Explicit positive --max-budget and sufficient --max-calls required')
  }
  const config = loadConfig(options.cwd)
  const matches = config.models.filter(model => model.id === options.modelId)
  if (matches.length !== 1) throw new Error('Choose one unambiguous configured model')
  const model = matches[0]
  const fixedReasoning = /^(?:glm-5\.4|kimi-k3\.1-pro)$/i.test(model.id)
  const flash = isDeepSeekDirect(model.baseUrl) && isFlash(model.id)
  const preferred = fixedReasoning || flash || model.id === 'deepseek-v4-pro' ? 1024 : 256
  const maxOutput = Math.min(preferred, budgetScope()?.options.maxOutput ?? preferred)
  const price = requirePrice(model)
  // Reserve all calls using the higher input rate. Never reinvest an observed cache discount.
  const amount = count * (maxInput * Math.max(price.hit, price.miss) + (maxOutput + 64) * price.output) / 1e6
  const reserved = Math.ceil(amount * 1e9) / 1e9
  if (!Number.isFinite(reserved) || reserved > options.maxBudget) throw new Error('Insufficient budget for reservation')
  const reason = unavailable(model, config.dataLevel)
  if (reason) throw new Error('Selected model unavailable: ' + reason)
  const profile = profileFor(model)
  const session = new Session({ models: [model], dataLevel: config.dataLevel }, { retries: 0, timeoutMs: 120000 })
  let calls = 0

  async function sample(task: typeof fiscal | typeof nested, system: string, temperature?: number) {
    if (calls >= count || calls >= options.maxCalls || Buffer.byteLength(system + task.prompt + model.id) > 4096) {
      throw new Error('Synthetic request exceeded the authorized envelope')
    }
    calls++
    const params = { max_tokens: maxOutput, ...(temperature === undefined ? {} : { temperature }) }
    const observation = await session.ask(model, system, task.prompt,
      raw => observe(raw, task.expected), budgetScope() ? params : limitedParameters(model, params, maxOutput), '', true)
    const entry = session.entries.at(-1)
    if (!entry || entry.hit === null || entry.miss === null || entry.output === null ||
        entry.hit + entry.miss > maxInput || entry.output > maxOutput) {
      throw new Error('Provider did not honor the usage envelope. Further calls stopped.')
    }
    return observation
  }

  function receipt() {
    const stats = summarize(session.entries)
    return { calls, reserved, cost: stats.cost, currency: price!.currency, pricingDigest: digest(price),
      modelDigest: digest([model.id, model.version ?? null]), verified: false, observedAt: new Date().toISOString() }
  }
  return { sample, receipt, model, profile, price, fixedReasoning }
}

export async function probe(options: ProbeOptions) {
  const { sample, model, profile, receipt, price, fixedReasoning } = authorize(options, 4)
  const cool: Sample[] = [], warm: Sample[] = []
  for (const group of [cool, warm, warm, cool]) {
    group.push(await sample(fiscal, baseline, fixedReasoning ? undefined : group === cool ? 0.2 : 0.8))
  }
  const samples = [...cool, ...warm]
  const jitter = [cool, warm].some(pair => pair[0].signature !== pair[1].signature)
  const temperature = fixedReasoning ? 'not_tested_fixed_reasoning' : jitter ? 'unstable' :
    cool[0].signature === warm[0].signature ? 'no_observed_difference' : 'difference_observed'
  const tags = [...new Set(samples.flatMap(x => x.tag ? [x.tag] : []))]
  const valid = samples.filter(x => x.valid).length
  const exact = samples.filter(x => x.correct).length
  const local: Profile = structuredClone(profile)
  local.modelVersion = model.version ?? model.id
  local.verified = false
  local.snapshotAt = today()
  local.pricing = { unit: 'per_million_tokens', ...price }
  if (tags.length) {
    local.patches.stripThinking = true
    local.constraints.stripTags = [...new Set([...local.constraints.stripTags, ...tags])]
  }
  if (valid < samples.length) {
    local.patches.stripFence = true
    local.patches.closeContainers = true
    local.prefixes.strict = '仅返回合法、闭合的 JSON 对象，不要加围栏。' + local.prefixes.strict
  }
  if (exact < samples.length) local.prefixes.strict = '核对金额单位并显式标出缺失字段。' + local.prefixes.strict
  if (temperature === 'difference_observed' && cool.every(s => s.correct) && !warm.every(s => s.correct)) {
    local.constraints.temperature = 0.2
    local.patches.temperature = true
  }
  local.constraints.notes = `合成探针，未核验。JSON ${valid}/4，核数 ${exact}/4，温度 ${temperature}。`
  const result = { ...receipt(), temperature, tags, valid, exact, profileFile: sha(model.id) + '.json' }
  persistLocal(options.cwd, model.id, local)
  save(join(output(options, 'probe'), 'probe.json'), result)
  return result
}

type Patch = 'modePrefix' | 'systemPatch'
const supported: Patch[] = ['modePrefix', 'systemPatch']

export async function calibrate(options: ProbeOptions & { rounds?: number; patch?: string }) {
  const rounds = options.rounds ?? 2
  if (!Number.isSafeInteger(rounds) || rounds < 2 || rounds > 10) throw new Error('Use 2 to 10 repeated rounds')
  const selected = supported.filter(patch => options.patch === undefined || patch === options.patch)
  if (!selected.length) throw new Error('Expected --patch modePrefix or systemPatch')
  const { sample, profile, receipt } = authorize(options, rounds * selected.length * 2)
  const results = []
  for (const patch of selected) {
    const task = patch === 'modePrefix' ? fiscal : nested
    const variant = baseline + '\n' + (patch === 'modePrefix' ? profile.prefixes.strict : profile.systemPatch)
    const a: boolean[] = [], b: boolean[] = []
    for (let i = 0; i < rounds; i++) {
      // Alternate the order on every round to reduce sensitivity to provider drift.
      for (const arm of i % 2 === 0 ? [a, b] : [b, a]) arm.push((await sample(task, arm === a ? baseline : variant)).correct)
    }
    const jitter = new Set(a).size > 1 || new Set(b).size > 1
    const status = jitter ? 'inconclusive_jitter' : a[0] && b[0] ? 'saturated_candidate' :
      !a[0] && b[0] ? 'retain_candidate' : 'disable_candidate'
    results.push({ task: task.name, patch, status, baseline: a, patched: b, jitter })
  }
  const result = { ...receipt(), rounds, results }
  save(join(output(options, 'calibrate'), 'calibration.json'), result)
  return result
}
