// Only the explicit live branch may contact a provider. No local project config,
// user prompts or external datasets participate in this experiment.
import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import {
  Session, Failure, adaptive, budgetScope, checkAdaptive, digest, liveConfig, prepareAdaptive,
  requirePrice, validateConfig, withBudget
} from '../dist/packages/core/src/index.js';
import { suite, job, classic, judge, noThinking } from './frontier-study.mjs';
import { advanced } from './frontier-advanced.mjs';
import { stress } from './frontier-stress.mjs';
import { confirmCode } from './frontier-confirm-code.mjs';
import { confirmOffice } from './frontier-confirm-office.mjs';

// Keep this policy constant across stages, models and arms. Reservations use
// conservative CNY/million rates, not the historical off-peak quotes in docs.
const policy = [
  ['flash','deepseek-flash','https://api.deepseek.com','DEEPSEEK_API_KEY',2,8],
  ['pro','deepseek-v4-pro','https://api.deepseek.com','DEEPSEEK_API_KEY',9,27],
  ['qwen','qwen4-max','https://dashscope.aliyuncs.com/compatible-mode/v1','DASHSCOPE_API_KEY',12,36],
  ['glm','glm-5.4','https://open.bigmodel.cn/api/paas/v4','ZHIPU_API_KEY',10,32],
  ['kimi','kimi-k3.1-pro','https://api.moonshot.cn/v1','MOONSHOT_API_KEY',26,75]
].map(([name,id,baseUrl,apiKeyEnv,input,output])=>({name,id,baseUrl,apiKeyEnv,input,output}));

class Stop extends Error {}
function ensure(ok, reason) {
  if (!ok) throw new Stop(reason);
}
function readOptions() {
  const liveOnly=['out','max-calls','max-budget','budget-file'];
  const keys=['mode','model','split','arm','stage','draft',...liveOnly];
  let v;
  try {
    const options=Object.fromEntries(keys.map(k=>[k,{type:'string'}]));
    const {tokens,values}=parseArgs({options,tokens:true});
    if (tokens.length!==Object.keys(values).length) throw Error();
    v=values;
  } catch { throw new Stop('Unknown, repeated or malformed option'); }
  const {mode='preview',arm='adaptive',split,stage,model}=v;
  const account=policy.find(p=>p.name===model)??(model==='pair'?{name:'pair'}:undefined);
  ensure(['preview','live'].includes(mode) && ['classic','adaptive','compact','cascade','auto','focus','control'].includes(arm)
    && (arm!=='control'||model==='qwen') && (model!=='pair'||arm==='focus')
    && (split===undefined || ['dev','hold','confirm'].includes(split))
    && (stage===undefined || /^[1-5]$/.test(stage))
    && (model===undefined || account), 'Invalid mode, model, arm, split or stage');
  const selection={mode,arm,model:model??null,split:split??'all',stage:stage?Number(stage):null};
  if(v.draft!==undefined){
    ensure(arm==='focus'&&((model==='qwen'&&['off','1024','2048'].includes(v.draft))||
      (model==='flash'&&['off','low'].includes(v.draft))), 'Invalid draft for this arm or deployment');
    selection.draft=v.draft;
  }
  if (mode==='preview') {
    ensure(!liveOnly.some(k=>Object.hasOwn(v,k)), 'Preview accepts no output or budget options');
    return {selection};
  }
  ensure(keys.filter(k=>k!=='stage'&&k!=='draft').every(k=>v[k]?.trim()),
    'Live requires --model --arm --split --max-budget --max-calls --budget-file --out');
  const amount=Number(v['max-budget']), maxCalls=Number(v['max-calls']);
  ensure(/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(v['max-budget']) && amount>0
    && Number.isSafeInteger(Math.floor(amount*1e6))
    && /^[1-9]\d*$/.test(v['max-calls']) && Number.isSafeInteger(maxCalls), 'Invalid CNY or call limit');
  const dir=resolve(v.out), path=resolve(v['budget-file']);
  const local=relative(dir,path);
  ensure(local && relative(dir,path+'.lock') && !/^(?:summary|\d+)\.json(?:[/\\]|$)/i.test(local),
    'Budget and output paths must differ');
  const budget={path,amount,maxCalls,currency:'CNY',maxOutput:8192,phase:'limits-'+model+'-'+arm+'-'+split,
    allowed:policy};
  return {selection,account,budget,dir};
}

function configFor(account) {
  if(account.name==='pair') {
    const models=['qwen','flash'].map(name=>configFor(policy.find(p=>p.name===name)).models[0]);
    return {models,dataLevel:'public'};
  }
  const file=account.name==='flash'?'flash':'replication';
  const cfg=validateConfig(JSON.parse(readFileSync(new URL('../docs/live/'+file+'.json',import.meta.url),'utf8')));
  const matches=cfg.models.filter(m=>m.id===account.id);
  const [model]=matches;
  ensure(cfg.dataLevel==='public' && !cfg.reference && matches.length===1 && !model.local
    && model.baseUrl===account.baseUrl && model.apiKeyEnv===account.apiKeyEnv, 'Unexpected deployment');
  const card=requirePrice(model);
  ensure(card.currency==='CNY' && Math.max(card.hit,card.miss)<=account.input
    && card.output<=account.output, 'Check deployment price and budget ceiling');
  try { return liveConfig({dataLevel:'public',models:[model]}); }
  catch { throw new Stop('Selected deployment unavailable. Check its API key environment variable.'); }
}

function study(selection) {
  const items=[...suite(),...advanced(),...stress(),...confirmCode(),...confirmOffice()];
  ensure(items.length===58 && new Set(items.map(x=>x.id)).size===58, 'Invalid study corpus');
  const selected=items.filter(t=>(selection.split==='all' || t.split===selection.split)
    && (!selection.stage || t.stage===selection.stage));
  ensure(selected.length>0,'Empty selection');
  const count=key=>Object.fromEntries(Object.entries(Object.groupBy(selected,t=>t[key])).map(([k,v])=>[k,v.length]));
  const summary={...selection,total:selected.length,bySplit:count('split'),byStage:count('stage'),byTrack:count('track')};
  return {summary,selected};
}

// Never pass item, its hidden cases, reference values or a grading callback to a solver.
async function infer(session,publicJob) {
  const {task,arm}=publicJob;
  if(arm==='control') return adaptive(noThinking(session),task,'quality','focus');
  return arm==='classic' ? classic(session,task) : adaptive(session,task,'quality',arm,publicJob.draft);
}

function entrySummary(e) {
  const {model,requestHash,responseHash,ms,hit,miss,output,error,finishReason}=e;
  return {model,requestHash,responseHash,ms,hit,miss,output,error,finishReason};
}
class StudySession extends Session {
  async ask(...args) {
    const index=this.entries.length;
    try { return await super.ask(...args); }
    catch (e) {
      // For example, HTTP 422 looks like a repairable schema error but has
      // no billable completion. Do not feed that failure back to the model.
      const entry=this.entries[index];
      if (e instanceof Failure && entry && [entry.hit,entry.miss,entry.output].includes(null)) {
        throw new Stop('Study interrupted by '+e.kind);
      }
      throw e;
    }
  }
}
function save(dir,name,data) {
  writeFileSync(resolve(dir,name+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
}
async function run({selection,account,budget,dir},summary,selected) {
  const config=configFor(account);
  const [model]=config.models;
  const jobs=selected.map(item=>({...job(item,selection.model,selection.arm),
    ...(selection.draft?{draft:selection.draft}:{})}));
  const policies=jobs.map(j=>{
    checkAdaptive(j.task);
    return j.arm==='classic'?'classic':prepareAdaptive(j.task,config,'quality',j.arm==='control'?'focus':j.arm,j.draft).selected;
  });
  // A fresh directory ensures that neither a successful run nor a partial one
  // can overwrite older evidence. A rerun must reuse the same budget ledger.
  try { mkdirSync(dir,{recursive:false,mode:0o700}); }
  catch { throw new Stop('Live requires a new output directory under an existing parent'); }
  const {result,budget:cumulative}=await withBudget(budget,async()=>{
    const meter=budgetScope();
    const before=meter.summary();
    let passed=0;
    for (const [i,j] of jobs.entries()) {
      const item=selected[i];
      const session=new StudySession(config,{timeoutMs:240000,retries:0});
      const started=new Date().toISOString(), start=Date.now();
      let result, error=null;
      try { result=await infer(session,j); }
      catch (e) {
        if (!(e instanceof Failure)) throw e;
        // An unusable answer counts as a miss. A provider or transport fault
        // interrupts the study and must not be counted as a measured miss.
        const terminal=['schema_error','tool_error'].includes(e.kind)
          || ['review_rejected','validation_exhausted','repeated_truncation']
            .some(code=>e.message==='reasoning_failure: '+code);
        if (!terminal) throw new Stop('Study interrupted by '+e.kind);
        error=e.kind;
      }
      const ms=Date.now()-start;
      const grade=await judge(item,result);
      if (grade.pass) passed++;
      save(dir,String(i+1),{
        ...selection,stage:item.stage,id:item.id,track:item.track,started,ms,publicJobHash:digest(j),
        artifactHash:result?digest(result.program??result.answer):null,
        policy:result?.policy??policies[i],
        reviewMode:result?.reviewMode??null,resolution:result?.resolution??null,error,
        score:{kind:grade.kind,pass:grade.pass,correct:result?grade.checks.filter(Boolean).length:0,
          total:grade.checks.length,visible:grade.visible},
        calls:session.entries.map(entrySummary)
      });
    }
    const after=meter.summary();
    return {passed,calls:after.calls-before.calls,
      heldOrChargedCNY:Math.round((after.heldOrCharged-before.heldOrCharged)*1e6)/1e6};
  });
  const deployment=account.name==='pair'?{
    modelIds:config.models.map(m=>m.id),
    ceilings:policy.filter(p=>['qwen','flash'].includes(p.name)).map(({id,input,output})=>({id,input,output}))
  }:{modelId:model.id,version:model.version,priceDate:model.pricing.lastVerifiedAt,
    perMillionCNYCeiling:{input:account.input,output:account.output}};
  const report={...summary,...result,...deployment,cumulative};
  save(dir,'summary',report);
  return report;
}

try {
  const options=readOptions();
  const {summary,selected}=study(options.selection);
  console.log(JSON.stringify(summary.mode==='preview'?summary:await run(options,summary,selected)));
} catch (e) {
  // Never echo arguments, raw provider exceptions, credentials, paths, or answers.
  const budgetErrors=['Cumulative budget exhausted','Budget identity or checksum changed',
    'Invalid cumulative budget','Invalid budget file','Unapproved account or unpriced request',
    'Usage outside the verified envelope'];
  const known=e instanceof Stop || (e instanceof Error && budgetErrors.includes(e.message));
  console.error(known?e.message:'Study stopped. Check build, model cards, corpus, budget ledger and paths.');
  process.exitCode=1;
}
