// Deterministic synthetic stress cases. Each reference function accepts only the
// public input rows and can be run unmodified as a QuickJS function body.
const seq=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
function drawFrom(seed){
  let state=seed;
  return (a,b)=>{
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return a+Math.floor(state/4294967296*(b-a+1));
  };
}

function water(rows){
  const memo=new Map();
  function solve(i,tank,mode,starts,locked){
    if(i===rows.length)return tank===6&&mode===0?{cost:0,ties:1,plan:''}:null;
    const key=[i,tank,mode,starts,locked].join('/');
    if(memo.has(key))return memo.get(key);
    const r=rows[i];
    let best=null;
    for(let m=0;m<=r.limit;m++){
      const launch=mode===0&&m>0;
      if(Math.abs(m-mode)>1||(locked&&m===0)||(launch&&starts===5))continue;
      const end=tank+[0,3,6][m]-r.need;
      if(end<r.floor||end>12)continue;
      const tail=solve(i+1,end,m,starts+Number(launch),launch);
      if(!tail)continue;
      const cost=tail.cost+[0,5,9][m]*r.rate+(launch?31:0)+Math.abs(mode-m)*4+end;
      if(!best||cost<best.cost)best={cost,ties:tail.ties,plan:'ABC'[m]+tail.plan};
      else if(cost===best.cost)best.ties+=tail.ties;
    }
    memo.set(key,best);
    return best;
  }
  return solve(0,6,0,0,false);
}

function tender(rows){
  const lots=Array.from({length:8},()=>[]);
  for(const r of rows)lots[r.lot-1].push(r);
  const used=[0,0,0,0,0];
  let count=0,cost=Infinity,ties=0,plan='';
  function bid(i,last,amount,quality,emission,code){
    if(emission>68||quality+12*(8-i)<70)return;
    if(i===8){
      const firms=used.filter(n=>n>0).length;
      if(firms!==4)return;
      count++;
      const total=amount+firms*17-used.filter(n=>n===3).length*22;
      if(total===cost){
        ties++;
        if(code<plan)plan=code;
      }else if(total<cost){
        cost=total;ties=1;plan=code;
      }
      return;
    }
    for(const r of lots[i]){
      const k=r.firm.charCodeAt(0)-65;
      if(r.firm===last||used[k]>=3||((k===1&&used[3])||(k===3&&used[1])))continue;
      used[k]++;
      bid(i+1,r.firm,amount+r.fee,quality+r.q,emission+r.co2,code+r.firm);
      used[k]--;
    }
  }
  bid(0,'',0,0,0,'');
  return {count,cost,ties,plan};
}

function dock(rows){
  const live=[...new Map([...rows].sort((a,b)=>a.v-b.v).map(r=>[r.id,r])).values()]
    .filter(r=>r.on);
  const free=[0,0,0],type=[0,0,0],loads=[0,0,0],late=[],first=[];
  let penalty=0,end=0;
  while(live.length){
    let winner=null;
    for(const job of live)for(let d=0;d<3;d++){
      if(job.zone===d+1)continue;
      const gap=type[d]&&type[d]!==job.kind?6:2;
      const len=job.dur+(d===2?3:0);
      let start=Math.max(job.at,type[d]?free[d]+gap:0);
      const window=50+20*d;
      if(start<window+25&&start+len>window)start=window+25;
      const rank=[start,-job.rank,job.due,job.id,d];
      let i=0;
      while(winner&&rank[i]===winner.rank[i]&&i<5)i++;
      if(!winner||rank[i]<winner.rank[i])winner={rank,job,d,finish:start+len};
    }
    const {job,d,finish}=winner;
    live.splice(live.indexOf(job),1);
    if(first.length<10)first.push(job.id);
    type[d]=job.kind;free[d]=finish;loads[d]++;
    end=Math.max(end,finish);
    if(finish>job.due){
      penalty+=(finish-job.due)*job.rank;
      late.push(job.id);
    }
  }
  return {loads,first,end,penalty,late:late.sort((a,b)=>a-b)};
}

function binding(rows){
  const memo=new Map();
  function pack(i,k,last){
    if(k===9)return i===rows.length?{cost:0,ties:1,cuts:[]}:null;
    const key=[i,k,last].join('/');
    if(memo.has(key))return memo.get(key);
    let pages=0,color=0,best=null;
    for(let j=i;j<Math.min(i+11,rows.length);j++){
      const row=rows[j];
      pages+=row.pages;color+=Number(row.color);
      if(pages>168)break;
      if(row.glue||j-i+1<4||pages<62||Math.abs(last-pages)>44&&k>0)continue;
      const tail=pack(j+1,k+1,pages);
      if(!tail)continue;
      const film=color?42+3*(j+1-i-color):0;
      const cost=tail.cost+film+Math.ceil(pages/16)*16-pages+
        (k?Math.abs(last-pages):0)+(j+1<rows.length?row.split:0);
      if(!best||cost<best.cost)best={cost,ties:tail.ties,cuts:[j+1,...tail.cuts]};
      else if(cost===best.cost)best.ties+=tail.ties;
    }
    memo.set(key,best);
    return best;
  }
  return pack(0,0,0);
}

function benefits(rows){
  const owners=[[],[],[],[]],paid=[0,0,0,0],spent=[0,0,0,0],expired=[0,0,0,0];
  const compare=(a,b)=>a.end-b.end||a.id-b.id;
  let pooled=0,short=0;
  for(const r of [...rows].sort((a,b)=>a.day-b.day||a.id-b.id)){
    for(let k=0;k<4;k++){
      while(owners[k][0]?.end<r.day)expired[k]+=owners[k].shift().amount;
    }
    const k=r.who-1;
    if(r.kind==='发'){
      owners[k].push({id:r.id,end:r.day+r.days-1,amount:r.money});
      owners[k].sort(compare);
      continue;
    }
    let left=Math.floor(r.money*4/5);
    const max=left;
    for(const batch of owners[k]){
      const take=Math.min(left,batch.amount);
      spent[k]+=take;batch.amount-=take;left-=take;
    }
    if(r.kind==='共'&&left){
      const shared=owners.flatMap((list,a)=>a===k?[]:list.map(item=>({a,item})))
        .sort((x,y)=>compare(x.item,y.item));
      let canGive=Math.min(left,500);
      for(const {a,item} of shared){
        const take=Math.min(canGive,item.amount);
        item.amount-=take;spent[a]+=take;left-=take;pooled+=take;canGive-=take;
      }
    }
    if(left)short++;
    paid[k]+=r.money-max+left;
  }
  const remain=owners.map(q=>q.reduce((s,v)=>s+v.amount,0));
  return {paid,spent,expired,remain,pooled,short};
}

function rail(rows){
  const bins=['A','B','C'].map(k=>rows.filter(v=>v.line===k).sort((x,y)=>x.n-y.n));
  // Elapsed service time depends only on the prefix lengths. The switch fee
  // changes the objective, never the duration.
  const times=bins.map(q=>q.reduce((s,j)=>[...s,s[s.length-1]+j.dur],[0]));
  const memo=new Map();
  function visit(a,b,c,last,doubled){
    if(a+b+c===30)return {cost:0,ties:1,plan:''};
    const key=[a,b,c,last,doubled].join('/');
    if(memo.has(key))return memo.get(key);
    const ns=[a,b,c];
    let best=null;
    for(let k=0;k<3;k++){
      if(k===last&&doubled)continue;
      const j=bins[k][ns[k]];
      if(!j||j.minPrev>ns[(k+2)%3])continue;
      const finish=times[0][a]+times[1][b]+times[2][c]+j.dur;
      const after=[a,b,c];after[k]++;
      if(Math.max(...after)-Math.min(...after)>4)continue;
      const tail=visit(...after,k,k===last);
      if(!tail)continue;
      const fee=last<0||k===last?0:k===(last+1)%3?5:9;
      const cost=tail.cost+fee+j.w*Math.max(finish-j.due,0);
      if(!best||cost<best.cost)best={cost,ties:tail.ties,plan:j.line+tail.plan};
      else if(cost===best.cost)best.ties+=tail.ties;
    }
    memo.set(key,best);
    return best;
  }
  return visit(0,0,0,-1,false);
}

function make(index,domain,question,rows,solver){
  const expected=solver(rows);
  if(!expected||'cost' in expected&&!Number.isSafeInteger(expected.cost))throw Error('Infeasible stress case');
  const fields=Object.fromEntries(Object.entries(expected).map(([key,v])=>
    [key,Array.isArray(v)?'integer[]':typeof v==='string'?'string':'integer']));
  const id='ops-5-'+index;
  return {id,track:'ops',stage:5,split:index<=3?'dev':'hold',task:{id,domain,level:'moderate',question,rows,fields},expected};
}

export function stress(){
  const draw=drawFrom(481513);
  const grid=seq(42,i=>({hour:i+1,need:draw(1,5),rate:draw(1,8),floor:draw(0,3),limit:i===41?0:draw(1,5)===5?1:2}));
  // Terminal stock equals starting stock. Align total demand to the plant's batch size.
  grid[15].need+=(3-grid.reduce((s,v)=>s+v.need,0)%3)%3;
  const offers=seq(40,i=>({lot:1+Math.floor(i/5),firm:'ABCDE'[i%5],fee:draw(75,117),q:draw(4,12),co2:draw(3,14)}));
  const requests=seq(54,i=>seq(i%3===1?3:i%3===2?2:1,j=>({id:i+1,v:j+1,on:draw(0,5)>0,
    zone:draw(0,3),at:draw(0,175),dur:draw(5,16),due:draw(50,225),rank:draw(1,4),kind:draw(1,3)})))
    .flat().map((r,i)=>[i*41%109,r]).sort(([a],[b])=>a-b).map(pair=>pair[1]);
  const articles=seq(70,i=>({n:i+1,pages:draw(5,21),color:draw(1,7)===4,glue:i<69&&draw(1,6)===3,split:draw(1,60)}));
  const wallet=seq(132,i=>({id:i+1,day:1+Math.floor(i/6),who:draw(1,4),
    kind:['发','发','共','自','共','自'][draw(0,5)],money:draw(150,3600),days:draw(1,6)}))
    .sort((x,y)=>x.id*47%137-y.id*47%137);
  const trains=seq(30,i=>({line:'CBA'[i%3],n:Math.floor(i/3)+1,minPrev:Math.max(0,Math.floor(i/3)-draw(0,3)),
    dur:draw(2,7),due:draw(3,25)+Math.floor(i/3)*12,w:draw(1,7)}));
  return [
    make(1,'decision',
      '水厂连续运行42小时。初始水量6，初始档位0。每小时选一次档位，按0/1/2分别记A/B/C，产水量依次0/3/6，耗电量0/5/9。档位不能超过该小时 limit，且与上一档（含初始档）的差的绝对值不超过1。从0切到正档计一次启动，此后紧接着的下一小时也必须是正档。全期最多启动5次。每小时末水量等于上小时末水量加本小时产水减需求 need，必须在本小时 floor 至12之间（均含），只检查小时末，禁止溢弃或外购。最后一小时结束时须恰有6且档位为0。每小时费用为耗电量乘 rate 加本小时末水量，再加4倍档位变化绝对值，如启动另收31。求最低总费用 cost、达最低的不同档位序列数 ties、其中字典序最小的42字符序列 plan（按 hour 升序）。',
      grid,water),
    make(2,'decision',
      '八个标段 lot 各选一家供应商 firm，每行是一份有效报价。必须恰用四家不同供应商，单家最多得三段，相邻标段不能同一家，且 B、D 不得同时中标。入选报价的 q 总和至少70、co2 总和不超过68。支出为 fee 合计，每家中标供应商另收一次17元开户费，每家恰得三段的供应商再减22元。给出全部可行方案数 count（标段与供应商对应不同即不同方案），最低支出 cost、达到最低的方案数 ties 和其中字典序最小的8字符供应商序列 plan（按标段1至8直接拼接，无分隔）。',
      offers,tender),
    make(3,'schedule',
      '货场按 id 只留版号 v 最大的整行，然后剔除 on 为 false 的任务，禁止恢复旧版。三个装卸口号为1至3，起初空闲。每轮枚举每个未排任务与每个可用口的组合，zone 等于口号则该组合禁用（0不限）。只追加到该口已排任务末尾，求不早于到达分钟 at 的最早合法开工时刻。上一个任务的 kind 与本单相同则完工后至少间隔2分钟，不同则6分钟，首单无间隔。1至3号口分别在[50,75)、[70,95)、[90,115)停工，间隔可与停工重叠，作业不能中断，时长 dur 分钟但3号口另加3分钟。全局只选一个组合，先按开工时刻升序，再按 rank 降序、due 升序、id 升序、口号升序。安排后更新该口并继续直至排完。求按口号顺序的单数 loads、前10次选中的任务 id 数组 first（选中顺序）、最后完工分钟 end、完工超过 due 的 id 数组 late（升序），及各单逾期分钟数乘本单 rank 的总和 penalty（提前不抵）。',
      requests,dock),
    make(4,'decision',
      '期刊按 n 升序将全部文章连续分成9册，文章不可拆。每册4至11篇且合计62至168页（均含），相邻两册页数相差不能超过44。标 glue=true 的文章必须与紧跟的下一篇装入同册。每册需缴补白费，金额为把本册 pages 总数补到16的倍数所需增加的最少页数（已整除则为0）。只要本册有 color=true 的彩页文章，就另缴42加本册非彩页文章篇数的3倍。每两册之间加收前册末篇的 split 值以及这两册原始页数差的绝对值。所有页数限制和比较均按原始页数。求最低总费用 cost、达到该费用的不同分法数 ties，以及其中按整数逐项比较字典序最小的各册末篇编号数组 cuts（按册顺序，含最后一册）。',
      articles,binding),
    make(5,'ledger',
      '四个家庭成员 who=1至4的券包从空开始，金额为分。流水按 day 升序、同日按唯一 id 升序。发表示在该成员账户新增一张面额 money 的券，含发放日在内有效 days 天，过期日开门即作废。其余两类均为消费，消费行 days 没作用。每笔最多抵扣 money 的80%向下取整到分，先用自己账户，按最早失效日、再按发券流水 id 升序，允许拆券，尽量用足。自类只用自己的券；共类在自己用完仍未达抵扣上限时，可再从其余三人未过期的券合并按上述排序继续抵扣，该笔外借抵扣合计最多500分。消费余额由消费者现金支付。给出按成员1至4顺序的现金实付 paid、本人原有券被抵扣总额 spent（含借给别人）、过期作废总额 expired、最后一天结束时仍有效的余额 remain（次日才过期的仍计入）。另求全期借用他人券总额 pooled，及实际抵扣未达该笔80%取整上限的消费笔数 short。',
      wallet,benefits),
    make(6,'schedule',
      '货运站从第0分钟起逐列发出全部列车，不空等、不并行，每列耗时 dur。三队 line 为A、B、C，各队严格按 n 升序出队。发出一列前，该队的前置队伍至少已有 minPrev 列完成，A的前置是C，B的前置是A，C的前置是B。连续三列不能全来自同队，每次出队后三队已出队列数的最大值与最小值之差不超过4。每列完工超出 due 的分钟数乘 w 为罚金，未超为0。从上一列切到不同队另收费，A到B、B到C、C到A各5元，反向各9元。首列无切换费，切换不耗时。求罚金加切换费的最低总额 cost、达到最低的不同出队序列数 ties 及其中字典序最小的30字符队名串 plan（按出队顺序无分隔）。',
      trains,rail)
  ];
}
