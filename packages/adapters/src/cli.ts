#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { initConfig, loadConfig, liveConfig, doctor, compile, route, validateConfig, validateProfiles, compactContext, repairJson, type Config } from '../../core/src/profiles.js';
import { scanProject, clean, redact } from '../../core/src/security.js';
import { review } from '../../core/src/review.js';
import { withBudget } from '../../core/src/spend.js';
import { assist, assistBrief, prepare, prepareBrief } from '../../core/src/assist.js';
import { adaptive, checkAdaptive, prepareAdaptive } from '../../core/src/adaptive.js';
import { prepareReuse,reuse } from '../../core/src/reuse.js';
import { keys, Session } from '../../core/src/engine.js';
import { checkTask, parseAnswer } from '../../core/src/work.js';
import { runBench } from '../../gapbench/src/run.js';
import { readSnapshot } from '../../gapbench/src/trace.js';
import { serve } from './mcp.js';
import { report } from './report.js';
import { drift } from './drift.js';
import { HarnessDetector, hostName } from './detect.js';
import { update, rollback, withInstalled } from './update.js';
import { exportRules } from './exporters.js';
import { dshDoctor } from './dshDoctor.js';
import { bindWorkbuddyWorkspace, workbuddyDoctor, type WorkbuddyReviewMode } from './workbuddyDoctor.js';
import * as maintenance from '../../core/src/maintenance.js';
import { readMode, setMode, currentMode, type FrontierMode } from '../../core/src/mode.js';
import { autoEvidenceCheck, bareStamp, deliveryStatus } from '../../core/src/delivery.js';

const help = `cn-frontier 0.4.0   ·   Node 22+   ·   defaults to offline fixture

  init --single [--local --model qwen3:8b] | --aggregator [--probe | --no-probe] | --multi
       [--models deepseek=id,qwen=id] [--base-url URL] [--api-key-env NAME] [--data-level LEVEL]
  doctor [--target HOST] [--host-version X.Y.Z]
  doctor --target dsh [--profile NAME] [--probe [--model ID] [--timeout-ms N]]
       Reports DSH bundle installation, configured credentials and (only with
       --probe) one minimal live chat completion. --probe may incur a small charge.
  doctor --target workbuddy [--probe [--model ID] [--timeout-ms N]]
       Reports the official WorkBuddy local plugin, project binding, configured
       credentials and (only with --probe) one minimal live chat completion.
  workbuddy-bind [--dir PROJECT] [--review-mode fixture|live]
       Bind the official WorkBuddy plugin's stdio connector to one trusted project.
       fixture is the default; live allows real cross-family review via that plugin.
  profile validate [--dir PATH]
  [profile] compile --target HOST [--task code] [--risk high] [--goal efficiency] [--out DIR]
       [--models-path FILE --host-version X.Y.Z --apply] [--context FILE] [--tool-json FILE --schema FILE]
  mcp
  mode [bare|guarded|status]   Inspect or switch this workspace delivery mode.
       bare: answer directly only — no reviews, tests or receipts. guarded: default review workflow.
       CN_FRONTIER_MODE=bare|guarded overrides the workspace setting for one process tree.
  evidence-check [--risk low|medium|high] [--requirement TEXT]
       Run the local deterministic evidence check once when tracked Node tests exist; prints the delivery stamp (exit 0 = current/pass/nothing to run, 1 = tests failed, 2 = error). Fixture only, never a live review.
  stamp                        Print the current delivery stamp for this workspace (always exit 0).
  delivery-check               Pre-delivery gate: exit 0 only when a valid receipt is bound to the current code and tests; otherwise exit 1.
  host-run --target workbuddy|opencode (--input TASK.json | --brief PUBLIC.txt) [--config TRUSTED.json]
       [--goal quality|efficiency] [--strategy auto|balanced|execute] [--model AUTHOR_ID] [--require-cross-family]
       [--compact-host]  WorkBuddy only. Use restricted task instructions in this session.
       [--mode live --runtime auto|ABSOLUTE_PATH --config TRUSTED.json --max-budget CNY --max-calls N
        --budget-file PATH --max-output N]  Public tasks only. Default is an offline plan.
  reuse --input CONTRACT.json --source PROGRAM.json [--rows NEW.json --sha256 APPROVED_HASH]
  assist (--brief REQUEST.txt | --input TASK.json) [--goal quality|efficiency] [--model ID]
       [--config TRUSTED.json] [--require-cross-family]
       [--strategy execute|balanced|adaptive|compact|cascade|auto|focus]
       [--draft off|low|1024|2048  (focus --input only)]
       [--mode live --max-budget CNY --max-calls N --max-output N --budget-file PATH]
  review --requirement TEXT [--base HEAD] [--author ID] [--policy cross_family]
       [--mode fixture|live] [--tests a.test.js,b.test.js] [-- node --test --test-reporter=tap]
  bench run --mode fixture|live [--resume] [--concurrency 2] [--task ID] [--sign-key PEM] [--out DIR]
       [--max-budget CNY --max-calls N --max-output N --budget-file PATH]
  report [--mode fixture|live] [--trace FILE] [--out DIR] [--readme README.md] [--public-key PEM]
  drift --before FILE --after FILE [--out FILE]
  update [--target HOST] [--dry-run] [--source DIR --sha256 HASH] [--probe --model ID --max-budget N --max-calls N]
  rollback
  watch --catalog FILE | calibrate --model ID --max-budget N --max-calls N [--rounds N] [--patch NAME]
  propose-update --profile FILE | export-profile --profile FILE

Targets: dsh, workbuddy, opencode, cline, claude-code, mcp, ci, generic.
Run only in a trusted repository. Review executes local tests. No secrets on the command line.`;

const cwd = process.cwd();
const bools = ['help','single','multi','aggregator','probe','no-probe','local','resume','dry-run','apply','require-cross-family','compact-host'];
const strings = ['base-url','model','models','api-key-env','family','data-level','dir','target','client','task','goal',
  'risk','out','models-path','host-version','requirement','base','author','tests','policy','mode','concurrency',
  'sign-key','trace','readme','before','after','public-key','source','sha256','max-calls','max-budget','rounds',
  'patch','catalog','profile','timeout-ms','max-cost','retries','context','tool-json','schema','budget-file','max-output','input','strategy','brief','rows','config','draft','runtime','review-mode'];
const print = (data:unknown) => process.stdout.write(JSON.stringify(clean(data),null,2)+'\n');

async function main() {
  const args = process.argv.slice(2);
  const delimiter = args.indexOf('--');
  const command = delimiter === -1 ? undefined : args.splice(delimiter).slice(1);
  const {values,positionals,tokens} = parseArgs({args,allowPositionals:true,strict:true,tokens:true,
    options:Object.fromEntries([...bools.map(k=>[k,{type:'boolean' as const}]),
      ...strings.map(k=>[k,{type:'string' as const}])])});
  // Each option is scalar. Never resolve conflicting authorizations by argument order.
  const seen=new Set<string>();
  for (const token of tokens) if (token.kind==='option') {
    if (seen.has(token.name)) throw Error('Invalid command: repeated option');
    seen.add(token.name);
  }
  const v: Record<string,unknown> = values;
  const str = (k:string) => typeof v[k] === 'string' ? v[k] as string : undefined;
  const required = (k:string) => { const val = str(k); if (!val) throw Error('Required --' + k); return val; };
  const flag = (k:string) => v[k] === true;
  const number = (k:string, fallback?:number) => {
    if (str(k) === undefined) return fallback;
    const n = Number(required(k));
    if (!Number.isFinite(n) || n < 0 || (!['max-cost','max-budget'].includes(k) && !Number.isSafeInteger(n))) {
      throw Error('Invalid --' + k);
    }
    return n;
  };
  const op = positionals.join(' ');
  if (!op || flag('help')) { console.log(help); return; }
  if (positionals[0] === 'mode') {
    if (command) throw Error('Invalid mode command');
    if (positionals.length > 2 || Object.keys(v).some(k => k !== 'help')) throw Error('Usage: cn-frontier mode [bare|guarded|status]');
    const target = positionals[1] ?? 'status';
    if (target !== 'bare' && target !== 'guarded' && target !== 'status') throw Error('Invalid mode (expected bare, guarded or status)');
    if (target === 'status') {
      print({ ...readMode(cwd), changed: false });
    } else {
      const status = setMode(cwd, target as FrontierMode);
      print({ ...status, changed: status.mode === target });
    }
    return;
  }
  if (positionals[0] === 'workbuddy-bind') {
    if (command || positionals.length > 1 || Object.keys(v).some(k => k !== 'dir' && k !== 'review-mode')) {
      throw Error('Usage: cn-frontier workbuddy-bind [--dir PROJECT] [--review-mode fixture|live]');
    }
    const reviewMode = str('review-mode');
    if (reviewMode !== undefined && reviewMode !== 'fixture' && reviewMode !== 'live') throw Error('Invalid --review-mode (expected fixture or live)');
    const bound = bindWorkbuddyWorkspace(resolve(str('dir') ?? cwd), { reviewMode: reviewMode as WorkbuddyReviewMode | undefined });
    print({ status: 'ok', ...bound });
    return;
  }
  if (positionals[0] === 'evidence-check' || positionals[0] === 'stamp' || positionals[0] === 'delivery-check') {
    const deliveryOp = positionals[0];
    const allowed = deliveryOp === 'evidence-check' ? ['risk','requirement'] : [];
    if (command || positionals.length > 1 || Object.keys(v).some(k => !allowed.includes(k))) {
      throw Error(`Usage: cn-frontier ${deliveryOp}${deliveryOp === 'evidence-check' ? ' [--risk low|medium|high] [--requirement TEXT]' : ''}`);
    }
    if (deliveryOp === 'evidence-check') {
      const riskOpt = str('risk') ?? 'high';
      if (!['low','medium','high'].includes(riskOpt)) throw Error('Invalid --risk');
      try {
        if (currentMode(cwd) === 'bare') {
          print({ mode: 'bare', ran: false, reason: 'bare_mode', skipped: true, stamp: bareStamp('bare_mode') });
          return;
        }
      } catch {
        print({ mode: 'unreadable', ran: false, reason: 'mode_unreadable', skipped: true, stamp: bareStamp('mode_unreadable') });
        return;
      }
      const checked = await autoEvidenceCheck(cwd, { risk: riskOpt as 'low' | 'medium' | 'high', requirement: str('requirement') });
      const reviewResult = checked.result as { status?: unknown; reason?: unknown; reviewMode?: unknown; receipt?: unknown } | undefined;
      print({ ran: checked.ran, reason: checked.reason, stamp: checked.stamp,
        ...(reviewResult ? { review: { status: reviewResult.status, reason: reviewResult.reason,
          reviewMode: reviewResult.reviewMode, receipt: reviewResult.receipt ?? null } } : {}) });
      if (checked.ran && checked.stamp.tier === 'bare') process.exitCode = 1;
      else if (!checked.ran && !['receipt_current','no_related_tests','not_git_workspace','no_workspace'].includes(checked.reason)) process.exitCode = 2;
      return;
    }
    const stamp = deliveryStatus(cwd, { full: true });
    print({ stamp });
    if (deliveryOp === 'delivery-check' && stamp.tier === 'bare') process.exitCode = 1;
    return;
  }
  if (str('review-mode') !== undefined) throw Error('--review-mode is only supported for workbuddy-bind');
  const requireGuarded = (operation: string) => {
    if (currentMode(cwd) === 'bare') {
      throw Error(`Bare mode is on: ${operation} is disabled. Run "cn-frontier mode guarded" to restore the review workflow.`);
    }
  };
  const modeReport = () => { try { return readMode(cwd); } catch { return { mode: 'unreadable' }; } };
  if (op==='host-run') {
    const live=str('mode')==='live';
    const permitted=['input','brief','target','config','model','goal','mode','require-cross-family','strategy','compact-host',
      ...(live?['runtime','max-calls','max-budget','max-output','budget-file']:['dry-run'])];
    if(command||Object.keys(v).some(k=>!permitted.includes(k))||
      (str('mode')!==undefined&&!live&&str('mode')!=='fixture'))throw Error('Invalid host-run options');
    const goal=str('goal')??'quality';
    if(goal!=='quality'&&goal!=='efficiency')throw Error('Invalid --goal');
    if((str('input')!==undefined)===(str('brief')!==undefined))throw Error('Select exactly one --input or --brief');
    if(live)for(const key of ['max-budget','max-calls','runtime','config'])required(key);
    if (live) requireGuarded('billable host-run');
    const strategy=str('strategy')??'auto';
    if(strategy!=='balanced'&&strategy!=='execute'&&strategy!=='auto')throw Error('Invalid host strategy');
    const {hostRun}=await import('./hostRun.js');
    const result=await withInstalled(cwd,maintenance.readLocalProfiles(cwd),()=>hostRun({
      cwd,target:required('target'),input:str('input'),brief:str('brief'),live,goal,strategy,compact:flag('compact-host'),
      config:str('config'),runtime:str('runtime'),model:str('model'),cross:flag('require-cross-family'),
      ...(live?{budget:{amount:number('max-budget')!,maxCalls:number('max-calls')!,maxOutput:number('max-output',4096)!,
        path:str('budget-file')===undefined?join(cwd,'.cn-frontier','host-spend.json'):required('budget-file')}}:{})}));
    print(result);
    if('status' in result)process.exitCode=result.status==='blocked'?2:result.status==='completed'?0:1;
    return;
  }
  if(str('runtime')!==undefined)throw Error('--runtime requires host-run');
  if(flag('compact-host'))throw Error('--compact-host requires host-run');
  if (op==='reuse') {
    if (command || Object.keys(v).some(k=>!['input','source','rows','sha256'].includes(k)) ||
        (str('rows')===undefined)!==(str('sha256')===undefined)) throw Error('Reuse requires paired --rows and --sha256');
    function readObject(option:string) {
      const file=required(option);
      try {
        const stat=lstatSync(file);
        if(!stat.isFile()||stat.size>65536) throw Error();
        return parseAnswer(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file)));
      } catch { throw Error('Expected a bounded UTF-8 JSON object for --'+option); }
    }
    const contract=readObject('input');
    const {program}=readObject('source');
    if(str('rows')===undefined) return print({mode:'offline',calls:0,...prepareReuse(contract,program)});
    const data=readObject('rows');
    if(Object.keys(data).join()!=='rows') throw Error('Expected an object with only rows');
    return print(await reuse(contract,program,data.rows,required('sha256')));
  }
  if (str('rows')!==undefined) throw Error('--rows is only supported for reuse');
  if (op!=='assist' && (str('config')!==undefined||str('draft')!==undefined||flag('require-cross-family'))) throw Error('Invalid assist options');
  if (command && op !== 'review') throw Error('Only review accepts an executable after --');
  const mode = str('mode') ?? 'fixture';
  if (mode !== 'fixture' && mode !== 'live') throw Error('Invalid --mode');
  const risk = str('risk') ?? 'high';
  if (!['low','medium','high'].includes(risk)) throw Error('Invalid --risk');
  const goal = str('goal') ?? 'quality';
  if (goal !== 'quality' && goal !== 'efficiency') throw Error('Invalid --goal');
  const level = str('data-level') as Config['dataLevel'] | undefined;
  const task = str('task') ?? 'code';
  const target = str('target') ?? str('client');
  const hostVersion = str('host-version');
  const output = str('out');
  const profile = str('profile');
  const limits = {timeoutMs:number('timeout-ms'),maxCost:number('max-cost'),retries:number('retries')};
  if (limits.timeoutMs !== undefined && (limits.timeoutMs < 1 || limits.timeoutMs > 3_600_000)) throw Error('Invalid timeout');
  const root = join(cwd,'.cn-frontier',mode);
  const pinned = str('public-key') ? readFileSync(required('public-key'),'utf8') : undefined;
  if (flag('apply') && flag('dry-run')) throw Error('Choose --apply or --dry-run');
  if (flag('probe') && flag('no-probe')) throw Error('Conflicting probe flags');
  if (str('mode')==='fixture' && (op==='calibrate' || (op==='update' && flag('probe')))) {
    throw Error('Explicit fixture mode forbids billable budget operations');
  }
  const budgetFlags = ['budget-file','max-output','max-calls','max-budget'];
  if (budgetFlags.some(k=>str(k)!==undefined)) {
    const maintenanceOp = op === 'calibrate' || (op === 'update' && flag('probe'));
    if (!maintenanceOp && op !== 'bench run' && op !== 'assist') {
      throw Error('Budget options require live bench, live assist, update --probe or calibrate');
    }
    if (str('budget-file') !== undefined) required('budget-file');
    if (maintenanceOp && str('max-output') !== undefined && !str('budget-file')) {
      throw Error('--max-output requires --budget-file');
    }
  }
  const budget = () => {
    if (!str('max-calls') || !str('max-budget')) throw Error('Explicit --max-calls and --max-budget required');
    return {cwd,modelId:required('model'),maxBudget:number('max-budget')!,maxCalls:number('max-calls')!};
  };
  const cumulative = async <T>(stage:string, action:()=>Promise<T>):Promise<T> => {
    const enabled = stage==='assist' || str('budget-file') !== undefined || (stage==='bench' &&
      ['max-budget','max-calls','max-output'].some(k=>str(k)!==undefined));
    if (!enabled) return action();
    if (!str('max-budget') || !str('max-calls')) throw Error('Explicit --max-budget and --max-calls required');
    if (stage==='bench' && mode!=='live') throw Error('Use a budget only with live bench runs');
    const path = resolve(str('budget-file') ?? join(cwd,'.cn-frontier',stage==='assist'?'assist-spend.json':'spend.json'));
    const result = await withBudget({path,phase:stage,amount:number('max-budget')!,maxCalls:number('max-calls')!,
      maxOutput:number('max-output',4096)!,currency:'CNY'},action);
    process.stderr.write(JSON.stringify({budget:result.budget})+'\n');
    return result.result;
  };

  if (op === 'rollback') return print(rollback(cwd));
  if (op === 'update') {
    const options = {cwd,target,hostVersion,source:str('source'),sha256:str('sha256'),dryRun:flag('dry-run')};
    if (flag('probe')) {
      requireGuarded('update --probe');
      if (options.dryRun) throw Error('Separate --probe from --dry-run');
      const args = budget();
      update({...options,dryRun:true}); // Authenticate the release before any billable operation.
      print(await cumulative('probe',()=>maintenance.probe(args)));
    }
    const wb = !options.dryRun && new HarnessDetector().detect(target,hostVersion).host === 'workbuddy'
      ? (await import('./workbuddy.js')).workbuddy : undefined;
    return print(update({...options,local:maintenance.readLocalProfiles(cwd),workbuddyExport:wb}));
  }
  const locals = ['init','report','drift','watch','propose-update','export-profile'].includes(op) ? {} : maintenance.readLocalProfiles(cwd);
  return withInstalled(cwd,locals,async () => {
    switch (op) {
      case 'init': {
        if (flag('probe')) requireGuarded('init --probe');
        const choices = (['single','multi','aggregator'] as const).filter(flag);
        if (!choices.length && process.stdin.isTTY) {
          const rl = createInterface({input:process.stdin,output:process.stdout});
          try {
            const answer = (await rl.question('1 单模型 / 2 聚合网关 / 3 多厂商 [1] ')).trim();
            choices.push(answer === '2' ? 'aggregator' : answer === '3' ? 'multi' : 'single');
          } finally { rl.close(); }
        }
        if (choices.length > 1) throw Error('Select one initialization mode');
        const {config,discovery} = await initConfig(cwd,{mode:choices[0] ?? 'single',local:flag('local'),
          family:str('family'),baseUrl:str('base-url'),model:str('model'),models:str('models'),
          dataLevel:level,apiKeyEnv:str('api-key-env'),probe:flag('no-probe') ? false : flag('probe') || undefined});
        print({discovery,...doctor(config)});
        return;
      }
      case 'doctor': {
        const detected = new HarnessDetector().detect(target, hostVersion);
        if (target === 'dsh') {
          if (flag('probe')) requireGuarded('doctor --probe');
          const report = await dshDoctor({
            cwd, profile, probe: flag('probe'), model: str('model'), timeoutMs: limits.timeoutMs ?? 30_000,
          });
          let core: Record<string, unknown>;
          try { core = { ...doctor(loadConfig(cwd)) }; }
          catch { core = { configured: false }; }
          print({...core, mode: modeReport(), host: detected, secretScan: scanProject(cwd), dsh: report});
          return;
        }
        if (target === 'workbuddy') {
          if (flag('probe')) requireGuarded('doctor --probe');
          const report = await workbuddyDoctor({
            cwd, probe: flag('probe'), model: str('model'), timeoutMs: limits.timeoutMs ?? 30_000,
          });
          let core: Record<string, unknown>;
          try { core = { ...doctor(loadConfig(cwd)) }; }
          catch { core = { configured: false }; }
          print({ ...core, mode: modeReport(), host: detected, secretScan: scanProject(cwd), workbuddy: report });
          return;
        }
        if (flag('probe')) throw Error('--probe for doctor requires --target dsh or workbuddy');
        print({...doctor(loadConfig(cwd)),mode:modeReport(),host:detected,secretScan:scanProject(cwd)});
        return;
      }
      case 'profile validate':
        print({valid:true,families:validateProfiles(str('dir')).map(p=>p.family)});
        return;
      case 'compile':
      case 'profile compile': {
        const original = loadConfig(cwd);
        const config = doctor(original).tier ? liveConfig(original) : original;
        const client = hostName(target ?? 'ci');
        const detected = new HarnessDetector().detect(client,hostVersion);
        const compiled = compile(config,client,task,risk,goal);
        const extra: {context?:string; toolArguments?:unknown} = {};
        if (str('context')) {
          const data = JSON.parse(readFileSync(required('context'),'utf8'));
          const strings = (a:unknown) => Array.isArray(a) && a.every(x=>typeof x==='string');
          if (!data.contract || !data.contract.requirement || typeof data.contract.requirement !== 'string' ||
              !strings(data.contract.acceptance) || !strings(data.contract.prohibitions) || !strings(data.history)) {
            throw Error('Expected contract and string history in context file');
          }
          extra.context = compactContext(data.contract,data.history,data.maxChars,compiled.profile);
        }
        if (str('tool-json')) {
          const schema = str('schema') ? JSON.parse(readFileSync(required('schema'),'utf8')) : undefined;
          extra.toolArguments = repairJson(readFileSync(required('tool-json'),'utf8'),schema,compiled.profile);
        }
        const folder = output ?? join(cwd,'.cn-frontier','exports',client);
        if (client === 'workbuddy') {
          const {workbuddy} = await import('./workbuddy.js');
          const result = workbuddy(config,folder,{modelsPath:str('models-path'),task,risk,goal,
            apply:flag('apply') && !detected.draftOnly});
          print({detected,reviewMode:compiled.routing.reviewMode,result,...extra});
        } else {
          if (flag('apply')) throw Error('Only WorkBuddy supports explicit model merge');
          const files = output || client === 'generic' ? exportRules(config,client,task,risk,folder,goal) : [];
          print({detected,files,...compiled,...extra});
        }
        return;
      }
      case 'mcp': return serve();
      case 'assist': {
        if (mode === 'live') requireGuarded('live assist');
        const options = ['input','brief','mode','goal','model','timeout-ms','strategy','config','require-cross-family','draft',...budgetFlags];
        const cross=flag('require-cross-family');
        if(cross&&(goal!=='quality'||str('model')!==undefined))
          throw Error('Cross-family review requires quality routing without a single model restriction');
        const policy=str('strategy') ?? 'execute';
        const tuning=str('draft')??'profile';
        if(tuning!=='profile'&&tuning!=='off'&&tuning!=='low'&&tuning!=='1024'&&tuning!=='2048')
          throw Error('Invalid --draft');
        if(str('draft')!==undefined&&(policy!=='focus'||str('input')===undefined))
          throw Error('Use --draft with --input and --strategy focus');
        if (policy!=='execute' && policy!=='balanced' && policy!=='adaptive' && policy!=='compact' && policy!=='cascade' && policy!=='auto' && policy!=='focus') throw Error('Invalid --strategy');
        if (Object.keys(v).some(k=>!options.includes(k)) ||
            (mode==='fixture' && budgetFlags.some(k=>str(k)!==undefined))) throw Error('Invalid assist flags');
        const brief=str('brief')!==undefined;
        if (brief===(str('input')!==undefined)) throw Error('Choose --brief or --input');
        const input=required(brief?'brief':'input');
        let text:string;
        try {
          const file=lstatSync(input);
          if (!file.isFile() || file.size>65536) throw Error();
          text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(input));
        } catch { throw Error('Expected a bounded UTF-8 work file'); }
        let config:Config;
        if(str('config')===undefined) config=loadConfig(cwd);
        else {
          try {
            const path=required('config'),stat=lstatSync(path);
            if(!stat.isFile()||stat.size>262144) throw Error();
            config=validateConfig(parseAnswer(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path))));
          } catch { throw Error('Invalid assist configuration'); }
        }
        const secrets=keys(config);
        if (redact(text,secrets)!==text) throw Error('Sensitive input rejected');
        if (str('model')!==undefined) {
          const id=required('model');
          config.models=config.models.filter(m=>m.id===id);
          if (config.models.length!==1) throw Error('Select one known model');
        }
        if(cross){
          const eligible=mode==='live'?liveConfig(config):config;
          if(route(eligible,'read','high').reviewMode!=='cross_family')
            throw Error('Cross-family review requires two available families');
        }
        let item:unknown;
        if (brief) {
          const plan=prepareBrief(text);
          if (mode==='fixture') return print(plan);
        } else {
          try { item=parseAnswer(text); }
          catch { throw Error('Expected a UTF-8 work item JSON file'); }
          if (JSON.stringify(clean(item,secrets))!==JSON.stringify(item)) throw Error('Sensitive input rejected');
          if (policy!=='execute'&&policy!=='balanced') {
            checkAdaptive(item);
            if(mode==='fixture') return print(prepareAdaptive(item,config,goal,policy,tuning));
          } else {
            checkTask(item);
            if (mode==='fixture') return print(prepare(item,config,goal,policy));
          }
        }
        const session=new Session(liveConfig(config),{timeoutMs:limits.timeoutMs,retries:0});
        const result=await cumulative('assist',async()=>{
          if (brief) return assistBrief(session,text,goal,policy);
          if (policy!=='execute'&&policy!=='balanced') {
            checkAdaptive(item);
            return adaptive(session,item,goal,policy,tuning);
          }
          checkTask(item);
          return assist(session,item,goal,policy);
        });
        print({mode,calls:session.entries.length,...result});
        return;
      }
      case 'review': {
        requireGuarded('review');
        const policy = str('policy') ?? 'auto';
        if (policy !== 'auto' && policy !== 'cross_family') throw Error('Invalid review policy');
        const result = await review({cwd,mode,policy,risk,base:str('base'),tests:str('tests')?.split(','),
          command,requirement:required('requirement'),authorId:str('author'),...limits});
        print(result);
        process.exitCode = result.status === 'PASSED' ? 0 : result.status === 'REJECTED' ? 1 : 2;
        return;
      }
      case 'bench run': {
        if (mode === 'live') requireGuarded('live bench');
        const dir = output ?? root;
        const s = await cumulative('bench',()=>runBench({cwd,dir,mode,task:str('task'),resume:flag('resume'),concurrency:number('concurrency'),
          signKey:str('sign-key'),...limits}));
        print({...report(join(dir,'trace.jsonl'),dir,undefined,pinned),skipped:s.skipped});
        if (s.results.some(r => r.status === 'BLOCKED')) process.exitCode = 2;
        return;
      }
      case 'report':
        print(report(str('trace') ?? join(root,'trace.jsonl'),output ?? root,str('readme'),pinned));
        return;
      case 'drift': {
        const file = resolve(output ?? join(root,'drift.md'));
        const markdown = drift(readSnapshot(required('before'),pinned),readSnapshot(required('after'),pinned));
        mkdirSync(join(file,'..'),{recursive:true});
        writeFileSync(file,markdown);
        print({file}); return;
      }
      case 'watch': requireGuarded('watch'); return print(await maintenance.watch({cwd,catalog:required('catalog'),dir:output}));
      case 'calibrate': requireGuarded('calibrate'); return print(await cumulative('calibrate',()=>maintenance.calibrate({...budget(),dir:output,rounds:number('rounds'),patch:str('patch')})));
      case 'propose-update':
      case 'export-profile': {
        const options = {cwd,dir:output,profile:profile ?? required('profile')};
        return print(op === 'propose-update' ? await maintenance.proposeUpdate(options) : await maintenance.exportProfile(options));
      }
      default: throw Error('Unknown command. Run cn-frontier --help');
    }
  });
}

try { await main(); } catch (error) {
  const safe = error instanceof Error && !('cmd' in error) ? error.message : 'operation failed';
  const message = /unknown option|invalid argument|JSON at position|is not valid JSON/i.test(safe)
    ? 'Invalid arguments or JSON. Use --help' : redact(safe);
  process.stderr.write('cn-frontier: ' + message + '\n');
  process.exitCode = 2;
}
