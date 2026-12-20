import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicKey,verify } from 'node:crypto';
import { digest,sha,prepareAdaptive,prepare,validateConfig,limitedParameters } from '../dist/packages/core/src/index.js';
import { dailyItems,question } from '../dist/packages/gapbench/src/daily.js';
import { suite,job,codeSystem } from './frontier-study.mjs';
import { advanced } from './frontier-advanced.mjs';
import { stress } from './frontier-stress.mjs';
import { confirmOffice } from './frontier-confirm-office.mjs';
import { confirmCode } from './frontier-confirm-code.mjs';
import { score } from './daily-study.mjs';
import { limitsChart } from './limits-chart.mjs';

const read=path=>readFileSync(new URL('../docs/'+path,import.meta.url));
const json=path=>JSON.parse(read(path));
const items=[...suite(),...advanced(),...stress()];
const pilots=dailyItems().filter(i=>/-(2|6)$/.test(i.id));
const [flash,pro,qwen,glm,kimi]=['flash','replication'].flatMap(name=>validateConfig(json('live/'+name+'.json')).models);
const models={flash,pro,qwen,glm,kimi};
const rates={flash:[2,8],pro:[9,27],qwen:[12,36],glm:[10,32],kimi:[26,75]};
const count=v=>Number.isSafeInteger(v)&&v>=0;
const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const config=model=>({models:model==='pair'?[qwen,flash]:[models[model]],dataLevel:'public'});
const guide=['desk-1-1','ops-2-1','code-cache','ops-4-2','code-templates'];

export function loadStudy(pin,extra=false){
  const bytes=read(extra==='tuning'?'limits/tuning.json':extra?'limits/followup.json':'limits/observations.json');
  const seal=json(extra==='tuning'?'limits/tuning-seal.json':extra?'limits/followup-seal.json':'limits/seal.json');
  assert.equal(sha(bytes),seal.sha256);
  if(pin) assert.equal(seal.publicKey,pin);
  const key=createPublicKey({key:Buffer.from(seal.publicKey,'base64'),format:'der',type:'spki'});
  assert.equal(key.asymmetricKeyType,'ed25519');
  assert.ok(verify(null,bytes,key,Buffer.from(seal.signature,'base64')));
  return JSON.parse(bytes);
}
function opening(r,item) {
  const {arm,model,nested,id}=r;
  const cfg=config(model),m=cfg.models[0];
  const j=arm==='pilot'?{id,model,task:question(item)}:job(item,model,arm);
  if(nested) j.id=arm+'-'+model+'-'+id;
  assert.equal(r.inputHash,digest(j),j.id);
  const tuned=['2048','low','off'].includes(arm);
  const plan=tuned?prepareAdaptive(j.task,cfg,'quality','focus',arm):arm==='classic'||arm==='pilot'?
    j.task.examples?{input:j.task,system:codeSystem}:prepare(j.task,cfg):
    prepareAdaptive(j.task,cfg,'quality',arm==='control'?'focus':arm);
  const params=tuned?plan.draftParameters:arm==='pilot'?{temperature:0}:plan.fastDraft?{temperature:0,max_tokens:3072}:
    plan.thinkingBudget&&arm!=='control'?{thinking_budget:plan.thinkingBudget}:{};
  const request={...limitedParameters(m,params,8192),model:m.id,stream:false,messages:[
    {role:'system',content:plan.system},{role:'user',content:JSON.stringify(plan.input)}
  ]};
  assert.equal(r.entries[0].requestHash,digest(request),j.id+' first request');
  if(!r.error && plan.selected) {
    assert.equal(r.policy,plan.selected);
    assert.equal(r.mode,model==='pair'?'cross_family':'same_family_degraded');
  }
}
function verifyScore(r,item) {
  const v=r.evaluation;
  if(r.error) {
    assert.ok(['schema_error','tool_error','reasoning_failure'].includes(r.error));
    assert.equal(v,null);
    assert.equal(r.outputHash,null);
    return;
  }
  assert.ok(hash(r.outputHash));
  if(r.arm==='pilot') {
    assert.ok(v.schema && v.id===r.id && v.wrong.every(k=>Object.hasOwn(item.fields,k)));
    assert.equal(v.pass,!v.wrong.length);
    return;
  }
  const coding=item.track==='code';
  assert.equal(v.kind,coding?'cases':'fields');
  if(coding) {
    assert.equal(v.visible,item.task.examples.length);
    assert.equal(v.checks.length,v.visible+item.hidden.length);
  } else {
    const f=item.rubric;
    assert.equal(typeof v.shape,'boolean');
    assert.equal(v.checks.length,Object.keys(item.expected).length+
      (f?2+f.include.length+f.exclude.length+Number(!!f.starts)+Number(!!f.ends):0));
  }
  assert.ok(v.checks.every(b=>typeof b==='boolean'));
  assert.equal(v.pass,(coding||v.shape)&&v.checks.every(Boolean));
}

function summary(rows) {
  const stages=[1,2,3,4,5].map(stage=>rows.filter(r=>r.stage===stage&&r.evaluation?.pass).length);
  let low=0,high=0,output=0,input=0,ms=0,calls=0,clipped=0;
  for(const r of rows) {
    ms+=r.ms;
    for(const e of r.entries) {
      const m=r.model==='pair'?(e.returnedModel===flash.id?flash:qwen):models[r.model],p=m.pricing;
      const base=e.miss*p.miss+e.output*p.output;
      low+=base+(m.cacheHitCeiling?0:e.hit*p.hit);
      high+=base+e.hit*p.hit;
      input+=e.hit+e.miss; output+=e.output; calls++;
      if(e.finishReason==='length') clipped++;
    }
  }
  const correct=rows.filter(r=>r.evaluation?.pass).length;
  const hidden=rows.filter(r=>r.evaluation?.kind==='cases'&&!r.evaluation.pass&&
    r.evaluation.checks.slice(0,r.evaluation.visible).every(Boolean)).map(r=>r.id);
  return {total:rows.length,correct,stages,calls,input,output,ms,clipped,low:low/1e6,high:high/1e6,
    errors:rows.filter(r=>r.error).length,hidden,misses:rows.filter(r=>!r.evaluation?.pass).map(r=>r.id)};
}

export function analyze(study) {
  assert.equal(study.date,'2026-12-20');
  assert.equal(study.fixtures,digest(items));
  assert.equal(study.daily,sha(read('daily/observations.json')));
  const keys=new Set();
  const books=[{calls:0,micros:0},{calls:0,micros:0}];
  for(const r of study.rows) {
    const key=[r.model,r.id,r.arm].join('/');
    assert.ok(!keys.has(key),key);
    keys.add(key);
    assert.ok(count(r.ms)&&Number.isFinite(Date.parse(r.started))&&r.entries.length);
    assert.ok(Object.hasOwn(models,r.model));
    assert.equal(typeof r.nested,'boolean');
    const item=(r.arm==='pilot'?pilots:items).find(i=>i.id===r.id);
    assert.ok(item,r.id);
    opening(r,item);
    verifyScore(r,item);
    const book=books[+r.nested];
    const [input,output]=rates[r.model];
    for(const e of r.entries) {
      assert.ok(hash(e.requestHash)&&hash(e.responseHash));
      assert.ok([e.ms,e.hit,e.miss,e.output].every(count)&&e.output<=8192);
      assert.ok(e.cacheReported||r.model==='kimi');
      assert.equal(e.returnedModel,models[r.model].id);
      book.calls++;
      book.micros+=Math.ceil((e.hit+e.miss)*input+e.output*output);
    }
  }
  assert.ok(study.ledgers.every(b=>hash(b.checksum)));
  assert.deepEqual(books,study.ledgers.map(({calls,micros})=>({calls,micros})));
  const held=33196954+books[0].micros+books[1].micros;
  assert.ok(books[1].micros<=14200000&&books[1].calls<=380&&held<=50000000);
  const rows=study.rows.map(r=>({...r,stage:r.arm==='pilot'?0:items.find(i=>i.id===r.id).stage}));
  const consumed=new Set();
  function get(m,a,ids) {
    return ids.map(id=>{
      const row=rows.find(r=>r.model===m&&r.arm===a&&r.id===id);
      assert.ok(row,m+'/'+a+'/'+id);
      consumed.add(row);
      return row;
    });
  }
  const old=json('daily/observations.json').main['flash-assist'];
  const scored=score('main','flash-assist',old);
  const pilotIds=pilots.map(i=>i.id);
  const original=old.filter(r=>pilotIds.includes(r.fields[0].id)).map(r=>({
    ...r,model:'flash',id:r.fields[0].id,evaluation:scored.results.find(t=>t.id===r.fields[0].id)
  }));
  const pilot={execute:summary(original),disabled:summary(get('flash','pilot',pilotIds))};
  const panel={};
  for(const m of ['flash','qwen','glm','kimi','pro']) {
    panel[m]={};
    for(const a of ['adaptive','compact',...['flash','qwen'].includes(m)?['cascade']:[]])
      panel[m][a]=summary(get(m,a,guide));
  }
  const development={};
  const dev=items.filter(i=>i.stage<=4&&i.split==='dev');
  for(const a of ['classic','adaptive','cascade']) development[a]=summary(get('flash',a,dev.map(i=>i.id)));
  // Retrospective composition of recorded policies. No additional calls and no holdout tuning.
  development.replay=summary(dev.map(i=>{
    const task=job(i,'flash','auto').task;
    const selected=prepareAdaptive(task,config('flash'),'quality','auto').selected;
    return get('flash',selected,[i.id])[0];
  }));
  const hold=items.filter(i=>i.split==='hold').map(i=>i.id);
  const validation={};
  for(const m of ['flash','qwen'])validation[m]=summary(get(m,'auto',hold));
  const paired={};
  const subset=items.filter(i=>i.track==='code'&&i.split==='hold'&&i.stage<5).map(i=>i.id);
  for(const m of ['flash','qwen']) paired[m]=Object.fromEntries(['classic','auto'].map(a=>[a,summary(get(m,a,subset))]));
  assert.equal(consumed.size,rows.length);
  const totals=summary(rows);
  return {pilot,panel,development,validation,paired,totals,held:held/1e6};
}
export function figure(report) {
  return limitsChart(Object.entries(report.development).map(([a,r])=>({
    label:'Flash · '+(a==='replay'?'auto 开发集回放':a),stages:r.stages.slice(0,4),total:r.total,
    correct:r.correct,cost:r.high,calls:r.calls
  })));
}

// Subsequent trials use a separate, linked ledger. The first study stays byte-for-byte intact.
export function followup(first,extra) {
  const code=confirmCode(),office=confirmOffice();
  assert.equal(digest(code),'0d86993df12fbb28756ec5bb143da545dc6ef0713aa1673f276ea8903bfb9b53');
  assert.equal(digest(office),'5469daa83604d8b8f6dcfa96d61bc01b48de902ac687173a797645665480d55d');
  const fresh=[...code,...office];
  const tasks=[...items,...fresh];
  assert.equal(new Set(tasks.map(i=>i.id)).size,58);
  assert.equal(extra.fixtures,digest(tasks));
  assert.equal(extra.original,sha(read('limits/observations.json')));
  assert.equal(extra.date,'2026-12-20');
  const rows=new Map();
  function insert(r) {
    const key=[r.model,r.arm,r.id].join('/');
    assert.ok(!rows.has(key),key);
    const item=tasks.find(i=>i.id===r.id);
    rows.set(key,{...r,stage:item.stage});
  }
  for(const r of first.rows)if(items.some(i=>i.id===r.id&&i.split==='hold'))insert(r);
  let calls=0,micros=0;
  const repeats=[];
  for(const r of extra.rows){
    const item=tasks.find(i=>i.id===r.id);
    assert.ok(item.split==='confirm'||item.split==='hold');
    assert.ok(r.nested&&count(r.ms)&&Number.isFinite(Date.parse(r.started))&&r.entries.length);
    opening(r,item);
    verifyScore(r,item);
    const ids=r.entries.map(e=>e.returnedModel);
    if(r.model==='pair'){
      assert.equal(ids[0],qwen.id);
      if(!r.error)assert.equal(ids.at(-1),flash.id);
    }
    for(const e of r.entries) {
      assert.ok(hash(e.requestHash)&&hash(e.responseHash)&&e.cacheReported);
      assert.ok([e.hit,e.miss,e.output,e.ms].every(count)&&e.output<=8192);
      const model=r.model==='pair'?(e.returnedModel===flash.id?'flash':'qwen'):r.model;
      assert.equal(e.returnedModel,models[model].id);
      const [a,b]=rates[model];
      calls++;
      micros+=Math.ceil((e.hit+e.miss)*a+e.output*b);
    }
    if(r.repeat) {
      assert.ok(r.model==='pair'&&r.arm==='focus'&&item.stage===5&&item.split==='confirm');
      repeats.push({...r,stage:item.stage});
    } else insert(r);
  }
  assert.equal(extra.ledgers.length,1);
  const [book]=extra.ledgers;
  assert.ok(hash(book.checksum));
  assert.equal(calls,book.calls);
  assert.equal(micros,book.micros);
  assert.ok(calls<=400&&micros<=20000000&&49307410+micros<=70000000);
  const used=new Set();
  function arm(split,m,a){
    const group=tasks.filter(t=>t.split===split).map(t=>{
      const r=rows.get([m,a,t.id].join('/'));
      assert.ok(r,[split,m,a,t.id].join('/'));
      used.add(r);
      return r;
    });
    const tracks=Object.fromEntries(['code','desk','ops'].map(k=>{
      const entries=group.filter(r=>tasks.find(t=>t.id===r.id).track===k);
      return [k,[entries.filter(r=>r.evaluation?.pass).length,entries.length]];
    }));
    return {...summary(group),tracks};
  }
  const hold={},confirm={};
  for(const m of ['flash','qwen'])for(const a of ['classic','auto','focus'])hold[m+'-'+a]=arm('hold',m,a);
  for(const m of ['flash','qwen','glm'])for(const a of ['classic','focus'])confirm[m+'-'+a]=arm('confirm',m,a);
  confirm['qwen-control']=arm('confirm','qwen','control');
  confirm['pair-focus']=arm('confirm','pair','focus');
  assert.equal(used.size,rows.size);
  assert.deepEqual(repeats.map(r=>r.id).sort(),fresh.filter(i=>i.stage===5).map(i=>i.id).sort());
  const initial=repeats.map(r=>rows.get('pair/focus/'+r.id));
  for(const [i,r] of repeats.entries()) {
    assert.ok(Date.parse(r.started)>Date.parse(initial[i].started));
    assert.equal(r.entries[0].requestHash,initial[i].entries[0].requestHash);
  }
  const totals=summary(extra.rows.map(r=>({...r,stage:tasks.find(i=>i.id===r.id).stage})));
  return {hold,confirm,repeat:{initial:summary(initial),second:summary(repeats)},totals,held:(49307410+micros)/1e6};
}

export function tuned(previous,trial) {
  assert.equal(trial.original,sha(read('limits/followup.json')));
  const fresh=[...confirmCode(),...confirmOffice()];
  assert.equal(trial.fixtures,digest(fresh));
  const groups={};
  const unique=new Set();
  let calls=0,micros=0;
  for(const row of trial.rows){
    const item=fresh.find(t=>t.id===row.id);
    const base=previous.rows.find(r=>r.id===row.id&&r.arm==='focus'&&r.model===row.model);
    assert.ok(item&&base&&row.nested&&count(row.ms)&&Date.parse(row.started)>Date.parse(base.started));
    assert.ok(row.model==='qwen'?row.arm==='2048':row.model==='flash'&&
      (row.arm==='off'&&!row.repeat||row.arm==='low'&&item.track==='code'));
    if(row.repeat) assert.equal(item.stage,5);
    const name=row.model+'-'+row.arm+(row.repeat?'-repeat':'');
    const key=name+'-'+row.id;
    assert.ok(!unique.has(key));
    unique.add(key);
    const cfg=config(row.model);
    const task=job(item,row.model,'focus').task;
    const plain=prepareAdaptive(task,cfg,'quality','focus');
    const tune=prepareAdaptive(task,cfg,'quality','focus',row.arm);
    assert.equal(tune.system,plain.system);
    assert.deepEqual(tune.input,plain.input);
    opening(row,item);
    verifyScore(row,item);
    if(row.repeat){
      const original=trial.rows.find(r=>!r.repeat&&r.arm===row.arm&&r.id===row.id);
      assert.equal(original.entries[0].requestHash,row.entries[0].requestHash);
    }
    const [a,b]=rates[row.model];
    for(const e of row.entries){
      assert.ok(hash(e.requestHash)&&hash(e.responseHash)&&e.cacheReported);
      assert.ok([e.hit,e.miss,e.output,e.ms].every(count)&&e.output<=8192);
      assert.equal(e.returnedModel,models[row.model].id);
      calls++;
      micros+=Math.ceil((e.hit+e.miss)*a+e.output*b);
    }
    (groups[name]??=[]).push({...row,stage:item.stage});
  }
  assert.equal(trial.rows.length,30);
  const [book]=trial.ledgers;
  assert.ok(trial.ledgers.length===1&&hash(book.checksum)&&calls===91&&calls===book.calls);
  assert.equal(micros,book.micros);
  assert.ok(micros<=5100000&&64756798+micros<=70000000);
  const result=Object.fromEntries(Object.entries(groups).map(([name,rows])=>[name,summary(rows)]));
  for(const name of ['qwen-2048','flash-off']){
    const group=groups[name];
    result[name].tracks=Object.fromEntries(['code','desk','ops'].map(k=>{
      const entries=group.filter(r=>fresh.find(t=>t.id===r.id).track===k);
      return [k,[entries.filter(r=>r.evaluation?.pass).length,entries.length]];
    }));
  }
  for(const [name,tasks] of [['code',true],['officeAndOps',false]]){
    const ids=new Set(fresh.filter(t=>(t.track==='code')===tasks).map(t=>t.id));
    result['flash-profile-'+name]=summary(previous.rows.filter(r=>r.model==='flash'&&r.arm==='focus'&&ids.has(r.id))
      .map(r=>({...r,stage:fresh.find(t=>t.id===r.id).stage})));
    result['flash-off-'+name]=summary(groups['flash-off'].filter(r=>ids.has(r.id)));
  }
  return {result,totals:summary(Object.values(groups).flat()),held:(64756798+micros)/1e6};
}
