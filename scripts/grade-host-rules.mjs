#!/usr/bin/env node
// Offline grading only. Do not put this file or its outputs in a host workspace.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const pins={
  "service": "3e0cf7322bd4d6e671654da6b8619ad2cea2da8d7fd59148c914ea1c5eccde90",
  "reading": "4e066f76c41396ed9f319c3ac631b02ac6ad639fad3cee2b557f7ac75d12bb42"
};

function task(id){
  assert.ok(typeof id==='string' && Object.hasOwn(pins,id),'Unknown rule task');
  const data=JSON.parse(readFileSync(new URL('../docs/host-confirm/'+id+'.json',import.meta.url),'utf8'));
  assert.equal(createHash('sha256').update(JSON.stringify(data)).digest('hex'),pins[id],'Rule task changed');
  assert.equal(data.id,id);
  assert.equal(data.domain,id);
  assert.equal(data.level,'moderate');
  assert.ok(!Object.hasOwn(data,'rows'));
  return data;
}

function service(question){
  const records=[...question.matchAll(/([A-K]) (\d+)日(\d{2}):(\d{2}) (\d+) ([^。]+)。/gu)];
  assert.equal(records.map(r=>r[1]).join(''),'ABCDEFGHIJK');
  const calendar=Array.from({length:18},(_,i)=>i+1).filter(d=>![4,5,6,13].includes(d));
  const routes=[],due=[],batch=[];
  let total=0;
  for(const [,id,date,hour,minute,value,flags] of records){
    const amount=Number(value);
    const code=/撤销|重复/.test(flags)?'X':
      flags.includes('缺凭证')?'P':
      flags.includes('风控')||amount>=2000?'V':
      flags.includes('加急')&&amount<=500?'R':'N';
    const afterCutoff=Number(hour)*60+Number(minute)>=17*60;
    const first=calendar.findIndex(d=>d>Number(date)||(d===Number(date)&&!afterCutoff));
    const day=code==='X'?0:calendar[first+({P:1,V:2,R:0,N:1})[code]];
    assert.ok(first>=0&&Number.isInteger(day));
    routes.push(code);
    due.push(day);
    if((code==='R'||code==='N')&&day<=8){
      batch.push(id);
      total+=amount;
    }
  }
  return {routes,due,batch,total};
}

function reading(question){
  const records=[...question.matchAll(/([甲乙丙丁戊己庚辛壬癸子]) (\d+)月(\d+)日 (线上|线下) (\d+) (\d+)% (\d+)([^。]*)。/gu)];
  assert.equal(records.map(r=>r[1]).join(''),'甲乙丙丁戊己庚辛壬癸子');
  const codes=[],grants=[],capped=[];
  for(const [,id,month,date,mode,age,attendance,paid,flags] of records){
    const current=Number(month)*100+Number(date)>=701;
    const remote=mode==='线上';
    const cert=flags.includes('证');
    const high=Number(attendance)>=90;
    const deny=/取消报名|外部报销/.test(flags)||Number(attendance)<75||(current&&remote&&!(cert&&high));
    const code=deny?'X':cert?'D':!remote&&Number(age)<25&&high?'Y':'G';
    const [rate,cap]=({X:[0,0],D:[80,420],Y:[60,260],G:[40,current?150:200]})[code];
    const hundredths=Number(paid)*rate;
    codes.push(code);
    grants.push(Math.floor(Math.min(hundredths,cap*100)/100));
    if(!deny&&hundredths>=cap*100)capped.push(id);
  }
  return {codes,grants,capped,total:grants.reduce((a,b)=>a+b,0)};
}

export function expected(id){
  const input=task(id);
  return id==='service'?service(input.question):reading(input.question);
}

export function grade(id,answer){
  if(typeof id!=='string'||!Object.hasOwn(pins,id))return false;
  return isDeepStrictEqual(expected(id),answer);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // Manual replay, independent of the record extraction above.
  // B starts on 7, D counts 7 and 8 after 3, G starts on 12 before the rest day.
  // K counts 3 and 7 after 2. The payable batch contains 500 + 501 + 320.
  const serviceAnswer={
    routes:['R','P','V','V','X','N','P','V','R','X','V'],
    due:[3,8,9,8,0,8,14,15,7,0,7],
    batch:['A','F','I'],total:1321
  };
  // Six awards. The three uncapped amounts are 416.8, 251.4 and 186.4
  // before individual rounding. The three caps contribute 200 + 420 + 150.
  const readingAnswer={
    codes:['G','D','D','X','Y','G','X','D','X','X','X'],
    grants:[200,416,420,0,251,150,0,186,0,0,0],
    capped:['甲','丙','己'],total:1623
  };
  for(const [id,anchor] of Object.entries({service:serviceAnswer,reading:readingAnswer})){
    const {fields}=task(id);
    assert.deepEqual(Object.keys(fields).sort(),Object.keys(anchor).sort());
    assert.deepEqual(expected(id),anchor);
    assert.ok(grade(id,anchor));
    for(const bad of [null,[],{},JSON.stringify(anchor),{...anchor,other:1}]){
      assert.ok(!grade(id,bad));
    }
    for(const [key,value] of Object.entries(anchor)){
      const type=Array.isArray(value)?(value.every(Number.isInteger)?'integer[]':'string[]'):'integer';
      assert.equal(fields[key],type);
      const changed=structuredClone(anchor);
      if(Array.isArray(value))changed[key].reverse();
      else changed[key]++;
      assert.ok(!grade(id,changed));
      delete changed[key];
      assert.ok(!grade(id,changed));
    }
  }
  // Isolate the cutoff, the veto order, and rounding before aggregation.
  assert.ok(!grade('service',{...serviceAnswer,due:[3,7,9,8,0,8,14,15,7,0,7]}));
  assert.ok(!grade('service',{...serviceAnswer,routes:['R','P','V','V','P','N','P','V','R','X','V']}));
  assert.ok(!grade('reading',{...readingAnswer,total:1624}));
  assert.ok(!grade('reading',{...readingAnswer,codes:['G','D','Y','X','Y','G','X','D','X','X','X']}));
  assert.ok(!grade('constructor',{}));
  assert.throws(()=>expected('../unknown'),/Unknown rule task/);
  console.log('2 pinned rule tasks passed independent replay, manual anchors and negative controls.');
}
