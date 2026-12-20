// Regrade public synthetic answers and reconcile every billed request, including failures.
// No provider access, host startup, original model code or private workspaces.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {digest,sha,redact} from '../dist/packages/core/src/security.js';
import {grade as daily} from './grade-host-tasks.mjs';
import {grade as challenge} from './grade-host-challenge.mjs';

const docs=path=>readFileSync(new URL('../docs/'+path,import.meta.url),'utf8').replaceAll('\r\n','\n');
function sealed(file,expected){
  const raw=docs(file);
  assert.equal(sha(raw),expected,file);
  assert.ok(redact(raw)===raw);
  return raw.trim().split('\n').map(line=>JSON.parse(line));
}
const results=sealed('host-results.jsonl','b01a5726a9dcc44fd7ba40d2cce665b5d6598b1bd71fac69ade997739f48a8d8');
const usage=sealed('host-usage.jsonl','4848a3600cd2086ef84ae292e8f44db35b5b34e561d7f9310b4441364b8f5211');
const ids={g:'glm',q:'qwen',k:'kimi'};
const models={glm:'glm-5.4',qwen:'qwen4-max',kimi:'kimi-k3.1-pro'};
const rates={'glm-5.4':[10,32],'qwen4-max':[12,36],'kimi-k3.1-pro':[26,75]};
const versions={workbuddy:'5.13.2',opencode:'2.6.5'};
const hex=/^[0-9a-f]{64}$/;
const sum=(items,fn)=>items.reduce((s,item)=>s+fn(item),0);
const requests=rows=>rows.flatMap(r=>r.trace.flatMap(t=>t.requests));
const passes=rows=>sum(rows,r=>Number(r.passed));
const byName=new Map(results.map(r=>[r.name,r]));
const simple=['logic','tables','decision','schedule'];
const extra=['reading','schedule','tables'];
const control=['cg','cq','ck'],author=['ag','aq','ak'];
const all=[...control,...author];
const groups=[
  ['first',[...simple,'ledger','reading','service','writing'],all],
  ['hard',extra,all],
  ['program',extra,author],
  ['programfirst',simple,author],
  ['team',extra,['tg','tgq','tgqk']],
  ['compact',simple.slice(0,3),author]
];
const hard=new Set(['hard','program','team']);
function verifyVote(row){
  const {models:pool,trace,outcome:o,error}=row;
  const attempts=trace.filter(t=>!t.programRejected);
  for(const [i,t] of trace.entries()){
    if(t.programRejected){
      const next=trace[i+1];
      assert.ok(t.programHash&&next&&!next.programHash&&t.model===next.model&&t.role===next.role);
    }
    assert.equal(t.familyEvidence,'matched');
  }
  assert.deepEqual(attempts.map(t=>t.role),['author','reviewer','judge'].slice(0,attempts.length));
  assert.equal(attempts[0].family,'glm');
  assert.equal(new Set(attempts.map(t=>t.family)).size,Math.min(pool.length,attempts.length));
  if(error){
    assert.deepEqual(o,{});
    return;
  }
  assert.equal(o.tier,pool.length);
  assert.deepEqual(o.families,pool);
  assert.equal(o.reviewMode,pool.length===1?'same_family_degraded':'cross_family');
  assert.equal(o.reviewRequired,true);
  assert.deepEqual(o.roles.map(({role,model,family,hash})=>{
    assert.match(hash,hex);
    return {role,model,family};
  }),attempts.map(({role,model,family})=>({role,model,family})));
  const votes=o.roles.map(t=>t.hash);
  assert.ok(votes.length>=2);
  const agree=votes[0]===votes[1];
  assert.equal(votes.length,!agree&&pool.length===3?3:2);
  const winner=votes.find(hash=>votes.filter(v=>v===hash).length>=2);
  assert.equal(o.resolution,agree?'agreement':winner?'majority':'unresolved');
  assert.equal(o.disputed.length===0,agree);
  assert.equal(o.needsHumanReview,!winner);
  if(winner)assert.equal(digest(o.answer),winner);
  else assert.equal(o.answer,null);
}

let cursor=0,count=0;
const batches={};
for(const [phase,tasks,arms] of groups){
  const rows=[];
  for(const task of tasks)for(const arm of arms)for(const host of phase==='compact'?['workbuddy']:Object.keys(versions)){
    const name=[phase,task,arm,host].join('-'),row=byName.get(name);
    assert.ok(row,name);
    const folder=hard.has(phase)?'host-challenge':'host-tasks';
    const input=JSON.parse(docs(folder+'/'+task+'.json'));
    assert.equal(row.inputHash,digest(input));
    assert.match(row.hash,hex);
    assert.equal(row.task,task);
    assert.equal(row.host,host);
    assert.deepEqual(row.models,[...arm.slice(1)].map(x=>ids[x]));
    assert.equal(row.role,({t:'team',a:'author',c:'control'})[arm[0]]);
    assert.equal(row.valid,!!row.outcome.answer);
    assert.equal(row.passed,(hard.has(phase)?challenge:daily)(task,row.outcome.answer??null),name);
    assert.ok(!row.error||!row.valid);
    if(phase==='team')verifyVote(row);
    else{
      assert.equal(row.trace.length,1);
      assert.equal(row.trace[0].role,row.role);
    }
    for(const t of row.trace){
      assert.ok(row.models.includes(t.family));
      assert.equal(t.model,models[t.family]);
      if(t.programHash)assert.match(t.programHash,hex);
      if(!t.requests.length){
        assert.equal(name,'hard-tables-ck-opencode');
        assert.ok(row.error&&t.exit===-1);
      }else{
        if(t.exit!==0){
          assert.equal(t.exit,1);
          assert.equal(host,'opencode');
          assert.equal(row.error,'Incomplete provider response');
          assert.ok(usage.some(c=>c.requestHash===t.requests.at(-1)&&c.finishReason==='length'));
        }
        assert.equal(t.version,versions[host]);
        assert.equal(t.requests.length,t.toolRounds+1);
        assert.ok(t.toolRounds===0||t.toolRounds===1&&task==='ledger'&&row.role==='author');
        assert.ok(t.toolRounds?t.calculations>=1&&t.calculations<=8:t.calculations===0);
      }
    }
    rows.push(row);
  }
  const hashes=requests(rows);
  const entries=usage.slice(cursor,cursor+hashes.length);
  cursor+=entries.length;
  count+=rows.length;
  // Repeated requests can have the same hash and different completion lengths.
  // Preserve multiplicity, never assign a specific duplicate by iteration order.
  assert.deepEqual(hashes.sort(),entries.map(c=>c.requestHash).sort());
  for(const r of rows)for(const t of r.trace)for(const h of t.requests){
    assert.ok(entries.some(c=>c.requestHash===h&&c.model===t.model));
  }
  batches[phase]={rows,entries};
}
assert.deepEqual([count,results.length,byName.size,cursor,usage.length],[201,201,201,230,230]);
for(const c of usage){
  const {inputRate,outputRate,hit,miss,output,charge,finishReason,ms}=c;
  assert.match(c.requestHash,hex);
  assert.match(c.responseHash,hex);
  assert.deepEqual([inputRate,outputRate],rates[c.model]);
  assert.ok([hit,miss,output,charge,ms].every(n=>Number.isSafeInteger(n)&&n>=0));
  assert.ok(['stop','tool_calls','length'].includes(finishReason));
  assert.equal(charge,(hit+miss)*inputRate+output*outputRate);
}
const inputs=entries=>sum(entries,c=>c.hit+c.miss);
const spend=entries=>sum(entries,c=>c.charge);
assert.deepEqual([inputs(usage),sum(usage,c=>c.output),spend(usage)],[576467,243331,18803940]);
assert.ok(spend(usage)<=30e6);

// Conservative individual bounds within one chronological batch. Timings are
// deliberately omitted when indistinguishable requests overlap.
function bounds(batch,rows){
  const grouped=Object.groupBy(batch.entries,c=>c.requestHash);
  let min=0,max=0;
  for(const [h,list] of Object.entries(Object.groupBy(requests(rows),h=>h))){
    const rates=grouped[h].map(c=>c.charge).sort((a,b)=>a-b);
    min+=sum(rates.slice(0,list.length),x=>x);
    max+=sum(rates.slice(-list.length),x=>x);
  }
  return [min,max];
}
const single=[...batches.program.rows,...batches.programfirst.rows];
const pairs=single.map(row=>{
  const name=row.name.replace(/^programfirst-/,'first-').replace(/^program-/,'hard-');
  return [byName.get(name.replace('-a','-c')),byName.get(name),row];
});
const report=selection=>[0,1,2].map(i=>passes(selection.map(triple=>triple[i])));
assert.deepEqual(report(pairs),[32,32,36]);
const complete=pairs.filter(([r])=>requests([r]).length);
const embedded=JSON.parse(docs('host-comparison.html').split('id="cases">')[1].split('</script>')[0]);
const expected=pairs.map(triple=>{
  const r=triple[2];
  const task=(r.name.startsWith('program-')?'challenge-':'daily-')+r.task;
  return [r.host,r.models[0],task,...triple.map(x=>requests([x]).length?Number(x.passed):null)];
});
assert.deepEqual(embedded.sort(),expected.sort());
assert.deepEqual([complete.length,...report(complete)],[41,32,31,35]);
const changes=[true,false].map(improved=>complete.filter(([c,,p])=>c.passed!==improved&&p.passed===improved).length);
assert.deepEqual(changes,[7,4]);
const controls=[...batches.first.rows,...batches.hard.rows];
assert.deepEqual(['control','author'].map(role=>passes(controls.filter(r=>r.role===role))),[54,54]);
const aggregate=names=>names.flatMap(name=>batches[name].entries);
assert.deepEqual(bounds({entries:aggregate(['first','hard'])},pairs.map(([c])=>c)),[3241928,3241928]);
assert.equal(spend(aggregate(['program','programfirst'])),4389854);
console.log('Paired with both providers reached',complete.length,report(complete),'improved, regressed',changes);
for(const value of [...Object.keys(models),...Object.keys(versions)]){
  const rows=pairs.filter(([, ,r])=>r.models[0]===value||r.host===value);
  console.log(value,'paired total',rows.length,'control, rules, execution',report(rows));
}
for(const [i,tag] of ['tg','tgq','tgqk'].entries()){
  const batch=batches.team;
  const rows=batch.rows.filter(r=>r.name.split('-')[2]===tag);
  const counts=[passes(rows),rows.filter(r=>r.error).length,rows.filter(r=>r.outcome.resolution==='unresolved').length,
    rows.filter(r=>r.outcome.resolution==='majority').length,requests(rows).length];
  assert.deepEqual(counts,[[4,1,1,0,11],[4,1,1,0,13],[6,0,0,5,20]][i]);
  console.log('Tier',i+1,'passed, blocked, unresolved, majority, calls',counts,'CNY bounds',bounds(batch,rows).map(n=>n/1e6));
}
const compact=batches.compact;
const majority=batches.team.rows.filter(r=>r.outcome.resolution==='majority');
assert.equal(majority.filter(r=>r.outcome.roles[0].hash!==digest(r.outcome.answer)).length,1);
assert.equal(spend(batches.team.entries),4967092);
assert.equal(new Set(usage.map(c=>c.responseHash)).size,usage.length);
const full=compact.rows.map(r=>byName.get(r.name.replace('compact-','programfirst-')));
const matches=batches.programfirst.entries.filter(c=>requests(full).includes(c.requestHash));
assert.deepEqual([matches.length,passes(full),inputs(matches),spend(matches)],[9,9,36961,940504]);
assert.deepEqual([passes(compact.rows),inputs(compact.entries),spend(compact.entries)],[6,5344,322170]);
console.log({runs:results.length,sessions:sum(results,r=>r.trace.length),calls:usage.length,
  input:inputs(usage),output:sum(usage,c=>c.output),conservativeCNY:spend(usage)/1e6});
