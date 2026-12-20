#!/usr/bin/env node
// Offline evaluator only. Share exactly one public JSON task with the solver.
// Neither this file nor its derived answers belong in a host workspace or prompt.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const pins = {
  decision:'3cff2e8934963cdaadcdf37acce50e5c8622589454494f4f0ade8b4a3c27e6a0',
  ledger:'23202bbc0be13bddacd30588982a4bcfe4523cc6de7d7ec9a910705773fffafc',
  logic:'b328a569fb2f35dc58051d8bde263a497c62e684cc5960073bc4aad9375ff0bc',
  reading:'e6052d48d6e6a707918524b92322a13a64157cfef80018e3932c5ede8ec51219',
  schedule:'20ef0ce7260a1c261174bdd4fbb422b02321c41596e620e3b89a73f3a68c539d',
  service:'d3ad400fbae34f693b2785b5ee583eab702079d8df15b78bcbd9362e13e3feb3',
  tables:'e2178040536d5c497f37fb7035829a0fd5694f6dca72434c1e1a05776f18a3b8',
  writing:'504efaab6628c6b17dba0dd9a8082bbabd6adb56fcaccab482463048af9fd42c'
};

function task(id){
  const input = JSON.parse(readFileSync(new URL('../docs/host-tasks/'+id+'.json',import.meta.url),'utf8'));
  assert.equal(createHash('sha256').update(JSON.stringify(input)).digest('hex'),pins[id],'Task changed: '+id);
  assert.equal(input.id,id);
  assert.equal(input.domain,id);
  return input;
}

const rules = {
  ledger(){
    // Calculate in cents. Exclude the fully reversed second shipment before applying the coupon.
    const fees=[6250,10990].map(weight=>{
      const extra=Math.ceil((weight-2000)/500);
      return Math.floor(((840+extra*115)*85+50)/100);
    });
    return {fees,total:fees[0]+fees[1]-300};
  },
  schedule(){
    // Expand each person's busy interval by ten minutes. The outage has no buffer.
    const tokyo=60;
    const blocked=[[9*60+20-10,9*60+50+10],[11*60+55-tokyo-10,12*60+20-tokyo+10],[11*60+45,12*60]];
    const starts=[];
    for(let t=9*60;t+40<=12*60+40;t+=30){
      if(blocked.every(([begin,end])=>t+40<=begin||t>=end)){
        starts.push(String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0'));
      }
    }
    return {starts};
  },
  tables({rows}){
    const latest=new Map();
    for(const row of rows){
      const previous=latest.get(row.order);
      if(previous?.rev===row.rev)assert.deepEqual(row,previous);
      if(!previous||previous.rev<row.rev)latest.set(row.order,row);
    }
    const valid=[...latest.values()].filter(r=>r.state!=='void');
    const sums=new Map();
    for(const {shop,cents} of valid)sums.set(shop,(sums.get(shop)??0)+cents);
    const shops=[...sums.keys()].sort((a,b)=>sums.get(b)-sums.get(a)||(a<b?-1:1));
    return {shops,amounts:shops.map(k=>sums.get(k)),count:valid.length};
  },
  decision({rows}){
    const candidates=[];
    for(let mask=0;mask<2**rows.length;mask++){
      const items=rows.filter((_,i)=>mask&(1<<i));
      if(items.length!==3||!items.some(r=>r.backup))continue;
      const chosen=items.map(r=>r.id).sort();
      const sum=field=>items.reduce((s,r)=>s+r[field],0);
      if(sum('watt')>500||(chosen.includes('A')&&chosen.includes('C')))continue;
      const base=sum('price'), paid=base+(base<600?50:0);
      if(paid<=620)candidates.push({chosen,points:sum('score'),paid});
    }
    candidates.sort((a,b)=>b.points-a.points||a.paid-b.paid||a.chosen.join('').localeCompare(b.chosen.join(''),'en'));
    return candidates[0];
  },
  reading(){
    const applications=[
      ['甲',930,false,false,false,1],['乙',1001,true,true,false,0],
      ['丙',1001,false,false,false,1],['丁',1002,true,false,true,1],['戊',1003,true,false,false,1]
    ];
    const eligible=applications.filter(([,date,teacher,special,reserved,previous])=>
      !reserved&&!special&&previous<(date<1001||teacher?2:1));
    return {allowed:eligible.map(([name])=>name)};
  },
  writing(){
    const amended={day:'周四',place:'南门'};
    const start=9*60+30;
    const time='上午'+'零一二三四五六七八九'[Math.floor(start/60)]+'点'+(start%60===30?'半':'');
    return {text:'各位家长，请于'+amended.day+time+'在'+amended.place+'集合，记得带好学生证。'};
  },
  service(){
    // Amendments replace earlier requests. Q was cancelled after an unsuccessful refund.
    const orders=[
      {id:'P',paid:18900,refunded:3000,requested:4900},
      {id:'Q',paid:7900,refunded:0,requested:0}
    ];
    const pending=o=>o.requested-o.refunded;
    return {pendingP:pending(orders[0]),net:orders.reduce((s,o)=>s+o.paid-o.refunded,0),
      followUp:orders.filter(o=>pending(o)>0).map(o=>o.id).sort()};
  },
  logic({question}){
    const events=Array.from(question.matchAll(/([读删])([A-E])/gu));
    assert.equal(events.length,12);
    const cache=new Set(),evicted=[];
    let hits=0;
    for(const [,action,id] of events){
      const existed=cache.delete(id);
      if(action==='删')continue;
      if(existed)hits++;
      cache.add(id);
      if(cache.size>3){
        const oldest=cache.values().next().value;
        cache.delete(oldest);
        evicted.push(oldest);
      }
    }
    return {hits,evicted,cache:[...cache]};
  }
};

// Reject absent, extra, coerced or unordered fields. Object key order is irrelevant.
export function grade(taskId,answer){
  if(typeof taskId!=='string'||!Object.hasOwn(pins,taskId)||!answer||typeof answer!=='object'||Array.isArray(answer))return false;
  return isDeepStrictEqual(rules[taskId](task(taskId)),answer);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // Manually cross-checked independent anchors and negative controls.
  const anchors={
    ledger:{fees:[1594,2474],total:3768},
    schedule:{starts:['10:00','12:00']},
    tables:{shops:['D','A','B'],amounts:[925,900,900],count:5},
    decision:{chosen:['C','D','E'],points:81,paid:605},
    reading:{allowed:['甲','戊']},
    writing:{text:'各位家长，请于周四上午九点半在南门集合，记得带好学生证。'},
    service:{pendingP:1900,net:23800,followUp:['P']},
    logic:{hits:2,evicted:['B','B','D'],cache:['E','A','B']}
  };
  assert.deepEqual(Object.keys(anchors).sort(),Object.keys(pins).sort());
  for(const [id,correct] of Object.entries(anchors)){
    const input=task(id);
    assert.deepEqual(Object.keys(correct).sort(),Object.keys(input.fields).sort());
    assert.ok(grade(id,correct),id);
    assert.ok(!grade(id,null));
    assert.ok(!grade(id,{...correct,other:'unexpected'}));
    for(const key of Object.keys(correct)){
      const wrong=structuredClone(correct);
      delete wrong[key];
      assert.ok(!grade(id,wrong));
      assert.ok(!grade(id,{...correct,[key]:JSON.stringify(correct[key])}));
    }
    if(input.textRules){
      const {min,max,include,exclude,starts,ends}=input.textRules;
      assert.ok(Array.from(correct.text).length>=min&&Array.from(correct.text).length<=max);
      assert.ok(correct.text.startsWith(starts)&&correct.text.endsWith(ends));
      assert.ok(include.every(s=>correct.text.includes(s))&&!exclude.some(s=>correct.text.includes(s)));
    }
  }
  assert.ok(!grade('toString',{}));
  assert.ok(!grade('ledger',{fees:[2474,1594],total:3768}));
  assert.ok(!grade('writing',{text:anchors.writing.text.replace('南门','东门')}));
  console.log('Offline self-check passed for 8 pinned tasks, reference calculations and negative controls.');
}
