import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadConfig, route, liveConfig, type Config } from './profiles.js';
import { blindReview, Session, gateMode, keys, summarize, type Limits, Failure } from './engine.js';
import { sha, clean, redact, minimumEnv, digest } from './security.js';
import { Machine, append, type Final } from './state.js';
import { sealReceipt } from './delivery.js';

type ReviewOptions = Limits & {
  cwd: string; requirement: string; mode: 'fixture' | 'live'; base?: string;
  tests?: string[]; command?: string[]; risk?: string; policy?: 'auto' | 'cross_family';
  authorId?: string;
};
export type EvidenceBundle = {
  revision: string; codeHash: string; hashes: Record<string, string>;
  actual: Record<string, string>; tests: number; failed: number; skipped: number;
  exitCode: number | null; commandHash: string; outputHash: string;
};
export function counts(output: string) {
  const tap = (label: string) => {
    const matches = [...output.matchAll(new RegExp('^# ' + label + ' (\\d+)\\s*$','gm'))];
    return matches.length === 1 ? Number(matches[0][1]) : NaN;
  };
  const tests = tap('tests'), failed = tap('fail'), skipped = tap('skipped');
  if ([tests,failed,skipped].every(Number.isSafeInteger)) {
    const pending = (tap('cancelled') || 0) + (tap('todo') || 0);
    return { tests, failed, skipped: skipped + pending };
  }
  try {
    const j = JSON.parse(output);
    const values = [j.numTotalTests,j.numFailedTests,j.numPendingTests,j.numTodoTests ?? 0];
    if (values.every(n => Number.isSafeInteger(n) && n >= 0)) {
      return { tests: Number(values[0]), failed: Number(values[1]), skipped: Number(values[2]) + Number(values[3]) };
    }
  } catch { /* Unsupported reporters have no trustworthy test count. */ }
  return { tests: 0, failed: 0, skipped: 0 };
}

const lockPattern = /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)|(?:^|\.)(?:tests?|spec)\.[^/]+$/i;
const nodeTests = /\.(?:test|spec)\.[cm]?js$/i;
function workspace(options: ReviewOptions) {
  const cwd = realpathSync(options.cwd);
  const env = { ...minimumEnv(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  const git = (...args: string[]) => execFileSync('git', ['-c','core.fsmonitor=false', ...args], {
    cwd, env, timeout: 15_000, maxBuffer: 8_000_000, stdio: ['ignore','pipe','pipe'],
  });
  if (git('rev-parse','--show-prefix').toString().trim()) throw Error('run from Git root');
  const revision = git('rev-parse','--verify','--end-of-options',(options.base ?? 'HEAD') + '^{commit}').toString().trim();
  const files = git('ls-tree','-r','--name-only','-z', revision).toString().split('\0').filter(Boolean);
  const explicit = (options.tests ?? []).map(path => path.replaceAll('\\', '/').replace(/^\.\//,''));
  const locked = files.filter(f => lockPattern.test(f) || explicit.includes(f));
  if (!locked.length || explicit.some(path => !locked.includes(path))) throw new Failure('reasoning_failure','no_trusted_tests');
  const hashes: Record<string,string> = Object.fromEntries(locked.map(f => [f,sha(git('cat-file','blob',revision + ':' + f))]));
  const current = () => {
    const extra = git('ls-files','--cached','--others','--exclude-standard','-z').toString().split('\0')
      .filter(f => lockPattern.test(f) && !locked.includes(f));
    return Object.fromEntries([...locked,...extra].map(f => {
      const name = resolve(cwd, f);
      try {
        if (relative(cwd,realpathSync(name)).split(sep).join('/') !== f || !lstatSync(name).isFile()) return [f,'unsafe'];
        return [f, sha(readFileSync(name))];
      } catch { return [f,'missing']; }
    }));
  };
  const diff = () => git('diff','--no-ext-diff','--no-textconv','--no-color',revision,'--').toString();
  const untracked = () => git('ls-files','--others','--exclude-standard','-z').toString().split('\0')
    .some(f => f && !/^(?:\.cn-frontier(?:\/|\.json$)|local-profiles\/|\.env(?:\.example)?$)/.test(f)
      && (/\.(?:[cm]?[jt]sx?|py|go|rb|sh|ps1|cmd|bat|php|rs|java|kt|cs|lua|sql|c|cc|cpp|h|hpp|swift|vue|svelte|wasm|lock|toml)$/i.test(f)
      || /(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|go\.mod|requirements\.txt|Dockerfile|Makefile)$/.test(f)));
  const run = explicit.length ? explicit : locked.filter(f => nodeTests.test(f));
  const command = options.command?.length ? options.command :
    [process.versions.electron ? 'node' : process.execPath,'--test','--test-reporter=tap', ...run.map(f => './' + f)];
  const patch = diff();
  const evidence: EvidenceBundle = { revision, hashes, actual: current(), codeHash: sha(patch),
    tests: 0, failed: 0, skipped: 0, exitCode: null, commandHash: digest(command), outputHash: sha('') };
  function check() {
    if (digest(hashes) !== digest(evidence.actual)) return 'test_hash_mismatch';
    if (untracked()) return 'untracked_source_use_git_add_N';
    if (!run.length && !options.command?.length) return 'no_tests';
    const proc = spawnSync(command[0], command.slice(1), {
      cwd, env, timeout: options.timeoutMs ?? 60_000, killSignal: 'SIGKILL', shell: false,
      windowsHide: true, encoding: 'utf8', maxBuffer: 4_000_000, stdio: ['ignore','pipe','pipe'],
    });
    const stdout = proc.stdout ?? '';
    Object.assign(evidence, counts(stdout), { exitCode: proc.status, actual: current(), outputHash: sha(stdout) });
    if (digest(hashes) !== digest(evidence.actual)) return 'test_hash_mismatch';
    if (untracked() || sha(diff()) !== evidence.codeHash) return 'code_changed_during_verification';
    if (proc.error || proc.status !== 0 || evidence.failed) return 'tests_failed';
    // Node TAP emits a passing file-level subtest when no test was registered.
    // File execution alone cannot attest a behavior check.
    const files = new Set(locked.map(f => resolve(cwd,f)));
    const empty = [...stdout.matchAll(/^# Subtest: (.*)$/gm)]
      .filter(match => files.has(resolve(cwd,match[1].trim())));
    if (empty.length) evidence.tests = Math.max(0,evidence.tests-empty.length);
    if (!evidence.tests) return 'zero_tests';
    if (empty.length) return 'empty_test_file';
    if (evidence.skipped) return 'skipped_tests';
    if (!patch.trim()) return 'empty_diff';
    if (patch.length > 120_000 || /^Binary files /m.test(patch)) return 'unreviewable_diff';
    return '';
  }
  return { evidence, patch, check, stable: () => !untracked() && sha(diff()) === evidence.codeHash && digest(hashes) === digest(current()) };
}

export async function review(options: ReviewOptions) {
  const id = randomUUID();
  const trace = join(options.cwd,'.cn-frontier','review.jsonl');
  const log = (row: object) => append(trace, { id, mode: options.mode, at: new Date().toISOString(), ...row });
  const machine = new Machine((phase, reason) => log({ phase, reason }));
  let config: Config | undefined;
  let session: Session | undefined;
  let reviewMode = 'unavailable';
  let roles: {author:string; reviewer:string; authorSource:string} | undefined;
  let evidence: EvidenceBundle | undefined;
  let assessment: Awaited<ReturnType<typeof blindReview>> | undefined;
  function finish(status: Final, reason: string) {
    machine.move(status, reason);
    const payload: Record<string, unknown> = { id, mode: options.mode, status, reason, reviewMode, roles, evidence, assessment,
      ledger: summarize(session?.entries ?? []),
      ...(options.mode === 'fixture' ? { notice: 'DEMO / FIXTURE — NOT LIVE BENCHMARK' } : {}) };
    const receipt = status === 'PASSED' && evidence
      ? sealReceipt(options.cwd, { id, mode: options.mode, status, reason, reviewMode, roles, evidence, assessment })
      : undefined;
    if (receipt) payload.receipt = receipt;
    const result = clean(payload, config && options.mode === 'live' ? keys(config) : []);
    log({ result });
    return result;
  }
  try {
    if (!options.requirement.trim()) return finish('BLOCKED','requirement_required');
    config = loadConfig(options.cwd);
    if (options.mode === 'live') config = liveConfig(config);
    const plan = route(config, 'code', options.risk ?? 'high');
    if (options.authorId && config.models.filter(m=>m.id===options.authorId).length > 1) {
      return finish('BLOCKED','ambiguous_author');
    }
    const author = options.authorId ? config.models.find(m => m.id === options.authorId) : plan.author;
    if (!author) return finish('BLOCKED','unknown_author');
    const reviewer = plan.reviewer.family !== author.family ? plan.reviewer :
      config.models.find(m => m.family !== author.family) ?? plan.reviewer;
    reviewMode = gateMode(author, reviewer, 'auto');
    roles = {author:author.id, reviewer:reviewer.id, authorSource:options.authorId ? 'declared' : 'assumed_from_route'};
    machine.move('ROUTED', reviewMode);
    if (options.policy === 'cross_family' && reviewMode !== 'cross_family') {
      return finish('BLOCKED','same_family_forbidden');
    }
    machine.move('RUNNING','git_baseline');
    const repo = workspace(options);
    evidence = repo.evidence;
    machine.move('VERIFYING','locked_tests');
    const problem = repo.check();
    if (problem) return finish('REJECTED', problem);
    machine.move('REVIEWING', reviewMode);
    if (options.mode === 'live') {
      session = new Session(config, options);
      assessment = await blindReview(session, reviewer, options.requirement, redact(repo.patch, keys(config)), evidence);
      if (assessment.verdict !== 'pass') return finish('REJECTED','blocking_issues');
    }
    if (!repo.stable()) return finish('REJECTED','changed_during_review');
    return finish('PASSED', options.mode === 'fixture' ? 'fixture_checks_only' : 'review_approved');
  } catch (e) {
    const known = e instanceof Failure;
    return finish(known && e.message.includes('no_trusted_tests') ? 'REJECTED' : 'BLOCKED',
      known ? e.message : 'configuration_or_git_error');
  }
}
