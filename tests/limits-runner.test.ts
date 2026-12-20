import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { minimumEnv } from '../packages/core/src/security.js';

const cli=resolve('scripts/run-limits.mjs');
const names:Record<string,string>={
  flash:'DEEPSEEK_API_KEY',pro:'DEEPSEEK_API_KEY',qwen:'DASHSCOPE_API_KEY',glm:'ZHIPU_API_KEY',kimi:'MOONSHOT_API_KEY'
};
const live=['--mode','live','--split','dev','--stage','5','--arm','classic','--max-calls','30',
  '--max-budget','20','--budget-file','meter.json','--out','results','--model','flash'];
const replace=(flag:string,value:string)=>live.with(live.indexOf(flag)+1,value);
const marker='local-dummy-credential';
const sentinel='untrusted-reply-marker';

// Every child gets a fresh environment and a preloaded fetch replacement, even
// for preview and missing-key tests. No real credentials or network fallback.
function fixture(t:TestContext) {
  const cwd=mkdtempSync(join(tmpdir(),'cf-limits-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
  function run(args:string[],reply:'never'|'blank'|'refused'|'clipped'|'shape'|'unprocessable'='never',deployment?:string) {
    const env=minimumEnv();
    if (deployment==='pair') { env[names.qwen]=marker; env[names.flash]=marker; }
    else if (deployment) env[names[deployment]]=marker;
    const preload=`
      globalThis.fetch=async (url,req)=>{
        if ('${reply}'==='never') process.exit(79);
        const wire=JSON.parse(req.body);
        if (!url.startsWith('https://') || req.redirect!=='error' || req.method!=='POST' ||
            wire.messages.map(m=>m.role).join()!=='system,user' ||
            /"(hidden|expected|rubric|reference|split|stage|track)":/.test(wire.messages[1].content)) process.exit(78);
        if ('${reply}'==='refused') return new Response('${sentinel}',{status:402});
        if ('${reply}'==='unprocessable') return new Response('${sentinel}',{status:422});
        let content=' ';
        if ('${reply}'==='shape') {
          const input=JSON.parse(wire.messages[1].content);
          if (input.previous?.answer) content=JSON.stringify({pass:true,issue:''});
          else if (input.fields?.action) {
            content=JSON.stringify(Object.fromEntries(Object.entries(input.fields)
              .map(([k,type])=>[k,type==='string'?'${sentinel}':0])));
          }
        }
        return Response.json({usage:{prompt_tokens:100,completion_tokens:10},note:'${sentinel}',
          choices:[{finish_reason:'${reply}'==='clipped'?'length':'stop',message:{content}}]});
      };
    `;
    const child=spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(preload),cli,...args],
      {env,cwd,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(child.error);
    assert.ok(child.status===0||child.status===1,'Unexpected call or abnormal exit '+child.status);
    assert.ok(![marker,sentinel].some(s=>(child.stdout+child.stderr).includes(s)));
    return child;
  }
  return {cwd,run};
}

test('limits preview shows counts only, with all 58 items or an explicit subset',t=>{
  const {cwd,run}=fixture(t);
  const preview=run([]);
  assert.equal(preview.status,0);
  assert.deepEqual(JSON.parse(preview.stdout),{
    mode:'preview',split:'all',stage:null,arm:'adaptive',model:null,total:58,
    bySplit:{dev:30,hold:18,confirm:10},byStage:{1:9,2:9,3:12,4:12,5:16},byTrack:{desk:14,code:22,ops:22}
  });
  const confirm=run(['--arm','focus','--split','confirm']);
  assert.equal(confirm.status,0);
  assert.equal(JSON.parse(confirm.stdout).total,10);
  const subset=run(['--arm','cascade','--split','hold','--model','qwen','--stage','5'],'never','qwen');
  assert.equal(subset.status,0);
  assert.deepEqual(JSON.parse(subset.stdout),{
    mode:'preview',split:'hold',stage:5,arm:'cascade',model:'qwen',total:6,
    bySplit:{hold:6},byStage:{5:6},byTrack:{code:3,ops:3}
  });
  const auto=run(['--arm','auto','--split','dev']);
  assert.equal(auto.status,0);
  assert.equal(JSON.parse(auto.stdout).arm,'auto');
  assert.equal(JSON.parse(auto.stdout).total,30);
  assert.deepEqual(readdirSync(cwd),[]);
});

test('limits rejects ambiguous flags and incomplete or non-decimal live caps before any I/O',t=>{
  const {cwd,run}=fixture(t);
  for (const args of [
    ['--mode','preview','--out','results'],['--mode','preview','--max-budget','1'],
    ['--mode','live','--arm','classic'],['--model','other'],['--stage','6'],
    ['--arm','control','--model','glm'],['--arm','control','--model','pair'],['--model','pair','--arm','classic'],
    ['--mode','live','--mode','preview'],['--unknown-'+sentinel],
    replace('--max-budget','0'),replace('--max-budget','Infinity'),replace('--max-calls','1.5'),
    replace('--max-calls','0'),replace('--split','all'),replace('--arm','other'),
    replace('--budget-file','results/summary.json'),live.filter(x=>!['--budget-file','meter.json'].includes(x))
  ]) {
    const rejected=run(args,'never','flash');
    assert.equal(rejected.status,1);
    assert.equal(rejected.stdout,'');
  }
  assert.deepEqual(readdirSync(cwd),[]);
});

test('all five deployments require their own environment binding and a fresh output directory',t=>{
  const {cwd,run}=fixture(t);
  for (const alias of Object.keys(names)) {
    const missing=run(replace('--model',alias));
    assert.equal(missing.status,1);
    assert.match(missing.stderr,/deployment unavailable/);
  }
  assert.deepEqual(readdirSync(cwd),[]);
  const dir=join(cwd,'results');
  mkdirSync(dir);
  const file=join(dir,'1.json');
  writeFileSync(file,'unchanged');
  const busy=run(live,'never','flash');
  assert.equal(busy.status,1);
  assert.match(busy.stderr,/new output directory/);
  assert.equal(readFileSync(file,'utf8'),'unchanged');
  assert.deepEqual(readdirSync(cwd),['results']);
});

test('limits stops on budget, account and unmetered HTTP faults without exposing the provider reply',t=>{
  for (const reply of ['never','refused','unprocessable'] as const) {
    const {cwd,run}=fixture(t);
    const stop=run(reply==='never'?replace('--max-budget','0.000001'):replace('--arm','adaptive'),reply,'flash');
    assert.equal(stop.status,1);
    assert.match(stop.stderr,reply==='never'?/budget exhausted/:reply==='refused'?/auth_error/:/schema_error/);
    const ledger=readFileSync(join(cwd,'meter.json'),'utf8');
    assert.ok(!ledger.includes(marker) && !ledger.includes(sentinel));
    assert.equal(JSON.parse(ledger).book.calls.length,reply==='never'?0:1);
    assert.deepEqual(readdirSync(join(cwd,'results')),[]);
  }
});

test('a simulated study scores unusable output, records hashes only and shares one cross-model cap',t=>{
  const {cwd,run}=fixture(t);
  const first=run(live,'blank','flash');
  assert.equal(first.status,0,first.stderr);
  const report=JSON.parse(first.stdout);
  assert.equal(report.total,6);
  assert.equal(report.passed,0);
  assert.equal(report.calls,9);
  assert.equal(report.cumulative.calls,9);
  assert.equal(report.heldOrChargedCNY,0.00252);
  assert.deepEqual(report.perMillionCNYCeiling,{input:2,output:8});
  const dir=join(cwd,'results');
  assert.equal(readdirSync(dir).length,7);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'summary.json'),'utf8')),report);
  const files=readdirSync(dir).map(name=>readFileSync(join(dir,name),'utf8'));
  assert.ok(![marker,sentinel].some(s=>files.some(raw=>raw.includes(s))));
  assert.doesNotMatch(files.join(''),/"(task|expected|answer|program|messages|hidden|question|rows|examples)":/);
  const record=JSON.parse(readFileSync(join(dir,'1.json'),'utf8'));
  assert.match(record.publicJobHash,/^[a-f0-9]{64}$/);
  assert.match(record.calls[0].responseHash,/^[a-f0-9]{64}$/);
  assert.equal(record.score.pass,false);

  const second=run(replace('--out','other').map(x=>x==='flash'?'qwen':x==='classic'?'compact':x),'blank','qwen');
  assert.equal(second.status,0,second.stderr);
  const qwen=JSON.parse(second.stdout);
  assert.equal(qwen.calls,18);
  assert.equal(qwen.cumulative.calls,27);
  assert.equal(qwen.heldOrChargedCNY,0.02808);
  assert.deepEqual(qwen.perMillionCNYCeiling,{input:12,output:36});
  const third=run(replace('--out','again').map(x=>x==='classic'?'adaptive':x),'blank','flash');
  assert.equal(third.status,1);
  assert.match(third.stderr,/budget exhausted/);
  const ledger=readFileSync(join(cwd,'meter.json'),'utf8');
  assert.equal(JSON.parse(ledger).book.calls.length,30);
  assert.ok(!ledger.includes(marker) && !ledger.includes(sentinel));
  assert.ok(!readdirSync(join(cwd,'again')).includes('summary.json'));
});

test('cascade counts repeated truncation as a measured failure and stops at two attempts per job',t=>{
  const {cwd,run}=fixture(t);
  const clipped=run(replace('--arm','cascade'),'clipped','flash');
  assert.equal(clipped.status,0,clipped.stderr);
  assert.equal(JSON.parse(clipped.stdout).calls,12);
  assert.equal(JSON.parse(clipped.stdout).passed,0);
  const record=JSON.parse(readFileSync(join(cwd,'results','1.json'),'utf8'));
  assert.equal(record.error,'reasoning_failure');
  assert.deepEqual(record.calls.map((e:{finishReason:string})=>e.finishReason),['length','length']);
});

test('auto records the chosen policy and a degraded review, separate from independent grading',t=>{
  const {cwd,run}=fixture(t);
  const study=run(replace('--arm','auto').map(x=>x==='5'?'1':x),'shape','flash');
  assert.equal(study.status,0,study.stderr);
  const dir=join(cwd,'results');
  const records=readdirSync(dir).filter(name=>name!=='summary.json').map(name=>readFileSync(join(dir,name),'utf8'));
  assert.ok(records.every(raw=>!raw.includes(sentinel)));
  const results=records.map(raw=>JSON.parse(raw));
  assert.ok(results.every(r=>r.arm==='auto' && ['adaptive','compact','cascade'].includes(r.policy)));
  const reviewed=results.find(r=>r.reviewMode==='same_family_degraded');
  assert.ok(reviewed);
  assert.equal(reviewed.resolution,'reviewed');
  assert.equal(reviewed.score.pass,false);
  assert.match(reviewed.artifactHash,/^[a-f0-9]{64}$/);
});

test('a paired run attributes reviews to Flash and blocks when either deployment is unavailable',t=>{
  const {cwd,run}=fixture(t);
  const args=replace('--arm','focus').map(x=>x==='flash'?'pair':x==='5'?'1':x);
  for(const one of ['qwen','flash']){
    const denied=run(args,'never',one);
    assert.equal(denied.status,1);
    assert.deepEqual(readdirSync(cwd),[]);
  }
  const pair=run(args,'shape','pair');
  assert.equal(pair.status,0,pair.stderr);
  const report=JSON.parse(pair.stdout);
  assert.deepEqual(report.modelIds,['qwen4-max','deepseek-flash']);
  const dir=join(cwd,'results');
  const reviews=readdirSync(dir).map(name=>JSON.parse(readFileSync(join(dir,name),'utf8')))
    .filter(r=>r.reviewMode==='cross_family');
  assert.ok(reviews.length);
  for(const r of reviews){
    assert.equal(r.calls[0].model,'qwen4-max');
    assert.equal(r.calls.at(-1).model,'deepseek-flash');
  }
});
