import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { frontier, pareto, failures, html, report } from '../packages/adapters/src/report.js';
import { drift } from '../packages/adapters/src/drift.js';
import { listTasks } from '../packages/gapbench/src/sandbox.js';
import { runBench } from '../packages/gapbench/src/run.js';
import { listProfiles, withProfiles } from '../packages/core/src/profiles.js';
import { Journal, notice, readSnapshot, type Snapshot } from '../packages/gapbench/src/trace.js';

function temp(t:TestContext) {
  const cwd = mkdtempSync(join(tmpdir(),'cf-report-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  return cwd;
}
const fixture = async (cwd:string) => runBench({cwd,dir:cwd,mode:'fixture',task:'07-split-dispatch'});

test('Pareto dominance handles empty data, ties, invalid observations and zeros',()=>{
  const a = {cost:0,rate:0.25}, b = {cost:0,rate:0.5}, c = {cost:2,rate:1};
  assert.deepEqual(frontier([]),[]);
  assert.deepEqual(frontier([c,a,b,b,{cost:1,rate:0.5},{cost:-1,rate:1},{cost:NaN,rate:1}]),[b,c]);
});

test('fixture replay has no fake costs, blocks HTML and SVG injection, README is idempotent',async t=>{
  const cwd = temp(t);
  const s = await fixture(cwd);
  const trace = join(cwd,'trace.jsonl');
  const readme = join(cwd,'README.md');
  writeFileSync(readme,'safe\n<!-- cn-frontier:start -->\n<!-- cn-frontier:end -->\nend');
  report(trace,cwd,readme);
  const once = readFileSync(readme,'utf8');
  report(trace,cwd,readme);
  assert.equal(readFileSync(readme,'utf8'),once);
  assert.ok(once.includes(notice));
  const attack = '</title><script>alert(1)</script><img src=x onerror=alert(2)>';
  s.results[0].series = attack;
  s.results[0].reason = attack;
  for (const doc of [pareto(s),failures(s),html(s,[])]) {
    assert.ok(doc.includes(notice));
    assert.doesNotMatch(doc,/<img |<script>alert|NaN|Infinity/);
    assert.match(doc,/&lt;/);
  }
  assert.match(pareto(s),/No cost observations/);
  for (const row of s.results) Object.assign(row.ledger,{cost:0,currency:'CNY'});
  assert.doesNotMatch(pareto(s),/NaN|Infinity/);
  assert.match(pareto(s),/<circle /);
});

test('drift reports exact regressions, pricing and malformed-tool deltas, rejects mixed modes',async t=>{
  const s = await fixture(temp(t));
  const after:Snapshot = structuredClone(s);
  for (const row of s.results) Object.assign(row.ledger,{cost:1,currency:'CNY'});
  for (const row of after.results) {
    row.status = 'REJECTED';
    row.version = 'new-build';
    row.malformed = 0;
    Object.assign(row.ledger,{cost:2,currency:'CNY'});
  }
  const md = drift(s,after);
  assert.match(md,/告警/);
  assert.match(md,/退化任务 07-split-dispatch/);
  assert.match(md,/1 → 2 CNY/);
  assert.match(md,/100.0% → 0.0%/);
  assert.match(md,/new-build/);
  assert.throws(()=>drift(s,{...after,mode:'live'}));
});

test('resuming incomplete/tampered traces checks run identity and avoids replaying completed work',async t=>{
  const cwd = temp(t);
  const s = await fixture(cwd);
  const name = join(cwd,'trace.jsonl');
  const bytes = readFileSync(name,'utf8');
  const opts = {cwd,dir:cwd,task:s.results[0].task,mode:'fixture' as const,resume:true};
  assert.deepEqual(await runBench(opts),s);
  assert.equal(readFileSync(name,'utf8'),bytes);
  await assert.rejects(()=>runBench({...opts,task:'08-ticket-escape'}),/Cannot resume/);
  const p = listProfiles().find(item=>item.family==='deepseek')!;
  p.systemPatch += ' changed';
  await assert.rejects(()=>withProfiles([],{'deepseek-fixture':p},()=>runBench(opts)),/Cannot resume/);
  const lines = bytes.trim().split('\n');
  const last = lines.findLastIndex(l=>l.includes('"type":"result"'));
  writeFileSync(name,lines.slice(0,last).join('\n')+'\n');
  assert.deepEqual(await runBench(opts),s);
  assert.deepEqual(await runBench({...opts,resume:false,concurrency:1}),s);
  writeFileSync(name,bytes.replace('PENDING','PASSED'));
  assert.throws(()=>new Journal(name),/chain/);
});

test('OpenAI loopback transport, one-model independent review, sealed live-format snapshot, wrong key rejected',async t=>{
  const cwd = temp(t);
  const task = listTasks().find(item=>item.id==='13-tax-bridge')!;
  let calls = 0;
  const server = createServer(async(req,res)=>{
    let body='';
    for await (const chunk of req) body+=chunk;
    const m = JSON.parse(body).messages;
    const reviewer = m[0].content.includes('独立复核人');
    if (reviewer) {
      assert.equal(m.length,2);
      assert.deepEqual(Object.keys(JSON.parse(m[1].content)),['requirement','diff','evidence']);
    }
    calls++;
    const content = JSON.stringify(reviewer ? {verdict:'pass',blockingIssues:[],evidenceRefs:['tests'],confidence:1} : task.good);
    res.end(JSON.stringify({model:'synthetic',choices:[{message:{content}}],usage:{prompt_tokens:10,completion_tokens:5}}));
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();});
  const addr = server.address();
  assert.ok(addr && typeof addr==='object');
  const model = {id:'qwen3:8b',local:true,baseUrl:'http://127.0.0.1:'+addr.port+'/v1',family:'qwen',
    pricing:{hit:1,miss:1,output:2,currency:'CNY',lastVerifiedAt:'2026-01-01',sourceNote:'synthetic only'}};
  writeFileSync(join(cwd,'.cn-frontier.json'),JSON.stringify({models:[model],dataLevel:'confidential'}));
  const s = await runBench({cwd,dir:cwd,task:task.id,mode:'live',concurrency:1});
  assert.equal(calls,3);
  assert.equal(s.results[1].reviewMode,'same_family_degraded');
  assert.equal(s.results[1].ledger.entries.length,2);
  assert.equal(s.results[1].status,'PASSED');
  assert.deepEqual(readSnapshot(join(cwd,'snapshot.json'),s.publicKey),s);
  const other = generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}).toString();
  assert.throws(()=>new Journal(join(cwd,'trace.jsonl'),undefined,other),/signature/);
  assert.deepEqual(new Journal(join(cwd,'trace.jsonl')).snapshot,s);
});
