import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface Task {
  id: string
  category: string
  prompt: string
  good: unknown
  bad: unknown
  malformed?: string
  schema?: object
  digest: string
}

export interface Problem {
  id: string
  category: string
  request: string
  editable?: string[]
  sources?: Record<string, string>
  schema?: Record<string, unknown>
}

export interface Check {
  module: string
  name: string
  args: unknown[]
  returns?: unknown
  throws?: string
  replace?: Record<string, string>
}

export interface Oracle {
  checks?: Check[]
  imports?: Record<string, string[]>
  forbid?: string[]
  response?: unknown
}

export interface Submission {
  problem: Problem
  oracle: Oracle
  candidate: unknown
}

const root = fileURLToPath(new URL('../../../../packages/gapbench/tasks/', import.meta.url))
const idPattern = /^[0-9]{2,3}-[a-z0-9]+(?:-[a-z0-9]+)*$/
const filePattern = /^[a-z][a-z0-9-]*(?:\.test)?\.ts$/
const taskFiles = ['fixtures.json', 'lock.json', 'oracle.json', 'task.json']
const executable = ['corpus.js', 'sandbox.js', 'judge.js', 'isolate.js']
export const sha = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex')

function requireFile(path: string): Buffer {
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular task file')
  return readFileSync(path)
}

function validate(problem: Problem, oracle: Oracle, id: string): void {
  const { sources, editable, schema } = problem
  if (problem.id !== id || !problem.request || !problem.category) throw new Error('Invalid task: ' + id)
  if (schema && 'response' in oracle && !sources && !editable && !oracle.checks) return
  if (!sources || schema || !editable?.length || !oracle.checks?.length ||
      new Set(editable).size !== editable.length ||
      !Object.keys(sources).every(name => filePattern.test(name) && typeof sources[name] === 'string') ||
      !editable.every(name => Object.hasOwn(sources, name) && !name.endsWith('.test.ts'))) {
    throw new Error('Invalid code fixture: ' + id)
  }
  for (const check of oracle.checks) {
    if (!Object.hasOwn(sources, check.module.replace(/\.js$/, '.ts')) ||
        !/^[a-zA-Z_$][\w$]*$/.test(check.name) || !Array.isArray(check.args) ||
        (('returns' in check) === ('throws' in check))) throw new Error('Invalid assertion: ' + id)
  }
}

function prompt(problem: Problem): string {
  if (problem.schema) {
    return [problem.request, '仅返回满足此 JSON Schema 的一个 JSON 对象，禁止 Markdown、解释、额外字段。',
      JSON.stringify(problem.schema)].join('\n')
  }
  return [
    problem.request,
    '请以 TypeScript 5.9 strict + noUnusedLocals 实现。仅返回一个 JSON 对象 {"files":{"文件名":"完整源码"}}，不要附解释或围栏。',
    'files 必须且只能包含以下全部文件：' + problem.editable?.join(', ') + '。其他文件与测试只读。',
    '仅允许确定性的同步纯函数与当前文件集内的静态导入（使用 ./文件名.js）。不要使用 any、@ts 指令、三斜线指令、动态执行、时间、随机数、宿主 API 或修改参数。',
    ...Object.entries(problem.sources ?? {}).map(([name, code]) => '--- ' + name + '\n' + code),
  ].join('\n')
}

function catalog(base: string): Record<string, string> {
  return JSON.parse(requireFile(join(base, 'catalog.json')).toString()) as Record<string, string>
}

/** A checked-out, reviewed manifest is the trust anchor. It is never accepted from a model. */
export function loadTask(id: string, base = root) {
  if (!idPattern.test(id) || !lstatSync(join(base, id)).isDirectory()) throw new Error('Unknown task')
  const folder = join(base, id)
  const lock = requireFile(join(folder, 'lock.json'))
  if (catalog(base)[id] !== sha(lock) || readdirSync(folder).sort().join('/') !== taskFiles.join('/')) {
    throw new Error('Task inventory changed: ' + id)
  }
  const hashes: Record<string, string> = {}
  const locked = JSON.parse(lock.toString()) as Record<string, string>
  hashes['lock.json'] = sha(lock)
  function read<T>(name: string): T {
    const bytes = requireFile(join(folder, name))
    hashes[name] = sha(bytes)
    if (hashes[name] !== locked[name]) throw new Error('SHA-256 mismatch: ' + id + '/' + name)
    return JSON.parse(bytes.toString()) as T
  }
  const problem = read<Problem>('task.json')
  const oracle = read<Oracle>('oracle.json')
  const fixtures = read<Pick<Task, 'good' | 'bad' | 'malformed'>>('fixtures.json')
  validate(problem, oracle, id)
  if (!('good' in fixtures && 'bad' in fixtures)) throw new Error('Missing response pair for ' + id)
  for (const [name, source] of Object.entries(problem.sources ?? {})) {
    if (!problem.editable?.includes(name)) hashes[name] = sha(source)
  }
  for (const name of executable) hashes[name] = sha(requireFile(fileURLToPath(new URL(name, import.meta.url))))
  const task: Task = {
    id, category: problem.category, prompt: prompt(problem), good: fixtures.good, bad: fixtures.bad,
    malformed: fixtures.malformed, schema: problem.schema, digest: sha(JSON.stringify(hashes)),
  }
  return { task, problem, oracle, hashes }
}

export function checkCatalog(base: string): Task[] {
  const ids = Object.keys(catalog(base)).sort()
  if (!ids.length || [...ids, 'catalog.json'].sort().join('/') !== readdirSync(base).sort().join('/')) {
    throw new Error('GapBench catalog changed')
  }
  return ids.map(id => loadTask(id, base).task)
}

export function listTasks(): Task[] {
  return checkCatalog(root)
}
