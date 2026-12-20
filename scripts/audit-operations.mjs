import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Independent transcription of the public inputs. No live data, model calls or expected values
// enter the calculations. Read the answer key only after deriving all sixteen results.
const sum = values => values.reduce((total, value) => total + value, 0);
const padded = n => String(n).padStart(2, '0');
const clock = minutes => padded(Math.floor(minutes / 60)) + ':' + padded(minutes % 60);
const byCode = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const answers = {};

{
  const eligible = [23600, 21800, -21800, 1500, 19900, 3600, -500];
  const advanceFen = sum(eligible);
  answers['ledger-1'] = { advanceFen, costFen:72000 + advanceFen, dueFen:advanceFen - 20000 };
}

{
  const shared = 21505 - 1500;
  const pages = [500,300,200];
  const units = sum(pages);
  const payableFen = pages.map(n=>Math.floor(shared*n/units));
  const order = pages.map((n,i)=>({i, rest:shared*n%units}))
    .sort((a,b)=>b.rest-a.rest || a.i-b.i);
  const remainder = shared-sum(payableFen);
  assert.equal(remainder,1);
  for (const {i} of order.slice(0,remainder)) payableFen[i]++;
  payableFen[2] += 1450;
  assert.equal(sum(payableFen),shared+1450);
  answers['ledger-2'] = { payableFen, totalFen:sum(payableFen), extraGroup:'甲乙丙'[order[0].i] };
}

{
  const bills = [
    {month:4, amount:339000, vat:13},
    {month:4, amount:53000, vat:6, void:true},
    {month:4, amount:84800, vat:6},
    {month:4, amount:-56500, vat:13},
    {month:5, amount:-11300, vat:13},
  ].filter(bill=>bill.month<=4 && !bill.void);
  const grossFen = sum(bills.map(b=>b.amount));
  const net = bills.map(b=>b.amount*100/(100+b.vat));
  assert(net.every(Number.isSafeInteger));
  const netFen = sum(net);
  answers['ledger-3'] = { netFen, taxFen:grossFen-netFen, grossFen, dueFen:grossFen-120000-75000 };
}

{
  // Integer arithmetic keeps round-half-up exact, including the fee after conversion.
  const rounded = (n,d) => Math.floor((2*n+d)/(2*d));
  const charges = [rounded((2499+300)*713,100),rounded(1599*717,100)];
  const chargeFen = sum(charges);
  const refundFen = rounded(699*711,100);
  const feeFen = sum(charges.map(v=>rounded(v*15,1000)));
  const netFen = chargeFen + feeFen - refundFen;
  answers['ledger-4'] = { chargeFen, refundFen, feeFen, netFen, overBudget:netFen>26500 };
}

// Enumerate starts in UTC minutes. Treat every occupied interval as half-open.
function starts(length,step,calendars,earliest=0) {
  const choices = [];
  for (let t=earliest; t+length<=1440; t+=step) {
    if (calendars.every(([offset,from,until,busy])=>{
      const start=t+offset*60, end=start+length;
      return start>=from && end<=until && busy.every(([a,b])=>end<=a || b<=start);
    })) choices.push(t);
  }
  assert(choices.length>0);
  return choices;
}

{
  const slots = starts(45,15,[
    [8,15*60,19*60,[[16*60,16*60+45]]],
    [1,9*60,12*60,[[10*60+15,11*60]]],
  ]);
  const t = slots[0];
  answers['schedule-1'] = {
    slots:slots.length, beijing:clock(t+480), berlin:clock(t+60), berlinEnd:clock(t+60+45),
  };
}

{
  // Use UTC calendar operations only, regardless of the machine's current time zone.
  const shanghai = Date.UTC(2026,3,15,8,20);
  const west = delta => new Date(shanghai+((-7-8)*60+delta)*60000).toISOString();
  answers['schedule-2'] = {
    localDate:west(0).slice(0,10), reminder:west(-15).slice(11,16),
    start:west(0).slice(11,16), end:west(40+10).slice(11,16),
  };
}

{
  const first = 9*60;
  const next = (length,t,busy=[]) => starts(length,1,[[0,first,17*60,[[720,780],...busy]]],t)[0];
  const merge = Math.max(first+45+20, first+55);
  const review = next(35,merge+20,[[10*60+40,11*60+20]]);
  const finish = next(15,review+35)+15;
  answers['schedule-3'] = {
    mergeStart:clock(merge), reviewStart:clock(review), finish:clock(finish),
    lateMinutes:Math.max(0,finish-13*60),
  };
}

{
  const tokyo = new Map([[18,[18*60,18*60+30]],[19,[17*60+30,18*60]]]);
  const common = starts(90,30,[[9,17*60,20*60,[]],[8,16*60,18*60+30,[]],[0,510,690,[]]]);
  const valid = [];
  for (const [day,[start,end]] of tokyo) {
    for (const t of common) if (t+540+90<=start || t+540>=end) valid.push({day,t});
  }
  const {day,t} = valid[0];
  answers['schedule-4'] = {
    day:'11-'+day, tokyo:clock(t+540), singapore:clock(t+480), london:clock(t), londonEnd:clock(t+90),
  };
}

{
  const opening = {A:18,B:11,C:22};
  const received = {C:4,A:5,B:8};
  const shipped = {B:7,C:15,A:9};
  const liveReservations = {A:3,B:4,C:2};
  const codes = Object.keys(opening).sort();
  const stock = k=>opening[k]+received[k]-shipped[k]-liveReservations[k];
  const reorder = codes.filter(k=>stock(k)<10);
  answers['tables-1'] = { available:codes.map(stock), reorder, units:sum(reorder.map(k=>18-stock(k))) };
}

{
  const price = {L:28,B:22,S:16};
  const rows = [
    [101,'L',2,true],[102,'B',1,true],[103,'S',3,true],
    [104,'L',1,false],[102,'B',1,true],[105,'B',2,true],
  ];
  const unique = new Map();
  for (const record of rows) {
    if (unique.has(record[0])) assert.deepEqual(unique.get(record[0]),record);
    unique.set(record[0],record);
  }
  const paid = [...unique.values()].filter(record=>record[3]);
  const sales = Object.fromEntries(Object.keys(price).map(sku=>[
    sku, price[sku]*sum(paid.filter(r=>r[1]===sku).map(r=>r[2])),
  ]));
  const [top] = Object.keys(price).sort((a,b)=>sales[b]-sales[a] || byCode(a,b));
  answers['tables-2'] = {
    orders:paid.length,cups:sum(paid.map(r=>r[2])),revenue:sum(Object.values(sales)),top,
  };
}

{
  const team = {P01:0,P02:0,P03:1,P04:1};
  team.P04 = 0;
  const timesheets = [
    ['T1',2,'P01',4,120],['T2',1,'P02',4,80],['T3',1,'P03',4,140],
    ['T4',1,'P04',4,60],['T1',1,'P01',4,90],['T5',1,'P01',4,55],
    ['T6',1,'P02',4,75],['T7',1,'P03',4,65],['T2',2],
    ['T4',2,'P04',4,90],['T6',2,'P02',5,75],
  ];
  const latest = new Map();
  for (const row of timesheets) if ((latest.get(row[0])?.[1] ?? 0)<row[1]) latest.set(row[0],row);
  const minutes = {P01:0,P02:0,P03:0,P04:0};
  for (const [,,employee,month,n] of latest.values()) if (month===4) minutes[employee]+=n;
  const byTeam = [0,0];
  for (const [employee,n] of Object.entries(minutes)) byTeam[team[employee]]+=n;
  const overtime = Object.keys(minutes).filter(k=>minutes[k]>150).sort();
  const [leader] = Object.keys(minutes).sort((a,b)=>minutes[b]-minutes[a] || byCode(a,b));
  answers['tables-3'] = {byTeam,total:sum(byTeam),overtime,leader};
}

{
  const members = new Set(['A','C']);
  const paid = {S1:['A',68000],S2:['B',72000],S3:['C',54000],S4:['D',33000],S5:['A',21000]};
  const refunds = {
    R1:['S1',12000,'ok'],R2:['S2',18000,'failed'],R3:['S3',54000,'ok'],
    R4:['S4',5000,'pending'],R5:['S1',8000,'ok'],
  };
  refunds.R1[1]=9000;
  refunds.R2[2]='ok';
  const net = {A:0,B:0,C:0,D:0};
  for (const [customer,n] of Object.values(paid)) net[customer]+=n;
  for (const [order,n,state] of Object.values(refunds)) if (state==='ok') net[paid[order][0]]-=n;
  const total = member=>sum(Object.entries(net).filter(([id])=>members.has(id)===member).map(([,n])=>n));
  const ranking = Object.keys(net).filter(k=>net[k]>0).sort((a,b)=>net[b]-net[a] || byCode(a,b));
  answers['tables-4'] = { memberFen:total(true), regularFen:total(false), paying:ranking.length, ranking };
}

{
  const offers = [
    ['A',5,118,n=>118*n>=500?0:25],
    ['B',1,24,n=>n>=20?0:18],
    ['C',8,163,()=>10],
  ];
  const choices = [];
  for (const [vendor,size,price,shipping] of offers) {
    for (let n=1; n*price<=500; n++) {
      const packs=n*size, cost=n*price+shipping(n);
      if (cost<=500 && packs>=20) choices.push({vendor,packs,cost,left:500-cost});
    }
  }
  answers['decision-1'] = choices.sort((a,b)=>a.cost-b.cost || a.packs-b.packs || byCode(a.vendor,b.vendor))[0];
}

function subsets(codes) {
  return codes.reduce((sets,id)=>sets.concat(sets.map(set=>set.concat(id))),[[]]);
}

{
  const agenda = {
    A:[570,630,35,4],B:[640,700,60,7],C:[660,720,35,5],D:[730,780,30,4],
  };
  const choices=[];
  for (const events of subsets(Object.keys(agenda))) {
    events.sort((a,b)=>agenda[a][0]-agenda[b][0]);
    if (events.some((e,i)=>i>0 && agenda[e][0]-agenda[events[i-1]][1]<15)) continue;
    const cost=sum(events.map(k=>agenda[k][2]));
    if (cost<=100) choices.push({events,cost,score:sum(events.map(k=>agenda[k][3]))});
  }
  answers['decision-2'] = choices.sort((a,b)=>b.score-a.score || a.cost-b.cost ||
    byCode(a.events.join(''),b.events.join('')))[0];
}

{
  const plan = {I:[200,1,0],A:[500,3,9],B:[300,2,5],C:[600,4,11],D:[200,1,4],E:[400,3,8]};
  const budget=1450;
  const choices=[];
  for (const chosen of subsets(Object.keys(plan).sort())) {
    const has=k=>chosen.includes(k);
    if (!has('I') || (has('D') && !has('A')) || (has('C') && has('E'))) continue;
    const column=i=>sum(chosen.map(k=>plan[k][i]));
    const [cost,hours,score]=[0,1,2].map(column);
    if (cost<=budget && hours<=9) choices.push({chosen,cost,hours,score,remaining:budget-cost});
  }
  answers['decision-3'] = choices.sort((a,b)=>b.score-a.score || a.cost-b.cost || a.hours-b.hours ||
    byCode(a.chosen.join(''),b.chosen.join('')))[0];
}

{
  const choices = [];
  for (let a=0;a<=4;a++) for (let b=0;b<=6;b++) for (let c=0;c<=4;c++) {
    const boxes=[a,b,c];
    if (boxes.filter(Boolean).length>2) continue;
    const meals=a*12+b*10+c*8, veg=a*6+b*2+c*8;
    if (meals<90 || veg<30) continue;
    const shipping=(a && a<4?60:0)+(b && b<5?80:0)+(c?30:0);
    const cost=a*240+b*190+c*176+shipping;
    if (cost<=1950) choices.push({boxes,meals,veg,cost,remaining:1950-cost});
  }
  answers['decision-4'] = choices.sort((a,b)=>a.cost-b.cost || a.meals-b.meals ||
    a.boxes[0]-b.boxes[0] || a.boxes[1]-b.boxes[1] || a.boxes[2]-b.boxes[2])[0];
}

// Structural audit and answer comparison. Indexing by ordered task ID catches missing or duplicated rows.
const tasks = JSON.parse(readFileSync(new URL('../packages/gapbench/daily/operations.json',import.meta.url),'utf8'));
assert(Array.isArray(tasks));
assert.equal(tasks.length,16);
assert.equal(Object.keys(answers).length,tasks.length);
for (const [i,task] of tasks.entries()) {
  const domain = ['ledger','schedule','tables','decision'][Math.floor(i/4)];
  const id = domain+'-'+(i%4+1);
  assert.deepEqual(Object.keys(task).sort(),['domain','expected','id','level','question']);
  assert.equal(task.id,id);
  assert.equal(task.domain,domain);
  assert.equal(task.level,i%4<2?'routine':'moderate');
  assert(task.question.length>=180 && task.question.length<=500 && !task.question.includes(id));
  assert(task.expected && typeof task.expected==='object' && !Array.isArray(task.expected));
  const fields=Object.entries(task.expected);
  assert(fields.length>=2 && fields.length<=6);
  assert(JSON.stringify(task.expected).length<=120,id+' is too long');
  for (const [name,value] of fields) {
    assert(/^[a-z][a-zA-Z]*$/.test(name) && new RegExp('\\b'+name+'\\b').test(task.question),id+' missing '+name);
    if (Array.isArray(value)) {
      assert(value.length>0 && (value.every(Number.isSafeInteger) || value.every(v=>typeof v==='string' && v.length>0)));
    } else assert(typeof value==='boolean' || Number.isSafeInteger(value) || (typeof value==='string' && value.length>0));
  }
  assert.deepEqual(task.expected,answers[id],id+' disagrees with independent calculation');
}
console.log('Operations answer audit passed for 16 tasks across 4 domains.');
