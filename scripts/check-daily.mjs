import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verify,createPublicKey } from 'node:crypto';
import { compare,recovered,totals } from './daily-study.mjs';
import { dashboard } from './daily-dashboard.mjs';
import { digest,sha } from '../dist/packages/core/src/index.js';

const path='docs/daily/';
const seal=JSON.parse(readFileSync(path+'seal.json'));
const bytes=readFileSync(path+'observations.json');
assert.equal(sha(bytes),seal.sha256);
const publicKey=createPublicKey({key:Buffer.from(seal.publicKey,'base64'),format:'der',type:'spki'});
assert.equal(publicKey.asymmetricKeyType,'ed25519');
assert.ok(verify(null,bytes,publicKey,Buffer.from(seal.signature,'base64')));
if (process.argv[2]) assert.equal(seal.publicKey,process.argv[2]);
const study=JSON.parse(bytes);
const extraBytes=readFileSync(path+'recovery.json');
const stamp=JSON.parse(readFileSync(path+'recovery-seal.json'));
assert.equal(sha(extraBytes),stamp.sha256);
const extraKey=createPublicKey({key:Buffer.from(stamp.publicKey,'base64'),format:'der',type:'spki'});
assert.equal(extraKey.asymmetricKeyType,'ed25519');
assert.ok(verify(null,extraBytes,extraKey,Buffer.from(stamp.signature,'base64')));
if(process.argv[3]) assert.equal(stamp.publicKey,process.argv[3]);
const recovery=JSON.parse(extraBytes);
assert.equal(recovery.original,seal.sha256);
const completed=recovered(study,recovery);
assert.equal(study.taskLock,digest(JSON.parse(readFileSync('packages/gapbench/daily/lock.json'))));
assert.equal(study.date,'2026-12-20');
let calls=0,missing=0,low=0,high=0;
for(const set of ['main','held']){
  const report=compare(study,set);
  if(set==='held') report.arms.push(...completed.held);
  for(const arm of report.arms){
    const {passed,fields,count,fieldCount}=totals(arm);
    console.log(set,arm.id,passed+'/'+count,fields+'/'+fieldCount);
    calls+=arm.calls??0;
    missing+=arm.unpriced;
    low+=arm.knownLow;
    high+=arm.knownHigh;
  }
  if(set==='main'){
    report.arms.push(completed.main);
    console.log('main completed Qwen (34 + 14)',totals(completed.main));
    low+=completed.add.low;
    high+=completed.add.high;
    calls+=completed.add.calls;
    missing+=completed.add.unpriced;
  }
  assert.equal(readFileSync(path+set+'.html','utf8'),dashboard(report));
}
const extra=study.interrupted;
assert.equal(extra.status,'Arrearage');
assert.equal(extra.entries.length,1);
assert.equal(extra.entries[0].output,null);
assert.equal(extra.entries[0].model,'qwen4-max');
calls++; missing++;
assert.equal(calls,study.budget.calls+recovery.budget.calls);
assert.equal(missing,study.budget.unsettled+recovery.budget.unsettled);
const charged=study.budget.charged+recovery.budget.charged;
const held=study.budget.heldOrCharged+recovery.budget.heldOrCharged;
assert.ok(high<=charged && charged<=held);
assert.ok(held+7.791115<=50);
console.log('Recomputed API usage', {calls,missing,knownCNY:[low,high],sha256:seal.sha256});
