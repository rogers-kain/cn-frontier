import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { minimumEnv } from '../packages/core/src/security.js';

const run=promisify(execFile);
const script=fileURLToPath(new URL('../../scripts/run-daily.mjs',import.meta.url));
const cli=fileURLToPath(new URL('../packages/adapters/src/cli.js',import.meta.url));
test('study exports public requests only and replay records match the loopback live protocol',async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'cn-daily-replay-'));
  const seen:string[][]=[];
  const server=createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req) raw+=chunk;
    const {messages}=JSON.parse(raw);
    seen.push(messages.map((m:{content:string})=>m.content));
    const item=JSON.parse(messages[1].content);
    const data=Object.fromEntries(Object.entries(item.fields).map(([name,kind])=>
      [name,kind==='string'?'loopback':kind==='boolean'?false:String(kind).endsWith('[]')?[]:0]));
    const response=messages[0].content.includes('JavaScript')?{body:'return '+JSON.stringify(data)}:data;
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(response)}}],
      usage:{prompt_tokens:28,completion_tokens:16}}));
  });
  t.after(()=>{server.close();server.closeAllConnections();rmSync(cwd,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const addr=server.address();
  assert.ok(addr&&typeof addr==='object');
  const model={id:'deepseek-local',family:'deepseek',local:true,baseUrl:'http://127.0.0.1:'+addr.port+'/v1',
    pricing:{currency:'CNY',hit:1,miss:1,output:1,lastVerifiedAt:'2000-01-01',sourceNote:'loopback'}};
  writeFileSync(join(cwd,'.cn-frontier.json'),JSON.stringify({models:[model],dataLevel:'confidential'}));
  const invoke=(...args:string[])=>run(process.execPath,args,{cwd,env:minimumEnv(),timeout:65000,windowsHide:true});
  writeFileSync(join(cwd,'brief.txt'),'计算每日客流量。');
  const plan=await invoke(cli,'assist','--brief','brief.txt');
  assert.equal(JSON.parse(plan.stdout).mode,'offline');
  for(const arm of ['packet','single','balanced','execute']){
    await invoke(script,'--arm',arm,'--model',model.id,'--set','held','--out',arm+'.json');
    const raw=readFileSync(join(cwd,arm+'.json'),'utf8');
    assert.equal(JSON.parse(raw).length,arm==='packet'?3:12);
    assert.ok(!raw.includes('expected'));
  }
  assert.equal(seen.length,0);
  await invoke(script,'--arm','execute','--model',model.id,'--set','held','--mode','live',
    '--max-budget','2','--max-calls','24','--out','study');
  const preview=JSON.parse(readFileSync(join(cwd,'execute.json'),'utf8'));
  assert.equal(seen.length,24);
  for (let i=0;i<12;i++){
    assert.deepEqual(seen[2*i],[preview[i].system,preview[i].prompt]);
    const record=JSON.parse(readFileSync(join(cwd,'study',String(i+1)+'.json'),'utf8'));
    assert.equal(record.fields.length,1);
    assert.equal(record.entries.length,2);
    assert.equal(record.review.mode,'same_family_degraded');
    assert.equal(record.review.resolution,'agreement');
    assert.equal(record.hash.length,64);
    assert.ok(Number.isFinite(Date.parse(record.started)));
    assert.ok(!Object.hasOwn(record,'answer'));
  }
});
