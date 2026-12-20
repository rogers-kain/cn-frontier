import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze,loadStudy,figure,followup,tuned } from './limits-study.mjs';
import { dashboard } from './limits-dashboard.mjs';

const study=loadStudy(process.argv[2]);
const report=analyze(study);
assert.deepEqual(JSON.parse(readFileSync('docs/limits/summary.json')),report);
assert.equal(readFileSync('docs/limits/development.svg','utf8'),figure(report));
assert.equal(study.rows.length,184);
assert.equal(report.totals.calls,462);
for(const [model,r] of Object.entries(report.panel)){
  console.log(model,Object.entries(r).map(([arm,s])=>arm+' '+s.correct+'/'+s.total).join(' | '));
}
for(const [model,s] of Object.entries(report.validation)){
  console.log('hold',model,s.correct+'/'+s.total,s.calls+' calls','CNY',s.low.toFixed(5),s.high.toFixed(5));
}
console.log('Verified sealed runs, first requests and costs',study.rows.length,report.totals.calls,report.held);
const extra=loadStudy(process.argv[3],true);
const paired=followup(study,extra);
assert.deepEqual(JSON.parse(readFileSync('docs/limits/followup-summary.json')),paired);
assert.equal(paired.totals.calls,374);
assert.equal(extra.rows.length,148);
for(const [arm,r] of Object.entries(paired.confirm))
  console.log('confirm',arm,r.correct+'/'+r.total,r.calls+' calls',r.low.toFixed(5),r.high.toFixed(5));
console.log('Stage 5 pair repeat',paired.repeat.initial.correct,paired.repeat.second.correct);
const calibration=tuned(extra,loadStudy(process.argv[4],'tuning'));
const confirm={...paired.confirm,'qwen-2048':calibration.result['qwen-2048'],'flash-off':calibration.result['flash-off']};
assert.equal(readFileSync('docs/limits/index.html','utf8'),dashboard({...paired,confirm}));
assert.deepEqual(JSON.parse(readFileSync('docs/limits/tuning-summary.json')),calibration);
for(const [group,row] of Object.entries(calibration.result))
  console.log('tuning',group,row.correct+'/'+row.total,row.calls+' calls',row.low.toFixed(5),row.high.toFixed(5));
console.log('Combined conservative CNY',calibration.held);
