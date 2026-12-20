import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dailyItems, packets, itemFrom, question, grade } from '../dist/packages/gapbench/src/daily.js';
import { assignment, parseAnswer, object } from '../dist/packages/core/src/work.js';
import { digest, sha, prepare, limitedParameters, validateConfig } from '../dist/packages/core/src/index.js';
import { holdout } from './holdout.mjs';

const cards=['flash','replication'].flatMap(name=>validateConfig(JSON.parse(
  readFileSync(new URL('../docs/live/'+name+'.json',import.meta.url),'utf8'))).models);
const providers=['flash','pro','qwen','glm','kimi'];
const display=['DeepSeek V4.1 Flash','DeepSeek V4 Pro','Qwen4 Max','GLM-5.4','Kimi K3.1 Pro'];
const names={codex:'Codex · GPT-6.3 Astra',ag:'反重力 · 内置 Gemini'};
const labels={raw:'分批',single:'逐题',assist:'执行优先',balanced:'首版增强'};
const nativeModels={codex:'gpt-6.3-astra',ag:'gemini-4-neon-high'};
const held=holdout();
assert.equal(digest(held),'10c6f7b8dd02057c1254eadeeb1eebe733f24b72b6752cf97af3055c215170dc');
export const studies={
  main:['flash-raw','pro-raw','qwen-raw','glm-raw','kimi-raw','codex','ag',
    'flash-single','flash-balanced','flash-assist','qwen-single','qwen-balanced','qwen-assist','glm-single','glm-assist'],
  held:['codex','ag','flash-single','flash-assist','glm-single','glm-assist']
};
export const system='请按用户指定的格式完成任务。';
export function sample(set,id) {
  assert.ok(studies[set].includes(id) || (set==='held' && ['qwen-single','qwen-assist'].includes(id)));
  const items=set==='main'?dailyItems():held.map(itemFrom);
  const index=new Map(items.map(v=>[v.id,v]));
  const [provider,method]=id.split('-');
  const native=Object.hasOwn(names,id);
  const kind=method==='single'?'single':native||method==='raw'?'packet':'assist';
  const policy=method==='balanced'?'balanced':'execute';
  const label=native?names[id]:display[providers.indexOf(provider)]+' · '+labels[method]+
    (set==='main' && id==='qwen-assist'?'（首次中断）':'');
  const model=cards[providers.indexOf(provider)];
  const taskGroups=set==='main'?packets(items).map(p=>p.tasks):
    [0,4,8].map(i=>items.slice(i,i+4).map(question));
  const batches=(kind==='packet'?taskGroups:taskGroups.flat().map(t=>[t])).map((tasks,i)=>({
    batch:i+1,tasks,prompt:assignment(tasks)
  }));
  return {native,model,kind,label,index,batches,policy};
}

// The archive includes only commitments to synthetic answer fields. No messages or generated programs.
export function receipt(item,value) {
  const {schema}=grade(item,value);
  const checks=Object.keys(item.fields).map(k=>object(value)&&Object.hasOwn(value,k)?digest(value[k]):null);
  return {id:item.id,schema,checks};
}
export function captureRecord({native,index,batches},record,i) {
    const {hash,batch,started,ms,model,reported,digest:reply,answer,detail,entries,error}=record;
    const {tasks,prompt}=batches[i];
    assert.equal(batch,i+1);
    assert.equal(hash,sha(prompt));
    let parsed=answer;
    if(native){
      assert.equal(reply,sha(answer));
      try {parsed=parseAnswer(answer);} catch {parsed=null;}
    }
    const valid=object(parsed) && Object.keys(parsed).every(k=>tasks.some(t=>t.id===k));
    const fields=tasks.map(t=>receipt(index.get(t.id),valid?parsed[t.id]:null));
    if (detail) assert.equal(detail.attempts.at(-1).hash,digest(parsed[tasks[0].id]));
    const meta=native?{model,reported,reply}:{
      error,review:detail?{mode:detail.reviewMode,resolution:detail.resolution,disputed:detail.disputed,
        attempts:detail.attempts.map(({stage,strategy,status,hash})=>({stage,strategy,status,hash}))}:null,
      entries:entries.map(({model,returnedModel,hit,miss,output,requestHash,responseHash,finishReason,error,ms})=>
        ({model,returnedModel,hit,miss,output,requestHash,responseHash,finishReason,error,ms}))
    };
    return {hash,batch,started,ms,fields,...meta};
}

export function capture(set,id,records) {
  const samplePlan=sample(set,id);
  assert.equal(records.length,samplePlan.batches.length);
  return records.map((r,i)=>captureRecord(samplePlan,r,i));
}

const hashOk=h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h);
const count=n=>Number.isSafeInteger(n) && n>=0;
export function score(set,id,records) {
  const {native,model,kind,label,index,batches,policy}=sample(set,id);
  assert.equal(records.length,batches.length,id);
  const results=[];
  let ms=0,calls=0,min=0,max=0,truncated=0,arbitrated=0,fallbacks=0,unpriced=0;
  for(const [i,row] of records.entries()){
    const {tasks,prompt}=batches[i];
    assert.equal(row.batch,i+1);
    assert.equal(row.hash,sha(prompt));
    assert.ok(count(row.ms) && Number.isFinite(Date.parse(row.started)));
    ms+=row.ms;
    if(native){
      assert.equal(row.model,nativeModels[id]);
      assert.equal(row.reported,id==='codex'?row.model:null);
      assert.ok(hashOk(row.reply));
    } else {
      const task=tasks[0];
      const plan=kind==='assist'?prepare(task,{models:[model],dataLevel:'public'},'quality',policy):null;
      const first={...limitedParameters(model,{},8192),model:model.id,stream:false,messages:[
        {role:'system',content:plan?.system??system},
        {role:'user',content:plan?JSON.stringify(plan.input):prompt}
      ]};
      assert.equal(row.entries[0].requestHash,digest(first),id+' initial request '+row.batch);
      if (kind!=='assist') {
        assert.equal(row.entries.length,1);
        assert.equal(row.review,null);
      } else if (!row.error) {
        const {mode,resolution,disputed,attempts}=row.review;
        assert.equal(mode,'same_family_degraded');
        assert.ok(disputed.every(k=>Object.hasOwn(task.fields,k)));
        assert.equal(attempts.length,row.entries.length);
        assert.equal(attempts[0].strategy,plan.strategy);
        const ok=attempts.filter(v=>v.status==='valid');
        assert.equal(resolution,disputed.length?'adjudicated':'agreement');
        if(disputed.length) arbitrated++;
        assert.deepEqual(ok.map(v=>v.stage),disputed.length?['primary','independent','adjudicate']:['primary','independent']);
        assert.ok(ok.every(v=>hashOk(v.hash)));
        fallbacks+=attempts.length-ok.length;
      }
      const p=model.pricing;
      for(const e of row.entries){
        assert.equal(e.model,model.id);
        const emptyFailure=e.error && row.error && e.output===null && e.responseHash===null;
        assert.ok(count(e.ms) && hashOk(e.requestHash) && (hashOk(e.responseHash)||emptyFailure));
        if(e.output===null) {
          assert.ok(e.error && row.error && e.hit===null && e.miss===null);
          unpriced++; calls++;
          continue;
        }
        assert.ok([e.hit,e.miss,e.output].every(count));
        const low=e.miss*p.miss+e.output*p.output;
        min+=low+(model.cacheHitCeiling?0:e.hit*p.hit);
        max+=low+e.hit*p.hit;
        if(e.finishReason==='length') truncated++;
        calls++;
      }
    }
    assert.equal(row.fields.length,tasks.length);
    for(const [j,t] of tasks.entries()){
      const f=row.fields[j];
      assert.equal(f.id,t.id);
      const expected=Object.entries(index.get(t.id).expected);
      assert.equal(typeof f.schema,'boolean');
      assert.equal(f.checks.length,expected.length);
      assert.ok(f.checks.every(h=>hashOk(h)||(!f.schema&&h===null)));
      if(row.error) assert.ok(f.checks.every(h=>h===null));
      const wrong=expected.filter(([,v],a)=>digest(v)!==f.checks[a]).map(([k])=>k);
      const issue=!row.error?null:row.entries.some(e=>e.output===null)?'接口无有效回执':
        row.entries.some(e=>e.finishReason==='length')?'输出被截断':
        row.error==='tool_error'?'工具输出失败':'回答解析失败';
      results.push({id:t.id,domain:t.domain,level:t.level,table:!!t.rows,issue,
        pass:f.schema&&!wrong.length,schema:f.schema,wrong,fields:expected.length});
    }
  }
  assert.equal(results.length,index.size);
  return {id,label,kind,ms,costLow:native||unpriced?null:min/1e6,costHigh:native||unpriced?null:max/1e6,
    knownLow:min/1e6,knownHigh:max/1e6,unpriced,
    calls:native?null:calls,truncated,arbitrated,fallbacks,results};
}

export function totals({results}){
  const passed=rows=>rows.filter(r=>r.pass).length;
  const group=pred=>passed(results.filter(pred));
  const caution=['reading-4','writing-1','service-6'];
  return {passed:passed(results),routine:group(r=>r.level==='routine'),moderate:group(r=>r.level==='moderate'),
    tables:group(r=>r.table),unambiguous:group(r=>!caution.includes(r.id)),
    fields:results.reduce((n,r)=>n+r.fields-r.wrong.length,0),count:results.length,
    fieldCount:results.reduce((n,r)=>n+r.fields,0)};
}

export function compare(archive,set) {
  assert.deepEqual(Object.keys(archive[set]),studies[set]);
  return {date:archive.date,arms:studies[set].map(id=>score(set,id,archive[set][id]))};
}

// Keep availability failures visible. Never replace a valid submission on a rerun.
export function recovered(archive,extra) {
  const initial=archive.main['qwen-assist'];
  const missing=initial.filter(r=>r.error);
  assert.equal(missing.length,14);
  assert.ok(missing.every(r=>r.fields.every(f=>f.checks.every(v=>v===null))));
  assert.deepEqual(extra.completion.map(r=>r.batch),missing.map(r=>r.batch));
  const updates=new Map(extra.completion.map(r=>[r.batch,r]));
  const main=score('main','qwen-assist',initial.map(row=>updates.get(row.batch)??row));
  const original=score('main','qwen-assist',initial);
  const add={
    calls:main.calls-original.calls+missing.reduce((n,row)=>n+row.entries.length,0),
    unpriced:main.unpriced,
    low:main.knownLow-original.knownLow,high:main.knownHigh-original.knownHigh
  };
  // An interrupted two-pass item may have consumed a successful first call.
  for (const entry of missing.flatMap(r=>r.entries)) {
    if (entry.output===null) continue;
    const p=cards.find(m=>m.id===entry.model).pricing;
    const low=entry.miss*p.miss+entry.output*p.output;
    add.low+=low/1e6;
    add.high+=(low+entry.hit*p.hit)/1e6;
  }
  assert.deepEqual(Object.keys(extra.held),['qwen-single','qwen-assist']);
  const held=Object.keys(extra.held).map(id=>score('held',id,extra.held[id]));
  return {main:{...main,id:'qwen-complete',label:'Qwen4 Max · 执行优先（34 + 补测 14）'},held,add};
}
