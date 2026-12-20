// Run after pnpm build. No model client, credentials, budget, or API requests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { suite, job, judge, codeSystem } from './frontier-study.mjs';
import { advanced } from './frontier-advanced.mjs';
import { stress } from './frontier-stress.mjs';
import { confirmOffice } from './frontier-confirm-office.mjs';
import { confirmCode } from './frontier-confirm-code.mjs';
import { examples } from './frontier-desk.mjs';
import { checkAdaptive, prepareAdaptive } from '../dist/packages/core/src/adaptive.js';
import { prepare } from '../dist/packages/core/src/assist.js';
import { checkTask, fits, material } from '../dist/packages/core/src/work.js';
import { clean, digest, redact } from '../dist/packages/core/src/security.js';
import { transform } from '../dist/packages/core/src/transform.js';

const groups=[
  [suite,36,'0fd57a40bc7bc0bb50972d4ee62ceb9ced369c35277384b44033f033b164468b'],
  [advanced,6,'3558b09bef8c2dd2e9cf513545ec020b65678d01c0d3ba15d16490c24bdc0661'],
  [stress,6,'547a220913785ff8f0c193b19264a25ed3634a9e5447fc398859b9c1cde1a8c4']
];
const items=groups.flatMap(([generate,count,hash])=>{
  const fixtures=generate();
  assert.equal(fixtures.length,count);
  assert.equal(digest(fixtures),hash,generate.name+' fixture lock changed');
  assert.equal(digest(generate()),hash,generate.name+' must be reproducible');
  return fixtures;
});
assert.equal(new Set(items.map(i=>i.id)).size,48);
for(const stage of [1,2,3,4,5]){
  for(const track of ['code','ops','desk']){
    const splits=items.filter(i=>i.stage===stage&&i.track===track).map(i=>i.split).sort();
    assert.deepEqual(splits,stage<5?['dev','dev','hold']:track==='desk'?[]:['dev','dev','dev','hold','hold','hold']);
  }
}

// Extract only reference functions from trusted checked-in generators. Never
// execute extracted text in Node, and never pass fixture literals to the guest.
function parseSource(file){
  const source=readFileSync(new URL(file,import.meta.url),'utf8');
  const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  assert.equal(ast.parseDiagnostics.length,0);
  return ast;
}
function calls(ast,name){
  const args=[];
  function visit(node){
    if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text===name) args.push(node.arguments);
    ts.forEachChild(node,visit);
  }
  visit(ast);
  return args;
}
function programs(file,idSlot,n){
  const ast=parseSource(file);
  const allowed=new Set(['sum','unique','sortNum','range']);
  const prefix=ast.statements.filter(s=>ts.isVariableStatement(s)&&
    s.declarationList.declarations.every(d=>allowed.has(d.name.getText(ast)))).map(s=>s.getText(ast)).join('\n');
  const result=new Map();
  for(const args of calls(ast,'add')){
    const key=args[idSlot];
    assert.ok(ts.isStringLiteral(key)&&!result.has(key.text));
    result.set(key.text,args.slice(-n).map(fn=>{
      assert.ok(ts.isArrowFunction(fn));
      return prefix+'\nreturn ('+fn.getText(ast)+')(rows);';
    }));
  }
  return result;
}
function optimizers(){
  const ast=parseSource('./frontier-stress.mjs');
  const functions=new Map(ast.statements.filter(s=>ts.isFunctionDeclaration(s)).map(s=>[s.name.text,s.getText(ast)]));
  return new Map(calls(ast,'make').map(args=>{
    const [index]=args;
    const ref=args.at(-1);
    assert.ok(ts.isNumericLiteral(index)&&ts.isIdentifier(ref)&&functions.has(ref.text));
    return ['ops-5-'+index.text,[functions.get(ref.text)+'\nreturn '+ref.text+'(rows);']];
  }));
}
const references=new Map([...programs('./frontier-code.mjs',2,2),...programs('./frontier-advanced.mjs',1,1),...optimizers()]);
assert.equal(references.size,24);

const model={id:'qwen3:8b',family:'qwen',local:true,baseUrl:'http://127.0.0.1:1/v1'};
const config={dataLevel:'confidential',models:[model]};
const arms=['classic','adaptive','compact','cascade','auto','focus'];
const text=examples();
let visible=0,hidden=0,requests=0,negative=0,executions=0,stressRuns=0;
function safe(value){
  const encoded=JSON.stringify(value);
  assert.ok(encoded===redact(encoded)&&encoded===JSON.stringify(clean(value)));
}
function verifyJob(item,arm){
  const request=job(item,model.id,arm);
  const rules=arm!=='classic'?item.rubric:undefined;
  const expected={...item.task,...(rules?{textRules:rules}:{})};
  assert.deepEqual(request,{id:item.id,model:model.id,arm,task:expected});
  // Change every private field together. A projection using any private
  // information, including test count, would no longer have this digest.
  const poisoned={...item,expected:{opaque:1},hidden:[],stage:-1,split:'excluded',track:'excluded'};
  assert.equal(digest(job(poisoned,model.id,arm)),digest(request));
  const t=request.task;
  assert.notEqual(t,item.task);
  assert.notEqual(t.fields,item.task.fields);
  if(rules) assert.notEqual(t.textRules,rules);
  checkAdaptive(t);
  assert.throws(()=>checkAdaptive({...t,hidden:[]}));
  assert.throws(()=>checkAdaptive({...t,expected:{}}));
  const {examples:cases,textRules,...raw}=t;
  const plan=arm!=='classic'?prepareAdaptive(t,config,'quality',arm):
    cases?{input:t,system:codeSystem}:prepare(raw,config);
  assert.equal(typeof plan.system,'string');
  const input=structuredClone(plan.input);
  if(input.table){
    const {columns,values}=input.table;
    assert.ok(raw.rows && !input.rows);
    assert.equal(new Set(columns).size,columns.length);
    input.rows=values.map(row=>{
      assert.equal(row.length,columns.length);
      return Object.fromEntries(columns.map((k,i)=>[k,row[i]]));
    });
    delete input.table;
  }
  // Check full input equality, including all public tests and row order.
  const projection=arm==='classic'&&cases?t:{...material(raw),...(cases?{examples:cases}:{}),...(rules?{textRules}: {})};
  assert.deepEqual(input,projection);
  safe(request);
  safe(plan);
  assert.ok(Buffer.byteLength(JSON.stringify(t))<23000);
  requests++;
}

for(const item of items){
  const {examples:cases,...task}=item.task;
  assert.equal(task.id,item.id);
  checkTask(task);
  for(const arm of arms) verifyJob(item,arm);
  if(item.track==='code'){
    const tests=[...cases,...item.hidden];
    assert.equal(cases.length,2);
    assert.ok(item.hidden.length>=4);
    assert.equal(new Set(tests.map(c=>digest(c.rows))).size,tests.length);
    for(const test of tests){
      assert.deepEqual(Object.keys(test).sort(),['output','rows']);
      checkTask({...task,rows:test.rows});
      assert.ok(fits(task,test.output));
      safe(test);
    }
    visible+=cases.length;
    hidden+=item.hidden.length;
    const refs=references.get(item.id);
    assert.equal(refs.length,item.stage===5?1:2);
    for(const body of refs){
      assert.ok(Buffer.byteLength(body)<=8192);
      const result=await judge(item,{program:body});
      assert.equal(result.visible,cases.length);
      assert.deepEqual(result.checks,tests.map(()=>true),item.id+' QuickJS reference');
      assert.equal(result.pass,true);
      executions+=tests.length;
    }
    // Canary: copying only public outputs passes visible tests and must fail all held inputs.
    if(negative===0||(negative===1&&item.stage===5)){
      const source='const known='+JSON.stringify(cases)+';return known.find(c=>JSON.stringify(c.rows)===JSON.stringify(rows))?.output??{};';
      const verdict=await judge(item,{program:source});
      assert.equal(verdict.pass,false);
      assert.deepEqual(verdict.checks,tests.map((_,i)=>i<cases.length));
      negative++;
    }
  } else {
    assert.equal(cases,undefined);
    const answer=item.rubric?{...item.expected,text:text[item.id]}:item.expected;
    assert.ok(fits(task,answer));
    assert.ok((await judge(item,{answer})).pass);
    assert.ok(!(await judge(item,{answer:{...answer,extraUnexpectedKey:0}})).pass);
    if(item.rubric){
      assert.ok(!JSON.stringify(task).includes(answer.text));
      assert.ok(!(await judge(item,{answer:{...answer,text:''}})).pass);
    }
    if(item.stage===5){
      const [body]=references.get(item.id);
      assert.deepEqual(await transform(task.rows,body),answer,item.id+' QuickJS reference');
      stressRuns++;
    }
  }
}
const totals={requests,visible,hidden,executions,stressRuns,negative};
assert.deepEqual(totals,{requests:288,visible:36,hidden:102,executions:222,stressRuns:6,negative:2});
console.log('OFFLINE · 48 locked synthetic fixtures · 6 arms · no model calls');
console.log(JSON.stringify(totals));
const extra=[...confirmCode(),...confirmOffice()];
for(const item of extra){
  assert.equal(item.split,'confirm');
  for(const arm of arms)verifyJob(item,arm);
  if(item.track!=='code'){
    assert.ok((await judge(item,{answer:item.expected})).pass);
    assert.ok(!(await judge(item,{answer:{}})).pass);
  }
}
assert.equal(requests,348);
console.log('10 additional confirmation tasks · 60 contract checks');
