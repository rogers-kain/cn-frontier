#!/usr/bin/env node
// Real installed Windows harnesses, scripted model responses on loopback.
// "--mode live" enters the production host-run path. The synthetic deployments
// below are the only providers, and no user configuration or key is inherited.
import {spawn, spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual, parseArgs} from 'node:util';

const cli = fileURLToPath(new URL('../dist/packages/adapters/src/cli.js',import.meta.url));
const usage = 'node scripts/verify-host-team.mjs [--opencode <absolute opencode-cli.exe>] ' +
  '[--workbuddy <absolute codebuddy-lite-wb.mjs>]';
const digest = data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const families = ['qwen','kimi','glm'];
const roles = ['author','reviewer','judge'];
const cases = [
  {tier:1,resolution:'agreement',exit:0},
  {tier:2,resolution:'unresolved',exit:1},
  {tier:3,resolution:'majority',exit:0},
  {tier:2,opaque:true,exit:2},
  {tier:2,brief:true,resolution:'unresolved',exit:1},
  {tier:2,program:true,resolution:'agreement',exit:0},
];
const maxOutput = 512;
const write = (file,value)=>writeFileSync(file,JSON.stringify(value),{flag:'wx',mode:0o600});
class Failure extends Error {}
function check(condition,message) {
  if (!condition) throw new Failure(message);
}

function isolatedEnv(home) {
  const windows = process.env.SystemRoot;
  check(windows,'Windows system directory unavailable');
  const system = join(windows,'System32');
  const proxy = 'http://127.0.0.1:1';
  const env = {
    SystemRoot:windows,WINDIR:windows,COMSPEC:join(system,'cmd.exe'),PATHEXT:'.EXE;.CMD;.BAT',
    PATH:[dirname(process.execPath),system,windows].join(';'),
    HOME:home,USERPROFILE:home,TEMP:home,TMP:home,TMPDIR:home,
    APPDATA:join(home,'roaming'),LOCALAPPDATA:join(home,'local'),
    CI:'1',NO_COLOR:'1',DO_NOT_TRACK:'1',DISABLE_TELEMETRY:'1',
    NO_PROXY:'localhost,127.0.0.1,::1',HTTP_PROXY:proxy,HTTPS_PROXY:proxy,ALL_PROXY:proxy,
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0',
    NPM_CONFIG_OFFLINE:'true',COREPACK_ENABLE_NETWORK:'0'
  };
  mkdirSync(env.APPDATA);
  mkdirSync(env.LOCALAPPDATA);
  return env;
}

let cancelled=false, active;
function interrupt() {
  cancelled=true;
  active?.();
}
process.once('SIGINT',interrupt);
process.once('SIGTERM',interrupt);

// Do not print raw host events, CLI stderr or any local paths, even on failure.
async function invoke(args,home,env,expectedExit,rejection) {
  check(!cancelled,'Interrupted');
  const child=spawn(process.execPath,[cli,'host-run',...args],{
    cwd:home,env,windowsHide:true,stdio:['ignore','pipe','pipe']
  });
  let stopped=false, output='', diagnostic='';
  const stop=()=>{
    if(stopped||!child.pid||child.exitCode!==null||child.signalCode!==null)return;
    stopped=true;
    const cleanup=spawnSync(join(env.SystemRoot,'System32/taskkill.exe'),['/T','/F','/PID',String(child.pid)],
      {env,cwd:home,stdio:'ignore',timeout:5000,windowsHide:true});
    if(cleanup.status!==0)child.kill();
  };
  active=stop;
  const timer=setTimeout(stop,rejection?20_000:600_000);
  child.stdout.setEncoding('utf8').on('data',chunk=>{
    if(!stopped)output+=chunk;
    if(output.length>1_000_000)stop();
  });
  child.stderr.setEncoding('utf8').on('data',chunk=>{
    if(!stopped)diagnostic+=chunk;
    if(diagnostic.length>65536)stop();
  });
  try {
    const [code]=await once(child,'close');
    check(!cancelled&&!stopped,'CLI interrupted or exceeded a resource limit');
    check(code===expectedExit,'Unexpected host-run exit '+code+' (expected '+expectedExit+')');
    if(rejection) {
      check(!output.trim()&&diagnostic.includes(rejection),'Unexpected preflight rejection');
      return;
    }
    return JSON.parse(output);
  } finally {
    clearTimeout(timer);
    active=undefined;
    stop();
  }
}

function runningHomes(home) {
  return readdirSync(home,{withFileTypes:true}).filter(e=>e.name.startsWith('cnfr-run-')&&e.isDirectory());
}

function fixture({tier,brief,program}) {
  if(brief) {
    const task={id:'brief',domain:'writing',level:'moderate',
      question:'请写一条简短的图书馆通知。\r\n周三闭馆维护，周四恢复开放。附一个新演练编号。\n',
      fields:{text:'string'}};
    const markers=[randomUUID(),randomUUID()];
    const answers=[{text:'图书馆周三闭馆维护，周四恢复开放。演练编号 '+markers[0]},
      {text:'各位读者，周三图书馆维护闭馆，周四起照常开放。演练编号 '+markers[1]}];
    return {task,answers,markers};
  }
  if(program) {
    const task={id:'inventory',domain:'tables',level:'moderate',
      question:'汇总每一行的 qty 库存件数，填入 total。',fields:{total:'integer'},rows:[{qty:3},{qty:5}]};
    const bodies=['return {total:rows.reduce((sum,row)=>sum+row.qty,0)};',
      'let units=0; for(const item of rows) units+=item.qty; return {total:units};'];
    const replies=['function solve(rows){ '+bodies[0]+' }','(rows)=>{ '+bodies[1]+' }'];
    return {task,answers:[{total:8},{total:8}],markers:['sum+row.qty','units+=item.qty'],bodies,replies};
  }
  const task={id:'triage',domain:'service',level:'moderate',
    question:'为已经退款的工单生成一条演练交接记录，ticket 填入新编号，pending 填写剩余退款分数。',
    fields:{ticket:'string',pending:'integer'}};
  const a={ticket:'A-'+randomUUID(),pending:0}, b={ticket:'B-'+randomUUID(),pending:0};
  const answers=tier===1?[a,a]:tier===2?[a,b]:[a,b,b];
  return {task,answers,markers:answers.map(a=>a.ticket)};
}

// Each request must originate in a distinct transient host profile and contain
// only the original item. Random answer markers detect even a partial draft leak.
function provider(home,{task,answers,markers,replies},deployments,turns,state) {
  return createServer(async(req,res)=>{
    try {
      check(!state.preflight&&req.socket.remoteAddress==='127.0.0.1'&&req.method==='POST'&&
        req.url==='/v1/chat/completions'&&!Object.hasOwn(req.headers,'authorization'),'Unexpected model request');
      let raw='';
      req.setEncoding('utf8');
      for await(const chunk of req){
        raw+=chunk;
        check(raw.length<=32768,'Oversized model request');
      }
      const body=JSON.parse(raw);
      const index=turns.length;
      const entry=deployments.find(m=>m.id===body.model);
      check(index<answers.length&&entry&&body.stream===false&&!body.tools&&
        (body.max_completion_tokens??body.max_tokens)===maxOutput,'Unexpected provider, tools or output limit');
      check((index===0||deployments.length===1)?entry===deployments[0]:
        !turns.some(t=>t.family===entry.family),'Unexpected author or reused family');
      const [system,user,...prior]=body.messages;
      if(state.compact)check(system.content.includes('受限的离线任务助手'),'Compact session was not selected');
      check(system.role==='system'&&typeof system.content==='string'&&system.content.trim()&&
        user.role==='user'&&typeof user.content==='string'&&user.content.includes(JSON.stringify(task))&&
        !prior.length&&!markers.some(marker=>raw.includes(marker)),'Unbound work or non-blind request');
      const homes=runningHomes(home);
      check(homes.length===1&&!turns.some(t=>t.home===homes[0].name),'Expected a fresh host profile');
      const answer=answers[index];
      const response={
        id:'chatcmpl-fixture-'+index,model:state.opaque?'private-deployment':entry.id,object:'chat.completion',
        choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:replies?.[index]??JSON.stringify(answer)}}],
        usage:{prompt_tokens:23,prompt_cache_hit_tokens:3,prompt_cache_miss_tokens:20,completion_tokens:7,total_tokens:30}
      };
      const encoded=JSON.stringify(response);
      turns.push({home:homes[0].name,model:entry.id,family:entry.family,answerHash:digest(answer),
        requestHash:digest(body),responseHash:digest(encoded)});
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close'}).end(encoded);
    } catch(error) {
      state.failure??=error instanceof Failure?error:new Failure('Malformed loopback request');
      res.writeHead(400).end('{}');
    }
  });
}

function verify(target,scenario,turns,ledger,result,{answers,bodies}) {
  const {tier,resolution,exit,brief,program}=scenario;
  const count=answers.length;
  const reviewMode=tier===1?'same_family_degraded':'cross_family';
  check(result.mode==='live'&&result.target===target&&result.strategy===(program?'auto':'balanced')&&
    result.source===(brief?'brief':'contract')&&
    result.tier===tier&&result.reviewRequired===true&&result.reviewMode===reviewMode&&
    result.resolution===resolution&&result.status===(exit?'needs_review':'completed')&&
    result.needsHumanReview===Boolean(exit),'Wrong tier, review mode or resolution');
  check(isDeepStrictEqual(result.answer,exit?null:answers.at(-1))&&
    isDeepStrictEqual(result.disputed,resolution==='agreement'?[]:[brief?'text':'ticket']),'Incorrect final candidate or disputed fields');
  if(brief)check(count===2&&answers[0].text!==answers[1].text&&isDeepStrictEqual(result.alternatives,answers),
    'Missing, changed or reordered brief drafts');
  check(result.calls===count&&result.trace.length===count&&result.roles.length===count&&turns.length===count&&
    new Set(turns.map(t=>t.family)).size===tier&&new Set(turns.map(t=>t.requestHash)).size===count,
    'Missing or reused independent turn');
  const {book,checksum}=JSON.parse(readFileSync(ledger,'utf8'));
  check(!existsSync(ledger+'.lock')&&checksum===digest(book)&&book.currency==='CNY'&&!book.halted&&
    book.calls.length===count&&book.maxCalls===count&&book.limit===10000&&
    result.budget.currency==='CNY'&&result.budget.calls===count&&result.budget.limit===0.01&&
    result.budget.heldOrCharged===0&&result.budget.unsettled===0,'Meter or ledger mismatch');
  check(isDeepStrictEqual(result.spend,{heldOrCharged:0,calls:count,unsettled:0,remainingCalls:0,remainingCNY:0.01}),
    'Incorrect per-run spend or remaining allowance');
  for(const [i,turn] of turns.entries()){
    const receipt=result.roles[i], trace=result.trace[i], ticket=book.calls[i], entry=ticket.usage;
    check(receipt.role===roles[i]&&trace.role===roles[i]&&receipt.model===turn.model&&trace.model===turn.model&&
      receipt.family===turn.family&&trace.family===turn.family&&receipt.hash===turn.answerHash&&
      /^\d+\.\d+\.\d+$/.test(trace.version)&&trace.version===result.trace[0].version&&trace.exit===0&&
      trace.familyEvidence==='matched'&&trace.calculations===0&&trace.toolRounds===0&&
      (program?trace.programFormat==='function'&&trace.programHash===digest(bodies[i])&&!trace.programRejected:!trace.programHash)&&
      isDeepStrictEqual(trace.requests,[turn.requestHash]),'Incomplete host receipt');
    check(ticket.phase==='host-run'&&ticket.reserved===0&&ticket.charge===0&&ticket.requestHash===turn.requestHash&&
      entry.requestHash===turn.requestHash&&entry.responseHash===turn.responseHash&&entry.model===turn.model&&
      entry.returnedModel===turn.model&&entry.family===turn.family&&entry.cost===0&&entry.finishReason==='stop'&&
      entry.hit===3&&entry.miss===20&&entry.output===7,'Unexpected settlement');
  }
  return {mode:'loopback_fixture',target,version:result.trace[0].version,tier,reviewMode,resolution,
    source:result.source,strategy:result.strategy,...(brief?{drafts:result.alternatives.length}:{}),
    ...(program?{programFormats:result.trace.map(t=>t.programFormat)}:{}),
    families:turns.map(t=>t.family),isolatedSessions:count,calls:count,chargedCNY:0,hostRunExit:exit};
}

async function exercise(target,runtime,scenario) {
  const {tier,exit}=scenario;
  const root=realpathSync(tmpdir());
  const home=mkdtempSync(join(root,'cnfr-team-'));
  const item=fixture(scenario), {task,answers}=item;
  const models=[],turns=[],state={preflight:true,opaque:scenario.opaque,compact:tier===1&&target==='workbuddy'};
  const server=provider(home,item,models,turns,state);
  try {
    const env=isolatedEnv(home);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
    const pricing={currency:'CNY',hit:0,miss:0,output:0,lastVerifiedAt:new Date().toISOString().slice(0,10),
      sourceNote:'Synthetic loopback fixture. No billable inference.'};
    for(const family of families.slice(0,tier)){
      models.push({family,id:family+'-fixture',baseUrl,local:true,pricing});
    }
    const ledger=join(home,'budget.json');
    if(scenario.brief)writeFileSync(join(home,'public.txt'),task.question,{flag:'wx',mode:0o600});
    else write(join(home,'input.json'),task);
    write(join(home,'models.json'),{dataLevel:'public',models});
    const args=['--mode','live','--strategy',scenario.program?'auto':'balanced','--goal','quality','--target',target,'--runtime',runtime,
      ...(scenario.brief?['--brief','public.txt']:['--input','input.json']),'--config','models.json','--model',models[0].id,
      '--budget-file',ledger,'--max-budget','0.01','--max-output',String(maxOutput)];
    if(state.compact)args.push('--compact-host');
    if(tier===1) {
      await invoke([...args,'--max-calls','2','--require-cross-family'],home,env,2,'Cross-family host review requires');
      check(!turns.length&&!existsSync(ledger)&&!state.failure,'Invalid cross-family requirement made a request');
    }
    if(tier===2) {
      await invoke([...args,'--max-calls','1'],home,env,2,'Not enough calls for required host sessions');
      check(!turns.length&&!existsSync(ledger)&&!state.failure,'Insufficient call limit was not rejected before dispatch');
    }
    state.preflight=false;
    const result=await invoke([...args,'--max-calls',String(answers.length),...(tier>1?['--require-cross-family']:[])],home,env,exit);
    check(!runningHomes(home).length,'Host profiles not released');
    if(state.opaque){
      check(result.status==='blocked'&&result.answer===null&&result.reviewMode===null&&result.calls===1&&
        turns.length===1&&result.trace[0].familyEvidence==='unverified'&&result.budget.heldOrCharged===0&&
        result.reason==='Returned model family unverified','Unverified gateway identity was not stopped');
      return {mode:'loopback_fixture',target,tier,opaqueAlias:'blocked',hostRunExit:exit,calls:1,chargedCNY:0};
    }
    return {...verify(target,scenario,turns,ledger,result,item),...(tier<3?{preflightExit:2}:{})};
  } finally {
    server.close();
    server.closeAllConnections();
    check(dirname(home)===root&&realpathSync(home)===home&&basename(home).startsWith('cnfr-team-'),
      'Refusing cleanup outside temporary directory');
    rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    if(state.failure)throw state.failure;
  }
}

try {
  const {values}=parseArgs({options:{opencode:{type:'string'},workbuddy:{type:'string'},help:{type:'boolean'}}});
  if(values.help)console.log(usage);
  else {
    check(process.platform==='win32','Windows desktop installations required');
    check(values.opencode||values.workbuddy,usage);
    check(lstatSync(cli,{throwIfNoEntry:false})?.isFile(),'Build cn-frontier first');
    for(const [target,runtime] of Object.entries(values)){
      check(/^[a-z]:[\\/]/i.test(runtime),usage);
      for(const scenario of cases){
        if(cancelled)throw new Failure('Interrupted');
        try { console.log(JSON.stringify(await exercise(target,runtime,scenario))); }
        catch(error){
          const label=scenario.brief?'brief':scenario.program?'program':scenario.opaque?'opaque':'contract';
          console.error(target,'Tier '+scenario.tier,label,error instanceof Failure?error.message:'Host team smoke failed');
          process.exitCode=1;
        }
      }
    }
  }
} catch(error) {
  console.error(error instanceof Failure?error.message:usage);
  process.exitCode=1;
}
