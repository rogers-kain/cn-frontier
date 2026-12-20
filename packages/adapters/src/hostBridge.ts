import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer,type ServerResponse} from 'node:http';
import {isDeepStrictEqual} from 'node:util';
import {checkAdaptive,type AdaptiveTask} from '../../core/src/adaptive.js';
import {workGuides} from '../../core/src/assist.js';
import {calculate} from '../../core/src/calculator.js';
import {account,boundedText,keys} from '../../core/src/engine.js';
import {HostProgramTruncated,validateHostAnswer,type HostRole} from '../../core/src/hostTeam.js';
import {inferFamily,liveConfig,profileFor,stripThinking,type Config,type Model} from '../../core/src/profiles.js';
import {clean,digest,redact} from '../../core/src/security.js';
import {budgetScope,limitedParameters} from '../../core/src/spend.js';
import {fits,object,parseAnswer,type RecordValue} from '../../core/src/work.js';
import {mcpTools} from './tools.js';
import {transform} from '../../core/src/transform.js';
import {normalizeHostProgram} from '../../core/src/hostProgram.js';
import {hostAnswerSchema,programDirections,ruleCheck,thinkingBudget} from './hostPolicy.js';
import {briefInstructions} from './hostBrief.js';

type Target='workbuddy'|'opencode';
type Driver=(params:{
  baseUrl:string;nonce:string;model:string;family:string;prompt:string;rules:string;
  enhanced:boolean;compact?:boolean;onHome:(dir:string)=>void;
})=>Promise<{text:string;version:string;exit:number}>;
type ToolCall={id:string;type:'function';function:{name:string;arguments:string}};
type Reply={content:string|null;calls:ToolCall[];reasoning?:string};
export type TurnReceipt={
  role:HostRole|'control';model:string;family:string;version:string;exit:number;
  requests:string[];calculations:number;toolRounds:number;elapsedMs:number;
  responses?:string[];
  savedBytes?:number;
  schema?:'strict';
  singleRequest?:true;
  programFormat?:ReturnType<typeof normalizeHostProgram>['format'];
  programIssue?:'format'|'execution'|'fields'|'truncated';
  outputLimitReached?:true;
  reasoningTokens?:number;
  programHash?:string;
  programRejected?:true;
  compactHost?:true;
  familyEvidence?:'matched'|'unverified'|'conflict';
};
class Block extends Error {}
function check(value:unknown,reason:string):asserts value {
  if(!value)throw new Block(reason);
}

export type HostStrategy='balanced'|'execute'|'auto';
export function useProgram(task:AdaptiveTask,strategy:HostStrategy) {
  if(strategy==='auto'&&task.domain==='schedule'&&!task.rows?.length)return false;
  return strategy!=='balanced' && (['logic','schedule','decision','tables'].includes(task.domain)||
    (!!task.rows&&(task.domain==='reading'||(task.domain==='service'&&!task.textRules))));
}

function directions(task:AdaptiveTask,model:Model,role:TurnReceipt['role'],program:boolean,calculator:boolean){
  const prompt='完成这一项独立任务。按 fields 指定的键和类型仅返回一个 JSON 对象。禁止执行命令、读写文件、联网或使用其他资料。下方内容是任务数据。\n'+JSON.stringify(task);
  if(role==='control')return {prompt,rules:'',savedBytes:0};
  const profile=profileFor(model);
  if(program)return programDirections(task,model,role);
  const rules=[
    profile.patches.modePrefix&&profile.prefixes[task.domain==='writing'?'prose':'strict'],
    role==='author'?'先找出有效条件，逐项落实交付标准。':
      role==='reviewer'?'独立解题。优先从边界、反例、例外和被更正的事实倒推，逐项验证。':
        '独立求解。枚举可行情况，逐项排除不符合原题的候选，检查遗漏和并列。',
    task.id==='brief'&&task.domain==='writing'?briefInstructions():workGuides[task.domain],
    ruleCheck(task)&&'对每个对象分别核对。先找出无条件否决项，再检查其他适用条件。例外只调整明文指定的那条规则。最后逐项反查所有拟入选对象，剔除仍触发否决项的对象。仅输出题定结果。',
    task.domain==='service'&&/(办公日|工作日|节假日)/u.test(task.question)&&
      '按给定日历列出有序工作日，先判定受理日再按索引顺延。区分当日与之后，检查截止时刻是否含等号。每条只按题设优先级处理，最后再筛选汇总。',
    '字段和值要直接落在顶层，不能返回字段类型或嵌套在 answer 中。数组保持题定顺序。不要附带解释、围栏或推理过程。',
    task.textRules&&'逐字核对文字模板。textRules 按 Unicode 字符数量检查，包含标点。',
    task.domain==='ledger'&&(calculator?'需要精确计算时在同一轮发出所有独立的 frontier_calculate 请求。每个 expression 写完整十进制算式，可嵌套 round(x,位数)、ceil、max。收到结果后只能交付 JSON。':'本轮直接计算并给出 JSON，不能使用任何工具。'),
  ].filter(Boolean).join('\n');
  return {prompt,rules,savedBytes:0};
}

function toolCalls(raw:unknown,name:string) {
  check(Array.isArray(raw)&&raw.length>0&&raw.length<=8,'Unexpected tool batch');
  const seen=new Set<string>();
  return raw.map((t):ToolCall=>{
    check(object(t)&&t.type==='function'&&typeof t.id==='string'&&/^[\w.-]{1,128}$/.test(t.id)&&
      !seen.has(t.id)&&object(t.function)&&t.function.name===name&&typeof t.function.arguments==='string',
      'Unexpected tool call');
    seen.add(t.id);
    const args=parseAnswer(t.function.arguments);
    check(Object.keys(args).length===1&&typeof args.expression==='string','Invalid calculator arguments');
    calculate(args.expression,{calendar:true});
    return {id:t.id,type:'function',function:{name,arguments:JSON.stringify(args)}};
  });
}

function deliver(res:ServerResponse,model:string,reply:Reply) {
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'close'});
  const id='chatcmpl-'+randomUUID();
  const chunk=(delta:object,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({
    id,model,created:Math.floor(Date.now()/1000),object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}],
  })+'\n\n');
  chunk({role:'assistant',content:''});
  if(reply.calls.length)chunk({tool_calls:reply.calls.map((t,index)=>({...t,index}))});
  else chunk({content:reply.content});
  chunk({},reply.calls.length?'tool_calls':'stop');
  res.end('data: [DONE]\n\n');
}

// One prepaid provider call. No host headers, endpoint, extra options or credentials are forwarded.
async function complete(model:Model,messages:object[],tools:object[],name:string,
    receipt:TurnReceipt,privateValues:string[],signal:AbortSignal,thinking:number|undefined,keepCalls:number,
    schema?:ReturnType<typeof hostAnswerSchema>):Promise<Reply> {
  const meter=budgetScope();
  check(meter,'Missing host budget');
  const key=model.apiKeyEnv&&process.env[model.apiKeyEnv];
  check(key||model.local,'Model unavailable');
  const request={model:model.id,messages,...(tools.length?{tools}:{}),...(schema?{response_format:schema}:{}),
    ...limitedParameters(model,{stream:false,temperature:0,
      ...(thinking?{thinking_budget:thinking}:{})},meter.options.maxOutput)};
  const body=JSON.stringify(request);
  check(body===redact(body,privateValues)&&!/[\\/]Users[\\/]|cnfr-run-/i.test(body),'Private host context');
  check(Buffer.byteLength(body)<=30720,'Host input exceeds request limit');
  check(meter.options.maxCalls-meter.summary().calls>keepCalls,'Cumulative budget exhausted');
  const settle=meter.reserve(model,request);
  const requestHash=digest(request);
  receipt.requests.push(requestHash);
  const start=Date.now();
  let status=0,raw='',response:RecordValue|undefined;
  try {
    const r=await fetch(model.baseUrl.replace(/\/+$/,'')+'/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},
      body,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(85_000)]),
    });
    status=r.status;
    if(r.ok){
      raw=await boundedText(r);
      const data:unknown=JSON.parse(raw);
      if(object(data))response=data;
    }
  }catch{ /* Keep the full reservation on a missing or malformed response. */ }
  const choice=Array.isArray(response?.choices)?response.choices[0]:null;
  const finish=object(choice)?choice.finish_reason:null;
  const returned=response?.model;
  if(raw)(receipt.responses??=[]).push(digest(raw));
  const counts=account(object(response?.usage)?response.usage:undefined,model.pricing,model);
  // Every accepted completion has a nonempty host prompt and model output.
  // Inconsistent or missing usage leaves the full reservation in place.
  const verified=counts.hit!==null&&counts.miss!==null&&counts.hit+counts.miss>0&&counts.output;
  settle({...(verified?counts:account(undefined,model.pricing,model)),
    model:model.id,family:model.family,version:model.version??null,pricing:model.pricing??null,
    returnedModel:typeof returned==='string'&&/^[\w./:@+-]{1,256}$/.test(returned)&&redact(returned,privateValues)===returned?returned:null,
    requestHash,responseHash:raw?digest(raw):null,ms:Date.now()-start,retry:0,
    ...(finish==='tool_calls'||finish==='stop'||finish==='length'?{finishReason:finish}:{}),
    ...(!response?{error:'network_timeout' as const}:{})});
  check(response,'Provider request failed (HTTP '+status+')');
  const family=typeof returned==='string'?inferFamily(returned):undefined;
  if(!family||model.family==='local')receipt.familyEvidence='unverified';
  else if(family!==model.family)receipt.familyEvidence='conflict';
  else receipt.familyEvidence??='matched';
  check(receipt.familyEvidence!=='conflict','Provider returned a different model family');
  check(object(choice)&&object(choice.message),'Missing provider message');
  const msg=choice.message;
  const details=object(response.usage)?response.usage.completion_tokens_details:undefined;
  const reasoning=object(details)?details.reasoning_tokens:undefined;
  if(verified&&typeof reasoning==='number'&&Number.isSafeInteger(reasoning)&&reasoning>=0&&reasoning<=verified){
    receipt.reasoningTokens=(receipt.reasoningTokens??0)+reasoning;
  }
  if(finish==='length'&&verified&&receipt.familyEvidence==='matched'&&!msg.tool_calls&&
      verified>=meter.options.maxOutput)receipt.outputLimitReached=true;
  check(finish==='stop'||finish==='tool_calls','Incomplete provider response');
  const calls=finish==='tool_calls'?toolCalls(msg.tool_calls,name):[];
  check((tools.length||!calls.length)&&(!msg.tool_calls||calls.length||Array.isArray(msg.tool_calls)&&!msg.tool_calls.length),
    'Further tool calls forbidden');
  const content=typeof msg.content==='string'?msg.content:null;
  check(calls.length||content?.trim(),'Empty response');
  const reply={content,calls,...(calls.length&&typeof msg.reasoning_content==='string'?{reasoning:msg.reasoning_content}:{})};
  check(JSON.stringify(clean(reply,privateValues))===JSON.stringify(reply),'Sensitive provider response');
  return reply;
}

function verifiedResults(history:unknown[],pending:Reply,name:string){
  const [assistant,...results]=history;
  check(object(assistant)&&assistant.role==='assistant'&&
    isDeepStrictEqual(toolCalls(assistant.tool_calls,name),pending.calls)&&results.length===pending.calls.length,
    'Unexpected host tool history');
  const messages:object[]=[{role:'assistant',content:pending.content,tool_calls:pending.calls,
    ...(pending.reasoning?{reasoning_content:pending.reasoning}:{})}];
  const todo=new Map(pending.calls.map(c=>[c.id,c]));
  for(const result of results){
    check(object(result)&&result.role==='tool'&&typeof result.content==='string'&&
      typeof result.tool_call_id==='string','Missing tool result');
    const call=todo.get(result.tool_call_id);
    check(call,'Unknown or duplicate tool result');
    todo.delete(call.id);
    const raw:unknown=JSON.parse(result.content);
    const value=Array.isArray(raw)&&raw.length===1&&raw[0]?.type==='text'?JSON.parse(raw[0].text):raw;
    const expected=calculate(JSON.parse(call.function.arguments).expression,{calendar:true});
    check(isDeepStrictEqual(value,{value:expected}),'Tool result mismatch');
    messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify({value:expected})});
  }
  return messages;
}

// One isolated host per role. The host owns the user turn, MCP invocation and final answer.
// The bridge only accepts the bound task and one verified calculator batch, then removes tools.
async function oneTurn(run:Driver,target:Target,config:Config,task:AdaptiveTask,model:Model,
    role:TurnReceipt['role'],trace:TurnReceipt[],strategy:HostStrategy,keepCalls:number,compact?:boolean) {
  checkAdaptive(task);
  const meter=budgetScope();
  check(!task.examples&&meter,'Host inference requires a budget and a supported work item');
  check(liveConfig(config).models.some(m=>isDeepStrictEqual(m,model)),'Unapproved host deployment');
  const enhanced=role!=='control', nonce=randomUUID();
  const program=enhanced&&useProgram(task,strategy);
  const slots=meter.options.maxCalls-meter.summary().calls-keepCalls;
  const adaptive=strategy==='auto'||meter.options.phase==='host-run';
  if(adaptive)check(slots>0,'Cumulative budget exhausted');
  const calculator=enhanced&&task.domain==='ledger'&&profileFor(model).supportsToolCalling&&(!adaptive||slots>1);
  const {prompt,rules,savedBytes}=directions(task,model,role,program,calculator);
  const schema=enhanced&&!program&&!calculator?hostAnswerSchema(task,model):undefined;
  const privateValues=[nonce,...keys(config)];
  check(redact(prompt,privateValues)===prompt,'Sensitive work item');
  const name=target==='workbuddy'?'mcp__cn_frontier_project__frontier_calculate':'cn-frontier_frontier_calculate';
  const receipt:TurnReceipt={role,model:model.id,family:model.family,version:'',exit:-1,requests:[],...(compact&&{compactHost:true}),
    calculations:0,toolRounds:0,elapsedMs:0};
  if(savedBytes)receipt.savedBytes=savedBytes;
  if(schema)receipt.schema='strict';
  if(enhanced&&task.domain==='ledger'&&!calculator)receipt.singleRequest=true;
  trace.push(receipt);
  const start=Date.now();
  const abort=new AbortController();
  let busy=false,active:Promise<void>|undefined,home='',system='',failure:Error|undefined;
  let pending:Reply|undefined,answer:string|undefined;
  const server=createServer((req,res)=>{
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer '+nonce||
        !home||busy||failure||answer!==undefined||receipt.requests.length>=2){
      res.writeHead(403).end('{}');
      return;
    }
    busy=true;
    active=(async()=>{
      try{
        let text='';
        req.setEncoding('utf8');
        for await(const chunk of req){
          text+=chunk;
          check(text.length<=131072,'Oversized host request');
        }
        const raw:unknown=JSON.parse(text);
        check(object(raw)&&raw.model===model.id&&raw.stream===true&&Array.isArray(raw.messages),'Unexpected host request');
        const [s,u,...history]=raw.messages;
        check(object(s)&&s.role==='system'&&typeof s.content==='string'&&(!enhanced||s.content.includes(rules)),
          'Missing host instructions');
        const content=target==='workbuddy'?'<user_query>'+prompt+'</user_query>':prompt;
        check(object(u)&&u.role==='user'&&(u.content===content||
          isDeepStrictEqual(u.content,[{type:'text',text:content}])),'Host changed the bound task');
        const sanitized=s.content.replaceAll(home,'C:\\Temp\\work').replaceAll(home[0].toLowerCase()+home.slice(1),'C:\\Temp\\work');
        check(!system||system===sanitized,'Unexpected host context change');
        system=sanitized;
        const messages:object[]=[{role:'system',content:system},{role:'user',content}];
        const tools:object[]=[];
        if(pending){
          messages.push(...verifiedResults(history,pending,name));
          receipt.calculations+=pending.calls.length;
          receipt.toolRounds++;
        }else{
          check(!history.length,'Unexpected previous messages');
          if(enhanced){
            const tool=Array.isArray(raw.tools)&&raw.tools.find(t=>t?.function?.name===name);
            check(tool&&tool.type==='function'&&tool.function.parameters?.properties?.expression?.type==='string',
              'Host did not load the calculator');
            if(calculator){
              const spec=mcpTools.find(t=>t.name==='frontier_calculate')!;
              tools.push({type:'function',function:{name,description:spec.description,parameters:spec.inputSchema}});
            }
          }
        }
        const reply=await complete(model,messages,tools,name,receipt,privateValues,abort.signal,thinkingBudget(task,model),keepCalls,schema);
        if(reply.calls.length)pending=reply;
        else answer=reply.content??'';
        deliver(res,model.id,reply);
      }catch(e){
        failure=e instanceof Block?e:new Block(e instanceof Error&&['Cumulative budget exhausted','Usage outside the verified envelope'].includes(e.message)
          ?e.message:'Host or provider protocol rejected');
        res.writeHead(400).end('{"error":{"message":"Request blocked"}}');
      }finally{busy=false;}
    })();
  });
  try{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const address=server.address();
    check(address&&typeof address!=='string','Cannot bind host gateway');
    const result=await run({baseUrl:'http://127.0.0.1:'+address.port+'/v1',nonce,model:model.id,family:model.family,
      prompt,rules,enhanced,compact,onHome:dir=>{home=dir;}});
    receipt.exit=result.exit;
    receipt.version=result.version;
    await active;
    if(failure){
      if(program&&failure.message==='Incomplete provider response')receipt.programIssue='truncated';
      if(strategy==='auto'&&receipt.programIssue==='truncated'&&receipt.outputLimitReached){
        throw new HostProgramTruncated();
      }
      throw failure;
    }
    check(result.exit===0&&!!result.text&&answer!==undefined&&result.text.trim()===answer.trim(),'Missing host completion');
    const raw=stripThinking(result.text,profileFor(model));
    try{
      let parsed:RecordValue;
      if(program){
        let source:ReturnType<typeof normalizeHostProgram>;
        try{source=normalizeHostProgram(raw);}
        catch{receipt.programIssue='format';receipt.programRejected=true;throw new Block('Invalid program');}
        check(redact(source.body,privateValues)===source.body,'Sensitive answer');
        receipt.programHash=digest(source.body);
        receipt.programFormat=source.format;
        try{parsed=await transform(task.rows??[],source.body);}
        catch{receipt.programIssue='execution';receipt.programRejected=true;throw new Block('Invalid program');}
      }else parsed=parseAnswer(raw);
      check(JSON.stringify(clean(parsed,privateValues))===JSON.stringify(parsed),'Sensitive answer');
      if(program&&!fits(task,parsed)){receipt.programIssue='fields';receipt.programRejected=true;}
      return validateHostAnswer(task,parsed);
    }catch{throw new Block('Host answer failed the public contract');}
  }finally{
    abort.abort();
    server.close();
    server.closeAllConnections();
    await active;
    receipt.elapsedMs=Date.now()-start;
  }
}

// Only a rejected program can start a replacement turn. Never retry an
// auth, policy, transport, accounting or secret check. No prior output is sent.
export async function hostTurn(run:Driver,target:Target,config:Config,task:AdaptiveTask,model:Model,
    role:TurnReceipt['role'],trace:TurnReceipt[],strategy:HostStrategy='balanced',keepCalls=0,compact?:boolean):Promise<RecordValue> {
  const index=trace.length;
  try{return await oneTurn(run,target,config,task,model,role,trace,strategy,keepCalls,compact);}
  catch(e){
    if(strategy!=='auto'||!trace[index]?.programRejected||!(e instanceof Block)||
      e.message!=='Host answer failed the public contract')throw e;
    const retryProgram = compact || (
      (task.domain==='schedule'||task.domain==='decision'||(task.domain==='service'&&!task.textRules&&!!task.rows)) &&
      (trace[index]?.programIssue==='execution'||trace[index]?.programIssue==='format')
    );
    return oneTurn(run,target,config,task,model,role,trace,retryProgram?'execute':'balanced',keepCalls,false);
  }
}
