// Fresh synthetic records. The runner receives only item.task at inference.
// Each operational solver is a standalone synchronous function of frozen rows.
function entry(letter,stage,domain,question,fields,expected,rows){
  const id='confirm-work-'+letter;
  return {id,stage,split:'confirm',track:rows?'ops':'desk',
    task:{id,domain,level:'moderate',question,fields,...(rows?{rows}:{})},expected};
}

function admissions(){
  const question=[
    '请按本次轮训的正式通知整理名册。报名截止 10:00（含），只处理截止前已收到的报名和更正。同一人取最后一次有效提交，撤回也算提交。重报的报名时间按重报时刻。下述时间均为当天。',
    '08:00 通知：仅已通过基础考核者可入选。按分数降序，同分按报名时间先后，再按姓名代号字母升序。逐人录取，同组最多两人，跳过已满的组，录满四人即止。',
    '09:50 盖章补充：总名额改为五人；蓝组本轮至多一人；基础考核尚未通过但有导师签字的学员视为符合资格。其余条款不变。09:58 讨论稿建议撤销组别限制，尚未通过。',
    '报名表依次为代号、组别、分数、报名时间、基础考核（免指未通过但导师已签字，缺指未通过且无签字）。',
    'A 红 86 08:05 过；B 蓝 97 08:12 过；C 蓝 93 08:09 免；D 红 91 08:15 过；E 红 91 08:17 免；F 绿 89 08:22 缺；G 绿 90 08:29 过；H 黄 90 08:29 过；I 黄 95 08:31 过；J 蓝 99 08:34 缺。',
    '追加记录：09:38 I 撤回；09:40 F 更新为绿组 92 分、导师签字但基础未过；09:44 B 撤回；10:00 B 重报蓝组 93 分、基础通过；10:01 D 撤回。',
    '依次给出入选代号数组 selected（按录取顺序）、符合资格但未入选的候补代号数组 waiting（含因组满跳过者，按上述分数、时间和代号排序）、截止时仍在报名但不符合资格的代号数组 rejected（字母升序）、入选总分 total。'
  ].join('\n');
  return entry('a',3,'reading',question,{selected:'string[]',waiting:'string[]',rejected:'string[]',total:'integer'},
    {selected:['C','F','D','E','G'],waiting:['B','H','A'],rejected:['J'],total:457});
}

function readings(rows){
  const latest=new Map();
  for(const r of rows){
    const k=r.site*100+r.hour;
    if(!latest.has(k)||latest.get(k).rev<r.rev)latest.set(k,r);
  }
  const blocks=[],counts=[];
  for(let site=1;site<=5;site++){
    let count=0;
    for(let hour=0;hour<=13;hour++){
      const group=[0,1,2,3].map(i=>latest.get(site*100+hour+i));
      if(group.some(r=>!r.valid))continue;
      const sum=group.reduce((s,r)=>s+r.value,0);
      if(sum>=260&&group.every(r=>r.value>=45)){
        blocks.push({site,hour,sum});
        count++;
      }
    }
    counts.push(count);
  }
  blocks.sort((a,b)=>b.sum-a.sum||a.hour-b.hour||a.site-b.site);
  const {site,hour,sum}=blocks[0];
  return {counts,site,hour,sum,distinct:new Set(blocks.flatMap(b=>[0,1,2,3].map(i=>b.site*100+b.hour+i))).size};
}

function stations(){
  const rows=[];
  for(let site=1;site<=5;site++)for(let hour=0;hour<=16;hour++){
    for(let rev=1;rev<=1+Number((site+hour)%3===0)+Number((site+hour)%9===0);rev++){
      rows.push({site,hour,rev,value:36+(site*13+hour*23+rev*19+hour*site)%62,valid:(site*3+hour+rev)%11!==0});
    }
  }
  rows.sort((a,b)=>(a.rev*13+a.site*11+a.hour*17)%31-(b.rev*13+b.site*11+b.hour*17)%31);
  return entry('b',3,'tables',
    '五个站各记录第0至16小时读数。每站每小时只取 rev 最高的版本。该版 valid 为 false 则该小时缺测，不能用旧版补。每站取连续四个整点（小时编号相邻），四次均有效、每次 value 至少45且合计至少260即为一次预警。允许重叠，按起点分别计次。给出各站预警次数 counts（按 site 从1至5），四次合计最高的预警所在站 site、起始小时 hour、四次合计 sum（并列先选较早起点，再选较小站号），以及所有预警合计覆盖的不同站点小时对数 distinct（同站同小时只计一次，不同站分别计）。',
    {counts:'integer[]',site:'integer',hour:'integer',sum:'integer',distinct:'integer'},readings(rows),rows);
}

function tickets(){
  const question=[
    '结算客服首次回复时效。周五和下周一均营业，周末全天休息。每天计时区间为 08:45 至 12:00、13:30 至 17:15。区间均含开始、不含结束。自受理至首次人工回复计营业分钟，自动回复不算。若尚无人工回复，计到下周一 15:00。扣除等待客户材料的营业分钟，重叠暂停只扣一次。内部转派不暂停。每个时间前最近的星期标记持续有效，直至下一个星期标记。',
    '普通单限时180分钟，加急单限时90分钟。以统计截止时最终核定的级别覆盖全程，恰好达限不算超时。记录按来源列出，后文的更正取代相应原记录。',
    '甲 普通：周五 15:20 受理，16:00 自动回复；周一 10:15 人工回复。周五 16:40 至周一 09:10 等材料。',
    '乙 加急：周五 11:40 受理，13:35 转派，15:10 人工回复。周五 11:55 至 13:45、13:38 至 14:00 分别等两份材料。',
    '丙 普通：周六 10:00 受理，12:00 自动回复。周一 09:05 至 10:45 等材料，周一 12:00 人工回复。',
    '丁 加急：周一 11:30 受理，11:59 自动回复，14:30 内部转派，仍未人工回复。周一 12:05 至 13:40 等材料。',
    '戊 加急：周五 16:50 受理，周一 09:50 人工回复，无暂停。',
    '更正：甲全程按加急结算。乙的人工回复应为周五 15:15。丙周一等待材料结束时间应为 10:50，级别核定为加急。',
    '按甲乙丙丁戊顺序输出净计时分钟数组 elapsed、超时单号数组 late（仅用单字，保持上述顺序）、恰好达限的单号数组 exact（同序）、所有单超出限时的分钟总和 excess、仍无人工回复的单数 pending。'
  ].join('\n');
  return entry('c',4,'service',question,{elapsed:'integer[]',late:'string[]',exact:'string[]',excess:'integer',pending:'integer'},
    {elapsed:[145,90,90,110,90],late:['甲','丁'],exact:['乙','丙','戊'],excess:75,pending:1});
}

function credits(rows){
  let wallet=[],expired=0;
  const paid=[],short=[];
  for(let day=1;day<=10;day++){
    const today=rows.filter(r=>r.day===day);
    for(const r of today)if(r.last)wallet.push({...r});
    wallet.sort((a,b)=>a.last-b.last||a.id-b.id);
    let left=900;
    for(const bill of today.filter(r=>!r.last).sort((a,b)=>a.id-b.id)){
      const due=Math.floor((bill.amount*35+50)/100);
      let funded=0;
      for(const lot of wallet){
        const part=Math.min(due-funded,lot.amount,left);
        funded+=part;
        lot.amount-=part;
        left-=part;
      }
      if(funded<due)short.push(bill.id);
    }
    paid.push(900-left);
    for(const lot of wallet)if(lot.last===day)expired+=lot.amount;
    wallet=wallet.filter(r=>r.last>day);
  }
  const open=wallet.filter(r=>r.amount>0).sort((a,b)=>a.id-b.id);
  return {paid,short,expired,lots:open.map(r=>r.id),balances:open.map(r=>r.amount)};
}

function wallet(){
  const rows=[[1,1,940],[1,4,730],[2,4,520],[4,4,1020],[5,7,680],[6,7,640],[7,7,310],
    [8,9,980],[9,12,815],[10,12,630],[10,11,540]].map(([day,last,amount],i)=>({id:i+1,day,last,amount}));
  for(let i=0;i<28;i++)rows.push({id:i+20,day:1+i*7%10,last:0,amount:150+(i*313+70)%1200});
  rows.sort((a,b)=>a.id*17%53-b.id*17%53);
  return entry('d',4,'ledger',
    '社区补贴账户第1天前为空，表中金额 amount 均为分。last 大于0的行是补贴批次，在 day 日开账全部到账，最后可用日为 last（含当日）。last 为0的行是消费单。同日消费单按 id 升序结算，不按行序。每单应补金额为消费额的35%，逐单四舍五入到分。每天实际补贴合计上限900分，用不完的日限额不结转。用账户内最早到期的批次优先付款，同到期日先用 id 小者，可拆分。限额或余额不足时尽量补，缺口不递延。每天结账时作废当日到期的全部余款。输出第1至10天每天实补分数 paid、所有实补低于应补的消费单 id 数组 short（含零补，按结算顺序）、截至第10天结账累计作废分数 expired、结账后仍有余额的批次号 lots（升序）及对应余款分数 balances。',
    {paid:'integer[]',short:'integer[]',expired:'integer',lots:'integer[]',balances:'integer[]'},credits(rows),rows);
}

function tours(rows){
  const home={x:0,y:0};
  const walk=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
  let count=0,points=-1,finish=Infinity,ties=0,plan='';
  function visit(prev,t,score,cold,path){
    if(cold>2||cold+7-path.length<2)return;
    if(path.length===7){
      const end=t+walk(prev,home);
      if(end>95||!path.includes('B'))return;
      count++;
      if(score>points||(score===points&&end<finish)){
        points=score;finish=end;plan=path;ties=1;
      }else if(score===points&&end===finish){
        ties++;
        if(path<plan)plan=path;
      }
      return;
    }
    for(const r of rows){
      if(path.includes(r.id)||(prev.cold&&r.cold)||(r.id==='J'&&!path.includes('E')))continue;
      const start=Math.max(r.open,t+walk(prev,r));
      if(start+r.work>r.close)continue;
      visit(r,start+r.work,score+r.points+(start<=r.open+5?4:0),cold+Number(r.cold),path+r.id);
    }
  }
  visit(home,0,0,0,'');
  return {count,points,finish,ties,plan};
}

function courier(){
  const rows=[
    [2,4,0,34,3,8,false],[5,7,16,50,5,13,false],[3,9,8,37,4,16,true],[10,3,35,78,3,13,false],
    [4,3,0,49,5,11,false],[1,8,18,57,4,15,true],[8,9,24,72,6,10,false],[6,4,37,73,4,14,true],
    [7,1,47,81,5,12,false],[9,6,31,75,4,15,false],[2,1,52,92,4,15,true],[6,8,17,65,3,9,false]
  ].map(([x,y,open,close,work,points,cold],i)=>({id:'ABCDEFGHIJKL'[i],x,y,open,close,work,points,cold}));
  return entry('e',5,'schedule',
    '一辆配送车第0分钟从原点(0,0)出发，访问恰好七个不同站点后回到原点，不晚于第95分钟。两点间行驶分钟为横坐标差的绝对值加纵坐标差的绝对值。到站早于 open 就等到 open，否则立刻开始服务，耗时 work 分钟，必须在 close 或之前完成。各站必须尽早出发，不可自行等待。必须访问 B；如访问 J 则须在它之前已访问 E。所访站中恰好两个 cold 为 true，且这两站不得在访问顺序中相邻。每站得 points 分，若开始服务时刻不晚于 open 加5分钟，另加4分。给出所有可行站序数 count、最高总分 points、在最高分下最早回到原点的分钟 finish、同时达到这两层最优的站序数 ties、这些站序中字母字典序最小者 plan（顺次拼接站号，不加分隔符）。',
    {count:'integer',points:'integer',finish:'integer',ties:'integer',plan:'string'},tours(rows),rows);
}

function batches(rows){
  const mass=[0],memo=new Map();
  for(const r of rows)mass.push(mass.at(-1)+r.weight);
  function solve(i,j,b){
    if(b<0||b>j-i-1)return null;
    if(j-i===1)return {count:1,cost:0,ties:1,code:''};
    const key=[i,j,b].join('/');
    if(memo.has(key))return memo.get(key);
    let best=null;
    for(let k=i+1;k<j;k++){
      const x=mass[k]-mass[i],y=mass[j]-mass[k],gap=Math.abs(x-y);
      const seam=rows[k-1];
      for(let m=0;m<=1;m++){
        if(!m&&gap>seam.limit)continue;
        const fee=m?x+y+seam.extra:2*(x+y)+gap;
        for(let n=0;n<=b-m;n++){
          const l=solve(i,k,n),r=solve(k,j,b-m-n);
          if(!l||!r)continue;
          if(!best)best={count:0,cost:Infinity,ties:0,code:''};
          best.count+=l.count*r.count;
          const cost=l.cost+r.cost+fee;
          if(cost>best.cost)continue;
          const code=String(k).padStart(2,'0')+'AB'[m]+l.code+r.code;
          if(cost<best.cost){best.cost=cost;best.code=code;best.ties=0;}
          if(code<best.code)best.code=code;
          best.ties+=l.ties*r.ties;
        }
      }
    }
    memo.set(key,best);
    return best;
  }
  return solve(0,rows.length,5);
}

function blend(){
  const rows=[8,4,10,6,7,10,4,8,7,5,9,6,11,7,4,8,10,6]
    .map((weight,i)=>({id:i+1,weight,limit:7+i*13%21,extra:17+i*7%19}));
  return entry('f',5,'decision',
    '18批原料按 id 升序排成一列。每次将两个相邻的连续段合并，重量相加，直到只剩整段。若左段末批为 k，右段首批为 k+1，则查原表 id=k 的参数。设两段重量为 x、y。A 工艺仅在 |x−y| 不大于 limit 时允许，费用为 2×(x+y)+|x−y|。B 工艺无重量限制，费用为 x+y+extra。全程必须恰好用五次 B。单批不发生费用。按合并树及每个节点所用工艺区分方案，互不相干的合并谁先执行不影响方案。编码方式：单批为空串，其余先写该段最后一次合并的 k（十进制两位，左补0）及工艺字母，再依次拼接左段编码、右段编码。给出合法方案总数 count、最低总费用 cost、达到最低费用的方案数 ties、所有最低费用方案中字典序最小的完整编码 code。计数取精确整数，不取模。',
    {count:'integer',cost:'integer',ties:'integer',code:'string'},batches(rows),rows);
}

export function confirmOffice(){
  return [admissions(),stations(),tickets(),wallet(),courier(),blend()];
}
