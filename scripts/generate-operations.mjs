import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

// Synthetic public records only. Independent per-table seeds keep each task reproducible.
const path = new URL('../packages/gapbench/daily/rows-operations.json', import.meta.url);
const tasks = [];
const seq = (n,fn) => Array.from({length:n},(_,i)=>fn(i));
const total = (items,fn) => items.reduce((n,item)=>n+fn(item),0);
const cmp = (a,b) => a<b ? -1 : a>b ? 1 : 0;
const pad = n=>String(n).padStart(2,'0');
const time = m=>pad(Math.floor(m/60))+':'+pad(m%60);
const minutes = s=>Number(s.slice(0,2))*60+Number(s.slice(3));
function random(seed) {
  let state=seed;
  return (lo,hi)=>{
    state ^= state<<13;
    state ^= state>>>17;
    state ^= state<<5;
    return lo+Math.floor((state>>>0)/4294967296*(hi-lo+1));
  };
}
function shuffled(rows,draw) {
  const out = [...rows];
  for (let i=out.length-1;i>0;i--) {
    const j=draw(0,i);
    [out[i],out[j]]=[out[j],out[i]];
  }
  return out;
}
function latest(rows) {
  const result = new Map();
  for (const r of rows) if ((result.get(r.no)?.v ?? 0)<r.v) result.set(r.no,r);
  return [...result.values()];
}
function add(id,question,rows,solve) {
  const domain=id.split('-')[0];
  assert(rows.length>=15 && rows.length<=32);
  assert(Buffer.byteLength(JSON.stringify(rows))<2500,id+' is too large');
  const atom=v=>typeof v==='string' || typeof v==='boolean' || Number.isSafeInteger(v);
  assert(rows.every(row=>Object.values(row).every(atom)));
  assert(question.length>=180 && question.length<=500);
  const expected=solve(structuredClone(rows));
  assert(Object.keys(expected).length>=2 && Object.keys(expected).length<=6);
  for (const [name,value] of Object.entries(expected)) {
    assert(new RegExp('\\b'+name+'\\b').test(question),id+' omits '+name);
    if (Array.isArray(value)) {
      assert(value.length && (value.every(Number.isSafeInteger) || value.every(v=>typeof v==='string' && v)));
    } else assert(atom(value));
  }
  assert(JSON.stringify(expected).length<=120,id+' response too long');
  tasks.push({id,domain,level:'moderate',question,rows,expected});
}

{
  const draw=random(50231);
  const rows=seq(18,i=>({team:'T'+pad(i+1),seats:draw(3,15),days:draw(12,30),paid:draw(6000,25000)}));
  add('ledger-5',
    '联采设计软件收到月度结算单，原价 301650 分，整单抵扣优惠 14000 分。附表 team 为小组编号，seats 为开通席位数，days 为有效天数，paid 为该组已预付的人民币分。以各组席位数乘有效天数为权重分摊优惠后的金额，先向下取整到分，剩余每分按未取整金额的小数余数从大到小依次分发，同余数按组编号升序。每组独立结算，不跨组抵销。给出应补款各组的补款总额 dueFen、多付各组应退的总额 refundFen、需补款组数 count，以及补款金额最大的组编号 largest，同额取编号最小者。',
    shuffled(rows,draw),data=>{
      const fee=301650-14000;
      const weight=total(data,r=>r.seats*r.days);
      const lines=data.map(r=>{
        const numerator=fee*r.seats*r.days;
        return {...r,part:Math.floor(numerator/weight),remainder:numerator%weight};
      }).sort((a,b)=>b.remainder-a.remainder || cmp(a.team,b.team));
      const extra=fee-total(lines,r=>r.part);
      for (const line of lines.slice(0,extra)) line.part++;
      assert.equal(total(lines,r=>r.part),fee);
      const due=lines.filter(r=>r.part>r.paid)
        .sort((a,b)=>(b.part-b.paid)-(a.part-a.paid) || cmp(a.team,b.team));
      const dueFen=total(due,r=>r.part-r.paid);
      const refundFen=total(lines,r=>Math.max(0,r.paid-r.part));
      assert.equal(dueFen-refundFen,fee-total(lines,r=>r.paid));
      assert(extra>0 && refundFen>0);
      return {dueFen,refundFen,count:due.length,largest:due[0].team};
    });
}

{
  const draw=random(60405);
  const initial=seq(16,i=>({no:'I'+pad(i+1),v:1,fen:draw(6500,87000)*(i%5===2?-1:1),
    vat:[6,9,13][draw(0,2)],ok:i!==3}));
  const updates=[0,2,3,7,8,12,14].map(i=>({...initial[i],v:2,fen:initial[i].fen+draw(-4500,4500),ok:i!==7 && i!==14}));
  updates.push({...updates[1],v:3,fen:-15875});
  add('ledger-6',
    '税务台账导出含多次更正。no 为票号，v 是版本号，fen 是含税人民币分，vat 是百分比税率（13 表示 13%），ok 表示当前版本有效。按票号只保留最大版本的整行，再剔除无效票，旧版不恢复。负数是红票，应冲减收入及税额。先对每张有效票的含税金额绝对值除以（1 + 税率），四舍五入到整数分，再恢复正负号得到不含税额；税额等于含税额减不含税额。请给出有效票数 count（含红票）、有效红票数 credits、冲减后的不含税合计 netFen、税额合计 taxFen、含税合计 grossFen，三项金额均为整数分。',
    shuffled([...initial,...updates],draw),data=>{
      const active=latest(data).filter(r=>r.ok);
      const netFen=total(active,({fen,vat})=>{
        const denominator=100+vat;
        return Math.sign(fen)*Math.floor((Math.abs(fen)*200+denominator)/(2*denominator));
      });
      const grossFen=total(active,r=>r.fen);
      return {count:active.length,credits:active.filter(r=>r.fen<0).length,netFen,taxFen:grossFen-netFen,grossFen};
    });
}

{
  const draw=random(75614);
  const rows=[15,16,17].flatMap(d=>[-7,-5,0,1,3,5,8].map((tz,i)=>{
    const must=[0,2,5].includes(i);
    const start=(13+tz)*60+15*(must?draw(-2,1):draw(-6,6));
    const end=start+15*(must?draw(8,11):draw(4,8));
    assert(start>=0 && end<1440);
    return {d,p:'P'+(i+1),tz,s:time(start),e:time(end),must};
  }));
  add('schedule-5',
    '为跨区团队选一次连续 60 分钟的线上例会。附表 d 是同月日期数字，p 是人员代码，tz 是当地相对 UTC 的整数小时偏移，s 和 e 为当地当天可用窗口起止时间，must 为是否必须参加。各窗口换算到 UTC 后仍在同一日期。只有整场落在窗口内才算可参加，允许恰好从 s 开始或到 e 结束。候选开始时间按 UTC 每 15 分钟一档。必须覆盖所有必到者，再最大化全程可参加的人数；同人数选最早的日期和时刻。给出 day（日期整数）、utc（开始时刻 HH:mm）、count（含必到者的总人数）与 people（所有可全程参加的人员代码数组，按代码升序）。',
    shuffled(rows,draw),data=>{
      const choices=[];
      for (const day of new Set(data.map(r=>r.d))) {
        const entries=data.filter(r=>r.d===day);
        for(let t=0;t<=1380;t+=15) {
          const fits=r=>t+r.tz*60>=minutes(r.s) && t+r.tz*60+60<=minutes(r.e);
          if (!entries.filter(r=>r.must).every(fits)) continue;
          const people=entries.filter(fits).map(r=>r.p).sort();
          choices.push({day,utc:time(t),count:people.length,people});
        }
      }
      return choices.sort((a,b)=>b.count-a.count || a.day-b.day || cmp(a.utc,b.utc))[0];
    });
}

{
  const draw=random(65128);
  const rows=seq(19,i=>{
    const ready=510+draw(0,58)*5;
    return {job:'J'+pad(i+1),ready:time(ready),due:time(ready+draw(7,26)*5),min:draw(2,7)*5,
      rank:draw(1,3),cancel:[1,5,12].includes(i)};
  });
  add('schedule-6',
    '维修台一人从 08:30 开工，12:00 至 13:00 休息，其余时间工作至清单完成。job 为工单，ready 为最早开工时间，due 为承诺完成时间，min 为所需分钟数，rank 越小优先级越高，cancel 为真则取消。工单不可拆分或抢占。每次空闲时仅考虑已到 ready 且能在下次休息前做完的工单，允许 12:00 恰好完工。先按 rank 升序，再按 due 早者优先，仍同按 job 升序。没有可做工单时逐分钟等待，午休期间不接单。给出最后完工时刻 finish（HH:mm）、逾期工单数 late、各单逾期分钟合计 delay（逾期按完工减 due 的正数，含午休时间）与延误最久的工单编号 worst，并列取编号最小者。',
    shuffled(rows,draw),data=>{
      const pending=data.filter(r=>!r.cancel).sort((a,b)=>a.rank-b.rank || cmp(a.due,b.due) || cmp(a.job,b.job));
      const done=[];
      let t=510;
      while(pending.length) {
        if (t===720) t=780;
        const index=pending.findIndex(r=>minutes(r.ready)<=t && (t>=780 || t+r.min<=720));
        if (index<0) { t++; continue; }
        const [r]=pending.splice(index,1);
        t+=r.min;
        done.push({job:r.job,delay:Math.max(0,t-minutes(r.due))});
      }
      assert(t<1440 && done.some(r=>r.delay));
      done.sort((a,b)=>b.delay-a.delay || cmp(a.job,b.job));
      return {finish:time(t),late:done.filter(r=>r.delay>0).length,delay:total(done,r=>r.delay),worst:done[0].job};
    });
}

{
  const draw=random(82236);
  const initial=seq(18,i=>({no:'S'+pad(i+1),v:1,shop:'ABCD'[i%4],qty:draw(2,8),
    price:draw(1300,6599),back:draw(0,2),ok:i!==5}));
  const updates=[0,3,5,10,12,16].map(i=>({...initial[i],v:2,back:draw(0,initial[i].qty),ok:i!==10}));
  updates.push({...updates[0],v:3,shop:'C',back:0});
  add('tables-5',
    '连锁店结算销售提成。附表 no 为销售单号，v 为版本，shop 为门店代码，qty 为售出件数，price 为每件含税实收分数，back 为其中已全额退款的件数，ok 表示单据是否有效。每单先按最大版本覆盖整行（门店也可能变更），再忽略无效单。同店所有有效单汇总净销量与退款后净收入。各店分别按本店净收入的 3% 计算提成并向下取整到分，再汇总。请给出净销量合计 units、按 A、B、C、D 顺序排列的门店净收入整数分数组 byShop、提成总分数 bonusFen 及净收入最高的门店代码 top（同额取字母序最小者）。',
    shuffled([...initial,...updates],draw),data=>{
      const active=latest(data).filter(r=>r.ok);
      const stores=['A','B','C','D'];
      const byShop=stores.map(shop=>total(active.filter(r=>r.shop===shop),r=>(r.qty-r.back)*r.price));
      const units=total(active,r=>r.qty-r.back);
      const bonusFen=total(byShop,n=>Math.floor(n*3/100));
      assert(bonusFen<Math.floor(total(byShop,n=>n)*3/100));
      return {units,byShop,bonusFen,top:stores[byShop.indexOf(Math.max(...byShop))]};
    });
}

{
  const draw=random(90286);
  const rows=['A','B','C','D','E'].flatMap(sku=>[
    ['count',draw(15,35)],['in',draw(4,12)],['out',draw(5,10)],
    ['count',draw(16,33)],['out',draw(2,9)],['hold',draw(1,6)],
  ].map(([op,n],i)=>({sku,seq:i+1,op,n})));
  add('tables-6',
    '盘点后生成补货建议。附表 sku 为商品代码，seq 为同一商品的事件顺序号，op 为操作，n 为件数。按商品分别按 seq 从小到大处理。count 是实盘结果，直接覆盖此前的在库件数；in 增加入库，out 减少在库，hold 是额外预留，累计后只从期末在库件数中扣一次得到可用量。期初在库和预留均为 0。可用量严格低于 15 件才需补货，对每种需补货商品，按每箱 8 件，订使到货后该商品可用量至少为 24 件的最少整箱数。请给出按 A、B、C、D、E 顺序的期末可用量整数数组 available、需补货商品的代码数组 reorder（按字母升序）、合计订购箱数 boxes 和到货后所有商品的可用总件数 after。',
    shuffled(rows,draw),data=>{
      const items=[...new Set(data.map(r=>r.sku))].sort();
      const available=items.map(sku=>{
        let stock=0,held=0;
        for (const {op,n} of data.filter(r=>r.sku===sku).sort((a,b)=>a.seq-b.seq)) {
          if (op==='count') stock=n;
          if (op==='in') stock+=n;
          if (op==='out') stock-=n;
          if (op==='hold') held+=n;
        }
        return stock-held;
      });
      const order=available.map(n=>n<15?Math.ceil((24-n)/8):0);
      const boxes=total(order,n=>n);
      const reorder=items.filter((_,i)=>order[i]>0);
      assert(reorder.length>0 && reorder.length<items.length);
      return {available,reorder,boxes,after:total(available,n=>n)+boxes*8};
    });
}

{
  const draw=random(31458);
  const rows=seq(16,i=>({plan:'P'+pad(i+1),zone:'NESW'[i%4],cost:draw(7,18)*50,
    hours:draw(2,8),reach:draw(12,42)*5,ok:![2,9,12].includes(i)}));
  add('decision-5',
    '社区服务周在不同片区征集项目。附表 plan 为项目代码，zone 为片区，cost 为执行费用元，hours 为占用志愿工时，reach 为预计覆盖人数，ok 表示是否已获许可。仅可选择获许可的项目，每个项目均不可拆分或重复选择。片区内活动场地冲突，每个片区至多选一项，且必须覆盖片区 N。总支出不超过 2300 元，总工时不超过 17。不同片区覆盖人数可直接相加。目标依次为覆盖人数最多、总支出最低、总工时最少，仍相同则取升序代码拼接后字典序最小的方案。给出所选项目代码升序数组 chosen、覆盖总人数 people、支出总元数 cost、总工时 hours 和剩余预算元数 left。',
    shuffled(rows,draw),data=>{
      const choices=[];
      const zones=[...new Set(data.map(r=>r.zone))];
      function visit(i,chosen,cost,hours,people) {
        if (cost>2300 || hours>17) return;
        if (i===zones.length) {
          choices.push({chosen:[...chosen].sort(),people,cost,hours,left:2300-cost});
          return;
        }
        const zone=zones[i];
        if (zone!=='N') visit(i+1,chosen,cost,hours,people);
        for (const row of data.filter(r=>r.ok && r.zone===zone)) {
          visit(i+1,[...chosen,row.plan],cost+row.cost,hours+row.hours,people+row.reach);
        }
      }
      visit(0,[],0,0,0);
      return choices.sort((a,b)=>b.people-a.people || a.cost-b.cost || a.hours-b.hours ||
        cmp(a.chosen.join(''),b.chosen.join('')))[0];
    });
}

{
  const draw=random(46197);
  const rows=['K','L','M','N','P','Q'].flatMap(code=>{
    const fee=draw(5,15)*10;
    return ['A','B','C'].map(zone=>({code,zone,fee,cap:draw(42,100),unit:draw(3,10),days:draw(1,4)}));
  });
  add('decision-6',
    '给三个仓库安排调拨，A 需 48 件、B 需 72 件、C 需 56 件。每仓只能由一家承运商整批配送，一家承运商最多服务两个仓。表中 code 是承运商代码，zone 是仓库，cap 是该线路的独立容量件数，unit 是每件运费元，days 是到货天数。每条选中线路都必须容量充足且在 3 天内到货（含 3 天）。fee 为该承运商的一次性提货费，同一家服务两仓只收一次。目标依次为含提货费总价最低、最晚到货天数最小，仍同则取按 A、B、C 顺序拼接承运商代码后字典序最小的方案。给出三个仓的承运商代码数组 carriers（按 A、B、C 顺序，保留重复代码）、提货费合计 pickup、含提货费总价 cost（均为整数元）、最晚到货天数 days。',
    shuffled(rows,draw),data=>{
      const demand={A:48,B:72,C:56};
      const routes=zone=>data.filter(r=>r.zone===zone && r.days<=3 && r.cap>=demand[zone]);
      const choices=[];
      for (const a of routes('A')) for (const b of routes('B')) for (const c of routes('C')) {
        const legs=[a,b,c];
        const carriers=legs.map(r=>r.code);
        const providers=new Map(legs.map(r=>[r.code,r.fee]));
        if (providers.size<2) continue;
        const pickup=total([...providers.values()],n=>n);
        const cost=pickup+total(legs,r=>r.unit*demand[r.zone]);
        choices.push({carriers,pickup,cost,days:Math.max(a.days,b.days,c.days)});
      }
      assert(choices.length>1);
      return choices.sort((a,b)=>a.cost-b.cost || a.days-b.days ||
        cmp(a.carriers.join(''),b.carriers.join('')))[0];
    });
}

assert.deepEqual(tasks.map(t=>t.id),['ledger','schedule','tables','decision'].flatMap(d=>[d+'-5',d+'-6']));
const args=process.argv.slice(2);
if (args.length) {
  assert.deepEqual(args,['--write'],'Expected no arguments or --write');
  writeFileSync(path,JSON.stringify(tasks,null,2)+'\n');
}
assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),tasks);
console.log('Operations rows verified for 8 deterministic tables and their independently calculated answers.');
