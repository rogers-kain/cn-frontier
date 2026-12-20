#!/usr/bin/env node
// Offline only. Keep the evaluator and anchors out of every model and host workspace.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const pins={
  reading:'b46134005212c9954cbaaab05df4b4d68a0ab31107506b26b6dbf935705b11e0',
  schedule:'a0657af06c00d9f3e28887b6b9c9256f4adb18fc35d9bae76012a098cc3d794e',
  tables:'66118164d9894dc379d3a89b13ee864a3022412ce4f5f1caff44e0bc8d97228d'
};

function loadTask(id){
  const raw=readFileSync(new URL('../docs/host-challenge/'+id+'.json',import.meta.url));
  assert.ok(raw.length<3600);
  const task=JSON.parse(raw);
  assert.equal(createHash('sha256').update(JSON.stringify(task)).digest('hex'),pins[id],'Challenge changed: '+id);
  assert.equal(task.domain,id);
  assert.equal(task.id,id);
  assert.equal(task.level,'moderate');
  return task;
}

function reading(rows){
  function clock(text){
    const [,month,day,hour,minute,zone]=/^(\d\d)(\d\d) (\d\d)(\d\d)([JB]?)$/.exec(text);
    return Date.UTC(2026,Number(month)-1,Number(day),Number(hour),Number(minute))/60000-(zone==='J'?60:0);
  }
  let fee=0;
  const verdicts=rows.slice().sort((a,b)=>a.id.localeCompare(b.id,'en')).map(row=>{
    if(row.lock)return 'X';
    const submitted=clock(row.apply),lead=clock(row.fly)-submitted;
    const lag=row.approve?clock(row.approve)-submitted:Infinity;
    if(lag>=0&&lag<=15&&lead>=45)return 'W';
    const amended=submitted>=clock('0501 0000B');
    if(lead<(amended?180:120))return 'L';
    fee+=amended?60:40;
    return 'P';
  });
  return {verdicts,fee};
}

function schedule(rows){
  // Each resource has its own occupancy mask. Check room cleaning on either
  // side since the search assigns projects alphabetically, not chronologically.
  const mask={R:0,V:1<<3,X:0,Y:1<<4,Z:0};
  const slots=[],solutions=[];
  function visit(index,score,finish){
    if(index===rows.length){
      solutions.push({slots:slots.slice(),score,finish});
      return;
    }
    const {room,staff,duration,earliest,latest,points,id}=rows[index];
    const resources=[room,...staff];
    const prerequisite={F:'A',G:'C'}[id];
    const pred=rows.findIndex(row=>row.id===prerequisite);
    for(let start=earliest;start<=latest&&start+duration<=8;start++){
      if(pred>=0&&slots[pred]+rows[pred].duration>start)continue;
      const busy=((1<<duration)-1)<<start;
      if(resources.some(r=>mask[r]&busy))continue;
      if(room==='R'&&mask.R&((busy<<1)|(busy>>1)))continue;
      slots[index]=start;
      for(const r of resources)mask[r]|=busy;
      visit(index+1,score+points,Math.max(finish,start+duration));
      for(const r of resources)mask[r]^=busy;
    }
    slots[index]=9;
    visit(index+1,score,finish);
  }
  visit(0,0,0);
  const score=Math.max(...solutions.map(s=>s.score));
  const top=solutions.filter(s=>s.score===score);
  const finish=Math.min(...top.map(s=>s.finish));
  const best=top.filter(s=>s.finish===finish);
  // Ascending start times followed by omission (9) generate lexicographic order.
  return {...best[0],ties:best.length};
}

function tables(rows){
  // Recompute all reservations from remaining physical stock in FIFO order.
  // Decreases and cancellations preserve the order of all surviving demands.
  const unique=new Map();
  for(const row of rows){
    if(unique.has(row.seq))assert.deepEqual(unique.get(row.seq),row);
    unique.set(row.seq,row);
  }
  const orders=new Map(),failed=[];
  let physical=9,sent=0,free=9;
  for(const {seq,op,ref,qty} of [...unique.values()].sort((a,b)=>a.seq-b.seq)){
    const order=orders.get(ref);
    switch(op){
      case 'new': orders.set(ref,{demand:qty,held:0});break;
      case 'in': physical+=qty;break;
      case 'cancel': orders.delete(ref);break;
      case 'reduce': assert.ok(qty<order.demand);order.demand=qty;break;
      case 'ship':
        if(!order||order.held!==order.demand){failed.push(seq);break;}
        sent+=order.held;
        physical-=order.held;
        orders.delete(ref);
        break;
      default: assert.fail('Unexpected warehouse event');
    }
    free=physical;
    for(const current of orders.values()){
      current.held=Math.min(free,current.demand);
      free-=current.held;
    }
  }
  const held=[...orders.values()].map(o=>o.held);
  assert.equal(sent+free+held.reduce((a,b)=>a+b,0),9+4+2+5);
  return {sent,failed,open:[...orders.keys()],held,free};
}

const rules={reading,schedule,tables};
export function grade(id,answer){
  if(typeof id!=='string'||!Object.hasOwn(pins,id)||answer===null||typeof answer!=='object'||Array.isArray(answer))return false;
  return isDeepStrictEqual(rules[id](loadTask(id).rows),answer);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // Manual anchors. A and F qualify under the original rule, J under the amendment.
  // A,B,C,D,F,G can end at 7 with B starting at 0 or 1 and G at 5 or 6.
  // The only successful shipments are C (3), D (6) and H (1).
  const anchors={
    reading:{verdicts:['P','L','W','W','L','P','X','L','X','P','W','X'],fee:140},
    schedule:{slots:[0,0,3,4,9,6,5],score:44,finish:7,ties:4},
    tables:{sent:10,failed:[4,13,18],open:['F','G','I','J'],held:[1,5,2,2],free:0}
  };
  for(const [id,anchor] of Object.entries(anchors)){
    const input=loadTask(id);
    assert.deepEqual(Object.keys(input.fields).sort(),Object.keys(anchor).sort());
    assert.deepEqual(rules[id](input.rows),anchor,id);
    assert.ok(grade(id,anchor));
    assert.ok(!grade(id,null));
    assert.ok(!grade(id,{...anchor,other:1}));
    for(const key of Object.keys(anchor)){
      const bad=structuredClone(anchor);
      if(Array.isArray(bad[key]))bad[key].reverse();
      else bad[key]++;
      assert.ok(!grade(id,bad));
    }
  }
  assert.ok(!grade('schedule',{...anchors.schedule,slots:[0,1,3,4,9,6,5]}));
  assert.ok(!grade('constructor',{}));
  console.log('3 pinned host challenges passed independent replay, manual anchors and negative controls.');
}
