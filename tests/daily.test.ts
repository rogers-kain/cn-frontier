import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyItems,packets,grade,question,itemFrom } from '../packages/gapbench/src/daily.js';
import { assignment,checkTask,parseAnswer,domains,material } from '../packages/core/src/work.js';
import { classify } from '../packages/core/src/engine.js';
import { sha } from '../packages/core/src/security.js';

test('locked daily suite contains 8 balanced domains and 189 fields, no solution travels to a model',()=>{
  const items=dailyItems(),batches=packets(items);
  assert.equal(batches.length,16);
  assert.equal(items.reduce((n,t)=>n+Object.keys(t.fields).length,0),189);
  for(const domain of domains){
    const group=items.filter(t=>t.domain===domain);
    assert.equal(group.length,6);
    assert.equal(group.filter(t=>t.level==='routine').length,2);
    assert.equal(group.filter(t=>!!t.rows).length,2);
  }
  assert.equal(new Set(batches.flatMap(b=>b.tasks.map(t=>t.id))).size,48);
  assert.equal(sha(batches[0].prompt),'e0146279c40aa90d9d8873777b2710028fa2fdbf013fbb67e7037a29fa681d49');
  for(const {tasks,prompt} of batches){
    assert.equal(prompt,assignment(tasks));
    assert.ok(!prompt.includes('"expected"'));
    assert.ok(tasks.every(v=>!Object.hasOwn(v,'expected')));
  }
  assert.throws(()=>material(items[0]));
  assert.throws(()=>assignment([question(items[0]),question(items[0])]));
  assert.throws(()=>itemFrom({expected:{x:null}}));
});

test('daily scoring is exact for every typed field, array order and extra keys',()=>{
  for(const item of dailyItems()){
    assert.ok(grade(item,item.expected).pass);
    assert.equal(grade(item,null).wrong.length,Object.keys(item.expected).length);
    assert.equal(grade(item,{...item.expected,extra:1}).pass,false);
    const [k]=Object.keys(item.expected);
    const damaged=grade(item,{...item.expected,[k]:null});
    assert.deepEqual(damaged.wrong,[k]);
    assert.equal(damaged.schema,false);
  }
  const item=itemFrom({id:'X',domain:'logic',level:'moderate',question:'序列',expected:{x:[1,2]}});
  assert.deepEqual(grade(item,{x:[2,1]}).wrong,['x']);
  assert.deepEqual(grade(item,{x:['1',2]}).wrong,['x']);
});

test('public task types reject unsafe values, oversized tables, secrets and forged answers',()=>{
  const t=question(dailyItems()[0]);
  for(const change of [{fields:{bad:'float'}},{id:'constructor'},{rows:[{value:2**55}]},
    {rows:new Array(501).fill({a:1})},{rows:[{v:{a:1}}]},{expected:{a:1}},
    {question:'x'.repeat(8001)},{fields:{}},{id:'../x'},{level:'admin'},{domain:'other'}]){
    assert.throws(()=>checkTask({...t,...change}));
  }
  for (const bad of ['{"a":1,"a":2}','{"a":1','{"__proto__":3}','[]','{"x":1e200}']) {
    assert.throws(()=>parseAnswer(bad));
  }
  assert.equal(parseAnswer('```json\n{"n":3}\n```').n,3);
});

test('account payment blocks terminate new requests without retrying them as reasoning errors',()=>{
  assert.equal(classify(400,'{"error":{"code":"Arrearage"}}'),'auth_error');
  assert.equal(classify(402),'auth_error');
  assert.equal(classify(400,'{"error":{"code":"Other"}}'),'reasoning_failure');
});
