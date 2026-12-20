import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { withBudget, limitedParameters, requirePrice } from '../packages/core/src/spend.js';
import { Session } from '../packages/core/src/engine.js';
const model = {id:'glm-5.4',family:'glm',local:true,baseUrl:'http://127.0.0.1:1',
  pricing:{currency:'CNY',hit:1,miss:10,output:30,lastVerifiedAt:'2026-01-01',sourceNote:'synthetic'}};
const cfg = {dataLevel:'confidential' as const,models:[model]};
test('aggregate precharge is durable, rejects excessive cost before dispatch and covers concurrent retries',async t=>{
  const root=mkdtempSync(join(tmpdir(),'cn-spend-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const opts={path:join(root,'budget.json'),amount:0.065,currency:'CNY',maxCalls:2,maxOutput:1024,phase:'test'};
  const send=t.mock.method(globalThis,'fetch',async()=>{ throw Error('no response'); });
  await withBudget(opts,async()=>{
    const s=new Session(cfg,{retries:0});
    const result=await Promise.allSettled([1,2].map(()=>s.ask(model,'','',String)));
    assert.ok(result.every(r=>r.status==='rejected'));
    assert.equal(send.mock.callCount(),1);
    await assert.rejects(()=>withBudget(opts,async()=>{}),/nested/);
  });
  const run=await withBudget({...opts,phase:'retry'},async()=>{
    await assert.rejects(()=>new Session(cfg).ask(model,'','',String),/exhausted/);
  });
  assert.equal(run.budget.unsettled,1);
  assert.equal(send.mock.callCount(),1);
  assert.ok(run.budget.heldOrCharged<=opts.amount);
  await assert.rejects(()=>withBudget({...opts,amount:5},async()=>{}),/checksum/);
});
test('settlement ignores cache discounts for ceilings and refuses unapproved model paths',async t=>{
  const root=mkdtempSync(join(tmpdir(),'cn-spend-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const opts={path:join(root,'budget.json'),amount:1,currency:'CNY',maxCalls:1,maxOutput:1024,phase:'test',
    allowed:[{...model,input:12,output:30}]};
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({choices:[{message:{content:'ok'}}],
    usage:{prompt_tokens:10,completion_tokens:5,prompt_tokens_details:{cached_tokens:10}}})));
  const run=await withBudget(opts,async()=>{
    const s=new Session(cfg);
    await assert.rejects(()=>s.ask({...model,baseUrl:'http://127.0.0.1:2'},'','',String),/Unapproved/);
    await s.ask(model,'','private input',String);
    await assert.rejects(()=>s.ask(model,'','',String),/exhausted/);
  });
  assert.equal(run.budget.heldOrCharged,270/1e6);
  assert.doesNotMatch(readFileSync(opts.path,'utf8'),/private input/);
});
test('bounded model dialects keep a single generation cap and drop unsupported switches',()=>{
  const kimi={...model,family:'kimi',id:'kimi-k3.1-pro'};
  assert.deepEqual(limitedParameters(kimi,{max_tokens:256,temperature:0.2},1024),
    {max_completion_tokens:256,reasoning_effort:'low'});
  assert.deepEqual(limitedParameters(model,{temperature:1},1024),{max_tokens:1024,reasoning_effort:'low'});
  assert.deepEqual(limitedParameters({...model,family:'qwen',id:'qwen4-max'},{},1024),
    {max_completion_tokens:1024,enable_thinking:false});
});

test('DeepSeek Flash 1214 uses the official effort and temperature switches only for direct requests',()=>{
  const flash={...model,family:'deepseek',id:'deepseek-flash',baseUrl:'https://api.deepseek.com'};
  assert.deepEqual(limitedParameters(flash,{},4096),{max_tokens:4096,reasoning_effort:'low'});
  assert.deepEqual(limitedParameters(flash,{temperature:0.2,max_tokens:1024},4096),
    {max_tokens:1024,temperature:0.2,thinking:{type:'disabled'}});
  assert.deepEqual(limitedParameters({...flash,baseUrl:'https://example.invalid/v1'},{},1024),{max_tokens:1024});
});

test('paid text budgets forbid add-on products and untrusted price declarations',async t=>{
  for (const extra of [{n:2},{best_of:2},{tools:[]},{enable_search:true},{prompt_cache_options:{}}]) {
    assert.throws(()=>limitedParameters(model,extra,128),/Unsupported/);
  }
  for (const extra of [{lastVerifiedAt:'2999-01-01'},{sourceNote:'placeholder'},{output:0},{miss:0,hit:0}]) {
    assert.throws(()=>requirePrice({...model,local:false,pricing:{...model.pricing,...extra}}),/price card/);
  }
  const send=t.mock.method(globalThis,'fetch',async()=>{ throw Error('unexpected'); });
  await assert.rejects(()=>new Session(cfg,{maxCost:0.000001}).ask(model,'','',String),/cost_budget/);
  assert.equal(send.mock.callCount(),0);
});

test('a new process may not drop an approved deployment policy or inherit a detached writer',async t=>{
  const root=mkdtempSync(join(tmpdir(),'cn-spend-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const opts={path:join(root,'book.json'),amount:1,currency:'CNY',maxCalls:3,maxOutput:128,phase:'test',
    allowed:[{...model,input:10,output:30}]};
  const {promise,resolve}=Promise.withResolvers<void>();
  let delayed!:Promise<string>;
  const send=t.mock.method(globalThis,'fetch',async()=>{ throw Error('unexpected'); });
  await withBudget(opts,async()=>{
    delayed=promise.then(()=>new Session(cfg).ask(model,'','',String));
    await assert.rejects(()=>withBudget(opts,async()=>{}),/nested/);
  });
  resolve();
  await assert.rejects(delayed,/closed/);
  await assert.rejects(()=>withBudget({...opts,allowed:undefined},async()=>{}),/identity/);
  assert.equal(send.mock.callCount(),0);
});

test('a gateway cannot write arbitrary model text or finish reasons to the ledger',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({
    model:'Never log user input',choices:[{message:{content:'ok'},finish_reason:'Never log user input'}],
    usage:{prompt_tokens:10,completion_tokens:3}
  })));
  const s=new Session(cfg);
  await s.ask(model,'','',String);
  assert.equal(s.entries[0].returnedModel,null);
  assert.equal(s.entries[0].finishReason,undefined);
  assert.doesNotMatch(JSON.stringify(s.entries),/Never log/);
});
