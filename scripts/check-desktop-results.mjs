// Reconcile saved outcomes only. This script never launches a host or makes a model call.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sha,redact} from '../dist/packages/core/src/security.js';
import {calculate} from '../dist/packages/core/src/calculator.js';

const file = readFileSync(new URL('../docs/desktop-results.jsonl',import.meta.url),'utf8').replaceAll('\r\n','\n');
assert.equal(sha(file),'33a3c759d0d9f0e519bfb839a08adee306244032c4e96e890aa47493163f4263');
assert.ok(redact(file)===file);
const rows = file.trim().split('\n').map(line=>JSON.parse(line));

// Independent reference in integer cents. Iterate civil days for the two rental examples.
const rounded = (n,d)=>(2n*n+d)/(2n*d);
const fee = rounded(7032n*14267n*31n,800n);
let storage = 5790n;
for(let offset=0;offset<5+11;offset++){
  const pallets = offset<5+6 ? 126n : 108n;
  storage += pallets*(offset<3 ? 0n : offset<10 ? 135n : 208n);
}
const cents = {
  A:rounded(2879n*7386n*73n,80n)+13749n,
  B:fee+rounded(fee*3n,50n)-5836n,
  C:[5389240n,7193160n,3764920n].reduce((acc,n)=>acc+n-rounded(n,80n),1583n),
  D:storage,
  E:37n*(4n+3n-2n)*1285n+8356n,
};
const expected = task=>(Number(cents[task])/100).toFixed(2);
const rates = {'deepseek-flash':[2,8],'qwen4-max':[12,36]};
const ids=new Set();
let calls=0,micros=0,inputs=0,outputs=0,observations=0;
for (const row of rows) {
  const {host,model,arm,task,usage,answer,expressions,observed,status}=row;
  const key=[host,model,arm,task].join('/');
  assert.ok(!ids.has(key) && Object.hasOwn(cents,task),key);
  ids.add(key);
  const [inputRate,outputRate]=rates[model];
  assert.equal(status==='blocked',usage.length===0);
  assert.equal(expressions.length,usage.filter(turn=>turn[4]==='tool_calls').length);
  assert.equal(observed.length,Math.max(0,usage.length-1));
  for(const [index,value] of observed.entries()){
    assert.equal(calculate(expressions[index],{calendar:true}),value,key);
    observations++;
  }
  if(arm==='control')assert.equal(expressions.length,0);
  if(status==='pass') {
    assert.equal(row.exit,0);
    assert.equal(usage.at(-1)[4],'stop');
    assert.equal(answer,expected(task));
    assert.equal(observed.at(-1),Number(answer));
  } else assert.notEqual(answer,expected(task));
  for(const [hit,miss,output,ms,finish,charge] of usage){
    assert.ok([hit,miss,output,ms,charge].every(n=>Number.isSafeInteger(n)&&n>=0));
    assert.ok(['stop','tool_calls','length'].includes(finish));
    assert.equal(charge,(hit+miss)*inputRate+output*outputRate);
    calls++;
    inputs+=hit+miss;
    outputs+=output;
    micros+=charge;
  }
}
assert.deepEqual([rows.length,calls,micros,inputs,outputs],[41,76,1419132,186781,6213]);
const first = {A:'audit',B:'stop-rule',C:'stop-rule',D:'stop-rule',E:'calendar'};
for(const model of Object.keys(rates)){
  const pairs=[];
  for(const trial of rows.filter(r=>r.model===model&&r.arm===first[r.task]&&r.status!=='blocked')){
    const control=rows.find(r=>r.host===trial.host&&r.model===model&&r.task===trial.task&&r.arm==='control');
    assert.ok(control&&control.status!=='blocked');
    pairs.push([control,trial]);
  }
  const passes = [0,1].map(i=>pairs.filter(pair=>pair[i].status==='pass').length);
  assert.deepEqual([pairs.length,...passes],model==='deepseek-flash'?[10,0,8]:[5,0,1]);
  console.log({model,firstPairs:pairs.length,passes});
}
console.log({attempts:rows.length,calls,inputs,outputs,observations,conservativeCNY:micros/1e6});
