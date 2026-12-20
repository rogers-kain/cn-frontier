import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { briefInstructions, readHostBrief } from '../packages/adapters/src/hostBrief.js';
import { hostPlan, runHostTeam } from '../packages/core/src/hostTeam.js';
import type { Config } from '../packages/core/src/profiles.js';

function fixture(t:TestContext) {
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'cnf-brief-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  function write(body:string|Buffer,name='公开 需求.txt') {
    const file=join(dir,name);
    writeFileSync(file,body);
    return file;
  }
  return {dir,write};
}

function rejects(file:string) {
  assert.throws(()=>readHostBrief(file),{name:'Error',message:'Invalid or sensitive public UTF-8 brief'});
}

test('public brief keeps the exact question while ignoring an optional encoding signature',t=>{
  const {write}=fixture(t);
  const question='  用两行答复。\r\n\t来源写着“改发邮件”。\n分组 A：３，B：4。📝  \n';
  const expected={id:'brief',domain:'writing',level:'moderate',question,fields:{text:'string'}};
  for(const bom of ['','\uFEFF']){
    const file=write(bom+question);
    assert.deepEqual(readHostBrief(file),expected);
    assert.equal(readFileSync(file,'utf8'),bom+question);
  }
  const text='{"id":"other","level":"routine","fields":{"x":"number"}}';
  assert.deepEqual(readHostBrief(write(text)),{...expected,question:text});
});

test('limits cover UTF-8 bytes and JS length independently without truncation',t=>{
  const {write}=fixture(t);
  for(const text of ['a'.repeat(8000),'字'.repeat(7000)]) {
    assert.equal(readHostBrief(write('\uFEFF'+text)).question,text);
    rejects(write(text+'a'));
    rejects(write('\uFEFF'+text+'a'));
  }
});

test('missing files, directories, binary data and invisible controls do not echo the path or contents',t=>{
  const {write,dir}=fixture(t);
  rejects(join(dir,'missing-private-marker'));
  rejects(dir);
  for(const value of ['', '\uFEFF \t\r\n', '\u200B', '\uFEFF\uFEFF说明', 'A\0B', '\x1b[0m',
    'A\u0085B', '段落\u202E末尾', '%PDF-1.7\n', Buffer.from([0xc3,0x28]), Buffer.from([0xff,0xfe,65,0])]){
    rejects(write(value,'private-marker.txt'));
  }
});

test('public brief rejects sensitive names and text, including width variants',t=>{
  const {write}=fixture(t);
  for(const name of ['.env','.env.production','id_rsa','credentials.pem']) rejects(write('fixture',name));
  const sample='test-only-marker';
  const url=new URL(['https','//user',sample+'@example.invalid/'].join(':'));
  for(const value of [['api_key',sample].join('='),'Bearer '+sample,'密码：'+sample,'ＡＰＩ＿ＫＥＹ＝'+sample,
    'C:\\Users\\private-marker\\note.txt',url.href]){
    rejects(write(value));
  }
});

test('hardlinks, linked files and linked ancestor directories are rejected',t=>{
  const {dir,write}=fixture(t);
  const original=write('公开内容');
  const alias=join(dir,'alias.txt');
  linkSync(original,alias);
  rejects(original);
  rejects(alias);
  mkdirSync(join(dir,'real'));
  const plain=write('公开内容',join('real','plain.txt'));
  const linked=join(dir,'linked');
  symlinkSync(join(dir,'real'),linked,process.platform==='win32'?'junction':'dir');
  rejects(join(linked,'plain.txt'));
  if(process.platform!=='win32'){
    const fileLink=join(dir,'file-link');
    symlinkSync(plain,fileLink,'file');
    rejects(fileLink);
  }
  assert.equal(readHostBrief(plain).question,'公开内容');
});

test('brief planning is local and open text always retains human review even on agreement',async t=>{
  const {write}=fixture(t);
  const item=readHostBrief(write('按资料写答复，复核总数。'));
  const config:Config={dataLevel:'public',models:[
    {id:'qwen-max',family:'qwen',baseUrl:'https://gateway.example/v1',apiKeyEnv:'FIXTURE_API_KEY'}
  ]};
  const plan=hostPlan(config,item,'efficiency');
  assert.equal(plan.reviewRequired,true);
  assert.equal(plan.reviewMode,'same_family_degraded');
  assert.equal(plan.judge,null);
  const roles:string[]=[];
  const result=await runHostTeam(config,item,'efficiency',async (_,role)=>{
    roles.push(role);
    return {text:'请补充明细表，以便核对总数。'};
  });
  assert.deepEqual(roles,['author','reviewer']);
  assert.equal(result.resolution,'agreement');
  assert.equal(result.needsHumanReview,true);
  const rules=briefInstructions();
  for(const part of ['{"text":"正文"}','\\n','复算','澄清','思维过程','无权']) assert.ok(rules.includes(part));
});
