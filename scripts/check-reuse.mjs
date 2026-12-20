// A cost experiment for stable transforms. No access to an API or to user tables.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareReuse,reuse } from '../dist/packages/core/src/index.js';
const read=id=>JSON.parse(readFileSync('docs/examples/returns'+id+'.json'));
const task=read(''),{program}=read('-program');
const pin='575550e9c9e100a110dcdac33bcc28b2ac5088427ef6d2fd1138ac4c1a606d05';
assert.equal(prepareReuse(task,program).sha256,pin);
let calls=0,n=0;
const start=performance.now();
for(let day=1;day<=12;day++){
  const rows=Array.from({length:500},(_,i)=>({
    order:String((day*17+i*23)%67),cents:((i+31)*day*13)%947-470
  }));
  const result=await reuse(task,program,rows,pin);
  // Independently group first, then sum in exact integer arithmetic.
  const balances=Object.values(Object.groupBy(rows,r=>r.order)).map(g=>g.reduce((s,r)=>s+BigInt(r.cents),0n));
  assert.deepEqual(result.answer,{net:Number(balances.reduce((a,b)=>a+b,0n)),open:balances.filter(b=>b>0n).length});
  assert.equal(result.mode,'offline');
  assert.equal(result.reviewMode,null);
  assert.equal(result.publicCases,3);
  calls+=result.calls;
  n+=rows.length;
}
assert.equal(calls,0);
console.log('Offline reuse', {batches:12,rows:n,calls,ms:Math.round(performance.now()-start)});
