import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { account, type Entry } from '../packages/core/src/engine.js';
import { minimumEnv } from '../packages/core/src/security.js';
import { readSnapshot } from '../packages/gapbench/src/trace.js';

const cli = fileURLToPath(new URL('../packages/adapters/src/cli.js',import.meta.url));
const task = '07-split-dispatch';
const bench = ['bench','run','--mode','live','--task',task,'--concurrency','1','--retries','0'];
const caps = ['--max-budget','1','--max-calls','4'];
const meter = ['--budget-file','synthetic-book.json'];
const synthetic = { currency:'CNY', lastVerifiedAt:'2000-01-01', sourceNote:'synthetic local test' };
const kimi = { id:'kimi-k3.1-pro', family:'kimi', pricing:{ ...synthetic, hit:1.3, miss:13, output:68 } };
const qwen = { id:'qwen4-max', family:'qwen', cacheHitCeiling:true,
  pricing:{ ...synthetic, hit:10, miss:10, output:40 } };

type Sent = { url?:string; authenticated:boolean; request:Record<string,unknown> };
type Ticket = { model:string; phase:string; charge?:number; usage:Entry };
async function sandbox(t:TestContext, behavior:'normal'|'truncated'|'missing'='normal') {
  const cwd = mkdtempSync(join(tmpdir(),'cn-frontier-cli-spend-'));
  const filename = join(cwd,meter[1]);
  const sent:Sent[] = [];
  const source = new URL('../../packages/gapbench/tasks/'+task+'/fixtures.json',import.meta.url);
  const { good } = JSON.parse(readFileSync(source,'utf8'));
  const server = createServer(async (req,res)=>{
    let raw = '';
    req.setEncoding('utf8');
    for await (const part of req) raw += part;
    const request = JSON.parse(raw);
    sent.push({ url:req.url, authenticated:Boolean(req.headers.authorization), request });
    const approval = { verdict:'pass', blockingIssues:[], evidenceRefs:['tests'], confidence:1 };
    const review = request.messages[0].content.includes('独立复核人');
    const content = JSON.stringify(review ? approval : good);
    const usage = behavior==='missing' ? undefined : {
      prompt_tokens:120, completion_tokens:18,
      prompt_tokens_details:{ cached_tokens:20, ...(request.model===kimi.id && {cache_write_tokens:80}) },
      completion_tokens_details:{reasoning_tokens:8},
    };
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ model:request.model, usage,
      choices:[{finish_reason:behavior==='truncated' ? 'length' : 'stop',message:{content}}] }));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{
    server.close();
    server.closeAllConnections();
    rmSync(cwd,{recursive:true,force:true});
  });
  const address = server.address();
  assert(address && typeof address==='object');
  const baseUrl = 'http://127.0.0.1:'+address.port+'/v1';
  // No inherited credentials, user directories, global endpoint aliases or
  // cloud model entries. Every live-format request is confined to this server.
  writeFileSync(join(cwd,'.cn-frontier.json'),JSON.stringify({
    dataLevel:'confidential', models:[kimi,qwen].map(m=>({...m,local:true,baseUrl})),
  }));
  async function run(...args:string[]) {
    const proc = spawn(process.execPath,[cli,...args],{
      cwd, env:minimumEnv(), stdio:['ignore','pipe','pipe'], timeout:30_000, windowsHide:true,
    });
    let out='',err='';
    proc.stdout.setEncoding('utf8').on('data',chunk=>{out+=chunk;});
    proc.stderr.setEncoding('utf8').on('data',chunk=>{err+=chunk;});
    const [code] = await once(proc,'close');
    return {code,out,err};
  }
  const book = (): { calls:Ticket[]; halted?:boolean } => JSON.parse(readFileSync(filename,'utf8')).book;
  return {cwd,filename,run,sent,book};
}

test('CLI rejects incomplete or inapplicable cumulative budget switches before any dispatch',async t=>{
  const { run, sent, filename } = await sandbox(t);
  const cases = [
    ['calibrate','--mode','fixture','--model',kimi.id,...caps],
    ['update','--probe','--mode','fixture','--model',kimi.id,...caps],
    ['doctor',...meter], ['review','--mode','live','--requirement','synthetic',...meter,...caps],
    ['bench','run','--mode','fixture',...meter,...caps],
    [...bench,...meter,'--max-calls','4'], [...bench,...meter,'--max-budget','1'],
    [...bench,'--max-output','128'], [...bench,'--budget-file=',...caps],
    [...bench,...meter,...caps,'--max-output','131073'],
    ['update','--probe','--model',kimi.id,...caps,'--max-output','64'],
    ['calibrate','--model',kimi.id,...caps,'--max-output','64'],
  ];
  for (const args of cases) {
    const result = await run(...args);
    assert.equal(result.code,2,args.join(' ')+' '+result.err);
    assert.match(result.err,/budget|max-calls|max-output/i);
    assert.equal(result.out,'');
    assert.equal(sent.length,0);
    assert(!existsSync(filename));
    assert(!existsSync(filename+'.lock'));
  }
});

test('CLI shares call limits across arms, review and later runs while keeping costs separate from the ceiling',async t=>{
  const { cwd, filename, run, sent, book } = await sandbox(t);
  const args = [...bench,...caps,...meter,'--max-output','73','--out','result'];
  const first = await run(...args);
  assert.equal(first.code,0,first.err);
  assert.equal(sent.length,4);
  assert.deepEqual(sent.map(c=>c.request.model).sort(),[kimi.id,kimi.id,qwen.id,qwen.id].sort());
  for (const {url,authenticated,request} of sent) {
    assert.equal(url,'/v1/chat/completions');
    assert.equal(authenticated,false);
    assert.equal(request.stream,false);
    assert.equal(request.max_completion_tokens,73);
    assert(!Object.hasOwn(request,'max_tokens'));
    if (request.model===kimi.id) {
      assert.equal(request.reasoning_effort,'low');
      assert(!Object.hasOwn(request,'temperature'));
      assert(!Object.hasOwn(request,'thinking'));
    }
  }
  const { calls } = book();
  assert.equal(calls.length,4);
  for (const { model,phase,charge,usage } of calls) {
    assert.equal(phase,'bench');
    assert.deepEqual([usage.hit,usage.miss,usage.output],[20,100,18]);
    if (model===kimi.id) {
      // Default-TTL writes are part of non-hit input. Reasoning tokens are
      // included in completion_tokens, and must not be added a second time.
      assert.equal(usage.cost,(20*1.3+100*13+18*68)/1e6);
      assert.equal(charge,120*13+18*68);
    } else {
      assert.equal(usage.cost,null);
      assert.equal(usage.costUpperBound,(120*10+18*40)/1e6);
      assert.equal(charge,120*10+18*40);
    }
  }
  const expected = calls.reduce((sum,c)=>sum+c.charge!,0)/1e6;
  const summary = JSON.parse(first.err.trim()).budget;
  assert.deepEqual([summary.calls,summary.heldOrCharged,summary.unsettled],[4,expected,0]);
  const snap = readSnapshot(join(cwd,'result','snapshot.json'));
  assert.equal(snap.results.length,3);
  assert.equal(snap.results.find(r=>r.arm==='orchestrated-kit')?.reviewMode,'cross_family');
  assert.equal(snap.results.find(r=>r.family==='qwen' && r.arm==='single-baseline')?.ledger.cost,null);
  const original = readFileSync(filename,'utf8');
  assert.equal((await run(...args,'--resume')).code,0);
  const swapped = await run(...args.map(a=>a===meter[1]?'fresh-book.json':a),'--resume');
  assert.equal(swapped.code,2);
  assert.match(swapped.err,/cannot resume/i);
  const exhausted = await run(...args.slice(0,-1),'different-output');
  assert.equal(exhausted.code,2);
  assert.match(exhausted.err,/budget exhausted/i);
  assert.equal(sent.length,4);
  assert.equal(readFileSync(filename,'utf8'),original);
});

test('CLI charges truncated responses and preserves the hard request count across processes',async t=>{
  const { run,sent,book } = await sandbox(t,'truncated');
  const args = [...bench,...meter,'--max-output','64','--max-budget','1','--max-calls','1'];
  for (const dir of ['one','two']) {
    const result = await run(...args,'--out',dir);
    assert.equal(result.code,2);
    assert.match(result.err,/budget exhausted/i);
  }
  assert.equal(sent.length,1);
  const [ticket] = book().calls;
  assert.equal(ticket.usage.finishReason,'length');
  assert.equal(ticket.usage.error,'tool_error');
  assert.equal(ticket.charge,120*13+18*68);
});

test('CLI missing usage preserves the reservation and blocks further requests with the same book',async t=>{
  const { run,sent,book } = await sandbox(t,'missing');
  const first = await run(...bench,...meter,...caps,'--out','first');
  assert.equal(first.code,2);
  assert.match(first.err,/usage outside/i);
  assert.equal(book().halted,true);
  assert.equal(book().calls[0].charge,undefined);
  const second = await run(...bench,...meter,...caps,'--out','second');
  assert.equal(second.code,2);
  assert.equal(sent.length,1);
});

test('Omitted zero cache reads are inferred only on the official Kimi rate card',()=>{
  // Pure accounting, no request is sent to either URL.
  const usage = {prompt_tokens:120,completion_tokens:18};
  const official = {...kimi,baseUrl:'https://api.moonshot.cn/v1'};
  assert.equal(account(usage,kimi.pricing,official).cost,(120*13+18*68)/1e6);
  assert.equal(account(usage,kimi.pricing,{...kimi,baseUrl:'http://127.0.0.1:1/v1'}).cost,null);
  assert.equal(account({...usage,cached_tokens:20},kimi.pricing,official).cost,(20*1.3+100*13+18*68)/1e6);
  assert.equal(account({...usage,cached_tokens:0},qwen.pricing,{...qwen,baseUrl:'http://127.0.0.1:1/v1'}).cost,
    (120*10+18*40)/1e6);
});
