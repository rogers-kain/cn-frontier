#!/usr/bin/env node
// Offline evaluator. Only the public JSON item belongs in a host conversation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const pins={
  tables:'627ea2d2945c94ce307848f0b859c169836159eb67ea83ae0cfea90393ae3fc0',
  schedule:'322a20b4610b9b67304b3501291fbf8c58dccc70a81dc27d84795ac8a48b22c7'
};
const known=id=>typeof id==='string'&&Object.hasOwn(pins,id);

function load(id){
  assert.ok(known(id),'Unknown confirmation task');
  const raw=readFileSync(new URL('../docs/host-confirm/'+id+'.json',import.meta.url));
  assert.ok(raw.length<=4096);
  const task=JSON.parse(raw);
  assert.equal(createHash('sha256').update(JSON.stringify(task)).digest('hex'),pins[id],'Confirmation task changed');
  assert.equal(task.id,id);
  assert.equal(task.domain,id);
  assert.equal(task.level,'moderate');
  assert.ok(task.rows.length);
  return task;
}

const sum=list=>list.reduce((n,v)=>n+v,0);

function tables(rows){
  const events=new Map();
  for(const event of rows){
    if(events.has(event.seq))assert.deepEqual(events.get(event.seq),event);
    events.set(event.seq,event);
  }
  const ordered=[...events.values()].sort((a,b)=>a.seq-b.seq);
  const sales=ordered.filter(e=>e.op==='sale').sort((a,b)=>a.sku.localeCompare(b.sku,'en'));
  const gross=sales.map(s=>s.qty*s.price);
  const total=sum(gross);
  // Compare integer remainders. Count the number of lines ahead of each line,
  // with the SKU order as a stable secondary key even for out-of-order sales.
  const coupon=310;
  const floor=gross.map(n=>Math.floor(n*coupon/total));
  const residues=gross.map(n=>n*coupon%total);
  const extra=coupon-sum(floor);
  const discounts=floor.map((n,i)=>{
    const rank=residues.filter((r,j)=>r>residues[i]||(r===residues[i]&&j<i)).length;
    return n+Number(rank<extra);
  });
  assert.equal(sum(discounts),coupon);

  // Each SKU has an independent return history. Build its exact cumulative
  // credit curve first, then interleave the accepted deltas by event number.
  const accepted=[],invalid=[];
  let retained=0;
  for(const [i,sale] of sales.entries()){
    const net=gross[i]-discounts[i];
    const credits=Array.from({length:sale.qty+1},(_,n)=>
      Math.floor((2*n*net+sale.qty)/(2*sale.qty)));
    let returned=0;
    for(const event of ordered){
      if(event.sku!==sale.sku||event.op!=='back')continue;
      const next=returned+event.qty;
      if(next>sale.qty)invalid.push(event.seq);
      else{
        accepted.push({seq:event.seq,cents:credits[next]-credits[returned]});
        returned=next;
      }
    }
    retained+=net-credits[returned];
  }
  const refunds=accepted.sort((a,b)=>a.seq-b.seq).map(e=>e.cents);
  assert.equal(sum(refunds)+retained+coupon,total);
  assert.equal(accepted.length+invalid.length+sales.length,ordered.length);
  return {discounts,refunds,rejected:invalid.sort((a,b)=>a-b),retained};
}

function schedule(rows){
  // Enumerate legal daily pairs and join them at the three overnight boundaries.
  // With eight shifts and at most two per person, the excess of shifts over
  // distinct workers equals the number of workers who served twice.
  const days=[1,2,3,4].map(day=>{
    const pairs=[];
    for(const a of rows)for(const b of rows){
      const morning=a['m'+day],evening=b['e'+day];
      if(!morning||!evening||a.id===b.id||!(a.lead||b.lead))continue;
      pairs.push({ids:a.id+b.id,fee:morning+evening});
    }
    return pairs;
  });
  const valid=[];
  for(const a of days[0])for(const b of days[1]){
    if(a.ids[1]===b.ids[0])continue;
    for(const c of days[2])for(const d of days[3]){
      if(b.ids[1]===c.ids[0]||c.ids[1]===d.ids[0])continue;
      const roster=a.ids+b.ids+c.ids+d.ids;
      const counts=new Map();
      for(const id of roster)counts.set(id,(counts.get(id)??0)+1);
      if(Math.max(...counts.values())>2)continue;
      valid.push({roster,cost:a.fee+b.fee+c.fee+d.fee,doubles:roster.length-counts.size});
    }
  }
  assert.ok(valid.length);
  const cost=Math.min(...valid.map(r=>r.cost));
  const lowest=valid.filter(r=>r.cost===cost);
  const doubles=Math.min(...lowest.map(r=>r.doubles));
  const final=lowest.filter(r=>r.doubles===doubles).map(r=>r.roster).sort();
  return {roster:final[0],cost,doubles,cheapest:lowest.length,ties:final.length};
}

// Recheck the pin on every grade, but run the search once per pinned input.
const results=new Map();
export function expected(id){
  const {rows}=load(id);
  if(!results.has(id))results.set(id,id==='tables'?tables(rows):schedule(rows));
  return structuredClone(results.get(id));
}

export function grade(id,answer){
  return known(id)&&isDeepStrictEqual(expected(id),answer);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // Gross 5000, floored discounts 308. C receives the first extra cent,
  // A beats B for the second. Retained by SKU = 375 + 0 + 422 + 188 + 206.
  const receipt={discounts:[75,74,56,37,68],refunds:[282,413,188,281,422,187,750,206,563,207],
    rejected:[10,15],retained:1191};
  // Four daily minima of 120 force BD on day 1 and AD on day 4.
  // With D fully booked, days 2 and 3 would both need EB, overbooking B.
  // The next possible total is 490. Six rosters attain it.
  // ADEBEBAD, BDEBAEAD, BDEBCDEC and DAEBEBAD leave one person unused.
  // BDEBADEC and BDEBCEAD use all five workers. Only the former wins on order.
  const shifts={roster:'BDEBADEC',cost:490,doubles:3,cheapest:6,ties:2};
  for(const [id,anchor] of Object.entries({tables:receipt,schedule:shifts})){
    assert.deepEqual(Object.keys(load(id).fields).sort(),Object.keys(anchor).sort());
    assert.deepEqual(expected(id),anchor);
    const copy=expected(id);
    if(id==='tables')copy.discounts[0]++;
    else copy.cost++;
    assert.ok(!grade(id,copy));
    assert.ok(grade(id,anchor));
    assert.ok(!grade(id,null));
    assert.ok(!grade(id,{...anchor,other:1}));
    for(const [key,value] of Object.entries(anchor)){
      const bad=structuredClone(anchor);
      if(Array.isArray(value))bad[key].reverse();
      else if(typeof value==='number')bad[key]++;
      else bad[key]=value.toLowerCase();
      assert.ok(!grade(id,bad));
      delete bad[key];
      assert.ok(!grade(id,bad));
      assert.ok(!grade(id,{...anchor,[key]:typeof value==='string'?[value]:String(value)}));
    }
  }
  assert.ok(!grade('tables',{...receipt,discounts:[74,75,56,37,68]}));
  assert.ok(!grade('tables',{...receipt,refunds:receipt.refunds.with(3,282).with(8,562)}));
  assert.ok(!grade('schedule',{...shifts,roster:'BDEBCEAD'}));
  assert.ok(!grade('schedule',{...shifts,roster:'ADEBEBAD',doubles:4}));
  assert.ok(!grade('constructor',{}));
  assert.throws(()=>expected('../tables'),/Unknown confirmation task/);
  console.log('2 pinned confirmation tasks passed independent replay, manual anchors and negative controls.');
}
