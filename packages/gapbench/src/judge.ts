import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import type { Submission } from './corpus.js'
import type { Verdict } from './sandbox.js'

function reject(reason: string): Verdict {
  return { reason, tests: 1, failed: 1 }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function judge({ problem, oracle, candidate }: Submission): Promise<Verdict> {
  if (!record(candidate)) return reject('schema_error')
  if (problem.schema) {
    const { Ajv } = await import('ajv')
    const validate = new Ajv({ strict: true, ownProperties: true }).compile(problem.schema)
    if (!validate(candidate)) return reject('schema_error')
    if (!isDeepStrictEqual(oracle.response, candidate)) return { tests: 2, failed: 1, reason: 'assertion_failed' }
    return { tests: 2, failed: 0, reason: 'passed' }
  }
  const { sources, editable } = problem
  if (!sources || !editable || !oracle.checks?.length) return reject('judge_error')
  const patch = candidate.files
  if (!record(patch) || Object.keys(candidate).length !== 1) return reject('schema_error')
  for (const key of Object.keys(patch)) {
    if (!editable.includes(key)) return reject(Object.hasOwn(sources, key) ? 'locked_file_changed' : 'forbidden_path')
  }
  if (editable.some(key => typeof patch[key] !== 'string' || !patch[key])) return reject('schema_error')
  const code = { ...sources }
  for (const key of editable) code[key] = patch[key] as string
  const { gradeCode } = await import('./isolate.js')
  return gradeCode(code, editable, oracle, oracle.checks)
}

try {
  const result = await judge(JSON.parse(readFileSync('submission.json', 'utf8')) as Submission)
  process.stdout.write(JSON.stringify(result))
  process.exitCode = result.failed === 0 ? 0 : 1
} catch {
  process.stdout.write(JSON.stringify(reject('judge_error')))
  process.exitCode = 2
}
