import { spawnSync } from 'node:child_process';
import { delimiter, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { minimumEnv } from '../dist/packages/core/src/security.js';

const cli = resolve('dist/packages/adapters/src/cli.js');
const cwd = mkdtempSync(join(tmpdir(),'cf-smoke-'));
const env = {...minimumEnv(),HOME:cwd,USERPROFILE:cwd,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(cwd,'empty.gitconfig'),
  GIT_TERMINAL_PROMPT:'0',TMP:cwd,TEMP:cwd,TMPDIR:cwd};
let checks = 0;
function run(program,args,dir=cwd,want=0) {
  const p = spawnSync(program,args,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:180000,killSignal:'SIGKILL'});
  const display = program === 'git' ? 'git ' + args.join(' ') :
    (args[0] === cli ? 'cn-frontier ' : 'check-reports ') + args.slice(1).join(' ');
  console.log(`exit=${p.status}  ${display}`);
  if (p.status !== want) console.error(p.stderr);
  assert.equal(p.status,want,display);
  checks++;
  return p.stdout;
}
const cf = (args,want=0,dir=cwd)=>JSON.parse(run(process.execPath,[cli,...args.split(' ')],dir,want));
const save = (f,text) => writeFileSync(join(cwd,f),text);
const read = f => readFileSync(join(cwd,f),'utf8');
try {
  const init = cf('init --single --local --model qwen3:8b');
  assert.equal(init.tier,1);
  assert.equal(cf('doctor').reviewMode,'same_family_degraded');
  save('request.txt','出差两晚，每晚 280 元，合计几元？');
  save('daily.json',JSON.stringify({id:'daily',domain:'ledger',level:'routine',fields:{total:'integer'},question:'求和'}));
  copyFileSync('docs/examples/host-team.json',join(cwd,'host-team.json'));
  copyFileSync('docs/host-challenge/schedule.json',join(cwd,'schedule.json'));
  const native='host-run --config host-team.json --input schedule.json --model glm-5.4 --target ';
  const preview=cf(native+'workbuddy --compact-host');
  assert.ok(preview.compactHost&&preview.program&&preview.calls===0&&preview.availableTier===null&&preview.blockers.length);
  assert.equal(preview.plan.tier,3);
  assert.ok(preview.costEnvelope.ceilingCNY>0);
  assert.equal(preview.plan.minRequests,2);
  assert.equal(cf(native+'workbuddy --goal efficiency').compactHost,true);
  assert.equal(cf(native+'opencode --goal efficiency').compactHost,false);
  const plain='host-run --target workbuddy --config host-team.json --brief request.txt';
  const brief=cf(plain);
  assert.equal(brief.source,'brief');
  assert.equal(brief.plan.humanReview,true);
  assert.equal(brief.plan.maxRequests,2);
  assert.equal(brief.calls,0);
  assert.equal(brief.plan.judgeOnDisagreement,null);
  run(process.execPath,[cli,...(plain+' --input daily.json').split(' ')],cwd,2);
  assert.equal(cf(native+'opencode --strategy execute --require-cross-family').plan.maxRequests,3);
  run(process.execPath,[cli,...(native+'opencode --compact-host').split(' ')],cwd,2);
  assert.equal(cf('host-run --target workbuddy --input daily.json --strategy balanced').plan.reviewMode,'same_family_degraded');
  assert.equal(cf('assist --brief request.txt').mode,'offline');
  assert.equal(cf('assist --input daily.json').strategy,'program');
  assert.equal(cf('assist --input daily.json --strategy balanced').strategy,'compute');
  for(const name of ['returns','returns-program','returns-rows','notice'])
    copyFileSync('docs/examples/'+name+'.json',join(cwd,name+'.json'));
  for(const policy of ['adaptive','compact','cascade','auto','focus']){
    assert.equal(cf('assist --input returns.json --strategy '+policy).output,'program');
  }
  assert.equal(cf('assist --input notice.json --strategy auto').output,'answer');
  copyFileSync('docs/examples/qwen-flash.json',join(cwd,'pair.json'));
  const strictPair='assist --input returns.json --strategy focus --require-cross-family';
  const plan=cf(strictPair+' --config pair.json');
  assert.equal(plan.reviewMode,'cross_family');
  assert.equal(plan.author,'qwen4-max');
  assert.equal(plan.reviewer,'deepseek-flash');
  assert.equal(cf(strictPair+' --config pair.json --draft 2048').draftParameters.thinking_budget,2048);
  run(process.execPath,[cli,...(strictPair+' --config pair.json --draft low').split(' ')],cwd,2);
  for(const suffix of ['', ' --config pair.json --goal efficiency', ' --config pair.json --model qwen4-max',
    ' --config pair.json --mode live --max-calls 3 --max-budget 1']){
    run(process.execPath,[cli,...(strictPair+suffix).split(' ')],cwd,2);
  }
  const baseReuse='reuse --input returns.json --source returns-program.json';
  const approval='575550e9c9e100a110dcdac33bcc28b2ac5088427ef6d2fd1138ac4c1a606d05';
  assert.equal(cf(baseReuse).sha256,approval);
  const reused=cf(baseReuse+' --rows returns-rows.json --sha256 '+approval);
  assert.deepEqual(reused.answer,{net:4300,open:1});
  assert.equal(reused.calls,0);
  for(const suffix of ['--mode live','--rows returns-rows.json','--rows returns-rows.json --sha256 '+ '0'.repeat(64)])
    run(process.execPath,[cli,...(baseReuse+' '+suffix).split(' ')],cwd,2);
  run(process.execPath,[cli,'assist','--brief','request.txt','--mode','live'],cwd,2);
  run(process.execPath,[cli,'assist','--brief','request.txt','--input','daily.json'],cwd,2);
  cf('profile validate');
  assert.equal(cf('profile compile --client ci --task code').routing.tier,1);
  save('contract.json',JSON.stringify({contract:{requirement:'fixed',acceptance:['A'],prohibitions:['B']},
    history:['x'.repeat(500),'latest'],maxChars:120}));
  save('raw.txt','<think>discard</think>{"count":"3"');
  save('schema.json',JSON.stringify({type:'object',properties:{count:{type:'integer'}}}));
  const patch = cf('compile --context contract.json --tool-json raw.txt --schema schema.json');
  assert.deepEqual(patch.toolArguments,{count:3});
  assert.match(patch.context,/fixed.*\nlatest/);
  for (const client of ['opencode','cline','claude-code','generic']) {
    const result = cf('compile --target '+client+' --goal efficiency --task simple --risk low --out drafts/'+client);
    assert.ok(result.files.every(file=>existsSync(file)));
  }
  save('models.json','{"models":[],"preserve":true}');
  // Keep these schema fixtures independent of PATH and installed desktop versions.
  const bin = join(cwd,'mock-workbuddy');
  mkdirSync(bin);
  save('mock-workbuddy/workbuddy','metadata only');
  const desktop = version=>save('mock-workbuddy/package.json',JSON.stringify({name:'workbuddy',version}));
  const oldPath = env.PATH;
  env.PATH = bin + delimiter + (oldPath ?? env.Path ?? '');
  desktop('5.13.2');
  const wb = 'compile --target workbuddy --models-path models.json --out drafts/wb';
  assert.ok(cf(wb+' --dry-run').result.dryRun);
  assert.equal(JSON.parse(read('models.json')).models.length,0);
  const conflict = cf(wb+' --host-version 1.0.0 --apply');
  assert.equal(conflict.detected.observedVersion,'5.13.2');
  assert.ok(conflict.detected.draftOnly && !conflict.result.applied);
  assert.equal(read('models.json'),'{"models":[],"preserve":true}');
  desktop('1.0.0');
  assert.ok(cf(wb+' --host-version 85.0.0 --apply').detected.draftOnly);
  assert.ok(cf(wb+' --host-version 1.0.0 --apply').result.applied);
  if (oldPath===undefined) delete env.PATH;
  else env.PATH = oldPath;
  // Keep the later Git review fixture free of untracked dependency manifests.
  rmSync(join(bin,'package.json'));
  rmSync(join(bin,'workbuddy'));
  assert.ok(JSON.parse(read('models.json')).preserve);
  assert.equal(cf('update --target generic --dry-run').status,'preview');
  assert.equal(cf('update --target generic').status,'updated');
  assert.equal(cf('update --target opencode --host-version 100.0.0').status,'draft');
  assert.equal(cf('rollback').to,'bundled');
  run(process.execPath,[cli,'update','--probe','--model','qwen3:8b'],cwd,2);
  const aggregate = join(cwd,'aggregator');
  mkdirSync(aggregate);
  assert.equal(cf('init --aggregator --no-probe --models deepseek=deepseek-flash,qwen=qwen3,glm=glm-5',
    0,aggregate).configuredTier,3);
  assert.equal(cf('doctor',0,aggregate).configuredReviewMode,'cross_family');
  const multi = join(cwd,'multi');
  mkdirSync(multi);
  assert.ok(cf('init --multi',0,multi).configuredTier === 3);
  const flash = join(cwd,'flash');
  mkdirSync(flash);
  const single = cf('init --single --model deepseekv4.1flash',0,flash);
  assert.equal(single.models[0].id,'deepseek-flash');
  assert.equal(single.models[0].version,'DeepSeek-V4.1-Flash-1214');
  assert.equal(cf('doctor',0,flash).configuredReviewMode,'same_family_degraded');
  assert.equal(cf('compile --target ci --task vision_structured',0,flash).profile.supportsImageInput,true);
  save('README.md','<!-- cn-frontier:start -->\n<!-- cn-frontier:end -->\n');
  const s = cf('bench run --mode fixture --concurrency 2');
  assert.ok(s.groups.every(g=>g.total===15 && g.cost===null));
  const dir = '.cn-frontier/fixture';
  const snap = join(cwd,dir,'snapshot.json');
  copyFileSync(snap,join(cwd,'before.json'));
  assert.equal(cf('bench run --mode fixture --resume').checksum,s.checksum);
  cf('report --mode fixture --readme README.md');
  assert.ok(read('README.md').includes('DEMO / FIXTURE — NOT LIVE BENCHMARK'));
  run(process.execPath,[resolve('scripts/check-reports.mjs'),dir]);
  cf('drift --before before.json --after .cn-frontier/fixture/snapshot.json --out changes.md');
  assert.ok(read('changes.md').includes('未发现可比较指标退化'));
  const git = (...args)=>run('git',args);
  git('init','-q');
  const source = value=>'module.exports = '+value+';\n';
  const test = "const assert=require('node:assert/strict');require('node:test')('answer',()=>assert.equal(require('./answer.cjs'),42));\n";
  save('answer.cjs',source(1));
  save('answer.test.cjs',test);
  git('add','answer.cjs','answer.test.cjs');
  git('-c','user.name=Fixture','-c','user.email=offline@example.invalid','commit','-qm','baseline');
  const gate = 'review --mode fixture --requirement return-42';
  save('answer.cjs',source(42));
  const pass = cf(gate);
  assert.equal(pass.status,'PASSED');
  assert.equal(pass.evidence.tests,1);
  assert.equal(pass.reviewMode,'same_family_degraded');
  save('new-helper.cjs',source(42));
  assert.equal(cf(gate,1).reason,'untracked_source_use_git_add_N');
  git('add','-N','new-helper.cjs');
  assert.equal(cf(gate).status,'PASSED');
  assert.equal(cf(gate+' --policy cross_family',2).reason,'same_family_forbidden');
  save('answer.test.cjs',test.replace('assert.equal','assert.notEqual'));
  const tamper = cf(gate,1);
  assert.equal(tamper.reason,'test_hash_mismatch');
  assert.equal(tamper.evidence.exitCode,null);
  save('answer.test.cjs',test);
  save('answer.cjs',source(2));
  const fail = cf(gate,1);
  assert.equal(fail.evidence.failed,1);
  assert.equal(fail.evidence.exitCode,1);
  assert.equal(cf(gate+' -- node -e process.exit(0)',1).reason,'zero_tests');
  save('empty.test.cjs','void 0;\n');
  git('add','empty.test.cjs');
  git('-c','user.name=Fixture','-c','user.email=offline@example.invalid','commit','-qm','empty-test-baseline');
  const empty = cf(gate+' --tests empty.test.cjs',1);
  assert.equal(empty.reason,'zero_tests');
  assert.equal(empty.evidence.tests,0);
  assert.equal(empty.evidence.exitCode,0);
  console.log('DEMO / FIXTURE — NOT LIVE BENCHMARK');
  console.log(JSON.stringify({checks,pass:pass.status,tamper:tamper.reason,negative:fail.reason,failedTests:fail.evidence.failed}));
} finally {
  rmSync(cwd,{recursive:true,force:true,maxRetries:4,retryDelay:120});
}
