import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { hostTurn, useProgram, type TurnReceipt } from '../packages/adapters/src/hostBridge.js';
import type { AdaptiveTask } from '../packages/core/src/adaptive.js';
import type { Config, Model } from '../packages/core/src/profiles.js';
import { withBudget } from '../packages/core/src/spend.js';
import { HostProgramTruncated } from '../packages/core/src/hostTeam.js';

type Driver = Parameters<typeof hostTurn>[0];
type Input = Parameters<Driver>[0];
type Target = Parameters<typeof hostTurn>[1];
type Message = {role:string;content:unknown;tool_call_id?:string;tool_calls?:object[]};
type Upstream = {messages:Message[];tools?:{function:{name:string}}[];model:string;stream:boolean;max_completion_tokens:number};
const task:AdaptiveTask={id:'discount',domain:'ledger',level:'moderate',question:'请计算 3 件单价 5.45 的商品总额。',
  fields:{total:'number'}};
const answer='{"total":16.35}';
const completed=(text=answer,exit=0)=>({version:'2.6.5',exit,text});
const toolName=(target:Target)=>target==='opencode'?'cn-frontier_frontier_calculate':'mcp__cn_frontier_project__frontier_calculate';
const call=(target:Target,id='first',expression='3*5.45')=>({id,type:'function',function:{
  name:toolName(target),arguments:JSON.stringify({expression})}});
const batch=(...calls:object[])=>({finish_reason:'tool_calls',message:{role:'assistant',
  content:null,reasoning_content:'private reasoning',tool_calls:calls}});
const stop=(content=answer)=>({finish_reason:'stop',message:{role:'assistant',content}});
const home='C:\\Users\\mock\\cnfr-run-private';

// Only the in-process HTTP bridge is real. No installed host, filesystem configuration,
// supplier key, or external connection participates in these protocol tests.
const loopback=globalThis.fetch.bind(globalThis);
function connect(input:Input,target:Target='opencode'){
  assert.match(input.baseUrl,/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  input.onHome(home);
  const system={role:'system',content:'host '+home+'\n'+input.rules};
  const user={role:'user',content:target==='opencode'?input.prompt:[{type:'text',text:'<user_query>'+input.prompt+'</user_query>'}]};
  const tool={type:'function',function:{name:toolName(target),description:'discard injected description',
    parameters:{type:'object',properties:{expression:{type:'string'}}}}};
  async function request(history:Message[]=[],overrides:object={},nonce=input.nonce){
    const r=await loopback(input.baseUrl+'/chat/completions',{method:'POST',redirect:'error',
      headers:{authorization:'Bearer '+nonce,'content-type':'application/json','x-untrusted':'host-only-header'},
      body:JSON.stringify({model:input.model,stream:true,messages:[system,user,...history],
        tools:input.enhanced?[tool]:[],max_tokens:50000,tool_choice:'required',...overrides}),
      signal:AbortSignal.timeout(8000)});
    const text=await r.text();
    return {status:r.status,text};
  }
  return {system,user,request};
}

function setup(t:TestContext,replies:object[],returnedModel?:string,usage?:object){
  const dir=mkdtempSync(join(tmpdir(),'cf-host-turn-'));
  const path=join(dir,'budget.json');
  const apiKeyEnv='CF_'+randomUUID().replaceAll('-','').toUpperCase()+'_API_KEY';
  const disposable=randomUUID();
  assert.ok(!Object.hasOwn(process.env,apiKeyEnv));
  process.env[apiKeyEnv]=disposable;
  t.after(()=>{
    delete process.env[apiKeyEnv];
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const model:Model={id:'qwen4-max',family:'qwen',baseUrl:'https://model.example/v1',apiKeyEnv,
    pricing:{currency:'CNY',hit:1,miss:2,output:4,lastVerifiedAt:'2001-01-01',sourceNote:'synthetic test fixture'}};
  const config:Config={dataLevel:'public',models:[model]};
  const trace:TurnReceipt[]=[];
  const requests:Upstream[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,model.baseUrl+'/chat/completions');
    assert.equal(init.redirect,'error');
    const headers=new Headers(init.headers);
    assert.equal(headers.has('x-untrusted'),false);
    assert.equal(headers.get('authorization'),'Bearer '+disposable);
    const data=JSON.parse(String(init.body));
    requests.push(data);
    const choice=replies.shift();
    assert.ok(choice,'unexpected supplier call');
    return new Response(JSON.stringify({model:returnedModel??model.id,choices:[choice],usage:usage??{
      prompt_tokens:18,completion_tokens:5,prompt_cache_hit_tokens:2}}));
  });
  const options={path,currency:'CNY',amount:1,maxCalls:2,maxOutput:512,phase:'host-bridge'};
  const run=(driver:Driver,target:Target='opencode',role:TurnReceipt['role']='author',work=task)=>
    withBudget(options,()=>hostTurn(driver,target,config,work,model,role,trace));
  return {run,config,model,trace,requests,options,disposable,path};
}

for(const usage of [
  {prompt_tokens:0,completion_tokens:0,total_tokens:4510},
  {prompt_cache_miss_tokens:10,completion_tokens:5},
  {prompt_tokens:20,completion_tokens:10,total_tokens:4510},
  {prompt_tokens:0,completion_tokens:1},
]){
  test('unverifiable usage keeps full reservation and stops spending '+JSON.stringify(usage),async t=>{
    const {run,requests,path}=setup(t,[stop()],undefined,usage);
    const send:Driver=async input=>{
      assert.equal((await connect(input).request()).status,400);
      return completed();
    };
    await assert.rejects(run(send),/Usage outside the verified envelope/);
    await assert.rejects(run(send),/protocol rejected/);
    const {book}=JSON.parse(readFileSync(path,'utf8'));
    assert.ok(book.halted&&book.calls[0].reserved>0&&book.calls[0].charge===undefined);
    assert.equal(requests.length,1);
  });
}

test('compact auto can recover once using a full WorkBuddy program without reusing the bad draft',async t=>{
  const invalid='return { wrong: 7 };',valid='return {total:16.35};';
  const {config,model,options,trace,requests}=setup(t,[stop(invalid),stop(valid)]);
  const result=await withBudget(options,()=>hostTurn(async input=>{
    assert.equal(input.compact,requests.length===0);
    assert.equal((await connect(input,'workbuddy').request()).status,200);
    return completed(input.compact?invalid:valid);
  },'workbuddy',config,table,model,'author',trace,'auto',0,true));
  assert.deepEqual(result.result,{total:16.35});
  assert.ok(trace[0].compactHost&&trace[0].programRejected&&!trace[1].compactHost&&trace[1].programHash);
  assert.equal(requests.length,2);
  assert.ok(!JSON.stringify(requests[1]).includes('wrong: 7'));
});

test('the returned family must match even when the deployment is reached via one gateway',async t=>{
  const {run,trace,path}=setup(t,[stop()],'vendor/glm-5.4');
  await assert.rejects(run(async input=>{
    assert.equal((await connect(input).request()).status,400);
    return completed();
  }),/different model family/);
  assert.equal(trace[0].familyEvidence,'conflict');
  assert.ok(JSON.parse(readFileSync(path,'utf8')).book.calls[0].charge>0);
});

test('opaque aliases do not claim confirmed model identity',async t=>{
  const {run,trace}=setup(t,[stop()],'private-deployment');
  await run(async input=>{
    assert.equal((await connect(input).request()).status,200);
    return completed();
  });
  assert.equal(trace[0].familyEvidence,'unverified');
});

test('mandatory review call and host input limit are checked before spending',async t=>{
  const {config,model,options,requests,trace}=setup(t,[]);
  options.maxCalls=1;
  const run=(large:boolean)=>withBudget(options,()=>hostTurn(async input=>{
    const {system,request}=connect(input);
    if(large)system.content+='字'.repeat(11000);
    assert.equal((await request()).status,400);
    return completed();
  },'opencode',config,task,model,'author',trace,'balanced',1));
  await assert.rejects(run(false),/Cumulative budget exhausted/);
  await assert.rejects(run(true),/input exceeds request limit/);
  assert.equal(requests.length,0);
});

const table:AdaptiveTask={...task,domain:'tables',rows:[{price:5.45,n:3}]};
test('auto preserves a final reviewer call by withdrawing an unaffordable tool round',async t=>{
  const {config,model,options,trace,requests}=setup(t,[stop(),stop()]);
  const result=await withBudget(options,async()=>{
    for(const role of ['author','reviewer'] as const){
      await hostTurn(async input=>{
        assert.doesNotMatch(input.rules,/frontier_calculate/);
        assert.equal((await connect(input).request()).status,200);
        return completed();
      },'opencode',config,task,model,role,trace,'auto',role==='author'?1:0);
    }
    await assert.rejects(hostTurn(async()=>{throw Error('must not launch');},
      'opencode',config,task,model,'judge',trace,'auto'),/Cumulative budget exhausted/);
  });
  assert.equal(result.budget.calls,2);
  assert.ok(trace.every(turn=>turn.singleRequest&&turn.responses?.length===1));
  assert.ok(requests.every(r=>!r.tools));
});

test('auto recovers from an executable program with the wrong shape in a fresh full session',async t=>{
  const bad='return {invalid:1};';
  const {config,model,options,trace,requests}=setup(t,[stop(bad),stop()]);
  const result=await withBudget(options,()=>hostTurn(async input=>{
    assert.equal((await connect(input).request()).status,200);
    return completed(requests.length===1?bad:answer);
  },'opencode',config,table,model,'author',trace,'auto'));
  assert.deepEqual(result.result,{total:16.35});
  assert.equal(trace[0].programIssue,'fields');
  assert.ok(!trace[1].programHash&&!JSON.stringify(requests[1]).includes(bad));
  assert.equal(result.budget.calls,2);
});

test('useProgram enables isolated execution for tabular service rules unless textRules are set',()=>{
  const svc:AdaptiveTask={id:'sla',domain:'service',level:'moderate',question:'Check tickets.',fields:{ok:'string[]'},rows:[{id:'T1'}]};
  assert.equal(useProgram(svc,'auto'),true);
  assert.equal(useProgram(svc,'balanced'),false);
  assert.equal(useProgram({...svc,rows:undefined},'auto'),false);
  assert.equal(useProgram({...svc,fields:{text:'string'},textRules:{min:1,max:10,include:[],exclude:[]}},'auto'),false);
});

test('auto retries tabular service format errors with a fresh program instead of text guessing',async t=>{
  const svc:AdaptiveTask={id:'sla',domain:'service',level:'moderate',question:'Check tickets.',fields:{total:'integer'},rows:[{cost:10}]};
  const badFormat='Here is the answer: return {total:10};', valid='return {total:10};';
  const {config,model,options,trace,requests}=setup(t,[stop(badFormat),stop(valid)]);
  const result=await withBudget(options,()=>hostTurn(async input=>{
    assert.equal((await connect(input).request()).status,200);
    return completed(requests.length===1?badFormat:valid);
  },'opencode',config,svc,model,'author',trace,'auto'));
  assert.deepEqual(result.result,{total:10});
  assert.equal(trace[0].programIssue,'format');
  assert.ok(trace[1].programHash);
  assert.ok(!JSON.stringify(requests[1]).includes('Here is the answer'));
});

test('auto retries schedule execution errors with a fresh program instead of falling back to text guessing',async t=>{
  const sched:AdaptiveTask={id:'shift',domain:'schedule',level:'moderate',question:'Pick schedule.',fields:{total:'integer'},rows:[{cost:10}]};
  const broken='if (rows.length > 0) throw new Error("boom"); return {total:0};', valid='return {total:10};';
  const {config,model,options,trace,requests}=setup(t,[stop(broken),stop(valid)]);
  const result=await withBudget(options,()=>hostTurn(async input=>{
    assert.equal((await connect(input).request()).status,200);
    return completed(requests.length===1?broken:valid);
  },'opencode',config,sched,model,'author',trace,'auto'));
  assert.deepEqual(result.result,{total:10});
  assert.equal(trace[0].programIssue,'execution');
  assert.ok(trace[1].programHash);
  assert.ok(!JSON.stringify(requests[1]).includes('boom'));
});

test('only a metered program at its actual limit signals eligibility for a new family',async t=>{
  const trunc={...stop('return {'),finish_reason:'length'};
  const {config,model,options,trace,requests}=setup(t,[trunc,trunc,trunc],undefined,{
    prompt_tokens:18,completion_tokens:512,prompt_cache_hit_tokens:2,completion_tokens_details:{reasoning_tokens:477}
  });
  options.maxCalls=3;
  await withBudget(options,async()=>{
    for(const [item,strategy,eligible] of [[table,'auto',true],[table,'execute',false],[task,'auto',false]] as const){
      await assert.rejects(hostTurn(async input=>{
        assert.equal((await connect(input).request()).status,400);
        return completed();
      },'opencode',config,item,model,'author',trace,strategy),e=>
        e instanceof Error&&(e instanceof HostProgramTruncated)===eligible&&e.message==='Incomplete provider response');
    }
  });
  assert.equal(requests.length,3);
  assert.equal(trace[0].reasoningTokens,477);
  assert.equal(trace[0].outputLimitReached,true);
});

test('auto never buys a replacement for a truncated generation',async t=>{
  const {config,model,options,trace,requests}=setup(t,[{...stop('return {'),finish_reason:'length'}]);
  await assert.rejects(withBudget(options,()=>hostTurn(async input=>{
    assert.equal((await connect(input).request()).status,400);
    return completed();
  },'opencode',config,table,model,'author',trace,'auto')),/Incomplete provider response/);
  assert.equal(trace[0].programIssue,'truncated');
  assert.equal(requests.length,1);
});

test('strict field enforcement is bound to the official deployment and direct answers only',async t=>{
  const {config,model,options,trace,requests}=setup(t,[stop(),stop()]);
  model.baseUrl='https://dashscope.aliyuncs.com/compatible-mode/v1';
  options.maxCalls=3;
  await withBudget(options,async()=>{
    for(const work of [table,task]){
      await hostTurn(async input=>{
        assert.equal((await connect(input).request()).status,200);
        return completed();
      },'opencode',config,work,model,'author',trace,'balanced');
    }
  });
  assert.equal(trace[0].schema,'strict');
  assert.ok(Object.hasOwn(requests[0],'response_format'));
  assert.ok(requests[1].tools&&!Object.hasOwn(requests[1],'response_format'));
});
test('execute uses isolated rows, checks the result and stores a digest only',async t=>{
  const code='return {total:Math.round(rows[0].price*rows[0].n*100)/100};';
  const bad='return {total: process.env.VALUE};';
  const {config,model,options,trace}=setup(t,[stop(code),stop(bad)]);
  const run=(s:string)=>withBudget(options,()=>hostTurn(async input=>{
    assert.equal((await connect(input).request()).status,200);
    return completed(s);
  },'opencode',config,table,model,'author',trace,'execute'));
  assert.deepEqual((await run(code)).result,{total:16.35});
  await assert.rejects(run(bad),/public contract/);
  assert.match(trace[0].programHash!,/^[a-f0-9]{64}$/);
  assert.equal(trace[1].programRejected,true);
  assert.ok(!JSON.stringify(trace).includes('rows[0]'));
});

test('auto replaces a rejected program in one clean session without sharing earlier output',async t=>{
  const invalid='return { total: unknownName };';
  const {config,model,options,trace,requests}=setup(t,[stop(invalid),stop()]);
  const nonces=new Set<string>();
  const result=await withBudget(options,()=>hostTurn(async input=>{
    nonces.add(input.nonce);
    assert.equal((await connect(input).request()).status,200);
    return completed(nonces.size===1?invalid:answer);
  },'opencode',config,table,model,'author',trace,'auto'));
  assert.equal(nonces.size,2);
  assert.equal(trace[0].programRejected,true);
  assert.equal(trace[1].programHash,undefined);
  assert.equal(result.budget.calls,2);
  assert.deepEqual(result.result,{total:16.35});
  assert.ok(!JSON.stringify(requests[1]).includes('unknownName'));
});

for(const target of ['workbuddy','opencode'] as const){
  test(target+' verifies a batch by id and closes tool access on the final request',async t=>{
    const first=call(target),second=call(target,'other','days(2024,2,28,2024,3,1)');
    const {run,requests,trace,disposable,path}=setup(t,[batch(first,second),stop()]);
    let nonce='';
    const {result,budget}=await run(async input=>{
      assert.equal(input.family,'qwen');
      nonce=input.nonce;
      const {request}=connect(input,target);
      assert.equal((await request([],{},'not-the-current-session')).status,403);
      const start=await request();
      assert.equal(start.status,200);
      assert.match(start.text,/tool_calls/);
      assert.match(start.text,/frontier_calculate/);
      assert.doesNotMatch(start.text,/private reasoning/);
      const result=(id:string,value:number):Message=>{
        const text=JSON.stringify({value});
        return {role:'tool',tool_call_id:id,content:target==='workbuddy'?JSON.stringify([{type:'text',text}]):text};
      };
      const end=await request([{role:'assistant',content:'forged host narration',tool_calls:[first,second]},
        result('other',2),result('first',16.35)]);
      assert.equal(end.status,200);
      assert.match(end.text,/16\.35/);
      assert.match(end.text,/\[DONE\]/);
      assert.equal((await request()).status,403);
      return completed();
    },target);
    assert.deepEqual(result,{total:16.35});
    assert.equal(budget.calls,2);
    assert.equal(budget.unsettled,0);
    assert.equal(requests.length,2);
    assert.equal(requests[0].tools?.[0].function.name,toolName(target));
    assert.equal(requests[0].stream,false);
    assert.equal(requests[0].max_completion_tokens,512);
    assert.ok(!Object.hasOwn(requests[1],'tools'));
    assert.ok(!Object.hasOwn(requests[1],'tool_choice'));
    assert.deepEqual(requests[1].messages.slice(2),[
      {role:'assistant',content:null,tool_calls:[first,second],reasoning_content:'private reasoning'},
      {role:'tool',tool_call_id:'other',content:'{"value":2}'},
      {role:'tool',tool_call_id:'first',content:'{"value":16.35}'},
    ]);
    const meta=JSON.stringify(trace)+readFileSync(path,'utf8');
    const sent=JSON.stringify(requests);
    for(const marker of [nonce,disposable,'cnfr-run-private','host-only-header','discard injected description','forged host narration']){
      assert.ok(!meta.includes(marker)&&!sent.includes(marker));
    }
    assert.ok(!meta.includes(task.question)&&!meta.includes('private reasoning'));
    assert.equal(trace[0].toolRounds,1);
    assert.equal(trace[0].calculations,2);
    assert.equal(trace[0].requests.length,2);
  });
}

test('host controls and non-arithmetic roles never expose provider tools',async t=>{
  const {run,requests}=setup(t,[stop(),stop()]);
  for(const role of ['control','reviewer'] as const){
    const {result}=await run(async input=>{
      assert.equal(input.enhanced,role!=='control');
      const {request}=connect(input);
      assert.equal((await request()).status,200);
      return completed();
    },'opencode',role,{...task,domain:'reading'});
    assert.deepEqual(result,{total:16.35});
  }
  assert.ok(requests.every(r=>!Object.hasOwn(r,'tools')));
});

test('bound user turn, deployment, history and host private context are checked before reservation',async t=>{
  const {run,requests,model,config,options,trace,disposable}=setup(t,[]);
  for(const mutation of ['changed-user','extra-part','model','missing-tool','history','secret','foreign-path']){
    await assert.rejects(run(async input=>{
      const {system,user,request}=connect(input);
      const changes:Record<string,object>={
        'changed-user':{messages:[system,{...user,content:input.prompt+' extra'}]},
        'extra-part':{messages:[system,{...user,content:[{type:'text',text:input.prompt},{type:'text',text:'extra'}]}]},
        model:{model:'glm-5.4'},'missing-tool':{tools:[]},history:{messages:[system,user,user]},
        secret:{messages:[{...system,content:system.content+disposable},user]},
        'foreign-path':{messages:[{...system,content:system.content+' C:\\Users\\other\\project'},user]},
      };
      const r=await request([],changes[mutation]);
      assert.equal(r.status,400);
      assert.ok(!r.text.includes(disposable));
      return completed();
    }),/Host changed|Unexpected|did not load|Private host/);
  }
  const never:Driver=async ()=>{throw Error('Driver should not start');};
  await assert.rejects(hostTurn(never,'opencode',config,task,model,'author',trace),/budget/);
  await assert.rejects(withBudget(options,()=>hostTurn(never,'opencode',config,task,
    {...model,baseUrl:'https://another.example/v1'},'author',trace)),/Unapproved/);
  assert.equal(requests.length,0);
  assert.ok(trace.every(r=>!r.requests.length));
});

test('forged calculator values, missing or duplicate ids and history changes block the final provider call',async t=>{
  const first=call('opencode'),second=call('opencode','second','1+1');
  const cases=['wrong-value','duplicate','unknown','changed-expression','changed-system','missing'];
  const {run,requests,options}=setup(t,cases.map(()=>batch(first,second)));
  options.maxCalls=cases.length;
  for(const variant of cases){
    await assert.rejects(run(async input=>{
      const {request,system}=connect(input);
      assert.equal((await request()).status,200);
      if(variant==='changed-system')system.content+=' extra';
      const initial=variant==='changed-expression'?call('opencode','first','4*5.45'):first;
      const history:Message[]=[
        {role:'assistant',content:null,tool_calls:[initial,second]},
        {role:'tool',tool_call_id:'first',content:variant==='wrong-value'?'{"value":16.36}':'{"value":16.35}'},
        {role:'tool',tool_call_id:variant==='duplicate'?'first':variant==='unknown'?'other':'second',content:'{"value":2}'},
      ];
      if(variant==='missing')history.pop();
      assert.equal((await request(history)).status,400);
      assert.equal((await request()).status,403);
      return completed();
    }),/Tool result mismatch|Unexpected host|Unknown or duplicate/);
  }
  assert.equal(requests.length,cases.length);
});

test('budget reservations enforce amount before the first call and count before the second',async t=>{
  const first=call('opencode');
  const {run,requests,options}=setup(t,[batch(first)]);
  options.amount=0.000001;
  await assert.rejects(run(async input=>{
    assert.equal((await connect(input).request()).status,400);
    return completed();
  }),/Cumulative budget exhausted/);
  assert.equal(requests.length,0);
  options.path+='.count';
  options.amount=1;
  options.maxCalls=1;
  await assert.rejects(run(async input=>{
    const {request}=connect(input);
    assert.equal((await request()).status,200);
    assert.equal((await request([{role:'assistant',content:null,tool_calls:[first]},
      {role:'tool',tool_call_id:'first',content:'{"value":16.35}'}])).status,400);
    return completed();
  }),/Cumulative budget exhausted/);
  assert.equal(requests.length,1);
});

test('a provider cannot force repeated tool rounds after a valid result',async t=>{
  const first=call('opencode');
  const {run,requests}=setup(t,[batch(first),batch(first)]);
  await assert.rejects(run(async input=>{
    const {request}=connect(input);
    assert.equal((await request()).status,200);
    assert.equal((await request([{role:'assistant',content:null,tool_calls:[first]},
      {role:'tool',tool_call_id:'first',content:'{"value":16.35}'}])).status,400);
    return completed();
  }),/Further tool calls forbidden/);
  assert.equal(requests.length,2);
});

test('host and supplier must both finish successfully and match the typed answer',async t=>{
  const cases=['no-request','failed-exit','rewritten','truncated','wrong-fields'];
  const {run,requests,options}=setup(t,[stop(),stop(),{...stop(),finish_reason:'length'},stop('{"number":16.35}')]);
  options.maxCalls=4;
  for(const variant of cases){
    await assert.rejects(run(async input=>{
      if(variant==='no-request')return completed();
      const r=await connect(input).request();
      assert.equal(r.status,variant==='truncated'?400:200);
      return completed(variant==='wrong-fields'?'{"number":16.35}':variant==='rewritten'?'{}':answer,
        variant==='failed-exit'?1:0);
    }),/Missing host completion|Incomplete provider response|public contract/);
  }
  assert.equal(requests.length,4);
});
