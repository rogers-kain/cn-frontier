import assert from 'node:assert/strict';
import {test} from 'node:test';
import {packHostRows,hostAnswerSchema,programDirections,ruleCheck,thinkingBudget} from '../packages/adapters/src/hostPolicy.js';
import type {AdaptiveTask} from '../packages/core/src/adaptive.js';
import type {Model} from '../packages/core/src/profiles.js';

const model:Model={id:'qwen4-max',family:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1'};
const work:AdaptiveTask={id:'merge',domain:'tables',level:'moderate',question:'汇总发票，保留顺序。',
  fields:{amount:'integer',included:'string[]',valid:'boolean'},rows:Array.from({length:20},(_,i)=>({
    transactionNumber:i,uniqueSku:'物资'+i,netAmountInCents:-10*i,shipped:i%2===0
  }))};

test('compact table representation reconstructs the exact original public material',()=>{
  const t=JSON.parse(JSON.stringify(work));
  const {data,savedBytes}=packHostRows(t,model);
  assert.ok(savedBytes>160);
  assert.equal(Buffer.byteLength(JSON.stringify(t))-Buffer.byteLength(data),savedBytes);
  const {table,...base}=JSON.parse(data);
  const rows=table.values.map((row:unknown[])=>Object.fromEntries(row.map((v,i)=>[table.columns[i],v])));
  assert.deepEqual({...base,rows},t);
  const {prompt,rules}=programDirections(t,model,'reviewer');
  assert.ok(prompt.endsWith(data)&&rules.includes('row.列名')&&rules.includes('included'));
  assert.ok(!prompt.includes('undefined'));
});

test('counting optimal schedules preserves tied branches and earlier objective counts only when requested',()=>{
  const task:AdaptiveTask={...work,domain:'schedule',question:'枚举最低费用的安排，统计并列方案数量。'};
  const guide=programDirections(task,model,'reviewer').rules;
  assert.match(guide,/保留等值分支/);
  assert.match(guide,/跨所有次级组求和/);
  assert.doesNotMatch(programDirections({...task,question:'只找最早会议时间。'},model,'author').rules,/次级组/);
  assert.doesNotMatch(programDirections({...task,domain:'tables'},model,'author').rules,/次级组/);
});

test('one row, missing columns and unequal key order cannot be silently flattened',()=>{
  for(const rows of [[{a:1}],[...work.rows!,{transactionNumber:3}],[...work.rows!,{
    shipped:false,transactionNumber:0,uniqueSku:'',netAmountInCents:0}]]){
    const item={...work,rows};
    assert.deepEqual(packHostRows(item,model),{data:JSON.stringify(item),savedBytes:0});
  }
});

test('gateway model name alone cannot enable vendor-specific JSON Schema',()=>{
  const schema=hostAnswerSchema(work,model)!.json_schema;
  assert.equal(schema.strict,true);
  assert.equal(schema.schema.additionalProperties,false);
  assert.deepEqual(schema.schema.required,Object.keys(work.fields));
  assert.deepEqual(schema.schema.properties.included,{type:'array',items:{type:'string'}});
  assert.equal(hostAnswerSchema(work,{...model,baseUrl:'https://gateway.example/v1'}),undefined);
  assert.equal(hostAnswerSchema(work,{...model,id:'qwen3'}),undefined);
});

test('routine policy exceptions can receive a bounded reasoning pass on the supported official model',()=>{
  const policy:AdaptiveTask={...work,domain:'reading',level:'routine',question:'逾期一律不予受理。按规则判断。'};
  assert.equal(ruleCheck(policy),true);
  assert.equal(thinkingBudget(policy,model),1024);
  assert.equal(thinkingBudget({...policy,question:'摘录合同编号'},model),undefined);
  assert.equal(thinkingBudget({...policy,level:'moderate'},model),2048);
  assert.equal(thinkingBudget(policy,{...model,baseUrl:'https://gateway.example/v1'}),undefined);
});
