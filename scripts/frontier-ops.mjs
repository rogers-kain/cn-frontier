// Synthetic work records. Answers are recomputed locally and never added to task.
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const asc=(a,b)=>a-b;
const lt=(a,b)=>a<b?-1:a>b?1:0;
const by=(key)=>(a,b)=>lt(a[key],b[key]);
const round=(x,d)=>Math.floor((x+d/2)/d);
const wrap=(stage,index,domain,question,rows,expected)=>{
  const id='ops-'+stage+'-'+index;
  const fields=Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,
    (typeof (Array.isArray(v)?v[0]:v)==='string'?'string':'integer')+(Array.isArray(v)?'[]':'')]));
  return {id,track:'ops',stage,split:index===3?'hold':'dev',
    task:{id,domain,level:'moderate',question,rows,fields},expected};
};

function first() {
  const returns=[ [3,2,1,1100],[5,1,0,850],[7,4,2,1200],[8,8,0,450],[11,3,1,975],
    [15,9,5,1090],[17,2,0,1325],[19,3,1,625] ].map(([id,count,broken,price])=>({id,count,broken,price}));
  const invoices=returns.map(r=>r.price*(r.count-r.broken));
  const net=invoices.map(n=>n>=3000?n-round(7*n,100):n);
  const refunds=sum(net);
  const a=wrap(1,1,'ledger',
    '回收活动每个站点一行。按 id 为站号，count 为送回件数，broken 是其中破损不计价的件数，price 为每件回收价（分）。按站算完好品原值，原值至少3000分的站扣7%服务费，逐站对费用四舍五入到分，其余免扣。全场净支出仅为各站完好品原值减服务费。给出扣费站号 charged（升序），服务费总分数 fees、净支出总分数 net、净支出最高的站号 peak（同额选小号）。',
    returns,{charged:returns.filter((r,i)=>net[i]!==invoices[i]).map(r=>r.id),fees:sum(invoices)-refunds,
      net:refunds,peak:returns[net.indexOf(Math.max(...net))].id});
  const jobs=[[5,19,2],[0,11,3],[2,7,3],[18,16,1],[25,6,1],[42,8,2],[11,13,2],[10,7,3]]
    .map(([arrival,duration,priority],i)=>({id:i+1,arrival,duration,priority}));
  const order=[],finish=[];
  let time=0;
  while(order.length<jobs.length){
    const queue=jobs.filter(x=>!order.includes(x.id));
    time=Math.max(time,Math.min(...queue.map(x=>x.arrival)));
    const next=queue.filter(j=>j.arrival<=time).sort((x,y)=>x.priority-y.priority||x.arrival-y.arrival||x.id-y.id)[0];
    order.push(next.id);
    time+=next.duration;
    finish[next.id-1]=time;
  }
  const b=wrap(1,2,'schedule',
    '一名工程师从第0分钟起处理工单。arrival 是到达分钟，duration 是耗时分钟。每次空闲就从已到达（含当前分钟）但未处理的任务里选 priority 数字最小的，平级先看谁早到，再选 id 小的。不中断正在处理的任务，不留转场时间。给出处理顺序 order（工单 id 数组），各单完成分钟 finish（按 id 升序），等待开始超过15分钟的 id 数组 overdue（升序），以及所有工单开始前等待的总分钟数 wait。',
    jobs,{order,finish,overdue:jobs.filter((j,i)=>finish[i]-j.arrival-j.duration>15).map(j=>j.id),wait:sum(finish)-sum(jobs.map(j=>j.arrival+j.duration))});
  const rates=[[26,8,9],[37,13,7],[19,7,12],[41,14,10],[29,11,13],[23,9,8],[48,16,6]]
    .map(([per,seats,minutes],i)=>({id:i+1,per,seats,minutes}));
  const options=[];
  for(const x of rates)for(const y of rates)if(x.id<y.id&&x.seats+y.seats>=23&&Math.max(x.minutes,y.minutes)<=11){
    const cost=x.per*x.minutes+y.per*y.minutes-(x.minutes===y.minutes?35:0);
    options.push({ids:[x.id,y.id],cost,spare:x.seats+y.seats-23});
  }
  options.sort((x,y)=>x.cost-y.cost||x.spare-y.spare||lt(x.ids.join(),y.ids.join()));
  const c=wrap(1,3,'decision',
    '景区接驳同时租恰好两辆不同的车送23人。单车限载 seats 人，单程 minutes 分钟，每分钟收费 per 元，按每辆车各自单程时长结算，与载客量无关。两车都须在11分钟内（含）到达。若单程时长相同，则合计费用再减35元。可空座。按无序车辆组合统计可行数 count，选合计费用最少、其次空座最少、再次按升序车号对的字典序最小者。给出所选车号 ids（升序整数数组）、合计费用 cost 和空座数 spare。',
    rates,{count:options.length,...options[0]});
  return [a,b,c];
}

function second() {
  const forms=seq(42,i=>seq(1+(i*7+2)%3,j=>({id:i+100,v:j+1,
    site:(i*7+j)%4+1,day:(i*3+j*4)%19+1,status:(i+j*3)%6?'有效':'撤回',units:1+(i*19+j*13)%57})))
    .flat().map((r,i)=>[i*37%89,r]).sort((a,b)=>a[0]-b[0]).map(p=>p[1]);
  const recent=[...new Map([...forms].sort(by('v')).map(r=>[r.id,r])).values()].filter(r=>r.day<=14&&r.status==='有效');
  const totals=seq(4,i=>sum(recent.filter(r=>r.site===i+1).map(r=>r.units)));
  const a=wrap(2,1,'tables',
    '站点申领记录。每个申请 id 只采纳版号 v 最高的一整行，然后仅保留 day 不晚于14且 status 为有效的申请。即使新版被淘汰也不得回用旧版。给出有效申请数 count；按站号 site 1至4顺序的申领量 units 合计数组 totals；申领量最高的3条有效申请 id 数组 top（按单条申领量降序、同量按 id 升序）；各站独立库存均为180，给出无法足量供应的站号数组 short（升序）及所有缺口合计 gap，不得跨站调拨。',
    forms,{count:recent.length,totals,top:recent.sort((x,y)=>y.units-x.units||x.id-y.id).slice(0,3).map(r=>r.id),
      short:seq(4,i=>i+1).filter(i=>totals[i-1]>180),gap:sum(totals.map(x=>Math.max(0,x-180)))});
  const parts=seq(16,i=>({id:16-i,count:1+i*5%7,unit:390+i*83%827,refund:i%4===0?1:0}));
  const base=parts.map(r=>r.count*r.unit);
  const total=sum(base);
  const coupons=base.map(v=>Math.floor(v*3917/total));
  const extras=seq(16,i=>i).sort((i,j)=>base[j]*3917%total-base[i]*3917%total||parts[i].id-parts[j].id).slice(0,3917-sum(coupons));
  for(const i of extras)coupons[i]++;
  const payouts=parts.map((r,i)=>Math.floor((base[i]-coupons[i])*r.refund/r.count));
  const b=wrap(2,2,'ledger',
    '同一订单全额支付后发生部分退货。每行是货号 id、原购数量 count、单价 unit（分）和退回数量 refund。整单3917分优惠按退货前各行原价占比摊到各行，先各自向下取整，再按未取整份额的小数部分从大到小逐行补1分直至分完（并列时先小货号）。退款按该行折后总价乘以退回数量占原数量的比例，每行向下取整到分，不重新分摊。求原总价 gross、得到额外1分优惠的货号数组 bonus（分配顺序）、各行优惠数组 coupons（按货号升序）、退款总额 refund 和退款后商家实收 net，金额均用分。',
    parts,{gross:total,bonus:extras.map(i=>parts[i].id),coupons:[...coupons].reverse(),refund:sum(payouts),net:total-3917-sum(payouts)});
  const arrivals=seq(20,i=>({id:20-i,at:(i*31+5)%79,len:5+(i*17)%11}));
  const free=[0,0,0],assigned=[],end=[],starts=[];
  for(const j of [...arrivals].sort((x,y)=>x.at-y.at||x.id-y.id)){
    const times=free.map((t,i)=>{
      const s=Math.max(j.at,t);
      return i===1&&s<55&&s+j.len>32?55:s;
    });
    const start=Math.min(...times),k=times.indexOf(start);
    starts[j.id-1]=start;
    assigned[j.id-1]=k+1;
    end[j.id-1]=start+j.len;
    free[k]=start+j.len+2;
  }
  const c=wrap(2,3,'schedule',
    '充电站有编号1、2、3的三个接口，从0分钟开始可用，2号口在[32,55)暂停充电。每辆车于 at 分钟到达，连续充电 len 分钟。按到达先后（同分按 id 小的在前）依次预约，每辆车只考虑追加在各口已有预约之后的最早合法开始时刻，选能最早开始的口，若并列选编号小的。不能早于到达，不能中断，每次充电结束后该口需空出2分钟，这2分钟可以与暂停时段重合。给出每车使用的接口 assigned、开始时刻 starts（均按车号升序排列），最后一辆完成充电时刻 finish，不算结束后的空档；给出需等待至少10分钟的车号数组 delay（升序）。',
    arrivals,{assigned,starts,finish:Math.max(...end),delay:arrivals.filter(j=>starts[j.id-1]>=j.at+10).map(j=>j.id).sort(asc)});
  return [a,b,c];
}

// Compare complete plans using the business objectives, then the stable tie break.
function choose(plans) {
  plans.sort((x,y)=>x.cost-y.cost||lt(x.plan,y.plan));
  return {cost:plans[0].cost,plan:plans[0].plan,ties:plans.filter(p=>p.cost===plans[0].cost).length};
}

function third(){
  const events=seq(18,i=>({day:i+1,inbound:5+i*17%36+(i>=16?33:0),life:2+i*5%4,need:6+i*19%31,
    priority:i%4===1?8:0}));
  let stock=[],loss=0,gap=0,urgentGap=0;
  const shortages=[];
  for(const e of events){
    loss+=sum(stock.filter(s=>s.exp<=e.day).map(s=>s.qty));
    stock=stock.filter(s=>s.exp>e.day);
    stock.push({day:e.day,qty:e.inbound,exp:e.day+e.life});
    stock.sort((x,y)=>x.exp-y.exp||x.day-y.day);
    let demand=e.need+e.priority;
    for(const s of stock){
      const take=Math.min(s.qty,demand);s.qty-=take;demand-=take;
    }
    gap+=demand;
    urgentGap+=Math.max(0,demand-e.need);
    if(demand)shortages.push(e.day);
  }
  const a=wrap(3,1,'tables',
    '冷库期初为空。每日先丢弃寿命已满的批次（入库日 day 加寿命 life 的当天开门即过期），再入库 inbound 件，然后先发 priority 件急需品，再发 need 件常规品，两类需求独立相加。发货按最早到期优先，到期日相同选较早入库，尽量发足，不足部分作废不递延。求全期过期总件数 loss、两类合计缺货件数 gap、其中急需缺货件数 urgentGap、有缺货的日期数组 shortages（升序）、第18天发完后尚有余货的各批入库日 dates 和对应件数 left（按入库日升序，不提前丢弃次日过期品）。',
    events,{loss,gap,urgentGap,shortages,dates:stock.filter(s=>s.qty).map(s=>s.day).sort(asc),
      left:stock.filter(s=>s.qty).sort(by('day')).map(s=>s.qty)});
  const orders=[[8,0,45,2,1],[12,7,29,5,2],[5,17,36,4,2],[7,0,41,3,1],[16,15,58,5,3],[9,4,37,3,3],[4,28,48,4,2]]
    .map(([len,ready,due,weight,ink],i)=>({job:'ABCDEFG'[i],len,ready,due,weight,ink}));
  const plans=[];
  function walk(todo,plan,time,ink,cost){
    if(!todo.length)plans.push({plan,cost});
    for(const j of todo){
      let t=Math.max(time+(ink&&j.ink!==ink?3:0),j.ready);
      if(t<32&&t+j.len>24)t=32;
      t+=j.len;
      walk(todo.filter(x=>x!==j),plan+j.job,t,j.ink,cost+Math.max(0,t-j.due)*j.weight);
    }
  }
  walk(orders,'',0,0,0);
  const b=wrap(3,2,'schedule',
    '一台打印机从第0分钟开始，7单各印一次，按任意排列逐单最早开印。时长 len 分钟，不早于 ready；[24,32) 禁止打印，不可中断。若与上一单 ink 不同，上单印完后至少间隔3分钟再打印，这段间隔可以与禁印或等待重叠。首单无需间隔。每单罚金为超过 due 的完成分钟数乘 weight，未逾期罚金0。求最少总罚金 cost、达到最小值的排列数 ties，以及其中字典序最小的工单序列 plan（直接拼接 job，不加分隔）。',
    orders,choose(plans));
  const bids=seq(14,i=>({job:'ABCDEFGHIJKLMN'[i],start:i*5%21,len:2+i*17%7,score:4+i*11%16,channel:i%3}));
  const sets=[];
  for(let mask=0;mask<1<<14;mask++){
    const chosen=bids.filter((_,j)=>mask>>j&1);
    if(chosen.length!==5||new Set(chosen.map(x=>x.channel)).size!==3)continue;
    const s=[...chosen].sort(by('start'));
    if(s.some((x,j)=>j&&s[j-1].start+s[j-1].len>x.start))continue;
    sets.push({plan:chosen.map(x=>x.job).join(''),cost:-sum(chosen.map(x=>x.score))});
  }
  const best=choose(sets);
  const c=wrap(3,3,'decision',
    '一间直播室选择恰好5个节目并覆盖 channel 的三种取值各至少一次。每个节目最多选一次，占用区间为 [start,start+len)，任意两场不能重叠，首尾相接可行。求可行组合数 count（不区分排列），最高总 score 值 points，取得最高分的组合数 ties，以及其中把 job 代码升序拼接后字典序最小的字符串 plan。',
    bids,{count:sets.length,points:-best.cost,ties:best.ties,plan:best.plan});
  return [a,b,c];
}

function fourth(){
  // Memoized future value plus multiplicity of optimal continuations.
  function optimize(rows,start,next,final){
    const memo=new Map();
    function visit(i,state){
      if(i===rows.length)return final(...state)?{cost:0,ties:1,plan:''}:null;
      const key=[i,...state].join('/');
      if(memo.has(key))return memo.get(key);
      let best=null;
      for(const [name,fee,after] of next(rows[i],...state)){
        const sub=visit(i+1,after);
        if(!sub)continue;
        const cost=fee+sub.cost,plan=name+sub.plan;
        if(!best||cost<best.cost)best={cost,plan,ties:sub.ties};
        else if(cost===best.cost){
          best.ties+=sub.ties;
          if(plan<best.plan)best.plan=plan;
        }
      }
      memo.set(key,best);
      return best;
    }
    return visit(0,start);
  }
  const grid=seq(24,i=>({hour:i,need:1+(i*17+2)%6,rate:2+(i*13)%9,green:(i*7)%5,cap:6+i%3}));
  const a=wrap(4,1,'ledger',
    '工厂逐小时购电。电池初始4度，上限8度，24小时后恰为4度。每小时只选一次操作：A 放电2度，B 不动作，C 充电2度。电量不能越界，连续两小时不能一充一放（可连续充或连续放，隔一个B即可换向）。全天最多充电6次。小时净需求为 need 减 green，再加充电量或减放电量。净需求为负时多余电丢弃，不卖电；否则全额购电，购电量不得超过 cap。每度价 rate，每次充或放另付1元，B 无附费。求最小全天费用 cost、达到最小值的不同操作串数量 ties，以及其中字典序最小的24字符操作串 plan（按 hour 递增）。',
    grid,optimize(grid,[4,0,0],(r,s,last,n)=>{
      const choices=[];
      for(const d of [-2,0,2]){
        const buy=Math.max(0,r.need-r.green+d);
        if(s+d<0||s+d>8||d*last<0||buy>r.cap||d===2&&n===6)continue;
        choices.push([d<0?'A':d?'C':'B',buy*r.rate+(d?1:0),[s+d,d,n+(d===2?1:0)]]);
      }
      return choices;
    },s=>s===4));
  const stops=seq(10,i=>({code:'ABCDEFGHIJ'[i],x:i*7%13+1,y:i*17%11+1,ready:i*9%19,due:17+i*7%31,weight:1+i%3}));
  const memo=new Map();
  const hub={x:0,y:0};
  const walk=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
  function tour(mask,last,t){
    const here=stops[last]??hub;
    if(mask===1023)return {cost:t+walk(here,hub),ties:1,plan:''};
    const key=(mask*11+last)*512+t;
    if(memo.has(key))return memo.get(key);
    let best=null;
    for(let i=0;i<10;i++)if(!(mask>>i&1)){
      if((i===4&&!(mask&1))||(i===9&&!(mask&8))||(i===7&&!(mask&4)))continue;
      const s=stops[i];
      const done=Math.max(s.ready,t+walk(here,s))+2;
      const tail=tour(mask|1<<i,i,done);
      const cost=tail.cost+s.weight*Math.max(0,done-s.due);
      if(!best||cost<best.cost)best={cost,ties:tail.ties,plan:s.code+tail.plan};
      else if(cost===best.cost)best.ties+=tail.ties;
    }
    memo.set(key,best);return best;
  }
  const b=wrap(4,2,'schedule',
    '配送员从第0分钟原点(0,0)出发，各点恰服务一次，最后返回原点。两点间行程为 x 坐标差的绝对值加 y 坐标差的绝对值（分钟）。到达每站后在不早于 ready 的最早时刻开始服务，固定2分钟，完成后立即出发。须先A后E、先D后J、先C后H，不要求相邻。每站超出 due 的服务完成分钟数乘 weight 为罚分，未逾期为0。总成本是最后回原点的时刻加所有罚分。求最低成本 cost、达到最低的路线数量 ties（仅按访问站序区分）及其中字典序最小的站序 plan（直接拼接 code，无原点）。',
    stops,tour(0,10,0));
  const rota=seq(21,i=>({day:i+1,A:2+i*11%7,B:3+i*13%8,C:1+i*17%9,off:i%4===0?'C':i%6===1?'B':'无'}));
  const c=wrap(4,3,'decision',
    '连续21天每天由A、B、C三家供应商中的一家供货，各家恰好供7天。表中三列为当日各家价格，off 为当天不可选的供应商，“无”则均可。不得连续三天用同一家，也不允许连续三天出现先换到另一家又立即换回原家的情况。当天与前一天供应商不同则另收3元换线费（首日免收），若前一天是C且今天是A，再额外收4元。第7、14、21天的供应商必须三家各出现一次。求最低总费用 cost、达到最低费用的供货方案数 ties 和其中字典序最小的21字符供应商序列 plan（按日期升序）。',
    rota,optimize(rota,[0,0,'','',0],(r,x,y,last,before,used)=>{
      const out=[];
      for(const v of 'ABC'){
        if(v===r.off||v===before)continue;
        const a=x+(v==='A'),b=y+(v==='B'),bit=1<<'ABC'.indexOf(v);
        if(a>7||b>7||r.day-a-b>7||r.day%7===0&&used&bit)continue;
        const fee=r[v]+(last&&last!==v?3:0)+(last==='C'&&v==='A'?4:0);
        out.push([v,fee,[a,b,v,last,r.day%7===0?used|bit:used]]);
      }
      return out;
    },()=>true));
  return [a,b,c];
}

export function operations(){
  return [...first(),...second(),...third(),...fourth()];
}
