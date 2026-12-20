// Read-only by default. Only the two budgeted live paths contact a configured endpoint.
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { mkdirSync,writeFileSync } from 'node:fs';
import { Session,assist,withBudget,loadConfig,liveConfig,Failure,prepare,sha } from '../dist/packages/core/src/index.js';
import { parseAnswer } from '../dist/packages/core/src/work.js';
import { sample,system,captureRecord } from './daily-study.mjs';
import { grade } from '../dist/packages/gapbench/src/daily.js';

const options=Object.fromEntries(['set','arm','model','out','max-budget','max-calls','budget-file','mode'].map(
  name=>[name,{type:'string'}]));
const {values:v}=parseArgs({options});
const set=v.set??'main',arm=v.arm??'packet',mode=v.mode??'preview';
if (!['main','held'].includes(set)||!['packet','single','execute','balanced'].includes(arm)||
    !['live','preview'].includes(mode)) throw Error('Invalid study options');
const plan={...sample(set,arm==='packet'?'codex':'flash-single'),native:false};
const {batches,index}=plan;
const cfg=loadConfig(process.cwd());
const selected={models:cfg.models.filter(m=>m.id===v.model),dataLevel:cfg.dataLevel};
if (v.model!==undefined && selected.models.length!==1) throw Error('Expected one configured model');
if(mode==='preview'){
  if(Object.keys(v).some(k=>!['out','mode','set','arm','model'].includes(k))) throw Error('Preview does not accept budget flags');
  const packet=batches.map(({batch,tasks,prompt})=>{
    if (arm==='packet'||arm==='single') return {batch,system,prompt};
    const first=prepare(tasks[0],v.model?selected:undefined,'quality',arm);
    return {batch,strategy:first.strategy,modelPrefixSelected:!!v.model,system:first.system,prompt:JSON.stringify(first.input)};
  });
  if(v.out) writeFileSync(v.out,JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
  console.log({mode,set,arm,items:index.size,batches:batches.length,exported:!!v.out});
} else {
  if(!v.model || !v.out || !v['max-calls'] || !v['max-budget']) throw Error('Live requires --model, --out, --max-budget and --max-calls');
  const config=liveConfig(selected);
  const {models}=config;
  const dir=resolve(v.out);
  mkdirSync(dir,{recursive:false});
  const {budget,result}=await withBudget({path:resolve(v['budget-file']??'.cn-frontier/daily-spend.json'),
    amount:Number(v['max-budget']),currency:'CNY',maxCalls:Number(v['max-calls']),phase:'daily',maxOutput:8192},
  async()=>{
    let passed=0,correct=0,count=0;
    for(const {tasks,batch,prompt} of batches){
      const session=new Session(config,{timeoutMs:240000,retries:0});
      const started=new Date().toISOString(),begin=Date.now();
      let answers={},error=null,detail=null;
      try {
        if (arm==='packet'||arm==='single') {
          const parsed=await session.ask(models[0],system,prompt,parseAnswer);
          if(Object.keys(parsed).every(k=>tasks.some(t=>t.id===k))) answers=parsed;
        } else {
          const {answer,...metadata}=await assist(session,tasks[0],'quality',arm);
          detail=metadata;
          answers={[tasks[0].id]:answer};
        }
      } catch(e) {
        if(!(e instanceof Failure)) throw e;
        error=e.kind;
      }
      for(const t of tasks){
        const item=index.get(t.id),output=answers[t.id];
        const r=grade(item,output);
        if(r.pass) passed++;
        correct+=r.fields-r.wrong.length;
        count+=r.fields;
      }
      const record=captureRecord(plan,{started,batch,hash:sha(prompt),ms:Date.now()-begin,answer:answers,
        detail,entries:session.entries,error},batch-1);
      writeFileSync(resolve(dir,String(batch)+'.json'),JSON.stringify({set,arm,...record})+'\n',
        {flag:'wx',mode:0o600});
      if(error && !['schema_error','tool_error'].includes(error)) throw Error('Study stopped on '+error);
    }
    return {passed,total:index.size,correct,count};
  });
  console.log({mode,set,arm,...result,budget});
}
