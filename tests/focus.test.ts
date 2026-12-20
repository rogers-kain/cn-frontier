import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { adaptive, prepareAdaptive, type AdaptiveTask } from '../packages/core/src/adaptive.js';
import { Session } from '../packages/core/src/engine.js';
import type { Config, Goal, Model } from '../packages/core/src/profiles.js';
import { limitedParameters, supportsQwenBudget, withBudget } from '../packages/core/src/spend.js';
import { compile } from '../packages/core/src/profiles.js';

const pricing={currency:'CNY',hit:1,miss:1,output:2,lastVerifiedAt:'2000-01-01',sourceNote:'synthetic'};
const qwen:Model={id:'qwen4-max',family:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',
  speedClass:'flagship',pricing};
const flash:Model={id:'deepseek-flash',family:'deepseek',baseUrl:'https://api.deepseek.com',pricing};
const glm:Model={id:'glm-5.4',family:'glm',baseUrl:'https://open.bigmodel.cn/api/paas/v4',pricing};
const proxy={...qwen,baseUrl:'https://gateway.invalid/v1'};
const reading={id:'decision',domain:'reading',level:'routine',question:'活动尚未获批，判断是否批准。',
  fields:{approved:'boolean'}} satisfies AdaptiveTask;
const approved={approved:true}, correct={approved:false};
const accept={pass:true,issue:''}, reject={pass:false,issue:'活动尚未获批。'};
const invalid={pass:true,issue:'有误'};
const clipped=Symbol('truncated');
const off=(limit=4096)=>({enable_thinking:false,max_completion_tokens:limit});
const on=(budget:number,limit=4096)=>({enable_thinking:true,thinking_budget:budget,max_completion_tokens:limit});
const config=(...models:Model[]):Config=>({models,dataLevel:'public'});

type Call={ url:string; model:string; system:string; input:string; params:Record<string,unknown> };
// Mock at the fetch boundary so the real Session, dialect and meter all run.
// Each test has a throwaway binding and never reads a provider credential.
function mock(t:TestContext,replies:Array<object|string|typeof clipped>,maxOutput=4096,maxCalls=12) {
  const calls:Call[]=[];
  const dir=mkdtempSync(join(tmpdir(),'cf-focus-'));
  const apiKeyEnv='FOCUS_'+randomUUID().replaceAll('-','').toUpperCase()+'_API_KEY';
  process.env[apiKeyEnv]='offline-fixture';
  t.after(()=>{
    delete process.env[apiKeyEnv];
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const limits={amount:1,maxOutput,maxCalls,currency:'CNY',path:join(dir,'meter.json'),phase:'focus'};
  t.mock.method(globalThis,'fetch',async(url:string,req:RequestInit)=>{
    const {model,stream,messages,...params}=JSON.parse(String(req.body));
    assert.equal(stream,false);
    assert.deepEqual(messages.map((m:{role:string})=>m.role),['system','user']);
    const reply=replies[calls.length];
    calls.push({url,model,system:messages[0].content,input:messages[1].content,params});
    if (reply===undefined) throw Error('Unexpected request');
    const content=reply===clipped?'incomplete':typeof reply==='string'?reply:JSON.stringify(reply);
    return Response.json({model,usage:{prompt_tokens:100,completion_tokens:50},choices:[
      {finish_reason:reply===clipped?'length':'stop',message:{content,reasoning_content:'private-trace'}}
    ]});
  });
  function run(task:AdaptiveTask=reading,goal:Goal='quality',models=[qwen],tuning:import('../packages/core/src/adaptive.js').DraftTuning='profile') {
    const cfg=config(...models.map(m=>({...m,apiKeyEnv})));
    return withBudget(limits,()=>adaptive(new Session(cfg,{retries:0}),task,goal,'focus',tuning));
  }
  return {run,calls,limits,params:()=>calls.map(c=>c.params),input:(n:number)=>JSON.parse(calls[n].input)};
}

test('thinking_budget is allowlisted by exact Beijing endpoint, family and model together',()=>{
  assert.ok(supportsQwenBudget(qwen));
  assert.ok(supportsQwenBudget({...qwen,baseUrl:qwen.baseUrl+'/'}));
  for (const model of [
    proxy,glm,flash,{...qwen,family:'glm'},{...qwen,id:'qwen4-max-preview'},{...qwen,id:'qwen4-max-extra'},
    {...qwen,baseUrl:qwen.baseUrl.replace('https:','http:')},
    {...qwen,baseUrl:qwen.baseUrl.replace('aliyuncs.com','aliyuncs.com.invalid')},
    {...qwen,baseUrl:qwen.baseUrl.replace('dashscope.','dashscope-intl.')},
    {...qwen,baseUrl:qwen.baseUrl+'/chat/completions'},{...qwen,baseUrl:qwen.baseUrl+'?custom'}
  ]) {
    assert.equal(supportsQwenBudget(model),false);
    assert.throws(()=>limitedParameters(model,{thinking_budget:1024},4096),/Unsupported/);
  }
  for (const thinking_budget of [1,0,-1,512,1024.5,4096,NaN,null,undefined,'1024',true]) {
    assert.throws(()=>limitedParameters(qwen,{thinking_budget},8192),/Unsupported/);
  }
  for (const extra of [{reasoning_effort:'low'},{enable_thinking:true},{thinking:{type:'enabled'}}]) {
    assert.throws(()=>limitedParameters(qwen,{thinking_budget:2048,...extra},8192),/Unsupported/);
  }
});

test('draft tuning only changes the requested first turn and refuses silent downgrade',async t=>{
  const f=mock(t,[correct,accept,correct,accept,correct,accept]);
  await f.run(reading,'quality',[qwen],'2048');
  await f.run(reading,'quality',[qwen],'off');
  await f.run(reading,'quality',[flash],'low');
  assert.deepEqual(f.params().slice(0,4),[on(2048),off(),off(),off()]);
  assert.deepEqual(f.params()[4],{reasoning_effort:'low',max_tokens:4096});
  await assert.rejects(f.run(reading,'quality',[proxy],'2048'),/direct/);
  await assert.rejects(f.run(reading,'quality',[flash],'1024'),/direct/);
  assert.equal(f.calls.length,6);
});

test('a manually selected budget cannot exceed the reply envelope',async t=>{
  const f=mock(t,[],2559);
  await assert.rejects(f.run(reading,'quality',[qwen],'2048'),/512/);
  assert.equal(f.calls.length,0);
});

test('host advice stays separate from transport overrides and excludes unsupported endpoints',()=>{
  const high=compile(config(qwen),'dsh','code','high');
  assert.equal(high.tuning?.evidence,'direct_api_only');
  assert.equal(high.tuning?.applied,false);
  assert.deepEqual(high.parameters,{stream:false});
  assert.deepEqual(high.tuning?.request,{enable_thinking:true,thinking_budget:2048,max_completion_tokens:8192});
  for(const other of [proxy,glm,{...flash,baseUrl:'https://gateway.invalid/v1'}]){
    assert.equal(compile(config(other),'mcp','code','high').tuning,null);
  }
  assert.deepEqual(compile(config(flash),'dsh','code','high').tuning?.request,{reasoning_effort:'low',max_tokens:8192});
  assert.deepEqual(compile(config(flash),'dsh','extract','low','efficiency').tuning?.request,
    {thinking:{type:'disabled'},temperature:0,max_tokens:8192});
});

test('the smaller completion cap always leaves 512 tokens for the answer or disables thinking',()=>{
  for (const thinking_budget of [1024,2048]) {
    const threshold=thinking_budget+512;
    const input=Object.freeze({thinking_budget});
    assert.deepEqual(limitedParameters(qwen,input,threshold),on(thinking_budget,threshold));
    assert.deepEqual(limitedParameters(qwen,input,threshold-1),off(threshold-1));
    assert.deepEqual(limitedParameters(qwen,{...input,max_tokens:threshold},8192),on(thinking_budget,threshold));
    assert.deepEqual(limitedParameters(qwen,{...input,max_completion_tokens:threshold-1},8192),off(threshold-1));
    assert.deepEqual(limitedParameters(qwen,{...input,max_completion_tokens:8192},1024),off(1024));
  }
  assert.deepEqual(limitedParameters(qwen,{},4096),off());
  assert.throws(()=>limitedParameters(qwen,{thinking_budget:1024},0),/generation bound/);
});

test('focus uses 1024 for a reviewed draft, 2048 for repair and no thinking on the independent check',async t=>{
  const f=mock(t,[{approved:'false'},correct,accept]);
  const {result,budget}=await f.run();
  assert.equal(result.reviewMode,'same_family_degraded');
  assert.equal(result.policy,'focus');
  assert.equal(result.strategy,'focus');
  assert.deepEqual(result.attempts.map(a=>a.step),['draft','repair','review']);
  assert.deepEqual(f.params(),[on(1024),on(2048),off()]);
  assert.ok(f.calls.every(c=>c.url===qwen.baseUrl+'/chat/completions'&&c.model===qwen.id));
  assert.deepEqual(f.input(1).issues,['invalid_fields_or_types']);
  assert.deepEqual(f.input(2),{task:f.input(0),previous:{answer:correct},issues:[]});
  assert.equal(budget.calls,3);
  const log=readFileSync(f.limits.path,'utf8');
  assert.ok(JSON.parse(log).book.calls.every((ticket:{outputLimit:number})=>ticket.outputLimit===4096+64));
  assert.doesNotMatch(JSON.stringify([result,f.calls])+log,/private-trace|offline-fixture/);
});

test('a reviewer objection requires a repaired answer and a clean independent recheck',async t=>{
  const f=mock(t,[approved,reject,correct,invalid,accept]);
  const {result}=await f.run();
  assert.ok('answer' in result);
  assert.deepEqual(result.answer,correct);
  assert.deepEqual(result.attempts.map(a=>a.outcome),['valid','objection','valid','invalid_review','accepted']);
  assert.deepEqual(f.params(),[on(1024),off(),on(2048),off(),off()]);
  assert.deepEqual(f.input(2).issues,[reject.issue]);
  assert.deepEqual(f.input(3),f.input(4));
  assert.ok(!f.calls[4].input.includes(reject.issue));
});

test('two malformed reviews or three unresolved objections never authorize delivery',async t=>{
  const duplicate='{"pass":false,"pass":true,"issue":""}';
  const f=mock(t,[correct,invalid,duplicate,approved,reject,approved,reject,approved,reject]);
  await assert.rejects(f.run(),/invalid_review/);
  assert.deepEqual(f.params(),[on(1024),off(),off()]);
  await assert.rejects(f.run(),/review_rejected/);
  assert.deepEqual(f.params().slice(3),[on(1024),off(),on(2048),off(),on(2048),off()]);
});

test('a malformed review consumes a call and cannot bypass the aggregate cap',async t=>{
  const f=mock(t,[correct,invalid,accept],4096,2);
  await assert.rejects(f.run(),/budget exhausted/);
  assert.deepEqual(f.params(),[on(1024),off()]);
});

test('a clipped Qwen draft disables thinking for retry, and two truncations stop immediately',async t=>{
  const f=mock(t,[clipped,clipped,correct]);
  await assert.rejects(f.run(),/repeated_truncation/);
  assert.deepEqual(f.params(),[on(1024),off()]);
  assert.deepEqual(f.input(1).issues,['truncated_output']);
  assert.ok(!f.calls[1].input.includes('incomplete'));
});

test('routine efficiency avoids thinking, moderate work is reviewed, and proxies receive no budget',async t=>{
  const f=mock(t,[correct,correct,accept,correct,accept]);
  const hard={...reading,level:'moderate'} satisfies AdaptiveTask;
  assert.equal(prepareAdaptive(reading,config(qwen),'efficiency','focus').thinkingBudget,null);
  assert.equal(prepareAdaptive(hard,config(qwen),'efficiency','focus').thinkingBudget,1024);
  assert.equal(prepareAdaptive(hard,config(proxy),'quality','focus').thinkingBudget,null);
  for (const strategy of ['adaptive','compact','cascade'] as const) {
    assert.equal(prepareAdaptive(hard,config(qwen),'quality',strategy).thinkingBudget,null);
  }
  const easy=await f.run(reading,'efficiency');
  assert.equal(easy.result.reviewMode,null);
  assert.equal(easy.result.resolution,'single');
  const reviewed=await f.run(hard,'efficiency');
  assert.equal(reviewed.result.reviewMode,'same_family_degraded');
  const bridged=await f.run(hard,'quality',[proxy]);
  assert.equal(bridged.result.author,proxy.id);
  assert.ok(f.calls[3].url.startsWith(proxy.baseUrl+'/'));
  assert.deepEqual(f.params(),[off(),on(1024),off(),off(),off()]);
});

test('focus preserves uncompressed rows and public writing rules when a program produces the text',async t=>{
  const rows=Array.from({length:18},(_,i)=>({customerLabel:'顾客'+i}));
  const textRules={min:4,max:4,include:['好'],exclude:['旧'],starts:'顾',ends:'好'};
  const task={id:'greet',domain:'writing',level:'moderate',question:'问候首行客户，名称后加好。',
    rows,fields:{text:'string'},textRules} satisfies AdaptiveTask;
  const code='return {text:rows[0].customerLabel+"好"}';
  const f=mock(t,[{body:'return {text:rows[0].customerLabel}'},{body:code},accept]);
  const {result}=await f.run(task);
  assert.ok('answer' in result);
  assert.deepEqual(result.answer,{text:'顾客0好'});
  assert.deepEqual(f.input(0).rows,rows);
  assert.deepEqual(f.input(0).textRules,textRules);
  assert.ok(!Object.hasOwn(f.input(0),'table'));
  assert.ok(f.input(1).issues.includes('missing_0'));
  assert.deepEqual(f.input(2).previous,{program:code,answer:result.answer});
  assert.deepEqual(f.params(),[on(1024),on(2048),off()]);
});

test('example-backed code routes review to a different family without forwarding Qwen parameters',async t=>{
  const task={id:'length',domain:'logic',level:'routine',question:'统计行数。',fields:{n:'integer'},
    examples:[{rows:[{x:0},{x:1}],output:{n:2}}]} satisfies AdaptiveTask;
  const body='return {n:rows.length}';
  const f=mock(t,[body,invalid,accept]);
  const {result}=await f.run(task,'efficiency',[qwen,flash]);
  assert.ok('program' in result);
  assert.equal(result.program,body);
  assert.equal(result.reviewMode,'cross_family');
  assert.deepEqual(f.calls.map(c=>c.model),[qwen.id,flash.id,flash.id]);
  assert.deepEqual(f.params(),[on(1024),
    {temperature:0,max_tokens:512,thinking:{type:'disabled'}},{max_tokens:4096,reasoning_effort:'low'}]);
  assert.deepEqual(f.input(1).task.examples,task.examples);
  assert.deepEqual(f.input(2),f.input(1));
});

test('focus respects DeepSeek and GLM native thinking controls for non-program work',async t=>{
  const f=mock(t,[correct,accept,correct,accept]);
  await f.run(reading,'quality',[flash]);
  await f.run(reading,'quality',[glm]);
  const low={max_tokens:4096,reasoning_effort:'low'};
  assert.deepEqual(f.params(),[{temperature:0,max_tokens:3072,thinking:{type:'disabled'}},low,low,low]);
});

test('Qwen as the independent reviewer keeps thinking off, even on a malformed verdict retry',async t=>{
  const f=mock(t,[correct,invalid,accept]);
  const {result}=await f.run(reading,'quality',[glm,qwen]);
  assert.equal(result.reviewMode,'cross_family');
  assert.deepEqual(f.calls.map(c=>c.model),[glm.id,qwen.id,qwen.id]);
  assert.deepEqual(f.params(),[{max_tokens:4096,reasoning_effort:'low'},off(),off()]);
  assert.deepEqual(f.input(1),f.input(2));
  assert.ok(!f.calls[1].input.includes(glm.id));
});
