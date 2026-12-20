import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadTask, sha, type Problem, type Task } from './corpus.js'

export { listTasks, type Task } from './corpus.js'

export interface Score {
  passed: boolean
  reason: string
  tests: number
  failed: number
  skipped: number
  exitCode: number
  hashes: Record<string, string>
  diff: string
}

export type Verdict = Pick<Score, 'reason' | 'tests' | 'failed'>

const judge = fileURLToPath(new URL('./judge.js', import.meta.url))
const sizeLimit = 64 * 1024

function bounded(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object') return true
  return depth < 64 && Object.values(value).every(child => bounded(child, depth + 1))
}

function lines(text: string, prefix: string): string[] {
  if (text === '') return []
  const result = text.replace(/\n$/, '').split('\n').map(line => prefix + line)
  if (!text.endsWith('\n')) result.push('\\ No newline at end of file')
  return result
}

// A complete replacement per changed file. Only host-approved names ever enter headers.
function changes(problem: Problem, candidate: unknown): string {
  const files = (candidate as { files?: Record<string, unknown> } | null)?.files
  const names = problem.editable ?? ['answer.json']
  return names.flatMap(name => {
    const old = problem.sources?.[name] ?? ''
    const replacement = problem.sources ? files?.[name] : JSON.stringify(candidate, null, 2) + '\n'
    if (typeof replacement !== 'string' || old === replacement) return []
    const del = lines(old, '-'), add = lines(replacement, '+')
    return [
      '--- ' + (old.length ? 'a/' + name : '/dev/null'), '+++ b/' + name,
      '@@ -' + (old.length ? '1' : '0') + ',' + del.filter(x => x.startsWith('-')).length +
      ' +1,' + add.filter(x => x.startsWith('+')).length + ' @@',
      ...del, ...add,
    ]
  }).join('\n')
}

function runJudge(cwd: string): Promise<{ verdict: Verdict; exitCode: number }> {
  // No provider keys, project settings, PATH or NODE_OPTIONS reach the process.
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  return new Promise(resolve => {
    execFile(process.execPath, ['--max-old-space-size=224', judge], {
      cwd, env, shell: false, windowsHide: true, timeout: 15_000, killSignal: 'SIGKILL',
      encoding: 'utf8', maxBuffer: 16_384,
    }, (error, stdout) => {
      const timeout = error?.killed === true && error.signal === 'SIGKILL'
      const exitCode = error ? typeof error.code === 'number' ? error.code : timeout ? 124 : 125 : 0
      try {
        const verdict = JSON.parse(stdout) as Verdict
        if (Number.isSafeInteger(verdict.tests) && verdict.tests > 0 &&
            Number.isSafeInteger(verdict.failed) && verdict.failed >= 0 && verdict.failed <= verdict.tests &&
            (exitCode === 0) === (verdict.failed === 0 && verdict.reason === 'passed')) {
          resolve({ verdict, exitCode })
          return
        }
      } catch { /* Missing or malformed output is never evidence of success. */ }
      resolve({ verdict: { tests: 1, failed: 1, reason: timeout ? 'timeout' : 'judge_error' }, exitCode })
    })
  })
}

export async function evaluate(task: Task, candidate: unknown): Promise<Score> {
  const { problem, oracle, hashes, task: trusted } = loadTask(task.id)
  if (trusted.digest !== task.digest) throw new Error('Task snapshot changed: ' + task.id)
  const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-gap-'))
  try {
    let body: string | undefined
    try { body = JSON.stringify(candidate) } catch { /* Invalid input will fail in the child. */ }
    const decoded = body && Buffer.byteLength(body) <= sizeLimit ? JSON.parse(body) as unknown : null
    const safe = bounded(decoded) ? decoded : null
    const input = JSON.stringify({ problem, oracle, candidate: safe })
    const path = join(cwd, 'submission.json')
    writeFileSync(path, input, { flag: 'wx', mode: 0o600 })
    const { verdict, exitCode } = await runJudge(cwd)
    const intact = sha(readFileSync(path)) === sha(input) && loadTask(task.id).task.digest === trusted.digest
    if (!intact) return {
      passed: false, reason: 'locked_file_changed', tests: 1, failed: 1, skipped: 0, exitCode, hashes, diff: '',
    }
    return {
      ...verdict, passed: exitCode === 0 && verdict.failed === 0,
      skipped: 0, exitCode, hashes, diff: changes(problem, safe),
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 4, retryDelay: 75 })
  }
}
