#!/usr/bin/env node
// Offline only. Never include these rules or anchors in host inputs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const pins={
  "logic": "096730cf1ccc2d6f5b86e6cecdc4380a6847d6d5379c3d855dcc9867ebcde907",
  "tables": "f1fca5d7a22ea21d99512f5f10536de4bb015b7d44e3a10ef2c328e71cfaa60c",
  "decision": "54209540916f338535f75d784745776b6805e56263fa50a618dbf4a17d379451",
  "schedule": "e7e0c856e36dc71b55a1fe4dd529f4c99c48c25c49d143056d8482a605c37f53"
};

function loadTask(id){
  const raw=readFileSync(new URL('../docs/host-holdout/'+id+'.json',import.meta.url));
  assert.ok(raw.length<=1843);
  const task=JSON.parse(raw);
  assert.equal(createHash('sha256').update(JSON.stringify(task)).digest('hex'),pins[id],'Holdout changed: '+id);
  assert.equal(task.domain,id);
  assert.equal(task.id,id);
  assert.equal(task.level,'moderate');
  assert.ok(task.rows.length);
  return task;
}

function logic(rows){
  const lots=[], rejected=[], last=[];
  let expired=0;
  const total=()=>lots.reduce((sum,x)=>sum+x.delta,0);
  for(const row of rows.slice().sort((a,b)=>a.t-b.t||a.id-b.id)){
    while(lots.length&&lots[0].end<=row.t)expired+=lots.shift().delta;
    if(row.delta>0){
      lots.push({...row});
      lots.sort((a,b)=>a.end-b.end||a.id-b.id);
    }else if(total()+row.delta<0)rejected.push(row.id);
    else{
      let need=-row.delta;
      while(need){
        const lot=lots[0],used=Math.min(lot.delta,need);
        need-=used;
        lot.delta-=used;
        if(!need)last.push(lot.id);
        if(!lot.delta)lots.shift();
      }
    }
  }
  return {rejected,last,expired,balance:total()};
}

function tables(rows){
  const shops=[...'ABCDEF'];
  const net=shops.map(id=>Math.max(0,rows.reduce((n,r)=>n+(r.shop===id&&r.ok?r.amount:0),0)));
  const points=net.map(n=>Math.floor((3*n+4*Math.max(0,n-200))/100));
  const total=points.reduce((a,b)=>a+b);
  const award=points.map(n=>Math.floor(n*100/total));
  const remainder=points.map(n=>n*100%total);
  const order=shops.map((_,i)=>i).sort((i,j)=>remainder[j]-remainder[i]||i-j);
  const extra=order.slice(0,100-award.reduce((a,b)=>a+b)).map(i=>{award[i]++;return shops[i];});
  return {net,points,award,extra};
}

// Mixed-radix enumeration visits all vectors in lexicographic order.
function* vectors(rows,min,max){
  const range=rows.map(r=>max(r)-min(r)+1);
  const size=range.reduce((a,b)=>a*b);
  for(let n=0;n<size;n++){
    const v=[];
    let k=n;
    for(let i=rows.length-1;i>=0;i--){
      v[i]=min(rows[i])+k%range[i];
      k=Math.floor(k/range[i]);
    }
    yield v;
  }
}

function decision(rows){
  let best,ties=0;
  for(const counts of vectors(rows,()=>0,r=>r.max)){
    const [a,b,c,d,e,f,g]=counts;
    if(b+f>2||a<f||c*g)continue;
    const sum=field=>counts.reduce((s,n,i)=>s+n*rows[i][field],0);
    const weight=sum('kg')+(e?2:0),volume=sum('vol')+(e?1:0);
    if(weight>25||volume>21)continue;
    const score=sum('value')+5*Math.min(b,d);
    if(!best||score>best.score)ties=0;
    if(!best||score>=best.score)ties++;
    if(!best||score>best.score||(score===best.score&&weight<best.weight)){
      best={counts,score,weight,volume};
    }
  }
  return {...best,ties};
}

function schedule(rows){
  let best,ties=0;
  const prices=[2,1,3,4,2,1,3,2],caps=[5,5,4,6,5,4,5,5];
  for(const starts of vectors(rows,r=>r.lo,r=>r.hi)){
    const end=rows.map((r,i)=>starts[i]+r.len);
    if(end[0]>starts[3]||(end[1]>=starts[4]&&end[4]>=starts[1]))continue;
    const load=prices.map((_,t)=>rows.reduce((n,r,i)=>n+(starts[i]<=t&&t<end[i]?r.kw:0),0));
    if(load.some((n,t)=>n>caps[t]))continue;
    const cost=load.reduce((n,k,t)=>n+k*prices[t],0);
    if(!best||cost<best.cost){best={starts,load,cost};ties=0;}
    if(cost===best.cost)ties++;
  }
  return {...best,ties};
}
const rules={logic,tables,decision,schedule};

export function grade(id,answer){
  if(typeof id!=='string'||!Object.hasOwn(pins,id)||!answer||typeof answer!=='object'||Array.isArray(answer))return false;
  return isDeepStrictEqual(rules[id](loadTask(id).rows),answer);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // Lots 5 and 12 each lose 3 points. Lots 14 and 16 retain 3 and 4.
  // The fund has 48 points. D has remainder 36, C and E tie at 24.
  // Packing optima: 0202200 and 0222000 at 24 kg, 0212100, 1101211 and 2212000 at 25.
  // Two schedules cost 50. The other uses [0,3,0,4,6,5].
  const anchors={
    logic:{rejected:[4,10,17],last:[2,1,5,9,12,14],expired:6,balance:7},
    tables:{net:[340,288,200,250,209,0],points:[15,12,6,9,6,0],award:[31,25,13,19,12,0],extra:['D','C']},
    decision:{counts:[0,2,0,2,2,0,0],score:60,weight:24,volume:19,ties:5},
    schedule:{starts:[0,1,4,6,4,3],load:[3,5,2,1,5,4,3,3],cost:50,ties:2}
  };
  for(const [id,anchor] of Object.entries(anchors)){
    const task=loadTask(id);
    assert.deepEqual(Object.keys(task.fields).sort(),Object.keys(anchor).sort());
    assert.deepEqual(rules[id](task.rows),anchor,id);
    assert.ok(grade(id,anchor));
    assert.ok(!grade(id,null));
    assert.ok(!grade(id,{...anchor,other:1}));
    for(const [key,value] of Object.entries(anchor)){
      const bad=structuredClone(anchor);
      if(Array.isArray(value))bad[key].reverse();
      else bad[key]++;
      assert.ok(!grade(id,bad));
      delete bad[key];
      assert.ok(!grade(id,bad));
      assert.ok(!grade(id,{...anchor,[key]:String(value)}));
    }
  }
  assert.ok(!grade('decision',{...anchors.decision,counts:[0,2,2,2,0,0,0],volume:20}));
  assert.ok(!grade('schedule',{...anchors.schedule,starts:[0,3,0,4,6,5],load:[5,5,0,2,5,4,3,2]}));
  assert.ok(!grade('tables',{...anchors.tables,award:[31,25,12,19,13,0],extra:['D','E']}));
  assert.ok(!grade('constructor',{}));
  console.log('4 pinned holdouts passed replay, manual anchors and negative controls.');
}
