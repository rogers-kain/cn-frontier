// Offline audit of the archived four-family study and Flash extension. Never discover providers or read credentials.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { compile, digest, limitedParameters, minimumEnv, redact, validateConfig,
  withProfiles } from '../dist/packages/core/src/index.js';
import { config, qwen } from './prepare-study.mjs';
import { listTasks } from '../dist/packages/gapbench/src/sandbox.js';
import { readSnapshot } from '../dist/packages/gapbench/src/trace.js';
import { groups } from '../dist/packages/adapters/src/report.js';
import { drift } from '../dist/packages/adapters/src/drift.js';

const root = 'docs/live/';
const load = file => readFileSync(root+file,'utf8');
const tasks = listTasks();
const flash = validateConfig(JSON.parse(load('flash.json')));
const models = [...config.models,...flash.models];
const expected = [
  ['8eb7a2c963f6076551a6d8958ec2d56534e87be8cff3af969654486b7deb5269',93,[14,15,14,15,15]],
  ['96e7c48f03b297be153b24d0d05b5167e517c42383adaa7e22445b822fe8cb6c',93,[13,15,13,15,15]],
  ['e31ae83c89fe5d304fc3058cc87062d994cafecd853af9adc22f0683a77d1967',102,[14,14,14,14,3]],
  ['1f77a58788a934a055f521d23c2a0a695e461801987286ef491a55b6cbfae4cf',45,[15,15]],
  ['26223a34460d5ae6862e1837d33e29ee176e633ba8266a68fcb2637587fd5cec',46,[15,15]],
];
const role = {instruction:'long_context',integrity:'code',tool:'plan_tool',refactor:'code',finance:'audit_strict'};
const runs = withProfiles([],{'qwen4-max':qwen},()=>expected.map(([checksum,count,scores],i)=>{
  const single = i>=3;
  const profile = single ? flash : config;
  const dir = root+(single ? 'flash'+(i-2) : 'round'+(i+1));
  const s = readSnapshot(dir+'/snapshot.json');
  assert.equal(s.checksum,checksum);
  assert.equal(s.mode,'live');
  assert.equal(s.suite,digest(tasks.map(t=>t.digest)));
  assert.deepEqual(s.skipped,['frontier-ref']);
  assert.equal(s.results.length,scores.length*15);
  const results = groups(s.results);
  assert.deepEqual(results.map(g=>g.passed),scores);
  assert.ok(results.every(g=>g.total===15 && (g.cost!==null || g.costRange)));
  let requests = 0;
  for (const r of s.results) {
    const task = tasks.find(t=>t.id===r.task);
    const kit = r.arm==='orchestrated-kit';
    const c = compile(profile,'ci',role[task.category],'high');
    const model = profile.models.find(m=>m.id===r.author);
    // The benchmark retains no completions. Rebuild only the first request, which
    // is independent of any private response, feedback or subsequent reviewer.
    const req = {
      ...limitedParameters(model,kit ? c.parameters : {},i===2 ? 8192 : 4096),
      model:model.id,stream:false,messages:[
        {role:'system',content:redact(kit ? c.prompt : 'Complete the task. Return only the requested JSON.')},
        {role:'user',content:redact(task.prompt)},
      ],
    };
    assert.equal(digest(req),r.ledger.entries[0].requestHash,r.id+' changed initial request');
    if (kit) {
      assert.equal(r.author,c.routing.author.id);
      assert.equal(r.reviewer,c.routing.reviewer.id);
      assert.equal(r.reviewMode,single ? 'same_family_degraded' : 'cross_family');
      assert.equal(c.routing.author.family===c.routing.reviewer.family,single);
    }
    for (const e of r.ledger.entries) {
      requests++;
      const p = profile.models.find(m=>m.id===e.model).pricing;
      assert.deepEqual(e.pricing,p);
      assert.ok([e.hit,e.miss,e.output].every(n=>Number.isSafeInteger(n) && n>=0));
      const price = (p.hit*e.hit+p.miss*e.miss+p.output*e.output)/1e6;
      if (e.model==='qwen4-max' && e.hit>0) {
        assert.equal(e.cost,null);
        assert.equal(e.costUpperBound,price);
      } else assert.equal(e.cost,price);
    }
  }
  assert.equal(requests,count);
  execFileSync(process.execPath,['scripts/check-reports.mjs',dir],{env:minimumEnv(),stdio:'inherit',windowsHide:true});
  return s;
}));
assert.equal(runs[0].fingerprint,runs[1].fingerprint);
assert.notEqual(runs[1].fingerprint,runs[2].fingerprint);
assert.equal(load('repeat.md'),drift(runs[0],runs[1]));
assert.equal(load('experiment.md'),drift(runs[1],runs[2]));

// Auxiliary trials are aggregated by stage and model, outside the signed leaderboard.
const preflight = JSON.parse(load('preflight-usage.json'));
const ledger = snapshots=>snapshots.flatMap(s=>s.results.flatMap(r=>r.ledger.entries));
const entries = ledger(runs.slice(0,3));
function total(records) {
  let min=0,max=0,calls=0,hit=0,miss=0,output=0;
  for (const e of records) {
    const {pricing:p,cacheHitCeiling} = models.find(m=>m.id===e.model);
    assert.ok([e.hit,e.miss,e.output,e.calls??1].every(n=>Number.isSafeInteger(n) && n>=0));
    calls+=e.calls??1;
    hit+=e.hit;
    miss+=e.miss;
    output+=e.output;
    const known = e.miss*p.miss+e.output*p.output;
    min+=known+(cacheHitCeiling ? 0 : e.hit*p.hit);
    max+=known+e.hit*p.hit;
  }
  return {calls,hit,miss,output,min:Number((min/1e6).toFixed(8)),max:Number((max/1e6).toFixed(8))};
}
assert.equal(total(preflight).calls,54);
assert.equal(total(preflight).max,0.230229);
assert.equal(total(entries).min,4.1008667);
assert.equal(total(entries).max,4.4669467);
const all=total([...preflight,...entries]);
assert.deepEqual(all,{calls:342,hit:55680,miss:108906,output:150033,min:4.3310957,max:4.6971757});
assert.equal(runs[3].fingerprint,runs[4].fingerprint);
assert.equal(load('flash-repeat.md'),drift(runs[3],runs[4]));
const auxiliary=JSON.parse(load('flash-observations.json')).usage;
assert.equal(total(auxiliary).calls,12);
const extension=[...auxiliary,...ledger(runs.slice(3))];
assert.deepEqual(total(extension),{calls:103,hit:13824,miss:43999,output:61846,min:0.29165948,max:0.29165948});
const study=total([...preflight,...entries,...extension]);
assert.deepEqual(study,{calls:445,hit:69504,miss:152905,output:211879,min:4.62275518,max:4.98883518});
console.log('Offline verification passed · 285 initial request hashes · 379 usage records · 3 comparisons');
console.log('Including 66 auxiliary calls from aggregated usage · CNY',study.min,'–',study.max);
