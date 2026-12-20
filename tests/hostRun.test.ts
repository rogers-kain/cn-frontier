import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { minimumEnv } from '../packages/core/src/security.js';

const cli = fileURLToPath(new URL('../packages/adapters/src/cli.js',import.meta.url));
const keyName = 'CN_FRONTIER_AGGREGATOR_API_KEY';
const endpoint = {baseUrl:'https://gateway.example/v1',apiKeyEnv:keyName};
const qwen = {...endpoint,id:'Qwen/Qwen3-32B',family:'tongyi'};
const glm = {...endpoint,id:'zai-org/GLM-4.5',family:'zhipu'};
const kimi = {...endpoint,id:'kimi/kimi-k3.1-pro',family:'moonshotai'};
const config = {dataLevel:'public',models:[qwen,glm,kimi]};
const task = {id:'ticket',level:'moderate',domain:'tables',fields:{total:'integer'},
  question:'private-marker 汇总有效订单。',rows:[{id:'A',amount:25}]};

// Every live-mode negative case must fail before runtime lookup. The supplied path
// does not exist, and the child cannot inherit provider credentials or a real home.
function fixture(t:TestContext) {
  const cwd = mkdtempSync(join(tmpdir(),'cnf-host-preview-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:4}));
  const disposable = randomUUID();
  const env:NodeJS.ProcessEnv = {...minimumEnv(),HOME:cwd,USERPROFILE:cwd,TEMP:cwd,TMP:cwd,TMPDIR:cwd};
  const save = (name:string,value:object|string)=>writeFileSync(join(cwd,name),
    typeof value==='string' ? value : JSON.stringify(value));
  save('task.json',task);
  save('config.json',config);
  const base = ['--target','workbuddy','--input','task.json','--config','config.json'];
  const live = ['--mode','live','--runtime',join(cwd,'absent.exe'),'--max-calls','6',
    '--max-budget','0.5','--budget-file','budget.json'];
  function invoke(args:string[],failure?:RegExp) {
    const p = spawnSync(process.execPath,[cli,'host-run',...args],{
      env,cwd,encoding:'utf8',windowsHide:true,timeout:20_000,
    });
    assert.ifError(p.error);
    const output = p.stdout+p.stderr;
    assert.ok(!output.includes(disposable));
    assert.doesNotMatch(output,/private-marker|gateway\.example/);
    assert.equal(p.status,failure?2:0,p.stderr);
    assert.deepEqual(readdirSync(cwd).sort(),['config.json','task.json']);
    if (failure) {
      assert.equal(p.stdout,'');
      assert.match(p.stderr,failure);
      return;
    }
    assert.equal(p.stderr,'');
    const preview = JSON.parse(p.stdout);
    assert.equal(preview.mode,'offline');
    assert.equal(preview.calls,0);
    assert.equal(preview.answer,undefined);
    return preview;
  }
  return {invoke,save,base,live,env,disposable};
}

test('host-run keeps a no-key preview offline and plans only available families when partially configured',t=>{
  const {invoke,save,base,live,env,disposable} = fixture(t);
  const none = invoke([...base,'--dry-run']);
  assert.equal(none.configuredTier,3);
  assert.equal(none.availableTier,null);
  assert.equal(none.planBasis,'configured_only');
  assert.equal(none.plan.tier,3);
  assert.ok(none.blockers.includes('No available deployments'));
  invoke([...base,...live],/No usable models/);
  save('config.json',{...config,models:[qwen,{...glm,apiKeyEnv:'OTHER_API_KEY'}]});
  env[keyName] = disposable;
  const partial = invoke([...base,'--strategy','balanced']);
  assert.equal(partial.configuredTier,2);
  assert.equal(partial.availableTier,1);
  assert.equal(partial.planBasis,'detected');
  assert.equal(partial.plan.tier,1);
  assert.equal(partial.plan.reviewMode,'same_family_degraded');
  assert.deepEqual(partial.plan.reviewer,partial.plan.author);
  assert.equal(partial.plan.judgeOnDisagreement,null);
  assert.equal(partial.plan.maxSessions,2);
  assert.deepEqual(partial.blockers,['Trusted CNY price card required for '+qwen.id]);
  invoke([...base,'--require-cross-family'],/Cross-family/);
  invoke([...base,'--model',glm.id],/available author/);
});

test('host-run auto previews bound program retries separately from ledger tool round trips',t=>{
  const {invoke,save,base,env,disposable} = fixture(t);
  env[keyName] = disposable;
  const pricing = {currency:'CNY',hit:1,miss:1,output:1,lastVerifiedAt:'2001-01-01',sourceNote:'fixture pricing'};
  save('config.json',{...config,models:[qwen,glm].map(m=>({...m,pricing}))});
  const table = invoke(base);
  assert.deepEqual(table.blockers,[]);
  assert.equal(table.strategy,'auto');
  assert.equal(table.program,true);
  assert.equal(table.plan.maxSessions,4);
  assert.equal(table.plan.maxRequests,4);
  save('task.json',{...task,domain:'ledger'});
  const ledger = invoke([...base,'--strategy','auto']);
  assert.deepEqual(ledger.blockers,[]);
  assert.equal(ledger.program,false);
  assert.equal(ledger.plan.maxSessions,2);
  assert.equal(ledger.plan.maxRequests,4);
});

test('one gateway credential enables two-family review and conditional third-family adjudication',t=>{
  const {invoke,save,base,env,disposable} = fixture(t);
  env[keyName] = disposable;
  save('config.json',{...config,models:[qwen,glm]});
  const pair = invoke([...base,'--model',glm.id,'--strategy','execute','--require-cross-family']);
  assert.equal(pair.target,'workbuddy');
  assert.equal(pair.availableTier,2);
  assert.equal(pair.plan.reviewMode,'cross_family');
  assert.deepEqual(pair.plan.author,{id:glm.id,family:'glm'});
  assert.deepEqual(pair.plan.reviewer,{id:qwen.id,family:'qwen'});
  assert.equal(pair.plan.judgeOnDisagreement,null);
  assert.equal(pair.strategy,'execute');
  assert.equal(pair.program,true);
  save('config.json',config);
  const triple = invoke(['--target','opencode','--input','task.json','--config','config.json',
    '--strategy','balanced','--model',kimi.id,'--require-cross-family']);
  assert.equal(triple.target,'opencode');
  assert.equal(triple.program,false);
  assert.equal(triple.availableTier,3);
  assert.equal(triple.plan.author.family,'kimi');
  assert.deepEqual([triple.plan.author,triple.plan.reviewer,triple.plan.judgeOnDisagreement]
    .map(m=>m.family).sort(),['glm','kimi','qwen']);
  assert.equal(triple.plan.maxSessions,3);
  assert.equal(triple.plan.maxRequests,3);
});

test('host-run refuses same-family aliases and skipped reviews as cross-family evidence',t=>{
  const {invoke,save,base,env,disposable} = fixture(t);
  env[keyName] = disposable;
  save('config.json',{...config,models:[qwen,{...qwen,id:'qwq-32b',family:'qwen'}]});
  const one = invoke([...base,'--strategy','balanced']);
  assert.equal(one.availableTier,1);
  assert.equal(one.plan.reviewMode,'same_family_degraded');
  invoke([...base,'--require-cross-family'],/Cross-family/);
  save('config.json',config);
  save('task.json',{...task,domain:'service',level:'routine'});
  const fast = invoke([...base,'--goal','efficiency','--strategy','balanced']);
  assert.equal(fast.plan.reviewRequired,false);
  assert.equal(fast.plan.reviewMode,null);
  assert.equal(fast.plan.reviewer,null);
  assert.equal(fast.plan.maxSessions,1);
  invoke([...base,'--goal','efficiency','--require-cross-family'],/Cross-family/);
});

test('host-run rejects unsupported options, incomplete authorizations and extra commands',t=>{
  const {invoke,base,live} = fixture(t);
  for(const extra of [['--mode','other'],['--strategy','unknown'],['--goal','unknown'],
    ['--max-calls','2'],['--apply'],['--','node','--version'],[...live,'--dry-run']]) {
    invoke([...base,...extra],/Invalid/);
  }
  for(const flag of ['--runtime','--config','--max-calls','--max-budget']) {
    const args = [...base,...live];
    args.splice(args.indexOf(flag),2);
    invoke(args,new RegExp('Required '+flag));
  }
  invoke(['--target','generic','--input','task.json'],/workbuddy or opencode/);
});

test('host-run cannot override the mode, budget or destination with duplicate flags',t=>{
  const {invoke,base,live} = fixture(t);
  for(const first of [['--mode=fixture'],['--max-calls','1'],['--max-budget=0.01'],['--config=private-marker'],
    ['--input','private-marker'],['--target=opencode'],['--runtime=private-marker']]) {
    invoke([...first,...base,...live],/repeated option/);
  }
});

test('mandatory remote reviews with blank credentials or unaffordable reservations block before launch',t=>{
  const {invoke,save,base,live,env,disposable} = fixture(t);
  const pricing={currency:'CNY',hit:1,miss:1,output:1,lastVerifiedAt:'2001-01-01',sourceNote:'test ceiling'};
  const second='OTHER_API_KEY';
  save('config.json',{...config,models:[{...qwen,pricing},{...kimi,apiKeyEnv:second,pricing:{...pricing,output:150}}]});
  const args=[...base,...live,'--model',qwen.id,'--require-cross-family'];
  env[keyName]=disposable;
  env[second]='  ';
  invoke(args,/Cross-family/);
  env[second]=disposable;
  invoke(args,/Budget too small for mandatory/);
  env[second]=' ';
  env[keyName]=' ';
  invoke(args,/No usable models/);
});

test('host-run blocks private tasks, embedded credentials and inadequate budgets before host startup',t=>{
  const {invoke,save,base,live,env,disposable} = fixture(t);
  env[keyName] = disposable;
  save('config.json',{...config,dataLevel:'internal'});
  invoke([...base,...live],/public material/);
  save('config.json',config);
  save('task.json',{...task,question:'private-marker '+disposable});
  invoke([...base,...live],/Sensitive task/);
  save('task.json',task);
  const short = [...live];
  short[short.indexOf('--max-calls')+1] = '1';
  invoke([...base,...short],/Not enough calls/);
  invoke([...base,...live],/price card/);
  const pricing = {currency:'USD',hit:1,miss:1,output:1,lastVerifiedAt:'2001-01-01',sourceNote:'fixture pricing'};
  save('config.json',{...config,models:[{...qwen,pricing}]});
  invoke([...base,...live],/CNY/);
});

test('host-run rejects duplicate input properties and cannot leak parser excerpts',t=>{
  const {invoke,save,base} = fixture(t);
  save('task.json','{"id":"private-marker","\\u0069d":"second"}');
  invoke(base,/duplicate keys/);
  save('task.json',task);
  save('config.json','{"models":[],"models":"private-marker"}');
  invoke(base,/duplicate keys/);
});

test('host-run masks a UUID pasted as a model id and rejects secrets in live metadata',t=>{
  const {invoke,save,base,live,env,disposable}=fixture(t);
  env[keyName]=disposable;
  save('config.json',{...config,models:[{...qwen,id:disposable}]});
  assert.equal(invoke(base).plan.author.id,'[alias]');
  invoke([...base,...live],/Sensitive deployment metadata/);
  save('config.json',{...config,models:[{...qwen,pricing:{
    currency:'CNY',hit:1,miss:1,output:1,lastVerifiedAt:'2001-01-01',sourceNote:disposable}}]});
  invoke([...base,...live],/Sensitive deployment metadata/);
});

test('auto keeps a plain scheduling request on the smaller answer contract',t=>{
  const {invoke,save,base}=fixture(t);
  save('task.json',{...task,domain:'schedule',rows:undefined});
  assert.equal(invoke(base).program,false);
  assert.equal(invoke([...base,'--strategy','execute']).program,true);
});

test('host-run offline preview surfaces routine, third-family and reasoning output recommendations',t=>{
  const {invoke,save,base,env,disposable}=fixture(t);
  env[keyName]=disposable;
  save('config.json',{...config,models:[qwen,glm]});
  save('task.json',{...task,domain:'service',level:'routine'});
  const routinePair=invoke(base);
  assert.equal(routinePair.costEnvelope.recommendedMaxOutput,4096);
  assert.ok(routinePair.recommendations.some((r:string)=>r.includes('--goal efficiency')));
  assert.ok(routinePair.recommendations.some((r:string)=>r.includes('third independent family')));
  const fast=invoke([...base,'--goal','efficiency']);
  assert.ok(!fast.recommendations.some((r:string)=>r.includes('--goal efficiency')));
  save('config.json',config);
  const triple=invoke([...base,'--model',kimi.id]);
  assert.equal(triple.costEnvelope.recommendedMaxOutput,8192);
  assert.ok(triple.recommendations.some((r:string)=>r.includes('--max-output 8192')));
  assert.ok(!triple.recommendations.some((r:string)=>r.includes('third independent family')));
});
