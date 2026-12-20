import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drift } from '../packages/adapters/src/drift.js';
import { summarize } from '../packages/core/src/engine.js';
import type { Row, Snapshot } from '../packages/gapbench/src/trace.js';

// Synthetic in-memory renderer inputs. No signed claims, endpoint calls or report files.
function row(cost:number|null, author='qwen4-max', task='unit-test', series=author, currency='CNY'):Row {
  const pricing = {currency,hit:10,miss:10,output:4,lastVerifiedAt:'2000-01-01',sourceNote:'synthetic'};
  return {
    id:series+'/'+task,task,series,author,family:'qwen',category:'tool',arm:'single-baseline',
    reviewer:null,reviewMode:'deterministic_only',reason:'synthetic',version:null,
    status:'PASSED',malformed:0,ledger:summarize([{
      model:author,family:'qwen',version:null,returnedModel:null,
      hit:7,miss:12,output:31,cacheReported:true,cost,ms:1,retry:0,pricing,
      requestHash:'synthetic',responseHash:'synthetic',
    }]),
  };
}

function range() {
  const r = row(null);
  r.ledger.entries[0].costUpperBound = 314/1e6;
  return r;
}

function snapshot(...results:Row[]):Snapshot {
  return {
    results,mode:'live',v:1,suite:'synthetic',plans:results.map(r=>r.id),createdAt:'2000-01-01T00:00:00Z',
    skipped:[],watermark:null,checksum:'synthetic',traceDigest:'synthetic',fingerprint:'synthetic',
  };
}

test('drift shows cache bounds and only warns about a definite increase',()=>{
  const overlap = drift(snapshot(range()),snapshot(row(0.0003)));
  assert.match(overlap,/0\.000244 – 0\.000314 CNY → 0\.0003 CNY/);
  assert.match(overlap,/区间重叠/);
  assert.doesNotMatch(overlap,/告警/);
  for (const same of [row(0.000314),range()]) {
    assert.doesNotMatch(drift(snapshot(range()),snapshot(same)),/告警/);
  }
  assert.match(drift(snapshot(range()),snapshot(row(0.000315))),/告警/);
  assert.match(drift(snapshot(row(0.000241)),snapshot(range())),/成本上升/);
  assert.match(drift(snapshot(row(0.0004)),snapshot(range())),/成本下降/);
});

test('drift respects currency, unknown evidence, zero and display precision',()=>{
  const different = drift(snapshot(range()),snapshot(row(9,'qwen4-max','unit-test','qwen4-max','USD')));
  assert.match(different,/币种不同/);
  assert.doesNotMatch(different,/告警/);
  const invalid = range();
  invalid.ledger.entries[0].costUpperBound = 123;
  const unknown = drift(snapshot(invalid),snapshot(row(1)));
  assert.match(unknown,/n\/a → 1 CNY/);
  assert.doesNotMatch(unknown,/告警|123|Infinity|NaN/);
  const rounded = drift(snapshot(row(0.3)),snapshot(row(0.1+0.2)));
  assert.match(rounded,/0\.3 → 0\.3 CNY/);
  assert.doesNotMatch(rounded,/告警|000000000004/);
  assert.match(drift(snapshot(row(0)),snapshot(row(0.000000015))),/告警/);
});

test('drift identifies a changed configuration and tariff without attributing outcomes to new weights',()=>{
  const first = snapshot(row(1));
  const last = structuredClone(first);
  const r = last.results[0];
  last.fingerprint = 'different';
  r.status = 'REJECTED';
  r.malformed = 1;
  r.version = 'revision';
  r.ledger.entries[0].requestHash = 'other-request';
  r.ledger.entries[0].pricing!.output = 8;
  const md = drift(first,last);
  assert.match(md,/跨配置对照/);
  assert.match(md,/无法单独归因/);
  assert.match(md,/声明版本、首轮请求、费率或计价来源/);
  assert.match(md,/由通过变为未通过 unit-test/);
  assert.match(md,/工具题出现畸形的比例 .*0\.0% → 100\.0%/);
  assert.doesNotMatch(md,/退化任务/);
});

test('same-family order does not cross-pair models, and missing tasks are not regressions',()=>{
  const a = snapshot(row(1,'a','t1','base 1 · a'),row(2,'b','t1','base 2 · b'));
  const b = snapshot(row(2,'b','t1','base 1 · b'),row(1,'a','t1','base 2 · a'));
  const md = drift(a,b);
  assert.match(md,/1 → 1 CNY/);
  assert.match(md,/2 → 2 CNY/);
  assert.doesNotMatch(md,/告警/);
  const subset = drift(snapshot(row(1),row(3,'qwen4-max','extra')),snapshot(row(1)));
  assert.match(subset,/仅在旧快照 extra/);
  assert.match(subset,/1 → 1 CNY/);
  assert.doesNotMatch(subset,/告警|退化任务 extra/);
  assert.throws(()=>drift(snapshot(row(1),row(1)),snapshot(row(1))),/Duplicate task/);
});

test('drift escapes presentation data and rejects different task digests',()=>{
  const a = snapshot(row(1));
  const b = structuredClone(a);
  b.results[0].ledger.entries[0].returnedModel = '<img src=x>\n|[click](other)';
  assert.doesNotMatch(drift(a,b),/<img|\[click\]\(other\)/);
  assert.throws(()=>drift(a,{...b,suite:'different'}),/task digests/);
});
