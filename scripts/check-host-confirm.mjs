#!/usr/bin/env node
// Re-evaluate complete CLI outputs offline. No provider code or credentials.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {clean,digest,redact,sha} from '../dist/packages/core/src/security.js';
import {expected as rules} from './grade-host-rules.mjs';
import {expected as calcs} from './grade-host-calcs.mjs';

const read=file=>readFileSync(new URL('../docs/'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const raw=read('host-confirm.jsonl');
assert.equal(sha(raw),'7228880a4188150d1ef578c5c1719c2adda69cce6e54be89bf98e07280faeb49');
assert.ok(raw===redact(raw));
const rows=raw.trim().split('\n').map(l=>JSON.parse(l));
const tasks=['reading','service','tables','schedule'];
const versions={opencode:'2.6.5',workbuddy:'5.13.2'};
const names=['q','g','k','qg','qk','gk','qgk'];
const prices={'qwen4-max':['qwen',12,36],'glm-5.4':['glm',10,32],'kimi-k3.1-pro':['kimi',26,75]};
const format=/^[a-f0-9]{64}$/;
const unique=new Set();
const groups=Object.groupBy(rows,x=>x.phase);
const sources=new Map(),responses=new Set();
const reference=id=>['reading','service'].includes(id)?rules(id):calcs(id);
for(const row of rows){
  const {phase,name,task,host,pool,code,inputHash,duration,exit,result:v,usage}=row;
  const brief=task==='brief';
  assert.ok(tasks.includes(task)||brief&&phase==='revision');
  assert.ok(Object.hasOwn(versions,host)&&names.includes(pool));
  assert.equal(name,[host,task,pool].join('-'));
  assert.ok(!unique.has(phase+name));
  unique.add(phase+name);
  assert.equal(digest(clean(row)),digest(row));
  assert.equal(inputHash,sha(read(brief?'examples/public-brief.txt':'host-confirm/'+task+'.json')));
  assert.match(code,format);
  const build=phase==='budget-stop'?'matrix':phase;
  if(!sources.has(build))sources.set(build,code);
  assert.equal(sources.get(build),code);
  assert.ok(Number.isSafeInteger(duration)&&duration>0);
  assert.equal(exit,({completed:0,needs_review:1,blocked:2})[v.status]);
  assert.equal(v.tier,pool.length);
  assert.equal(v.needsHumanReview,exit!==0);
  assert.equal(v.reviewMode,exit===2?null:v.tier===1?'same_family_degraded':'cross_family');
  assert.deepEqual(v.trace.flatMap(t=>t.requests),usage.map(u=>u.requestHash));
  assert.deepEqual(v.trace.flatMap(t=>t.responses??[]),usage.map(u=>u.responseHash).filter(Boolean));
  for(const u of usage){
    const [family,input,output]=prices[u.model];
    assert.ok(pool.includes(family[0]));
    assert.deepEqual([u.inputRate,u.outputRate,u.outputLimit],[input,output,4160]);
    assert.ok(u.inputLimit>2048&&u.inputLimit<=32768);
    assert.match(u.requestHash,format);
    if(u.held){
      assert.equal(u.charge,u.inputLimit*input+u.outputLimit*output);
      assert.equal(exit,2);
    }else{
      assert.match(u.responseHash,format);
      assert.ok(!responses.has(u.responseHash));
      responses.add(u.responseHash);
      assert.equal(u.returnedModel,u.model);
      assert.ok([u.hit,u.miss,u.output].every(n=>Number.isSafeInteger(n)&&n>=0));
      assert.ok(u.hit+u.miss<=u.inputLimit&&u.output<=u.outputLimit);
      assert.equal(u.charge,(u.hit+u.miss)*input+u.output*output);
      assert.ok(['stop','length'].includes(u.finishReason));
    }
  }
  let index=0;
  for(const t of v.trace){
    assert.equal(t.version,versions[host]);
    assert.equal(t.family,prices[t.model][0]);
    if(!t.requests.length){assert.equal(exit,2);continue;}
    assert.equal(t.requests.length,1);
    const u=usage[index++];
    assert.equal(t.model,u.model);
    if(!u.held)assert.equal(t.familyEvidence,'matched');
    if(t.reasoningTokens!==undefined)assert.ok(Number.isSafeInteger(t.reasoningTokens)&&t.reasoningTokens>=0&&t.reasoningTokens<=u.output);
    if(t.outputLimitReached)assert.ok(u.finishReason==='length'&&u.output>=4096);
    if(t.programHash)assert.match(t.programHash,format);
  }
  if(!brief)assert.equal(row.pass,exit===0&&isDeepStrictEqual(v.answer,reference(task)));
  if(exit===2){
    assert.equal(v.answer,null);
    assert.equal(phase==='budget-stop',v.reason==='Cumulative budget exhausted');
    continue;
  }
  const turns=v.trace.filter(t=>!t.programRejected&&!t.outputLimitReached);
  assert.equal(v.reviewRequired,true);
  assert.deepEqual(v.roles.map(r=>r.role),['author','reviewer','judge'].slice(0,turns.length));
  assert.deepEqual(v.roles.map(r=>r.family),turns.map(t=>t.family));
  assert.deepEqual(v.roles.map(r=>r.model),turns.map(t=>t.model));
  assert.ok(turns.every(t=>t.exit===0));
  const votes=v.roles.map(r=>r.hash);
  votes.forEach(h=>assert.match(h,format));
  assert.equal(new Set(v.roles.map(r=>r.family)).size,Math.min(v.tier,votes.length));
  assert.equal(votes.length,(!brief&&v.tier===3&&!v.substitution&&votes[0]!==votes[1])?3:2);
  if(v.substitution){
    assert.equal(v.tier,3);
    const dropped=v.trace.filter(t=>t.outputLimitReached);
    assert.equal(dropped.length,1);
    assert.equal(dropped[0].family,v.substitution.from);
    assert.ok(!turns.some(t=>t.family===v.substitution.from));
    assert.ok(turns.some(t=>t.role===v.substitution.role&&t.family===v.substitution.to));
  }
  const winner=votes.find(h=>votes.filter(vote=>vote===h).length>1);
  assert.equal(v.resolution,winner?votes.length===2?'agreement':'majority':'unresolved');
  if(brief){
    assert.equal(exit,1);
    assert.equal(row.pass,null);
    assert.deepEqual(v.drafts.map(digest),votes);
    for(const [i,d] of v.drafts.entries()){
      const text=d.text;
      const check=v.draftChecks[i];
      assert.equal(check.hash,votes[i]);
      assert.equal(check.characters,Array.from(text).length);
      assert.ok(check.characters<=120&&text.split('\n').length===2);
      for(const fact of ['6月15日','14点','16点','社区图书室','露天广场','一至三本','全年龄','雨','照常'])assert.ok(text.includes(fact));
    }
  }else if(winner){
    assert.equal(exit,0);
    assert.equal(digest(v.answer),winner);
  }else{
    assert.equal(exit,1);
    assert.equal(v.answer,null);
    assert.ok(v.disputed.length>0);
  }
}
for(const host of Object.keys(versions))for(const task of tasks)for(const pool of names){
  assert.ok(unique.has('matrix'+[host,task,pool].join('-')));
}
const stats=group=>[group.length,group.filter(x=>x.pass===true).length,group.filter(x=>x.exit===1).length,
  group.filter(x=>x.exit===2).length,group.flatMap(x=>x.usage).length,group.flatMap(x=>x.usage).reduce((s,c)=>s+c.charge,0)];
assert.deepEqual(Object.keys(groups).sort(),['budget-stop','counting','matrix','revision']);
assert.deepEqual(stats(groups.matrix),[56,39,10,7,113,11968122]);
assert.deepEqual(stats(groups['budget-stop']),[2,0,0,2,1,149867]);
assert.deepEqual(stats(groups.revision),[22,14,6,2,48,5002796]);
assert.deepEqual(stats(groups.counting),[7,4,1,2,14,1877428]);
assert.equal(new Set(sources.values()).size,3);
assert.equal(groups.matrix.filter(x=>x.result.resolution==='majority'&&x.pass&&x.result.roles[0].hash!==digest(reference(x.task))).length,2);
for(const [tier,group] of Object.entries(Object.groupBy(groups.matrix,x=>x.pool.length)))console.log('Tier',tier,stats(group));
console.log('Verified CLI records, correct, needs review, blocked, calls, micro-CNY',stats(rows));
