import {lstatSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {checkAdaptive} from '../../core/src/adaptive.js';
import {keys} from '../../core/src/engine.js';
import {hostPlan,runHostTeam} from '../../core/src/hostTeam.js';
import {doctor,liveConfig,loadConfig,validateConfig,type Model,type Goal} from '../../core/src/profiles.js';
import {clean,redact} from '../../core/src/security.js';
import {budgetScope,envelope,limitedParameters,requirePrice,withBudget} from '../../core/src/spend.js';
import {parseAnswer} from '../../core/src/work.js';
import {hostTurn,useProgram,type TurnReceipt,type HostStrategy} from './hostBridge.js';
import {withHostRuntime} from './hostRuntime.js';
import {readHostBrief} from './hostBrief.js';
import {desktopEntry} from './desktopEntry.js';

type Options={
  cwd:string; target:string; input?:string; brief?:string; config?:string; runtime?:string; model?:string; goal:Goal;
  live:boolean; cross:boolean; compact?:boolean; strategy:HostStrategy;budget?:{amount:number;maxCalls:number;maxOutput:number;path:string};
};
function read(path:string){
  try {
    const meta=lstatSync(path);
    if(!meta.isFile()||meta.nlink!==1||meta.size>262144)throw Error();
    const raw=new TextDecoder('utf8',{fatal:true}).decode(readFileSync(path));
    JSON.parse(raw);
    return parseAnswer(raw);
  }catch{throw Error('Expected a bounded UTF-8 JSON file without links or duplicate keys');}
}
// Preview never reads provider key values. Do not echo opaque high-entropy IDs.
const display=(id:string)=>/(?:^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$|[a-z0-9]{32,})/i.test(id)?'[alias]':id;
const deployment=({id,family}:Model)=>({id:display(id),family});

export async function hostRun(options:Options) {
  const {target,goal,model,live,runtime,budget,strategy}=options;
  if(target!=='workbuddy'&&target!=='opencode')throw Error('Select workbuddy or opencode');
  if(options.compact&&target!=='workbuddy')throw Error('Compact host mode requires WorkBuddy');
  if(Boolean(options.input)===Boolean(options.brief))throw Error('Select exactly one --input or --brief');
  const item=options.brief?readHostBrief(options.brief):read(options.input!);
  checkAdaptive(item);
  const program=useProgram(item,strategy);
  const compactHost=!!options.compact||(target==='workbuddy'&&goal==='efficiency'&&strategy==='auto'&&program);
  const inputType=options.brief?'brief':'contract';
  const source=options.config?validateConfig(read(options.config)):loadConfig(options.cwd);
  if(live&&!options.config)throw Error('Live host runs need explicit --runtime, --config and hard limits');
  if(live&&source.dataLevel!=='public')throw Error('Host CLI tasks require public material. For private tasks use a trusted local workflow.');
  const info=doctor(source);
  const cfg=live||info.tier?liveConfig(source):source;
  // Preview only detects names. Exclude blank remote credentials before buying an author turn.
  if(live){
    cfg.models=cfg.models.filter(m=>m.local||(m.apiKeyEnv&&process.env[m.apiKeyEnv]?.trim()));
    if(!cfg.models.length)throw Error('No usable models');
  }
  const plan=hostPlan(cfg,item,goal,model);
  if(options.cross && (!plan.reviewRequired || plan.reviewMode!=='cross_family')) {
    throw Error('Cross-family host review requires independent families and a review step');
  }
  const {tier,families,author,reviewer,judge,reviewMode,reviewRequired}=plan;
  const participants=[author,...(reviewRequired?[reviewer,...(judge?[judge]:[])]:[])];
  if(!live){
    const blockers:string[]=[];
    if(!info.tier)blockers.push('No available deployments');
    if(cfg.dataLevel!=='public')blockers.push('Public material required');
    for(const m of new Set(participants)){
      try{if(requirePrice(m).currency==='CNY')continue;}catch{ /* report every missing price */ }
      blockers.push('Trusted CNY price card required for '+display(m.id));
    }
    const attempts=program&&strategy==='auto'?2:1;
    const perRole=attempts*(item.domain==='ledger'?2:1);
    // Worst case at the default cap. One reservation includes prompt overhead
    // and a completion margin. This is not a prediction of the provider bill.
    const ceilingCNY=blockers.some(b=>b.startsWith('Trusted CNY'))?null:participants.reduce((sum,m)=>{
      const p=m.pricing!;
      return sum+perRole*Math.ceil(32768*Math.max(p.hit,p.miss)+4160*p.output);
    },0)/1e6;
    const sessions=participants.length*(program&&strategy==='auto'?2:1);
    const hasReasoning=participants.some(m=>/^(?:qwen4|glm-5\.4|kimi-k3)/i.test(m.id.split('/').pop()??m.id));
    const recommendedMaxOutput=hasReasoning?8192:4096;
    const recommendations:string[]=[];
    if(item.level==='routine'&&goal==='quality'&&reviewRequired&&!options.cross&&item.domain!=='writing'&&!item.textRules){
      recommendations.push('Routine closed task: consider --goal efficiency to avoid redundant review disputes and cost');
    }
    if(reviewRequired&&!judge&&item.domain!=='writing'&&!item.textRules&&tier<3){
      recommendations.push('Add a third independent family so closed-task disagreements can be adjudicated without manual escalation');
    }
    if(hasReasoning){
      recommendations.push('Reasoning model detected: consider --max-output 8192 if length truncation occurs at 4096');
    }
    return {mode:'offline',target,source:inputType,calls:0,strategy,compactHost,program,blockers,configuredTier:info.configuredTier,availableTier:info.tier,
      planBasis:info.tier?'detected':'configured_only',
      costEnvelope:{currency:'CNY',maxOutput:4096,recommendedMaxOutput,ceilingCNY},
      recommendations,
      plan:{tier,families,author:deployment(author),reviewRequired,reviewMode:reviewRequired?reviewMode:null,
        reviewer:reviewRequired?deployment(reviewer):null,judgeOnDisagreement:reviewRequired&&judge?deployment(judge):null,
        replaceOnProgramLimit:reviewRequired&&judge&&program&&strategy==='auto'?
          {family:judge.family,roles:model?['reviewer']:['author','reviewer']}:null,
        humanReview:item.domain==='writing'||!!item.textRules,minRequests:reviewRequired?2:1,
        maxSessions:sessions,maxRequests:sessions*(item.domain==='ledger'?2:1)}};
  }
  if(!runtime||!budget)throw Error('Live host runs need explicit --runtime, --config and hard limits');
  const privateValues=keys(source).filter(value=>value.trim());
  if(JSON.stringify(source)!==JSON.stringify(clean(source,privateValues)))throw Error('Sensitive deployment metadata');
  const input=JSON.stringify(item);
  if(input!==redact(input,privateValues)||input!==JSON.stringify(clean(item,privateValues)))throw Error('Sensitive task');
  if(budget.maxCalls<(reviewRequired?2:1))throw Error('Not enough calls for required host sessions');
  for(const m of participants){
    if(requirePrice(m).currency!=='CNY')throw Error('Expected CNY pricing for every participant');
  }
  // The real prompt only adds bytes. A single settled request releases unused
  // funds, so compare the largest mandatory reservation, not the sum of caps.
  const mandatory=reviewRequired?[author,reviewer]:[author];
  const minimum=Math.max(...mandatory.map(m=>envelope(m,{
    model:m.id,messages:[],...limitedParameters(m,{stream:false},budget.maxOutput)
  }).reserved));
  if(minimum>Math.floor(budget.amount*1e6))throw Error('Budget too small for mandatory host sessions');
  // Keep a shared ledger stable when the same deployments exchange roles on a different task.
  const allowed=source.models.filter(m=>m.pricing?.currency==='CNY').map(m=>{
    const p=m.pricing!;
    return {id:m.id,baseUrl:m.baseUrl,apiKeyEnv:m.apiKeyEnv,input:Math.max(p.hit,p.miss),output:p.output};
  });
  const trace:TurnReceipt[]=[];
  const entry=runtime==='auto'?desktopEntry(target):runtime;
  let before={calls:0,heldOrCharged:0,unsettled:0};
  const {result,budget:usage}=await withHostRuntime(target,entry,run=>
    withBudget({...budget,path:resolve(budget.path),phase:'host-run',currency:'CNY',allowed},async()=>{
      before=budgetScope()!.summary();
      try{
        if(budget.maxCalls-before.calls<mandatory.length||
          Math.floor(budget.amount*1e6)-Math.round(before.heldOrCharged*1e6)<minimum)throw Error('Cumulative budget exhausted');
        const result=await runHostTeam(cfg,item,goal,async(m,role)=>{
          const answer=await hostTurn(run,target,cfg,item,m,role,trace,strategy,reviewRequired&&role==='author'?1:0,compactHost);
          if(options.cross&&trace.at(-1)?.familyEvidence!=='matched'){
            throw Error('Returned model family unverified');
          }
          return answer;
        },model);
        if(result.reviewMode==='cross_family'&&trace.some(t=>!t.programRejected&&t.familyEvidence!=='matched')){
          return {...result,status:'needs_review',plannedReviewMode:result.reviewMode,reviewMode:null,
            needsHumanReview:true,reason:'Returned model family unverified'};
        }
        return {status:result.needsHumanReview?'needs_review':'completed',...result};
      }catch(error){
        // Failed runs retain every reservation and receipt. Never return a partial answer as reviewed.
        const reason=error instanceof Error ? error.message : '';
        const safe=/^(?:Cumulative budget exhausted|Host input exceeds request limit|Provider returned a different model family|Missing host completion|Incomplete provider response|Host answer failed the public contract|Provider request failed \(HTTP \d+\)|Host did not load the calculator|Missing host instructions|Private host context|Host changed the bound task|Unexpected host request|Unexpected host context change|Further tool calls forbidden|Tool result mismatch|Host or provider protocol rejected)$/;
        return {status:'blocked',reason:safe.test(reason)||reason==='Returned model family unverified'||reason==='Usage outside the verified envelope'
            ?reason:'Host session could not be verified',
          tier,reviewMode:null,answer:null,needsHumanReview:true};
      }
    }));
  const spend={heldOrCharged:Number((usage.heldOrCharged-before.heldOrCharged).toFixed(6)),
    calls:usage.calls-before.calls,unsettled:usage.unsettled-before.unsettled,
    remainingCalls:budget.maxCalls-usage.calls,remainingCNY:Math.max(0,Number((usage.limit-usage.heldOrCharged).toFixed(6)))};
  return {mode:'live',target,source:inputType,strategy,compactHost,trace,calls:spend.calls,spend,budget:usage,...result};
}
