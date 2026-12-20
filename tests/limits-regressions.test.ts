import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkAdaptive, prepareAdaptive, type AdaptiveTask } from '../packages/core/src/adaptive.js';
import { prepare } from '../packages/core/src/assist.js';
import { minimumEnv } from '../packages/core/src/security.js';

const task = {
  id:'notice', domain:'reading', level:'routine', question:'请提取公告标题。', fields:{text:'string'}
} satisfies AdaptiveTask;
const pricing = {hit:1,miss:1,output:2,currency:'CNY',lastVerifiedAt:'2000-01-01',sourceNote:'offline test'};
const config = {
  dataLevel:'public' as const,
  models:[
    {id:'deepseek-flash',family:'deepseek',baseUrl:'https://api.deepseek.com',apiKeyEnv:'CF_DRAFT_API_KEY',pricing},
    {id:'qwen-test',family:'qwen',baseUrl:'https://gateway.invalid/v1',apiKeyEnv:'CF_OTHER_API_KEY',pricing}
  ]
};

test('adaptive strategies preserve mandatory planning reviews even for routine efficiency tasks',()=>{
  for (const domain of ['schedule','decision'] as const) {
    const item={...task,domain};
    assert.equal(prepare(item,config,'efficiency').reviewPlanned,true);
    for (const policy of ['adaptive','cascade','compact','auto'] as const) {
      assert.equal(prepareAdaptive(item,config,'efficiency',policy).reviewPlanned,true);
      assert.equal(prepareAdaptive(task,config,'efficiency',policy).reviewPlanned,false);
    }
  }
});

test('contradictory examples and forbidden or oversized mandatory phrases fail before inference',()=>{
  const logic={...task,domain:'logic' as const};
  const first={rows:[],output:{text:'A'}};
  const second={rows:[],output:{text:'B'}};
  assert.throws(()=>checkAdaptive({...logic,examples:[first,second]}),/contract/);
  checkAdaptive({...logic,examples:[first,structuredClone(first)]});
  const rules={min:1,max:2,include:['🚲'],exclude:['旧']};
  const writing={...task,domain:'writing' as const};
  checkAdaptive({...writing,textRules:{...rules,starts:'🚲新'}});
  for(const change of [
    {include:['旧']},{include:['旧版']},{starts:'旧版'},{ends:'过旧'},
    {include:['🚲新版']},{starts:'🚲新版'},{ends:'🚲新版'}
  ]) assert.throws(()=>checkAdaptive({...writing,textRules:{...rules,...change}}),/contract/);
});

test('missing or malformed prose gets no credit for maximum length or absent forbidden terms',async()=>{
  const {judge}=await import(pathToFileURL(resolve('scripts/frontier-study.mjs')).href);
  const rubric={min:1,max:8,include:['新'],exclude:['旧','坏'],starts:'全',ends:'。'};
  const item={track:'desk',task,expected:{},rubric};
  for(const result of [null,{answer:{}},{answer:{text:0}}]) {
    const score=await judge(item,result);
    assert.equal(score.pass,false);
    assert.deepEqual(score.checks,Array(7).fill(false));
  }
  const correct=await judge(item,{answer:{text:'全新。'}});
  assert.equal(correct.pass,true);
  assert.deepEqual(correct.checks,Array(7).fill(true));
});

// The child runs the real CLI with a synthetic environment and no network transport.
function fixture(t:TestContext) {
  const cwd=mkdtempSync(join(tmpdir(),'cf-limits-regression-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
  writeFileSync(join(cwd,'.cn-frontier.json'),JSON.stringify(config));
  const env={...minimumEnv(),
    [config.models[0].apiKeyEnv]:'synthetic-draft',[config.models[1].apiKeyEnv]:'synthetic-other'};
  const ledger=join(cwd,'budget.json');
  function run(input:string,clipped=0,maxCalls=4) {
    writeFileSync(join(cwd,'input.json'),input);
    const args=['assist','--input','input.json','--model','deepseek-flash','--strategy','compact'];
    if(clipped) args.push('--mode','live','--max-calls',String(maxCalls),'--max-budget','1',
      '--max-output','8192','--budget-file',ledger);
    const preload=String.raw`
      let calls=0;
      globalThis.fetch=async (url,req)=>{
        if (!${clipped} || ++calls > ${maxCalls}) process.exit(80);
        const wire=JSON.parse(req.body);
        if (wire.model!=='deepseek-flash') process.exit(81);
        if (calls===1 && (wire.max_tokens!==3072 || wire.thinking?.type!=='disabled')) process.exit(82);
        if (calls===2 && (wire.max_tokens!==8192 || wire.reasoning_effort!=='low')) process.exit(83);
        const finish_reason=calls<=${clipped}?'length':'stop';
        const content=JSON.stringify(calls===3?{pass:true,issue:''}:{text:'全新。'});
        return Response.json({usage:{prompt_tokens:100,completion_tokens:10},
          choices:[{finish_reason,message:{content}}]});
      };
    `;
    const child=spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(preload),
      resolve('dist/packages/adapters/src/cli.js'),...args],{cwd,env,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(child.error);
    const logs=child.stdout+child.stderr+(existsSync(ledger)?readFileSync(ledger,'utf8'):'');
    assert.ok(!logs.includes('synthetic-draft')&&!logs.includes('synthetic-other'));
    return child;
  }
  const calls=()=>JSON.parse(readFileSync(ledger,'utf8')).book.calls as {usage:{finishReason:string}}[];
  return {run,ledger,calls};
}

test('CLI --model retains other configured credentials in the decoded input scan',t=>{
  const {run,ledger}=fixture(t);
  const clean=run(JSON.stringify(task));
  assert.equal(clean.status,0,clean.stderr);
  const input=JSON.stringify({...task,question:'synthetic-other'}).replace('synthetic','\\u0073ynthetic');
  assert.ok(!input.includes('synthetic-other'));
  for(const clipped of [0,1]){
    const rejected=run(input,clipped);
    assert.equal(rejected.status,2);
    assert.match(rejected.stderr,/Sensitive input rejected/);
    assert.equal(rejected.stdout,'');
    assert.ok(!existsSync(ledger));
  }
});

test('compact repairs a clipped fast draft at the requested output cap and still reviews it',t=>{
  const {run,calls}=fixture(t);
  const child=run(JSON.stringify(task),1);
  assert.equal(child.status,0,child.stderr);
  const result=JSON.parse(child.stdout);
  assert.equal(result.resolution,'reviewed');
  assert.equal(result.reviewMode,'same_family_degraded');
  assert.deepEqual(result.attempts.map((a:{outcome:string})=>a.outcome),['truncated_output','valid','accepted']);
  assert.deepEqual(calls().map(c=>c.usage.finishReason),['length','stop','stop']);
});

test('a second truncation stops before a third billable call even when budget remains',t=>{
  const {run,calls}=fixture(t);
  const child=run(JSON.stringify(task),2);
  assert.equal(child.status,2);
  assert.match(child.stderr,/repeated_truncation/);
  assert.equal(child.stdout,'');
  assert.deepEqual(calls().map(c=>c.usage.finishReason),['length','length']);
});

test('compact cannot exceed a one-call budget to retry a truncated draft',t=>{
  const {run,calls}=fixture(t);
  const child=run(JSON.stringify(task),1,1);
  assert.equal(child.status,2);
  assert.match(child.stderr,/budget exhausted/);
  assert.equal(child.stdout,'');
  assert.deepEqual(calls().map(c=>c.usage.finishReason),['length']);
});
