import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
import { checkTask, fits,object } from '../dist/packages/core/src/work.js';
import { digest,redact } from '../dist/packages/core/src/security.js';
import { transform } from '../dist/packages/core/src/transform.js';
import { assist } from '../dist/packages/core/src/assist.js';
import { operations } from './frontier-ops.mjs';
import { programming } from './frontier-code.mjs';
import { office,examples } from './frontier-desk.mjs';

// The scorer lives outside the library. Only a public job crosses the inference boundary.
export function suite(){
  const items=[...operations(),...programming(),...office()];
  assert.equal(new Set(items.map(i=>i.id)).size,36);
  for(const track of ['ops','code','desk']) for(const stage of [1,2,3,4]) {
    const group=items.filter(i=>i.stage===stage&&i.track===track);
    assert.deepEqual(group.map(i=>i.split).sort(),['dev','dev','hold']);
  }
  for(const it of items) {
    assert.equal(it.id,it.task.id);
    const {examples:cases,...task}=it.task;
    checkTask(task);
    assert.ok(!Object.hasOwn(task,'hidden'));
    if(it.track==='code'){
      assert.ok(cases.length>=2&&it.hidden.length>=4);
      const all=[...cases,...it.hidden];
      for(const c of all) {
        assert.deepEqual(Object.keys(c).sort(),['output','rows']);
        assert.ok(fits(task,c.output));
        assert.ok(Array.isArray(c.rows));
      }
      assert.equal(new Set(all.map(c=>digest(c.rows))).size,all.length);
    } else {
      const key=it.rubric?{...it.expected,text:examples()[it.id]}:it.expected;
      assert.ok(fits(task,key),it.id);
      if(it.rubric)assert.ok(style(key.text,it.rubric).every(Boolean),it.id);
    }
    const encoded=JSON.stringify(it.task);
    assert.ok(redact(encoded)===encoded && Buffer.byteLength(encoded)<21000);
  }
  return items.sort((a,b)=>a.stage-b.stage||a.id.localeCompare(b.id,'en'));
}
export function job(item,model,arm) {
  const task=structuredClone(item.task);
  if(arm!=='classic' && item.rubric) task.textRules=structuredClone(item.rubric);
  return {id:item.id,model,arm,task};
}
// A paired ablation for Qwen. Keep the prompts, sandbox and review gates identical.
export function noThinking(session) {
  const ask=session.ask.bind(session);
  session.ask=(model,system,input,decode,parameters={},...rest)=>{
    const {thinking_budget,...kept}=parameters;
    return ask(model,system,input,decode,kept,...rest);
  };
  return session;
}
function style(text,rules){
  if(typeof text!=='string') return Array(2+rules.include.length+rules.exclude.length+Number(!!rules.starts)+Number(!!rules.ends)).fill(false);
  const s=text;
  return [Array.from(s).length>=rules.min, Array.from(s).length<=rules.max,
    ...rules.include.map(v=>s.includes(v)),...rules.exclude.map(v=>!s.includes(v)),
    ...rules.starts?[s.startsWith(rules.starts)]:[],...rules.ends?[s.endsWith(rules.ends)]:[]];
}
export function jsSource(raw){
  return raw.trim().replace(/^```(?:js|javascript)?\s+([\s\S]*?)\s*```$/i,'$1');
}
export const codeSystem='你是 JavaScript 工程师。只写函数体，不写函数声明、解释或围栏。唯一参数 rows 是只读记录数组，返回满足 fields 的普通对象。须适用全部合法输入。禁止外部访问，不能使用 Date、模块、异步、动态执行，排序请先复制。';
export async function classic(session,task) {
  if(!task.examples) return assist(session,task,'quality','execute');
  const program=await session.ask(session.config.models[0],codeSystem,JSON.stringify(task),jsSource);
  return {program,resolution:'one_generation'};
}
export async function judge(item,result) {
  if(item.track==='code'){
    const tests=[...item.task.examples,...item.hidden];
    const checks=[];
    for(const test of tests) {
      try {
        const value=await transform(test.rows,result?.program);
        checks.push(isDeepStrictEqual(value,test.output));
      }catch { checks.push(false); }
    }
    return {kind:'cases',pass:checks.every(Boolean),checks,visible:item.task.examples.length};
  }
  const answer=result?.answer;
  const shape=fits(item.task,answer);
  const checks=Object.entries(item.expected).map(([k,v])=>object(answer)&&isDeepStrictEqual(answer[k],v));
  if(item.rubric) checks.push(...style(answer?.text,item.rubric));
  return {kind:'fields',pass:shape&&checks.every(Boolean),shape,checks};
}
