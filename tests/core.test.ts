import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Machine } from '../packages/core/src/state.js';
import { Circuit, Session, account, gateMode, classify, verdict, blindReview, actions } from '../packages/core/src/engine.js';
import { redact, clean } from '../packages/core/src/security.js';
import { counts } from '../packages/core/src/review.js';
import { route, type Model, type Config } from '../packages/core/src/profiles.js';

const one = {id:'deepseek-flash',family:'deepseek',baseUrl:'https://gateway.invalid/v1',apiKeyEnv:'TEST_GATEWAY_API_KEY'};
const two = {...one,id:'qwen3-32b',family:'qwen'};
const config:Config = { models:[one,two],dataLevel:'public' };

test('one aggregator key spans families, sizes and aliases never authorize same-family review', () => {
  const plan = route(config,'code','high');
  assert.equal(plan.tier,2);
  assert.equal(gateMode(plan.author,plan.reviewer,'cross_family'),'cross_family');
  assert.equal(gateMode(one,{...one,id:'deepseek-pro'},'auto'),'same_family_degraded');
  assert.throws(()=>gateMode(two,{...two,id:'qwen3:8b',family:'tongyi',baseUrl:'https://other.invalid'},'cross_family'));
  assert.throws(()=>gateMode(one,{...two,family:'local'},'cross_family'));
});

test('all terminal states immutable and no direct jump to PASSED',()=>{
  for (const end of ['REJECTED','BLOCKED','PASSED'] as const) {
    const events:string[] = [];
    const m = new Machine(p=>events.push(p));
    assert.throws(()=>m.move('PASSED','skip'));
    for (const p of ['ROUTED','RUNNING','VERIFYING','REVIEWING',end] as const) m.move(p,'step');
    assert.deepEqual(events,['PENDING','ROUTED','RUNNING','VERIFYING','REVIEWING',end]);
    for (const to of ['PENDING','PASSED','BLOCKED','REJECTED'] as const) assert.throws(()=>m.move(to,'restart'));
  }
});

test('seven failure classes select distinct recovery policies and trip a per-model circuit',()=>{
  const observed = [classify(429),classify(504),classify(422),classify(400,'context length exceeded'),
    classify(403),classify(400,'tool'),classify(400)];
  assert.deepEqual(observed,Object.keys(actions));
  assert.equal(new Set(observed.map(e=>actions[e])).size,7);
  const c = new Circuit();
  for (let i=0;i<4;i++) c.record('a','schema_error');
  c.check('a');
  for (let i=0;i<3;i++) c.record('a','network_timeout');
  assert.throws(()=>c.check('a'),/circuit_open/);
  c.check('b');
});

test('uncertain cost is not free and cache discounts use reported splits only',()=>{
  const price = {hit:1,miss:2,output:3,currency:'CNY',lastVerifiedAt:'2026-01-01',sourceNote:'synthetic'};
  assert.equal(account(undefined,price).cost,null);
  assert.equal(account({prompt_tokens:10,completion_tokens:2},price).cost,null);
  assert.equal(account({prompt_tokens:10,completion_tokens:2,prompt_tokens_details:{cached_tokens:6}},price).cost,20/1e6);
  assert.equal(account({prompt_tokens:10,completion_tokens:2,prompt_cache_hit_tokens:11},price).cost,null);
});

test('foreign keys, strings and contradictory verdicts fail strict review decoding',()=>{
  const ok = {verdict:'pass',confidence:1,evidenceRefs:['tests'],blockingIssues:[]};
  for (const extra of [{confidence:2},{confidence:'0.7'},{verdict:'reject'},{unknown:true},
    {evidenceRefs:[]},{evidenceRefs:['invented']},{blockingIssues:['bug']}]) {
    assert.throws(()=>verdict(JSON.stringify({...ok,...extra})));
  }
  assert.deepEqual(verdict(JSON.stringify(ok)),ok);
  assert.throws(()=>verdict('{"verdict":"reject",'+JSON.stringify(ok).slice(1)));
});

test('secret scanner removes nested credentials, private blocks and configured secrets',()=>{
  const privateBlock = ['-----BEGIN ','PRIVATE KEY-----\n+payload\n+-----END PRIVATE KEY-----'].join('');
  const token = ['ghp','_','abcdefghijklmnop'].join('');
  const value = {list:[privateBlock,token,'not-in-a-known-format']};
  const result = JSON.stringify(clean(value,[value.list[2]]));
  assert.doesNotMatch(result,/payload|abcdef|not-in/);
  assert.equal(redact('key name DEEPSEEK_API_KEY'), 'key name DEEPSEEK_API_KEY');
});

test('unknown test formats, multiple TAP footers and skipped branches cannot count as success',()=>{
  assert.equal(counts('Tests passed!').tests,0);
  assert.equal(counts('# tests 2\n# tests 1\n# fail 0\n# skipped 0').tests,0);
  assert.equal(counts('# tests 2\n# fail 0\n# skipped 0\n# todo 1').skipped,1);
  assert.equal(counts(JSON.stringify({numTotalTests:4,numFailedTests:1,numPendingTests:2})).failed,1);
});

test('confidential policy and unpriced hard cap stop before network',async()=>{
  const session = new Session({...config,dataLevel:'confidential'});
  await assert.rejects(()=>session.ask(one,'','',JSON.parse),/data_policy/);
  const m = {...two,baseUrl:'http://127.0.0.1:1',apiKeyEnv:undefined,local:true};
  await assert.rejects(()=>new Session(config,{maxCost:1}).ask(m,'','',String),/cost_budget/);
  assert.equal(session.entries.length,0);
});

test('fresh blind reviewer receives only redacted requirement, diff and evidence and bounded feedback',async t=>{
  const received:string[] = [];
  const server = createServer(async (req,res)=>{
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(body);
    const content = received.length === 1 ? '{}' :
      JSON.stringify({verdict:'pass',blockingIssues:[],evidenceRefs:['tests'],confidence:0.9});
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();});
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const m: Model = {id:two.id,family:two.family,baseUrl:'http://127.0.0.1:'+address.port,local:true};
  const session = new Session({models:[m],dataLevel:'confidential'});
  const result = await blindReview(session,m,'保留测试','+'+['sk','-','dontsendthisvalue'].join(''),{tests:1});
  assert.equal(result.verdict,'pass');
  assert.equal(received.length,2);
  const messages = JSON.parse(received[0]).messages;
  assert.deepEqual(messages.map((m:{role:string})=>m.role),['system','user']);
  assert.deepEqual(Object.keys(JSON.parse(messages[1].content)),['requirement','diff','evidence']);
  assert.doesNotMatch(received.join(''),/dontsendthisvalue/);
  assert.equal(session.entries[0].error,'schema_error');
});
