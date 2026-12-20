import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { SaxesParser } from 'saxes';
import { parse } from 'parse5';
import { Journal, notice, readSnapshot } from '../dist/packages/gapbench/src/trace.js';
import { html, pareto, failures } from '../dist/packages/adapters/src/report.js';

const dir = process.argv[2] ?? '.cn-frontier/fixture';
const trace = new Journal(join(dir,'trace.jsonl'));
const snap = trace.snapshot;
assert.ok(snap);
assert.deepEqual(readSnapshot(join(dir,'snapshot.json')),snap,'Trace and standalone snapshot differ');
for (const [name,draw] of [['pareto',pareto],['failures',failures]]) {
  const svg = readFileSync(join(dir,name+'.svg'),'utf8');
  assert.equal(svg,draw(snap));
  if (snap.mode === 'fixture') assert.ok(svg.includes(notice));
  assert.doesNotMatch(svg,/NaN|Infinity|<!DOCTYPE|url\s*\(|\b(?:href|src)=/i);
  const parser = new SaxesParser({xmlns:true});
  parser.on('opentag',tag=>{
    assert.ok(['svg','title','circle','text','line','rect','polyline'].includes(tag.local));
    for (const attr of Object.keys(tag.attributes)) assert.doesNotMatch(attr,/^on/i);
  });
  parser.write(svg).close();
}
const body = readFileSync(join(dir,'report.html'),'utf8');
assert.equal(body,html(snap,trace.steps));
if (snap.mode === 'fixture') assert.ok(body.includes(notice));
const errors = [];
const doc = parse(body,{onParseError:e=>errors.push(e.code)});
assert.deepEqual(errors,[]);
let scripts = 0, details = 0;
function visit(node) {
  if (node.tagName) {
    assert.ok(!['iframe','object','embed','link','form','img','foreignObject','base'].includes(node.tagName));
    for (const {name} of node.attrs) assert.doesNotMatch(name,/^on|^(?:href|src|srcdoc|action)$/i);
    if (node.tagName === 'details') details++;
    if (node.tagName === 'script') {
      scripts++;
      const digest = createHash('sha256').update(node.childNodes[0].value).digest('base64');
      assert.ok(body.includes("script-src 'sha256-"+digest+"'"));
    }
  }
  for (const child of node.childNodes ?? []) visit(child);
}
visit(doc);
assert.equal(scripts,1);
assert.equal(details,snap.results.length);
console.log(snap.watermark ?? 'LIVE', '· verified trace · 2 standalone SVGs · single HTML ·', details, 'results');
