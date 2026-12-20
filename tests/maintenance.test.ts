import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { calibrate, exportProfile, probe, proposeUpdate, readLocalProfiles, watch } from '../packages/core/src/maintenance.js'
import { listProfiles, profileFor, validateProfile, withProfiles } from '../packages/core/src/profileCatalog.js'
import { loadConfig } from '../packages/core/src/profileConfig.js'
import { compile } from '../packages/core/src/profiles.js'
import { sha } from '../packages/core/src/security.js'

function directory(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-maintenance-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return cwd
}

const modelId = 'private-v6'
const pricing = { currency: 'CNY', hit: 0.3, miss: 4, output: 8, lastVerifiedAt: '2025-01-01', sourceNote: 'offline stub' }
const correct = JSON.stringify({ netYuan: 1000000, paid: '原文未提及' })
const config = (cwd: string, baseUrl: string, priced = true, remote = false) => {
  writeFileSync(join(cwd, '.cn-frontier.json'), JSON.stringify({
    dataLevel: 'confidential', models: [{ id: modelId, family: remote ? 'qwen' : 'local',
      baseUrl, local: !remote, ...(priced ? { pricing } : {}) }],
  }))
}
type Request = { messages: { content: string }[]; model: string; temperature?: number; max_tokens: number }
type Fixture = (request: Request, i: number) => string | 'redirect' | null
async function endpoint(t: TestContext, fixture: Fixture) {
  const cwd = directory(t)
  const sent: Request[] = []
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk.toString()
    const body: Request = JSON.parse(text)
    sent.push(body)
    const result = fixture(body, sent.length - 1)
    if (result === 'redirect') {
      response.writeHead(307, { Location: '/unexpected' })
      response.end()
      return
    }
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({
      usage: result === null ? undefined : { prompt_tokens: 35, completion_tokens: 3, prompt_cache_hit_tokens: 0 },
      choices: [{ message: { content: result ?? '{}' } }],
    }))
  })
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = 'http://127.0.0.1:' + address.port + '/v1'
  config(cwd, url)
  return { sent, url, options: { cwd, modelId, maxCalls: 4, maxBudget: 1 } }
}

test('probe refuses unknown prices, bad budgets, insufficient calls, or confidential cloud before sending', async t => {
  const { options, sent, url } = await endpoint(t, () => correct)
  await assert.rejects(probe({ ...options, maxCalls: 3 }), /max-calls/)
  await assert.rejects(probe({ ...options, maxBudget: Number.NaN }), /max-budget/)
  await assert.rejects(probe({ ...options, maxBudget: 0.001 }), /reservation/)
  await assert.rejects(calibrate(options), /max-calls/)
  await assert.rejects(calibrate({ ...options, rounds: 1 }), /rounds/)
  await assert.rejects(calibrate({ ...options, patch: 'stripThinking' }), /--patch/)
  config(options.cwd, url, false)
  await assert.rejects(probe(options), /price card/)
  config(options.cwd, url, true, true)
  await assert.rejects(probe(options), /cloud_forbidden/)
  assert.equal(sent.length, 0)
})

test('probe measures synthetic observations only, drops raw text and scopes profile to a local model', async t => {
  const hidden = 'never-keep-this-model-prose'
  const { options, sent } = await endpoint(t, req =>
    '<think>' + hidden + '</think>' + (req.temperature === 0.2 ? correct : 'not-json'))
  writeFileSync(join(options.cwd, 'private.ts'), 'business-only-contents')
  const result = await probe(options)
  assert.equal(result.calls, 4)
  assert.deepEqual(sent.map(b => b.temperature), [0.2, 0.8, 0.8, 0.2])
  assert.equal(sent.every(b => b.max_tokens === 256 && b.model === modelId), true)
  assert.equal(JSON.stringify(sent).includes('business-only-contents'), false)
  assert.equal(result.valid, 2)
  assert.equal(result.exact, 2)
  assert.equal(result.temperature, 'difference_observed')
  assert.deepEqual(result.tags, ['think'])
  const local = readLocalProfiles(options.cwd)
  assert.equal(local[modelId].verified, false)
  assert.equal(local[modelId].constraints.temperature, 0.2)
  assert.equal(JSON.stringify([result, local]).includes(hidden), false)
  const source = loadConfig(options.cwd)
  const effective = withProfiles([], local, () => compile(source, 'ci', 'code', 'high'))
  assert.equal(effective.profile.modelVersion, modelId)
  assert.notEqual(profileFor(source.models[0]).modelVersion, modelId)
  await probe(options)
  const history = join(options.cwd, 'local-profiles', 'history', sha(modelId))
  assert.equal(readdirSync(history).length, 1)
  const previous = JSON.parse(readFileSync(join(history, readdirSync(history)[0]), 'utf8'))
  assert.deepEqual(previous, local[modelId])
})

test('a redirect or missing usage stops subsequent probes and writes no local profile', async t => {
  for (const output of ['redirect', null]) {
    const { sent, options } = await endpoint(t, () => output)
    await assert.rejects(probe(options))
    assert.equal(sent.length, 1)
    assert.equal(existsSync(join(options.cwd, 'local-profiles')), false)
  }
})

test('calibration alternates A/B order and marks ties, harm, saturation, gains and jitter separately', async t => {
  for (const [bits, expected] of Object.entries({
    '0000': 'disable_candidate', '1001': 'disable_candidate', '1111': 'saturated_candidate',
    '0110': 'retain_candidate', '0001': 'inconclusive_jitter',
  })) {
    const { options, sent } = await endpoint(t, (_, i) => bits[i] === '1' ? correct : '{}')
    const result = await calibrate({ ...options, patch: 'modePrefix' })
    assert.equal(result.results[0].status, expected)
    assert.equal(result.calls, 4)
    assert.deepEqual(sent.map(r => r.messages[0].content.includes('\n')), [false, true, true, false])
    assert.equal(existsSync(join(options.cwd, 'local-profiles')), false)
  }
})

test('offline inventory produces unverified draft additions, revisions, and retirement candidates', async t => {
  const cwd = directory(t)
  const catalog = 'inventory.json'
  const previous = listProfiles().find(p => p.family === 'qwen')!
  const entries = [{ id: previous.modelVersion, version: 'qwen-snapshot' }, { id: 'qwen-private' }]
  writeFileSync(join(cwd, catalog), JSON.stringify({ data: entries }))
  const { drafts } = await watch({ cwd, catalog, dir: 'out' })
  assert.equal(drafts.find(v => v.id === previous.modelVersion)?.kind, 'changed')
  assert.equal(drafts.find(v => v.id === 'qwen-private')?.kind, 'added')
  assert.ok(drafts.some(v => v.kind === 'retired'))
  for (const { file } of drafts) {
    const profile = validateProfile(JSON.parse(readFileSync(join(cwd, 'out', file), 'utf8')))
    assert.equal(profile.verified, false)
    assert.equal(profile.pricing.hit, null)
  }
  writeFileSync(join(cwd, catalog), '{"data":[]}')
  await assert.rejects(watch({ cwd, catalog }), /Empty/)
})

test('both sharing commands fail closed on decoded secrets and generate review-only artifacts', async t => {
  const cwd = directory(t)
  const profile = 'input.json'
  const source = listProfiles()[0]
  for (const action of [proposeUpdate, exportProfile]) {
    const dir = action.name
    const secret = 'sk' + '-' + 'examplekeymaterial'
    const bad = JSON.stringify({ ...source, systemPatch: secret }).replace('sk-', 'sk\\u002d')
    writeFileSync(join(cwd, profile), bad)
    await assert.rejects(action({ cwd, profile, dir }), /Secret scan/)
    assert.equal(existsSync(join(cwd, dir)), false)
    writeFileSync(join(cwd, profile), JSON.stringify({ ...source, verified: true, systemPatch: '<script>bad()</script>' }))
    const bundle = await action({ cwd, profile, dir })
    for (const [name, hash] of Object.entries(bundle.hashes)) {
      assert.equal(sha(readFileSync(join(cwd, dir, name))), hash)
    }
    const svg = readFileSync(join(cwd, dir, 'patches.svg'), 'utf8')
    assert.doesNotMatch(svg, /script|href|bad\(\)/)
    assert.match(svg, /PENDING_LIVE_RUN/)
    assert.equal(JSON.parse(readFileSync(join(cwd, dir, 'profile.json'), 'utf8')).verified, false)
  }
})

test('offline CLI maintenance lifecycle uses only the explicit loopback endpoint', async t => {
  const { sent, options: { cwd } } = await endpoint(t, req =>
    req.messages[1].content.includes('工单') ? '{"job":{"id":"007","count":2,"paid":false}}' : correct)
  const cli = fileURLToPath(new URL('../packages/adapters/src/cli.js', import.meta.url))
  const run = async (...args: string[]) => {
    const env = { HOME: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd, TMPDIR: cwd, SystemRoot: process.env.SystemRoot }
    const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args],
      { cwd, env, windowsHide: true, timeout: 30000, shell: false })
    return stdout
  }
  const target = ['--target', 'ci', '--model', modelId]
  const auth = ['--max-calls', '4', '--max-budget', '1']
  await assert.rejects(run('update', '--probe', ...target), /max-budget/)
  await run('update', ...target, '--dry-run')
  assert.equal(sent.length, 0)
  await run('update', '--probe', ...target, ...auth)
  assert.equal(sent.length, 4)
  const compiled = JSON.parse(await run('compile', '--target', 'ci'))
  assert.equal(compiled.profile.modelVersion, modelId)
  await run('calibrate', '--model', modelId, '--rounds', '2', '--max-budget', '1', '--max-calls', '8')
  const results = JSON.parse(readFileSync(join(cwd, '.cn-frontier/maintenance/calibrate/calibration.json'), 'utf8'))
  assert.deepEqual(results.results.map((v: { status: string }) => v.status), ['saturated_candidate', 'saturated_candidate'])
  writeFileSync(join(cwd, 'catalog.json'), '{"data":[{"id":"qwen-revision"}]}')
  await run('watch', '--catalog', 'catalog.json')
  for (const op of ['propose-update', 'export-profile']) {
    await run(op, '--profile', 'local-profiles/' + sha(modelId) + '.json', '--out', op)
    assert.ok(existsSync(join(cwd, op, 'bundle.json')))
  }
  assert.equal(sent.length, 12)
})
