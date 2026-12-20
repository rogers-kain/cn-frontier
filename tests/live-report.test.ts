import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parse } from 'parse5';
import { SaxesParser } from 'saxes';
import { failures, groups, html, pareto } from '../packages/adapters/src/report.js';
import { summarize } from '../packages/core/src/engine.js';
import { notice, type Row, type Snapshot } from '../packages/gapbench/src/trace.js';

// Synthetic renderer inputs only. No network calls, credentials, published
// scores, report files or benchmark runs are created in this suite.
function synthetic(id:string, cost:number|null, unit='CNY'):Row {
  const pricing = { currency:unit, hit:1, miss:2, output:4, lastVerifiedAt:'2000-01-01', sourceNote:'synthetic' };
  const ledger = summarize([{
    model:id, returnedModel:'response-alias', version:'fixture-revision', family:'synthetic',
    hit:7, miss:12, output:31, cacheReported:true, ms:97, retry:1, cost, pricing,
    requestHash:'synthetic', responseHash:'synthetic',
  }]);
  return {
    id, task:'render-test', author:id, series:id, category:'tool', arm:'single-baseline',
    family:'synthetic', reviewer:null, reviewMode:'deterministic_only', malformed:0, ledger,
    version:'fixture-revision', status:'PASSED', reason:'synthetic',
  };
}

function sample(...results:Row[]):Snapshot {
  return {
    results, mode:'live', v:1, suite:'synthetic', plans:results.map(r=>r.id),
    createdAt:'2000-01-01T00:00:00Z', skipped:['omitted-reference'], watermark:null,
    checksum:'synthetic', traceDigest:'synthetic', fingerprint:'synthetic',
  };
}

function shapes(xml:string) {
  const tags:{ name:string; x:number; y:number }[] = [];
  const parser = new SaxesParser();
  parser.on('opentag', ({name,attributes:a})=>{
    assert.ok(['svg','rect','title','line','circle','text','polyline'].includes(name));
    for (const key of Object.keys(a)) assert.doesNotMatch(key,/^on|href$|^src$/i);
    if (name==='circle' || (name==='rect' && a.rx==='6')) {
      tags.push({ name, x:Number(a.cx ?? a.x), y:Number(a.cy ?? a.y) });
    }
  });
  parser.write(xml).close();
  return { labels:tags.filter(t=>t.name==='rect'), dots:tags.filter(t=>t.name==='circle') };
}

test('Equal and adjacent points keep exact coordinates while badges remain disjoint',()=>{
  const rows = Array.from({length:32},(_,i)=>synthetic('series-'+i,i===31 ? 1.00001 : 1));
  const svg = pareto(sample(...rows));
  const { labels,dots } = shapes(svg);
  assert.equal(dots.length,32);
  assert.equal(labels.length,32);
  assert.equal(new Set(dots.map(d=>d.x)).size,2);
  assert.equal(new Set(dots.map(d=>d.y)).size,1);
  assert.equal(new Set(dots.slice(0,-1).map(d=>d.x)).size,1);
  for (const [i,box] of labels.entries()) {
    assert(box.x >= 0 && box.x + 152 <= 960);
    for (const b of labels.slice(i+1)) assert(Math.abs(box.x-b.x)>=152 || Math.abs(box.y-b.y)>=24);
    for (const d of dots) {
      assert(d.x<box.x || d.x>box.x+152 || d.y<box.y || d.y>box.y+24);
    }
  }
  assert.match(svg,/1\.00001 CNY/);
  assert.match(svg,/100\.0%/);
});

test('Currency panels separate identical prices. Partial or invalid pricing stays off the frontier',()=>{
  const blocked = synthetic('must-not-disappear',null);
  blocked.status = 'BLOCKED';
  blocked.reason = 'rate_limited';
  const paid = synthetic('same-series',0.25);
  paid.series = blocked.series;
  const invalid = [synthetic('negative',-1),synthetic('overflow',Infinity)];
  const svg = pareto(sample(blocked,paid,...invalid,synthetic('free',0),synthetic('other',0,'USD')));
  assert.equal(shapes(svg).dots.length,2);
  assert.match(svg,/估算总成本 · CNY/);
  assert.match(svg,/估算总成本 · USD/);
  assert.match(svg,/未定价/);
  assert.match(svg,/50\.0%/);
  assert.doesNotMatch(svg,/NaN|Infinity/);
  assert.equal(groups([blocked,paid])[0].cost,null);
  assert.equal(groups(invalid).every(g=>g.cost===null),true);
  assert.match(pareto(sample()),/No cost observations/);
});

test('Long Unicode deployment names and markup stay inert in chart, fee table and searchable trace',()=>{
  const suffix = '尾部标识';
  const attack = '</title><script>throw 0</script><img src=x>';
  const row = synthetic('测试部署'.repeat(30)+suffix,0.00001);
  row.status = 'REJECTED';
  row.reason = attack;
  row.ledger.entries[0].pricing!.sourceNote = attack;
  const s = sample(row);
  assert(pareto(s).includes(suffix));
  shapes(pareto(s));
  shapes(failures(s));
  const page = html(s,[{type:'step',phase:'REJECTED',reason:attack,id:row.id}]);
  for (const word of ['输入 token','输出 token','累计 API ms','重试','估算总成本','声明费率','response-alias',
    'fixture-revision','omitted-reference','输入 19','输出 31','重试 1','97 ms','&lt;script&gt;']) {
    assert(page.includes(word),word);
  }
  const errors:string[] = [];
  parse(page,{onParseError:e=>errors.push(e.code)});
  assert.deepEqual(errors,[]);
  assert.doesNotMatch(page,/<img |<script>throw|<iframe /i);
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length,1);
  const hash = createHash('sha256').update(scripts[0][1]).digest('base64');
  assert(page.includes("script-src 'sha256-"+hash+"'"));
  assert.equal((page.match(/<details /g) ?? []).length,1);
  assert.match(page,/id="series"/);
});

test('Fixture mode forces the watermark even for hand-built inputs missing presentation metadata',()=>{
  const s = sample(synthetic('synthetic-replay',null));
  s.mode = 'fixture';
  s.createdAt = null;
  s.results[0].ledger = summarize([]);
  for (const output of [pareto(s),failures(s),html(s,[])]) {
    assert(output.includes(notice));
    assert(output.includes('PENDING_LIVE_RUN'));
    assert(!output.includes('LIVE  /'));
    assert(!output.includes('实测对照'));
  }
});

function bounded() {
  const row = synthetic('qwen4-max',null);
  const e = row.ledger.entries[0];
  e.pricing = { ...e.pricing!, hit:10, miss:10, sourceNote:'synthetic upper bound' };
  e.costUpperBound = 314/1e6; // 7 hits, 12 misses and 31 output at synthetic rates.
  return row;
}

test('live Tier 1 keeps degraded family identity on both charts and the HTML summary',()=>{
  const row=synthetic('deepseek-flash',0.02);
  Object.assign(row,{arm:'orchestrated-kit',series:'orchestrated-kit',reviewer:row.author,reviewMode:'same_family_degraded'});
  const s=sample(row);
  for (const out of [pareto(s),failures(s),html(s,[])]) {
    assert.match(out,/reviewMode: same_family_degraded/);
    assert.doesNotMatch(out,/cross_family/);
  }
});

test('An unknown cache price produces separate bounds, never a precise frontier observation',()=>{
  const row = bounded();
  const [g] = groups([row]);
  assert.equal(g.cost,null);
  assert.equal(g.currency,null);
  assert.deepEqual(g.costRange,{ min:244/1e6,max:314/1e6,currency:'CNY' });
  const s = sample(row,synthetic('priced',0.001));
  const svg = pareto(s);
  assert.equal(shapes(svg).dots.length,1);
  assert.match(svg,/下界 0\.000244 CNY/);
  assert.match(svg,/上界 0\.000314 CNY/);
  assert.match(svg,/区间系列不计入前沿/);
  const page = html(s,[]);
  assert(page.includes('0.000244 – 0.000314 CNY'));
  assert(page.includes('缓存命中单价未核实'));
  assert(page.includes('<td>未核价</td>'));
  assert.equal(shapes(pareto(sample(row))).dots.length,0);
});

test('Bounds include known calls in the same ledger and other tasks without double counting',()=>{
  const row = bounded();
  const fee = synthetic('reviewer',0.125);
  const other = synthetic('other-task',0.25);
  other.series = row.series;
  row.ledger = summarize([...row.ledger.entries,...fee.ledger.entries]);
  const [g] = groups([row,other]);
  assert(g.costRange);
  assert.equal(g.costRange.currency,'CNY');
  assert(Math.abs(g.costRange.min - (0.375+244/1e6)) < 1e-12);
  assert(Math.abs(g.costRange.max - (0.375+314/1e6)) < 1e-12);
  assert(!('costRange' in groups([fee])[0]));
});

test('Incomplete usage, unrelated caps, inconsistent units and invalid bounds stay unpriced',()=>{
  for (const patch of [
    {model:'another-deployment'}, {hit:0}, {cacheReported:false}, {costUpperBound:null},
    {costUpperBound:0.001}, {costUpperBound:-1}, {pricing:null}, {miss:null}, {output:null},
  ]) {
    const row = bounded();
    Object.assign(row.ledger.entries[0],patch);
    assert(!('costRange' in groups([row])[0]));
  }
  for (const other of [synthetic('no-usage',null),synthetic('other-unit',0.02,'USD')]) {
    const row = bounded();
    other.series = row.series;
    assert(!('costRange' in groups([row,other])[0]));
  }
});

function boundsOnChart(svg:string) {
  const bars:{x1:number;x2:number;y1:number;y2:number}[] = [];
  const caps:typeof bars = [];
  const parser = new SaxesParser();
  parser.on('opentag',({name,attributes:a})=>{
    if (name!=='line') return;
    const segment = {x1:Number(a.x1),x2:Number(a.x2),y1:Number(a.y1),y2:Number(a.y2)};
    if (a['data-mark']==='cost-range') bars.push(segment);
    if (a['data-mark']==='range-cap') caps.push(segment);
  });
  parser.write(svg).close();
  return {bars,caps};
}

test('Cost uncertainty is a horizontal interval in data coordinates with two caps and no midpoint',()=>{
  const row = bounded();
  const svg = pareto(sample(row));
  const {bars,caps} = boundsOnChart(svg);
  assert.equal(bars.length,1);
  const [bar] = bars;
  assert.equal(bar.y1,bar.y2);
  assert.equal(bar.x2,884);
  assert(Math.abs(bar.x1-(92+792*244/314))<1e-8);
  assert.deepEqual(caps.map(c=>c.x1),[bar.x1,bar.x2]);
  assert(caps.every(c=>c.x1===c.x2 && c.y1<bar.y1 && c.y2>bar.y2));
  assert.equal(shapes(svg).dots.length,0);
  assert.match(svg,/仅有区间/);
  assert.doesNotMatch(svg,/绿色折线|单点前沿|<polyline|No cost observations/);
});

test('The frontier ignores even a cheaper, higher-scoring interval and distinguishes a single frontier point',()=>{
  const exact = synthetic('base 1 · deepseek-v4-pro',0.001);
  exact.status='REJECTED';
  const interval = bounded();
  interval.series='orchestrated-kit';
  interval.arm='orchestrated-kit';
  const one = pareto(sample(exact,interval));
  assert.equal(shapes(one).dots.length,1);
  assert.equal(boundsOnChart(one).bars.length,1);
  assert.match(one,/单点前沿/);
  assert.match(one,/data-mark="frontier"/);
  assert.match(one,/编排套件/);
  assert.doesNotMatch(one,/绿色折线|<polyline/);
  const two = pareto(sample(exact,interval,synthetic('better',0.002)));
  assert.match(two,/绿色折线 · 2 个前沿点/);
  assert.equal(shapes(two).dots.length,2);
  assert.equal(boundsOnChart(two).bars.length,1);
  const [polyline] = [...two.matchAll(/<polyline [^>]*points="([^"]+)"/g)];
  assert.equal(polyline[1].split(' ').length,2);
});

test('Crowded high pass rates leave the full span and endpoints clear of all callouts',()=>{
  const rows = [bounded(),bounded(),synthetic('adjacent',0.000315),synthetic('nearby',0.000316)];
  rows[1].series='orchestrated-kit';
  rows[1].arm='orchestrated-kit';
  const paid = synthetic('other',0.0003);
  paid.series = rows[1].series;
  rows.push(paid);
  const svg = pareto(sample(...rows));
  const {labels,dots} = shapes(svg);
  const {bars} = boundsOnChart(svg);
  assert.equal(labels.length,4);
  assert.equal(bars.length,2);
  assert.equal(dots.length,2);
  assert(dots.every(dot=>dot.x<884));
  for (const b of bars) for (const box of labels) {
    assert(box.y+24<b.y1-7 || box.y>b.y1+7 || box.x+152<b.x1 || box.x>b.x2);
  }
  const usd = bounded();
  usd.ledger.entries[0].pricing!.currency='USD';
  const split = pareto(sample(usd,synthetic('priced-cny',1)));
  assert.match(split,/估算总成本 · USD/);
  assert.match(split,/估算总成本 · CNY/);
  assert.equal(boundsOnChart(split).bars[0].x2,884);
});
