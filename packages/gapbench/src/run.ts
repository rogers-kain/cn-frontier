import { existsSync, mkdirSync, renameSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { Machine } from '../../core/src/state.js';
import { budgetScope } from '../../core/src/spend.js';
import { compile, liveConfig, loadConfig, listProfiles, profileFor, type Config, type Model } from '../../core/src/profiles.js';
import { Session, Circuit, Failure, blindReview, gateMode, summarize, type Limits } from '../../core/src/engine.js';
import { digest, sha } from '../../core/src/security.js';
import { evaluate, listTasks, type Task } from './sandbox.js';
import { Journal, notice, type Arm, type Mode, type Row } from './trace.js';

export type RunOptions = Limits & {
  cwd: string; dir: string; mode: Mode; concurrency?: number; resume?: boolean; task?: string; signKey?: string;
};
type Plan = { id: string; task: Task; arm: Arm; series: string; baseline?: Model };
const domain = (task: Task) => ({
  instruction:'long_context', integrity:'code', tool:'plan_tool', refactor:'code', finance:'audit_strict',
} as Record<string,string>)[task.category] ?? 'code';

function planJobs(tasks: Task[], config: Config, live: boolean) {
  const plans: Plan[] = [];
  for (const task of tasks) {
    const baselines = live ? config.models : config.models.slice(0,1);
    for (const [index, model] of baselines.entries()) {
      plans.push({ id: task.id + ':base:' + index, task, arm:'single-baseline',
        series: live ? 'base ' + (index + 1) + ' · ' + model.id : 'single-baseline', baseline: model });
    }
    plans.push({ id: task.id + ':kit', task, arm:'orchestrated-kit', series:'orchestrated-kit' });
    if (live && config.reference) plans.push({ id: task.id + ':ref', task, arm:'frontier-ref',
      series:'frontier-ref', baseline: config.reference });
  }
  return plans;
}

async function runOne(job: Plan, config: Config, options: RunOptions, journal: Journal, circuit: Circuit) {
  const { id, arm, task, series } = job;
  const kit = arm === 'orchestrated-kit';
  const live = options.mode === 'live';
  const compiled = compile(config, 'ci', domain(task), 'high');
  const author = job.baseline ?? compiled.routing.author;
  const reviewer = kit ? compiled.routing.reviewer : null;
  const reviewMode = reviewer ? gateMode(author, reviewer, 'auto') : 'deterministic_only';
  const session = new Session(config, { ...options, retries: kit ? options.retries : 0 }, circuit);
  const machine = new Machine((phase, reason) => journal.step(id,phase,reason));
  let evidence: Row['evidence'];
  function finish(status: Row['status'], reason: string) {
    machine.move(status, reason);
    journal.complete({
      id, arm, task:task.id, category:task.category, series, reviewMode, author:author.id, family:author.family,
      version:author.version ?? null, reviewer:reviewer?.id ?? null, status, reason,
      malformed:session.malformed, ledger:summarize(session.entries), evidence,
    });
  }
  try {
    machine.move('ROUTED',reviewMode);
    machine.move('RUNNING', live ? 'chat_completion' : 'replay');
    let answer: unknown;
    const decode = (raw: string) => session.candidate(raw, kit, task.category === 'tool' ? task.schema : undefined, compiled.profile);
    if (live) {
      answer = await session.ask(author, kit ? compiled.prompt : 'Complete the task. Return only the requested JSON.',
        task.prompt, decode, kit ? compiled.parameters : {}, '', !kit);
    } else {
      // Feed identical responses to both arms. These are adversarial examples, never model measurements.
      const raw = task.malformed ?? JSON.stringify(/^(04|13)-/.test(task.id) ? task.bad : task.good);
      answer = decode(raw);
    }
    machine.move('VERIFYING','isolated_oracle');
    const score = await evaluate(task,answer);
    const { exitCode, tests, failed, skipped, hashes } = score;
    evidence = { exitCode, tests, failed, skipped, hashes, diffHash: sha(score.diff) };
    if (!score.passed || exitCode || !tests || failed || skipped) return finish('REJECTED',score.reason);
    machine.move('REVIEWING',live && reviewer ? reviewMode : 'deterministic_only');
    if (live && reviewer) {
      const result = await blindReview(session,reviewer,task.prompt,score.diff,evidence);
      if (result.verdict !== 'pass') return finish('REJECTED','blocking_issues');
    }
    return finish('PASSED',live ? 'passed' : 'fixture_checks_only');
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    const bad = ['schema_error','tool_error'].includes(error.kind);
    return finish(bad ? 'REJECTED' : 'BLOCKED',error.message);
  }
}

export async function runBench(options: RunOptions) {
  const { cwd, dir, mode } = options;
  const live = mode === 'live';
  const concurrency = options.concurrency ?? 2;
  if (!['live','fixture'].includes(mode) || !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16) {
    throw Error('Expected fixture/live and concurrency 1..16');
  }
  const config: Config = live ? liveConfig(loadConfig(cwd)) :
    existsSync(join(cwd,'.cn-frontier.json')) ? loadConfig(cwd) :
    { dataLevel:'public', models:[{family:'deepseek',id:'deepseek-fixture',baseUrl:'https://fixture.invalid'}] };
  const tasks = listTasks().filter(t => !options.task || t.id === options.task);
  if (!tasks.length) throw Error('No matching tasks');
  const plans = planJobs(tasks,config,live);
  const suite = digest(tasks.map(t => t.digest));
  const fingerprint = digest([suite,mode,config,listProfiles(),config.models.map(profileFor),budgetScope()?.identity,
    options.timeoutMs,options.maxCost,options.retries,
    ...['./run.js','./trace.js',...['engine','profiles','profileCatalog','profileTools','profileConfig','security','spend']
      .map(file=>'../../core/src/'+file+'.js')].map(f => sha(readFileSync(new URL(f,import.meta.url))))]);
  mkdirSync(dir,{recursive:true});
  const path = join(dir,'trace.jsonl');
  const lock = join(dir,'run.lock');
  if (options.resume && existsSync(lock)) {
    const owner = JSON.parse(readFileSync(lock,'utf8'));
    if (owner.host !== sha(hostname()) || !Number.isSafeInteger(owner.pid) || owner.pid < 1) {
      throw Error('Cannot establish previous lock owner');
    }
    // Signal 0 only checks existence. Never terminate another process.
    try { process.kill(owner.pid,0); throw Error('Benchmark is already running'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
    renameSync(lock,lock+'.stale-'+randomUUID());
  }
  writeFileSync(lock,JSON.stringify({pid:process.pid,host:sha(hostname())}),{flag:'wx'});
  try {
    if (!options.resume && existsSync(path)) {
      const previous = join(dir,'history',randomUUID());
      mkdirSync(previous,{recursive:true});
      for (const file of ['trace.jsonl','snapshot.json','pareto.svg','failures.svg','report.html']) {
        if (existsSync(join(dir,file))) renameSync(join(dir,file),join(previous,file));
      }
    }
    const journal = options.resume ? new Journal(path) : new Journal(path,{
      v:1,mode,createdAt:live ? new Date().toISOString() : null,fingerprint,suite,
      plans:plans.map(p => p.id), skipped:!live || !config.reference ? ['frontier-ref'] : [],
      watermark:live ? null : notice,
    });
    if (journal.header.fingerprint !== fingerprint) throw Error('Cannot resume a different task set, profile, budget or model configuration');
    const queue = plans.filter(p => !journal.rows.has(p.id));
    const circuit = new Circuit();
    let stopped = false;
    async function worker() {
      while (!stopped) {
        const job = queue.shift();
        if (!job) break;
        try { await runOne(job, config, options, journal, circuit); }
        catch (error) { stopped = true; throw error; }
      }
    }
    const workers = await Promise.allSettled(Array.from({length:concurrency},worker));
    for (const result of workers) if (result.status === 'rejected') throw result.reason;
    return journal.seal(dir,options.signKey);
  } finally {
    unlinkSync(lock);
  }
}
