// Verification is fully offline. Receipts include every refusal, timeout and
// replacement turn. Compare complete public answers with an independent grader.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {digest,sha,redact} from '../dist/packages/core/src/security.js';
import {grade as heldOut} from './grade-host-holdout.mjs';
import {grade as earlier} from './grade-host-tasks.mjs';

const read=name=>readFileSync(new URL('../docs/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n');
const raw=read('host-final.jsonl');
assert.equal(sha(raw),'79dae0d665a046d80d07b9e082b734cb383a5c2e2e181a22e13f98082e42c2ba');
assert.ok(redact(raw)===raw);
const rows=raw.trim().split('\n').map(s=>JSON.parse(s));
const sum=(items,f)=>items.reduce((a,x)=>a+f(x),0);
const rate={'glm-5.4':['glm',10,32],'qwen4-max':['qwen',12,36],'kimi-k3.1-pro':['kimi',26,75]};
const byPhase=Object.groupBy(rows,x=>x.phase);
const usage=rows.flatMap(r=>r.usage);
const price=records=>sum(records.flatMap(r=>r.usage),c=>c.charge);
const passed=records=>records.filter(r=>r.pass).length;
const hex=/^[a-f0-9]{64}$/;
const unique=new Set();
const names=new Set();
for(const row of rows){
  const {phase,task,trace,result,host,families}=row;
  const old=['compact','schema','veto'].includes(phase);
  const input=JSON.parse(read((old?'host-tasks/':'host-holdout/')+task+'.json'));
  assert.equal(digest(input),row.inputHash);
  assert.match(row.code,hex);
  assert.equal(row.pass,(old?earlier:heldOut)(task,result.answer??null));
  const tag=families.map(f=>f[0]).join('');
  assert.equal(row.name,[phase,task,tag,host].join('-'));
  assert.ok(!names.has(row.name));
  names.add(row.name);
  assert.ok(row.ms>0&&trace.length&&row.usage.length===trace.length);
  for(const [i,t] of trace.entries()){
    const c=row.usage[i];
    const [family,inputRate,outputRate]=rate[c.model];
    assert.ok(families.includes(family)&&t.family===family&&t.model===c.model);
    assert.equal(t.version,({workbuddy:'5.13.2',opencode:'2.6.5'})[host]);
    assert.deepEqual(t.requests,[c.requestHash]);
    assert.match(c.requestHash,hex);
    assert.deepEqual([c.inputRate,c.outputRate,c.outputLimit],[inputRate,outputRate,4160]);
    assert.ok(Number.isSafeInteger(c.inputLimit)&&c.inputLimit>2048&&c.inputLimit<=32768);
    if(c.held){
      assert.equal(phase,'control');
      assert.equal(row.error,'Provider request failed (HTTP 0)');
      assert.deepEqual([c.hit,c.miss,c.output,c.responseHash,c.finishReason],[null,null,null,null,null]);
      assert.equal(c.charge,c.inputLimit*inputRate+c.outputLimit*outputRate);
    }else{
      assert.match(c.responseHash,hex);
      assert.ok(!unique.has(c.responseHash));
      unique.add(c.responseHash);
      if(t.responses)assert.deepEqual(t.responses,[c.responseHash]);
      else assert.equal(phase,'control');
      assert.equal(c.returnedModel,c.model);
      assert.equal(t.familyEvidence,'matched');
      assert.ok([c.hit,c.miss,c.output].every(n=>Number.isSafeInteger(n)&&n>=0));
      assert.ok(c.hit+c.miss<=c.inputLimit&&c.output<=c.outputLimit);
      assert.equal(c.charge,(c.hit+c.miss)*inputRate+c.output*outputRate);
      assert.equal(c.finishReason,row.error?'length':'stop');
    }
    if(!row.error)assert.equal(t.exit,0);
    if(t.programHash)assert.match(t.programHash,hex);
    if(t.programRejected){
      const replacement=trace[i+1];
      assert.ok(t.programIssue&&replacement&&replacement.role===t.role&&replacement.model===t.model&&!replacement.programRejected);
    }
  }
  if(phase==='upgrade'||phase==='control'){
    assert.equal(families.length,1);
    assert.equal(trace.length,1);
    assert.equal(trace[0].role,phase==='upgrade'?'author':'control');
    assert.equal(!!trace[0].compactHost,phase==='upgrade'&&host==='workbuddy');
    if(phase==='upgrade')assert.match(trace[0].programHash,hex);
  }
  if(phase==='schema'||phase==='veto')assert.equal(trace[0].schema,'strict');
  if(phase==='team'||phase==='followup'){
    const turns=trace.filter(t=>!t.programRejected);
    assert.equal(result.tier,families.length);
    assert.equal(result.reviewMode,families.length===1?'same_family_degraded':'cross_family');
    assert.deepEqual(result.roles.map(r=>r.family),turns.map(t=>t.family));
    assert.equal(new Set(turns.map(t=>t.family)).size,Math.min(families.length,turns.length));
    assert.deepEqual(result.roles.map(r=>r.role),['author','reviewer','judge'].slice(0,turns.length));
    const votes=result.roles.map(v=>v.hash);
    const same=votes[0]===votes[1];
    assert.equal(votes.length,!same&&families.length===3?3:2);
    const winner=votes.find(v=>votes.filter(x=>x===v).length>=2);
    assert.equal(result.resolution,same?'agreement':winner?'majority':'unresolved');
    if(winner)assert.equal(digest(result.answer),winner);
    else assert.equal(result.answer,null);
  }
}
const totals={
  control:[24,8,24,3948780],upgrade:[24,22,24,1824419],compact:[9,9,10,531156],
  team:[6,5,14,661168],followup:[2,2,6,581686],schema:[4,2,4,119916],veto:[2,2,2,84276]
};
assert.deepEqual(Object.keys(byPhase).sort(),Object.keys(totals).sort());
for(const [phase,group] of Object.entries(byPhase)){
  const stats=[group.length,passed(group),sum(group,r=>r.usage.length),price(group)];
  assert.deepEqual(stats,totals[phase]);
  console.log(phase,'runs, passed, calls, micro-CNY',stats);
}
const pairs=byPhase.control.map(r=>[r,byPhase.upgrade.find(v=>v.name===r.name.replace('control-','upgrade-'))]);
for(const [a,b] of pairs)assert.ok(b&&a.inputHash===b.inputHash);
const paired=(filter)=>[0,1].map(idx=>{
  const group=pairs.filter(([a,b])=>filter(a,b)).map(p=>p[idx]);
  return [group.length,passed(group),price(group)];
});
assert.deepEqual(paired((a,b)=>a.result.answer&&b.result.answer),[[17,8,1587106],[17,16,1361945]]);
assert.deepEqual(paired((a,b)=>[...a.usage,...b.usage].every(x=>!x.held)),[[22,8,2618516],[22,20,1633472]]);
assert.deepEqual([rows.length,usage.length,unique.size,price(rows)],[71,84,82,7751401]);
console.log('Replay verified. Missing receipts reserved in full:',usage.filter(c=>c.held).length);
