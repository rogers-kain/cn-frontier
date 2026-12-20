import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  adaptive, checkAdaptive, prepareAdaptive, textIssues, type AdaptiveTask, type Strategy
} from '../packages/core/src/adaptive.js';
import { Session, Failure } from '../packages/core/src/engine.js';
import type { Config, Goal, Model } from '../packages/core/src/profiles.js';
import { digest } from '../packages/core/src/security.js';
import { withBudget, type BudgetOptions } from '../packages/core/src/spend.js';
import { transform } from '../packages/core/src/transform.js';

const price = {
  hit: 1, miss: 1, output: 2, currency: 'CNY', lastVerifiedAt: '2000-01-01', sourceNote: 'local test only'
};
const accepted = { pass: true, issue: '' };
const objection = { pass: false, issue: '通知仍是草案，请核实批准状态。' };
const doc = {
  id: 'notice', domain: 'reading', level: 'routine',
  question: '文件只是一份草案。已批准为真，否则为假。', fields: { signed: 'boolean' }
} satisfies AdaptiveTask;
const logic = {
  id: 'totals', domain: 'logic', level: 'routine', question: '对每行的 amount 求和。空表总数为零。',
  fields: { total: 'integer' }, examples: [
    { rows: [], output: { total: 0 } },
    { rows: [{ amount: 4 }, { amount: -3 }], output: { total: 1 } }
  ]
} satisfies AdaptiveTask;
const rules = { min: 4, max: 4, include: ['🚲'], exclude: ['旧'], starts: '您', ends: '。' };
const writing = {
  id: 'edit', domain: 'writing', level: 'routine', question: '请写一句带自行车图标的问候。',
  fields: { text: 'string' }, textRules: rules
} satisfies AdaptiveTask;

function budget(t:TestContext) {
  const dir = mkdtempSync(join(tmpdir(),'cf-adaptive-'));
  t.after(()=>rmSync(dir,{ recursive:true, force:true }));
  return {
    path:join(dir,'test.json'), currency:'CNY', phase:'adaptive', amount:1, maxCalls:10, maxOutput:4096
  } satisfies BudgetOptions;
}

function local(baseUrl:string, count:number):Config {
  return {
    dataLevel:'confidential',
    models:['qwen','deepseek'].slice(0,count).map(family=>({
      id:family+'-offline', family, baseUrl, local:true, pricing:price
    }))
  };
}
type Wire = { model:string; messages:{role:string; content:string}[]; stream:boolean };

// All metered tests connect solely to an ephemeral IPv4 loopback listener.
// No inherited endpoint, credentials, model discovery or fallback network.
async function fixture(t:TestContext,replies:(string|object|number)[],families=2) {
  const requests:Wire[]=[];
  const server=createServer(async(req,res)=>{
    if (req.method!=='POST' || req.url!=='/v1/chat/completions' || req.headers.authorization) {
      res.writeHead(403).end();
      return;
    }
    req.setEncoding('utf8');
    let raw='';
    for await(const chunk of req) raw+=chunk;
    const request:Wire=JSON.parse(raw);
    const output=replies[requests.length];
    requests.push(request);
    if (typeof output==='number'||output===undefined) {
      res.writeHead(output??500).end();
      return;
    }
    const content=typeof output==='string'?output:JSON.stringify(output);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({model:request.model, usage:{prompt_tokens:100,completion_tokens:50},
      choices:[{finish_reason:'stop',message:{content}}]}));
  });
  t.after(()=>{server.close();server.closeAllConnections();});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const addr=server.address();
  assert.ok(addr&&typeof addr==='object');
  const config=local('http://127.0.0.1:'+addr.port+'/v1',families);
  const limits=budget(t);
  const session=()=>new Session(config,{ retries:0, timeoutMs:30000 });
  const run=(task:AdaptiveTask,goal:Goal='quality')=>withBudget(limits,()=>adaptive(session(),task,goal));
  const input=(i:number)=>{
    assert.equal(requests[i].stream,false);
    assert.deepEqual(requests[i].messages.map(m=>m.role),['system','user']);
    return JSON.parse(requests[i].messages[1].content);
  };
  return { requests, config, session, run, input, limits };
}

test('adaptive contracts reject incompatible examples, hidden answers and invalid writing constraints',()=>{
  checkAdaptive(doc);
  checkAdaptive(writing);
  checkAdaptive(logic);
  const badRules = [
    null, {min:-1}, {min:1.1}, {max:8001}, {min:5}, {include:'X'}, {exclude:[false]}, {starts:''},
    {ends:'七'.repeat(513)}, {include:new Array(64).fill('x')}, {extra:0}
  ];
  for (const bad of [
    0,null,[],{...doc,expected:{signed:false}},{...doc,textRules:rules},{...doc,question:'中'.repeat(7900)},
    {...logic,domain:'service'},{...logic,rows:[{x:1}]},{...logic,textRules:rules},
    ...[{},[],new Array(9).fill(logic.examples[0]),[{rows:[{x:null}],output:{total:1}}],
      [{rows:[],output:{total:true}}],[{...logic.examples[0],hidden:1}],[{rows:[],output:{total:0,extra:2}}]]
      .map(examples=>({...logic,examples})),
    ...badRules.map(update=>({...writing,textRules:update===null?null:{...rules,...update}}))
  ]) assert.throws(()=>checkAdaptive(bad));
  const cfg=local('http://127.0.0.1:1/v1',1);
  assert.throws(()=>prepareAdaptive(doc,cfg,'quality','invalid' as Strategy),/strategy/);
  assert.throws(()=>prepareAdaptive(doc,cfg,'other' as Goal),/goal/);
});

test('adaptive preview is lossless for reordered columns and skips unprofitable or heterogeneous compression',()=>{
  const cfg=local('http://127.0.0.1:1/v1',2);
  const rows=Array.from({length:18},(_,i)=>i%2===0 ?
    { productName:'品'+i,quantity:i,eligible:i%3===0 } : { quantity:i,eligible:i%3===0,productName:'品'+i });
  const task={...doc,rows};
  const before=structuredClone(task);
  const preview=prepareAdaptive(task,cfg,'efficiency');
  assert.equal(preview.mode,'offline');
  assert.equal(preview.output,'answer');
  assert.equal(preview.fastDraft,false);
  assert.equal(preview.reviewPlanned,false);
  assert.deepEqual(task,before);
  assert.deepEqual(preview.input,{
    id:doc.id,question:doc.question,fields:doc.fields,
    table:{ columns:['productName','quantity','eligible'], values:rows.map(r=>[r.productName,r.quantity,r.eligible]) }
  });
  for (const short of [[{a:1}],[...rows,{other:'extra'}]]) {
    const view=prepareAdaptive({...doc,rows:short},cfg).input;
    assert.ok('rows' in view);
    assert.deepEqual(view.rows,short);
    assert.ok(!('table' in view));
  }
  const needsReview=prepareAdaptive(logic,cfg,'efficiency');
  assert.equal(needsReview.reviewPlanned,true);
  assert.equal(needsReview.output,'program');
  assert.ok('examples' in needsReview.input);
  assert.deepEqual(needsReview.input.examples,logic.examples);
  assert.deepEqual(prepareAdaptive(writing,cfg).input,{
    id:writing.id,question:writing.question,fields:writing.fields,textRules:rules
  });
});

test('adaptive programs repair public example mismatches before cross-family review and generalize to fresh rows',async t=>{
  const initial='return {total:0}';
  const final='return {total:rows.reduce((s,r)=>s+r.amount,0)}';
  const f=await fixture(t,[initial,'```js\n'+final+'\n```',accepted]);
  const {result,budget:meter}=await f.run(logic,'efficiency');
  assert.equal(meter.calls,3);
  assert.equal(meter.heldOrCharged,600/1e6);
  assert.equal(result.reviewMode,'cross_family');
  assert.equal(result.publicCases,2);
  assert.equal(result.resolution,'reviewed');
  assert.notEqual(result.author,result.reviewer);
  assert.deepEqual(f.requests.map(req=>req.model),[result.author,result.author,result.reviewer]);
  assert.ok('program' in result);
  assert.equal(result.program,final);
  assert.ok(!('answer' in result));
  assert.deepEqual(await transform([{amount:-9},{amount:23},{amount:0}],result.program),{total:14});
  const first=f.input(0);
  assert.deepEqual(first.examples,logic.examples);
  assert.deepEqual(f.input(1),{task:first,previous:{program:initial},issues:['example_2_mismatch:total']});
  assert.deepEqual(f.input(2),{task:first,previous:{program:final},issues:[]});
  assert.doesNotMatch(f.requests[2].messages[1].content,/offline|mismatch|author|reviewer|expected/);
  assert.deepEqual(result.attempts.map(a=>a.step),['draft','repair','review']);
  assert.equal(result.attempts[1].hash,digest({program:final}));
  assert.doesNotMatch(readFileSync(f.limits.path,'utf8'),/amount|rows\.reduce|草案/);
});

test('adaptive program results use the original rows, with a fresh same-family review on complex work',async t=>{
  const rows=Array.from({length:15},(_,i)=>({units:i+1,unitPrice:2}));
  const body='return {sum:rows.reduce((s,r)=>s+r.units*r.unitPrice,0)}';
  const f=await fixture(t,[body,accepted],1);
  const {result}=await f.run({...doc,domain:'ledger',level:'moderate',fields:{sum:'integer'},rows},'efficiency');
  assert.ok('answer' in result);
  assert.deepEqual(result.answer,{sum:240});
  assert.ok(!('program' in result));
  assert.equal(result.reviewMode,'same_family_degraded');
  assert.equal(result.author,result.reviewer);
  assert.ok('table' in f.input(0));
  assert.deepEqual(f.input(1),{task:f.input(0),previous:{program:body,answer:result.answer},issues:[]});
});

test('Unicode code points, required and banned terms and affixes all gate delivery',async t=>{
  assert.deepEqual(textIssues('您好🚲。',rules),[]);
  assert.deepEqual(textIssues('旧一',rules),['too_short(2)','bad_start','bad_end','missing_0','forbidden_0']);
  assert.deepEqual(textIssues('您好🚲吧。',rules),['too_long(5)']);
  const f=await fixture(t,[{text:'旧一'},{text:'您好🚲。'}]);
  const {result}=await f.run(writing,'efficiency');
  assert.equal(result.resolution,'single');
  assert.equal(result.reviewMode,null);
  assert.equal(result.reviewer,null);
  assert.ok('answer' in result);
  assert.deepEqual(result.answer,{text:'您好🚲。'});
  assert.deepEqual(f.input(1).issues,textIssues('旧一',rules));
  assert.deepEqual(f.input(1).task.textRules,rules);
  assert.deepEqual(result.attempts.map(a=>a.step),['draft','repair']);
});

test('targeted objections go only to the author, and the revised artifact receives a fresh review',async t=>{
  const f=await fixture(t,[{signed:true},objection,{signed:false},accepted]);
  const {result}=await f.run(doc);
  assert.ok('answer' in result);
  assert.deepEqual(result.answer,{signed:false});
  assert.equal(result.reviewMode,'cross_family');
  assert.deepEqual(f.requests.map(q=>q.model),[result.author,result.reviewer,result.author,result.reviewer]);
  assert.deepEqual(f.input(2),{task:f.input(0),previous:{answer:{signed:true}},issues:[objection.issue]});
  assert.deepEqual(f.input(3),{task:f.input(0),previous:{answer:{signed:false}},issues:[]});
  assert.ok(!JSON.stringify([result,f.requests[3]]).includes(objection.issue));
  assert.deepEqual(result.attempts.map(a=>a.outcome),['valid','objection','valid','accepted']);
});

test('a third unresolved objection or invalid output exhausts the shared repair allowance',async t=>{
  const answer={signed:true};
  const f=await fixture(t,[answer,objection,answer,objection,answer,objection]);
  await assert.rejects(f.run(doc),/review_rejected/);
  assert.equal(f.requests.length,6);
  const broken=await fixture(t,[{signed:'false'},'not-json',{signed:false,additional:0}]);
  await assert.rejects(broken.run(doc),/validation_exhausted/);
  assert.equal(broken.requests.length,3);
  assert.deepEqual(broken.input(1).issues,['invalid_fields_or_types']);
});

test('invalid review protocol, duplicate keys and overlong Unicode issues never authorize delivery',async t=>{
  const bad=[
    {pass:'true',issue:''},{pass:true,issue:'but wrong'},{pass:false,issue:' '},
    {pass:true,issue:'',unlisted:true},'{"pass":false,"pass":true,"issue":""}',
    '```json\n{"pass":true,"issue":""}\n```',{pass:false,issue:'甲'.repeat(201)}
  ];
  for(const review of bad) {
    const f=await fixture(t,[{signed:false},review]);
    await assert.rejects(f.run(doc),/invalid_review/);
    assert.equal(f.requests.length,2);
  }
  const exact='界'.repeat(199)+'🚲';
  const good=await fixture(t,[{signed:true},{pass:false,issue:exact},{signed:false},accepted]);
  await good.run(doc);
  assert.deepEqual(good.input(2).issues,[exact]);
});

test('invalid sandbox code cannot leak diagnostics into repair, review or ledger',async t=>{
  const f=await fixture(t,['throw Error("never-share-guest")','return {signed:false}',accepted]);
  const {result}=await f.run({...doc,domain:'logic'});
  assert.deepEqual(f.input(1).issues,['tool_error']);
  assert.ok(!Object.hasOwn(f.input(1),'previous'));
  assert.doesNotMatch(JSON.stringify([result,f.requests])+readFileSync(f.limits.path,'utf8'),/never-share-guest/);
  assert.deepEqual(result.attempts.map(a=>a.outcome),['tool_error','valid','accepted']);
  const repeated=await fixture(t,Array(3).fill('return {total:7}'));
  await assert.rejects(repeated.run(logic),/validation_exhausted/);
  assert.equal(repeated.requests.length,3);
});

test('sensitive source, decoded drafts, generated fields and review notes never enter the next turn',async t=>{
  const marker='sk-'+'w'.repeat(22);
  const quoted='password="'+'private-cell'+'"';
  const f=await fixture(t,[{text:marker},{text:quoted},{text:'您好🚲。'},accepted]);
  for (const input of [
    {...doc,question:marker},{...doc,rows:[{note:quoted}]},
    {...logic,examples:[{rows:[{note:marker}],output:{total:0}}]},
    {...writing,textRules:{...rules,exclude:[quoted]}}
  ]) await assert.rejects(f.run(input),/sensitive/);
  assert.equal(f.requests.length,0);
  const {result}=await f.run(writing);
  assert.deepEqual(result.attempts.map(a=>a.outcome),['schema_error','schema_error','valid','accepted']);
  const safe=JSON.stringify([f.requests,result])+readFileSync(f.limits.path,'utf8');
  assert.ok(!safe.includes(marker));
  assert.doesNotMatch(safe,/private-cell/);
  const note=await fixture(t,[{signed:false},{pass:false,issue:marker}]);
  await assert.rejects(note.run(doc),/invalid_review/);
  assert.equal(note.requests.length,2);
  assert.ok(!readFileSync(note.limits.path,'utf8').includes(marker));
  const generated=await fixture(t,[
    'return {text:"sk-"+"w".repeat(22)}','return {text:"可公开"}',accepted
  ]);
  await generated.run({...doc,domain:'logic',fields:{text:'string'}});
  assert.deepEqual(generated.input(1).issues,['schema_error']);
  assert.ok(!JSON.stringify(generated.requests).includes(marker));
});

test('oversized candidates never trigger a blind approval without access to the draft',async t=>{
  const task={...writing,question:'请'.repeat(4700),textRules:{min:1,max:5000,include:[],exclude:[]}};
  const f=await fixture(t,[{text:'文'.repeat(4600)}]);
  await assert.rejects(f.run(task),/review_candidate_too_large/);
  assert.equal(f.requests.length,1);
  const repair=await fixture(t,[{text:'文'.repeat(4600)},{text:'您好🚲。'},accepted]);
  await repair.run({...task,textRules:rules});
  assert.ok(!Object.hasOwn(repair.input(1),'previous'));
  assert.equal(repair.input(1).task.question,task.question);
  assert.ok(repair.input(1).issues.includes('too_long(4600)'));
});

test('hard money, pricing and cumulative call checks stop requests before they reach the wire',async t=>{
  const f=await fixture(t,[{signed:false}]);
  const solve=()=>adaptive(f.session(),doc);
  await assert.rejects(solve(),/cumulative budget/);
  await assert.rejects(withBudget({...f.limits,amount:0.000001,path:f.limits.path+'.tiny'},solve),/budget exhausted/);
  for(const model of f.config.models) {
    delete model.pricing;
    await assert.rejects(withBudget({...f.limits,path:f.limits.path+'.unpriced'},solve),/price card/);
    model.pricing=price;
  }
  assert.equal(f.requests.length,0);
  const one={...f.limits,maxCalls:1};
  await assert.rejects(withBudget(one,solve),/budget exhausted/);
  assert.equal(f.requests.length,1);
  const previous=readFileSync(f.limits.path,'utf8');
  await assert.rejects(withBudget(one,solve),/budget exhausted/);
  assert.equal(f.requests.length,1);
  assert.equal(readFileSync(f.limits.path,'utf8'),previous);
});

test('account errors block immediately even after a valid draft',async t=>{
  for(const replies of [[402],[{signed:false},403]]) {
    const f=await fixture(t,replies);
    await assert.rejects(f.run(doc),/auth_error/);
    assert.equal(f.requests.length,replies.length);
  }
});

// Direct Flash flags require the official deployment identifier. A fake Session
// captures the parameters without calling the transport or using credentials.
class OfflineFlash extends Session {
  params:Record<string,unknown>[]=[];
  constructor(private readonly replies:object[]) {
    super({dataLevel:'public',models:[{
      id:'deepseek-flash',family:'deepseek',baseUrl:'https://api.deepseek.com',pricing:price
    }]});
  }
  override async ask<T>(_model:Model,_system:string,_input:string,decode:(raw:string)=>T,
                        parameters:Record<string,unknown>={}):Promise<T> {
    this.params.push(parameters);
    const response=this.replies.shift();
    assert.ok(response);
    return decode(JSON.stringify(response));
  }
}

test('direct Flash compact mode economizes only the draft, and never enables direct-only flags on a proxy',async t=>{
  const stub=new OfflineFlash([{signed:0},{signed:false},accepted]);
  const gateway={...stub.config,models:stub.config.models.map(m=>({...m,baseUrl:'https://gateway.invalid/v1'}))};
  assert.ok(prepareAdaptive(doc,stub.config,'quality','compact').fastDraft);
  assert.equal(prepareAdaptive(doc,gateway,'quality','compact').fastDraft,false);
  assert.equal(prepareAdaptive(doc,stub.config).fastDraft,false);
  const {result}=await withBudget(budget(t),()=>adaptive(stub,doc,'quality','compact'));
  assert.deepEqual(result.attempts.map(a=>a.fast),[true,false,false]);
  assert.deepEqual(stub.params,[{temperature:0,max_tokens:3072},{},{}]);
});

test('direct Flash escalates an invalid low-cost review once and refuses two invalid reviews',async t=>{
  const bad={pass:true,issue:'bad'};
  const stub=new OfflineFlash([{signed:false},bad,accepted]);
  const {result}=await withBudget(budget(t),()=>adaptive(stub,doc));
  assert.deepEqual(stub.params,[{},{temperature:0,max_tokens:512},{}]);
  assert.deepEqual(result.attempts.map(a=>a.outcome),['valid','invalid_review','accepted']);
  const rejected=new OfflineFlash([{signed:false},bad,bad]);
  await assert.rejects(withBudget(budget(t),()=>adaptive(rejected,doc)),
    (e:unknown)=>e instanceof Failure&&e.kind==='schema_error');
  assert.equal(rejected.params.length,3);
});
