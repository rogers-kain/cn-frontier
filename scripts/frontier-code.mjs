import assert from 'node:assert/strict';

// The runner passes only task to the solver. Two implementations must agree
// before a case enters either the public examples or the hidden test suite.
const int='integer', nums='integer[]', strs='string[]';
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const unique=xs=>[...new Set(xs)];
const sortNum=(a,b)=>a-b;
const range=n=>Array.from({length:n},(_,i)=>i);
const table=(keys,sets)=>sets.map(s=>s.split(' ').map(row=>{
  const parts=row.split('/');
  const names=keys.split(' ');
  assert.equal(parts.length,names.length);
  return Object.fromEntries(names.map((key,i)=>[key,/^\d+$/.test(parts[i])?Number(parts[i]):parts[i]]));
}));

export function programming() {
  const collection=[];
  function add(stage,split,id,description,fields,inputs,solve,verify){
    const question='实现可复用的 JavaScript 函数体，唯一参数 rows 是只读数组，必须 return 指定字段对象。'+description;
    assert.ok(inputs.length>=6);
    assert.equal(unique(inputs.map(r=>JSON.stringify(r))).length,inputs.length);
    const cases=inputs.map(rows=>{
      rows.forEach(Object.freeze);
      Object.freeze(rows);
      const output=solve(rows);
      assert.deepEqual(output,verify(rows),id+' independent check');
      assert.deepEqual(Object.keys(output).sort(),Object.keys(fields).sort());
      assert.ok(JSON.stringify(output).length<=500);
      for(const [k,type] of Object.entries(fields)){
        const value=output[k];
        assert.ok(type===int?Number.isSafeInteger(value):Array.isArray(value)&&
          value.every(x=>type===nums?Number.isSafeInteger(x):typeof x==='string'));
      }
      return {rows,output};
    });
    const task={id,domain:'logic',level:'moderate',question,fields,examples:cases.slice(0,2)};
    assert.ok(Buffer.byteLength(JSON.stringify(task))<10000);
    collection.push({id,track:'code',stage,split,task,hidden:cases.slice(2)});
  }

  add(1,'dev','code-revisions',
    '修复订单日志回放。输入按到达顺序排列，每行含订单号 id、整数版本 v 和金额 cents。每个订单只看最大版本，同版本取最后到达者。金额为负代表撤销，零仍有效。返回有效订单号升序数组 ids、有效金额之和 total，以及最终被撤销的不同订单数 cancelled。',
    {ids:nums,total:int,cancelled:int},table('id v cents',[
      '1/2/20 1/1/50 4/1/X','2/1/X 2/1/0 3/1/7','8/2/X 8/1/6 8/2/X',
      '12/1/0 3/1/21 3/2/4 3/1/5','4/3/4 4/3/X 6/3/10 4/2/9',
      '1/1/X 1/3/5 1/2/X 4/1/X 4/2/0','9/5/11 9/4/X 9/5/66 9/6/X 7/3/X'
    ]).map(rs=>rs.map(r=>({...r,cents:r.cents==='X'?-1:r.cents}))),
    rows=>{
      const last=new Map();
      for(const r of rows) if(!last.has(r.id)||last.get(r.id).v<=r.v) last.set(r.id,r);
      const active=[...last.values()].filter(r=>r.cents>=0);
      return {ids:active.map(r=>r.id).sort(sortNum),total:sum(active.map(r=>r.cents)),cancelled:last.size-active.length};
    },rows=>{
      const ids=[];let total=0,cancelled=0;
      for(const id of unique(rows.map(r=>r.id)).sort(sortNum)){
        const same=rows.filter(r=>r.id===id);
        const {cents}=same.findLast(r=>r.v===Math.max(...same.map(x=>x.v)));
        if(cents<0) cancelled++; else {ids.push(id);total+=cents;}
      }
      return {ids,total,cancelled};
    });

  add(1,'dev','code-duration',
    '修复耗时字段解析。每行 raw 为字符串，去掉两端空白后，必须完整匹配无符号十进制整数加 ms 或 s，允许前导零。仅 s 可带小数点和一到三位小数，点前必须有数字。单位小写，无内部空白，整数部分不超过六位。返回有效项按原顺序换算成整数毫秒的数组 values、无效行的从零开始下标 bad 和有效总毫秒 total。',
    {values:nums,bad:nums,total:int},[
      ['2s',' 019ms ','1.2s','x'],['0.035s','4.0ms',' 0s'],['.5s','+1s','1e3ms','1.s','10MS'],
      ['2.009s','000101ms','0000000s'],['  11.01s  ','1 s','1.2345s',''],
      ['0s','0ms','1.001s','2.09s','5.7s'],['-1ms','9ss','3ms!','000123.000s']
    ].map(xs=>xs.map(raw=>({raw}))),
    rows=>{
      const values=[],bad=[];
      rows.forEach(({raw},i)=>{
        const m=/^([0-9]{1,6})(?:ms|(?:\.([0-9]{1,3}))?s)$/.exec(raw.trim());
        if(!m) bad.push(i);
        else values.push(m[0].endsWith('ms')?+m[1]:1000*m[1]+Number((m[2]??'').padEnd(3,'0')));
      });
      return {values,bad,total:sum(values)};
    },rows=>{
      const values=[],bad=[];
      const digits=(s,n)=>s.length>0&&s.length<=n&&[...s].every(c=>c>='0'&&c<='9');
      for(const [i,{raw}] of rows.entries()){
        const s=raw.trim(),ms=s.endsWith('ms'),body=s.slice(0,ms?-2:-1),pieces=body.split('.');
        if(s.endsWith('s')&&digits(pieces[0],6)&&(pieces.length===1||(!ms&&pieces.length===2&&digits(pieces[1],3))))
          values.push(Math.round(Number(body)*(ms?1:1000)));
        else bad.push(i);
      }
      return {values,bad,total:values.reduce((a,b)=>a+b,0)};
    });

  add(1,'hold','code-probes',
    '监控采样按到达顺序给出，设备 key 为单个大写字母，状态 ok 为布尔值。各设备独立计数。连续失败恰到第三次时报警，持续失败不重复报警，成功后重置。返回按报警顺序的设备数组 alarms，及最终仍处于连续三次或更多失败状态的设备数组 down（字母升序）。',
    {alarms:strs,down:strs},['AAAa','ABABABBA','ABaBBAAA','XXXXxXXX','abc','ZZZAAABBBaaabZ','AAaABBAaB']
      .map(s=>[...s].map(c=>({key:c.toUpperCase(),ok:c===c.toLowerCase()}))),
    rows=>{
      const state={},alarms=[];
      for(const {key,ok} of rows){
        state[key]=ok?0:(state[key]??0)+1;
        if(state[key]===3) alarms.push(key);
      }
      return {alarms,down:Object.keys(state).filter(k=>state[k]>=3).sort()};
    },rows=>{
      const sequence=k=>rows.filter(r=>r.key===k).map(r=>r.ok?'Y':'N').join('');
      const events=[];
      for(const key of unique(rows.map(r=>r.key))){
        const positions=rows.flatMap((r,i)=>r.key===key?[i]:[]);
        for(const m of sequence(key).matchAll(/N{3,}/g)) events.push([positions[m.index+2],key]);
      }
      return {alarms:events.sort((a,b)=>a[0]-b[0]).map(e=>e[1]),down:unique(rows.map(r=>r.key)).filter(k=>/NNN$/.test(sequence(k))).sort()};
    });

  add(2,'dev','code-import',
    '修复旧导入器 line.split(";")。每行 line 是独立记录，分号分隔任意多个字段，保留空字段和所有空格。普通字段不得含双引号。引号字段必须从字段首字符的双引号开始，内部两个连续双引号解码为一个双引号，可含分号，闭引号后只能是分号或行末。不合法整行丢弃。返回各合法行的字段数量 sizes、按行和列顺序展平的字符串数组 cells、非法行的零基下标 bad。',
    {sizes:nums,cells:strs,bad:nums},[
      ['a;b;"c;d"','"x"q'],[';"a""b";','x"y'],[';;','""',''],['"','"""','""""','"a;"b'],
      ['"ab" ;q','  abc ;" ";"  x"'],['"";A;"b"";c";','a;;b;"x'],['";";"q";;','""z','z;"ok";bad"']
    ].map(xs=>xs.map(line=>({line}))),
    rows=>{
      const cells=[],sizes=[],bad=[];
      rows.forEach(({line},i)=>{
        const parts=[];let v='',mode=0,valid=true;
        for(const c of line){
          if(mode===1){if(c==='"') mode=2;else v+=c;}
          else if(c===';'){parts.push(v);v='';mode=0;}
          else if(c==='"'&&mode===2){v+=c;mode=1;}
          else if(c==='"'&&!v) mode=1;
          else if(c==='"'||mode===2){valid=false;break;}
          else v+=c;
        }
        if(!valid||mode===1) bad.push(i);
        else {parts.push(v);cells.push(...parts);sizes.push(parts.length);}
      });
      return {sizes,cells,bad};
    },rows=>{
      const cells=[],sizes=[],bad=[];
      for(const [i,{line}] of rows.entries()){
        const scan=/("(?:""|[^"])*"|[^";]*);/y,s=line+';',record=[];
        while(scan.lastIndex<s.length){
          const m=scan.exec(s);
          if(!m) break;
          record.push(m[1].startsWith('"')?m[1].slice(1,-1).replaceAll('""','"'):m[1]);
        }
        if(scan.lastIndex!==s.length) bad.push(i);
        else {sizes.push(record.length);cells.push(...record);}
      }
      return {sizes,cells,bad};
    });

  add(2,'dev','code-queue',
    '模拟初始为空的打印队列，按行执行。op 为 put 时，整数任务 id 若已在队列，仅更新 priority 并保留初次入队顺序，否则入队。drop 删除指定任务，不存在则忽略。run 取出并移除优先级数值最高者，同分选最早入队者，队空时输出 -1。移除后重新加入视作新任务。drop 和 run 的 priority 无意义，run 的 id 无意义。返回每次 run 的结果 ran 和最终按出队顺序的任务号 pending。',
    {ran:nums,pending:nums},['12 23 R','R 24 34 29 24','12 32 D1 12 R','D2 R R','52 43 53 33 R R',
      '41 32 24 R 35 22 R R','11 11 11 R R 31 21 11 D3'].map(s=>s.split(' ').map(x=>({
      op:x==='R'?'run':x[0]==='D'?'drop':'put',id:x==='R'?0:+x[x[0]==='D'?1:0],priority:+x[0]?+x[1]:0}))),
    rows=>{
      const q=new Map(),ran=[];
      const first=()=>[...q.keys()].sort((a,b)=>q.get(b)-q.get(a));
      for(const {op,id,priority} of rows){
        if(op==='put') q.set(id,priority);
        if(op==='drop') q.delete(id);
        if(op==='run'){ran.push(first()[0]??-1);q.delete(ran.at(-1));}
      }
      return {ran,pending:first()};
    },rows=>{
      const q=[],ran=[];
      function pop(){
        if(!q.length) return -1;
        let k=0;
        for(let i=1;i<q.length;i++) if(q[i].p>q[k].p) k=i;
        return q.splice(k,1)[0].id;
      }
      for(const {op,id,priority:p} of rows){
        const i=q.findIndex(x=>x.id===id);
        if(op==='run') ran.push(pop());
        else if(op==='put'){if(i<0) q.push({id,p});else q[i].p=p;}
        else if(i>=0) q.splice(i,1);
      }
      return {ran,pending:range(q.length).map(pop)};
    });

  add(2,'hold','code-coverage',
    '修复维护窗口统计。每行 start 和 end 是同一天内的整数分钟，0≤start<end≤1440，区间左闭右开。所有 on 窗口的并集减去所有 off 窗口的并集得到有效时间，行序无关。重叠或相接的有效段合并。返回按开始时刻排列的段端点展平数组 spans、有效总分钟 total、最长有效段的开始分钟 first（并列取最早，无有效段为 -1）。',
    {spans:nums,total:int,first:int},table('kind start end',[
      'on/2/9 off/5/6','on/1/3 on/3/5','off/1/10 on/2/9','off/0/2 on/2/3 on/1/8 off/3/7',
      'on/0/1440 off/1/1439 off/5/8','off/10/15 on/18/20 on/1/10 on/9/19 off/3/4','off/0/28'
    ]),rows=>{
      const points=unique(rows.flatMap(r=>[r.start,r.end])).sort(sortNum);
      let total=0,first=-1,best=0;const spans=[];
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],active=rows.filter(r=>r.start<=a&&r.end>a);
        if(!active.length||active.some(r=>r.kind==='off')) continue;
        if(spans.at(-1)===a) spans.pop();else spans.push(a);
        spans.push(b); total+=b-a;
        if(b-spans.at(-2)>best){first=spans.at(-2);best=b-first;}
      }
      return {spans,total,first};
    },rows=>{
      const bits=range(1440).map(t=>rows.reduce((v,r)=>r.start<=t&&t<r.end?Math.max(v,r.kind==='off'?2:1):v,0)===1?'1':'0').join('');
      const runs=[...bits.matchAll(/1+/g)];
      return {spans:runs.flatMap(m=>[m.index,m.index+m[0].length]),total:bits.replaceAll('0','').length,
        first:runs.sort((a,b)=>b[0].length-a[0].length)[0]?.index??-1};
    });

  add(3,'dev','code-cache',
    '实现容量为5的加权 LRU 缓存。按行执行，时间 t 非递减。每行先清除到期时间≤t 的所有项。w=0 表示读取 key，命中将其变为最近使用，不续期，未命中无操作。w>0 表示写入，先删除同名旧值，若 w>5 直接丢弃新值。否则按最久未用优先逐个移除直到能容纳，再把新值作为最近使用项插入，到期时间为 t+ttl。相同 t 按行序区分新旧。返回各次读取的命中标志 hits（1 或 0）、仅因容量不足而移除的键序列 evicted、最后一行后按最久未用到最近使用排列的键 live。',
    {hits:nums,evicted:strs,live:strs},table('t key w ttl',[
      '0/A/3/5 1/B/2/2 2/A/0/0 2/C/1/2 3/B/0/0',
      '0/Z/5/2 2/Z/0/0 2/B/6/3',
      '0/A/1/1 0/B/1/2 0/C/2/8 0/B/0/0 0/E/4/5 1/A/0/0',
      '1/A/2/3 1/B/2/3 1/A/6/9 1/A/0/0 2/C/3/3',
      '2/T/1/3 3/U/3/2 4/T/0/0 5/V/5/6 5/T/0/0',
      '2/A/2/6 2/B/2/7 2/A/3/2 3/C/2/2 3/B/0/0 5/C/0/0',
      '0/Z/0/0 0/A/1/7 0/Z/1/1 0/B/1/3 1/B/0/0 1/A/0/0 1/D/4/3'
    ]),rows=>{
      const q=new Map(),hits=[],evicted=[];
      for(const {t,key,w,ttl} of rows){
        for(const [k,v] of q) if(v.end<=t) q.delete(k);
        const old=q.get(key);
        q.delete(key);
        if(!w){hits.push(+!!old);if(old) q.set(key,old);}
        else if(w<=5){
          while(sum([...q.values()].map(x=>x.w))+w>5){
            const k=q.keys().next().value;evicted.push(k);q.delete(k);
          }
          q.set(key,{w,end:t+ttl});
        }
      }
      return {hits,evicted,live:[...q.keys()]};
    },rows=>{
      let cache=[];
      const hits=[],evicted=[];
      for(const [tick,r] of rows.entries()){
        cache=cache.filter(x=>x.exp>r.t);
        const pos=cache.findIndex(x=>x.k===r.key);
        if(!r.w){hits.push(+(pos!==-1));if(pos!==-1) cache[pos].tick=tick;}
        else {
          if(pos!==-1) cache.splice(pos,1);
          if(r.w<=5) cache.push({k:r.key,tick,w:r.w,exp:r.t+r.ttl});
        }
        cache.sort((a,b)=>a.tick-b.tick);
        while(cache.reduce((n,x)=>n+x.w,0)>5) evicted.push(cache.shift().k);
      }
      return {hits,evicted,live:cache.map(x=>x.k)};
    });

  const graphRows=sets=>sets.map(s=>s.split(' ').map(word=>({
    key:word[0],cost:+word[1],needs:word.slice(2)
  })));
  add(3,'dev','code-build',
    '实现并行构建分析。每行唯一模块 key 为单个大写字母，cost 为正整数工时，needs 字符串每个字母代表一个依赖，空串表示无依赖。依赖可能缺失、成环或指向自身。模块在所有依赖完成后立即开始，独立模块从时刻0开始，无并行上限。不能启动的模块及其所有下游永久阻塞。按完成时刻升序、同时按字母升序返回能完成的模块 done，平行数组 times 为其完成时刻。另返回字母升序的永久阻塞模块 blocked，不列出缺失模块本身。',
    {done:strs,times:nums,blocked:strs},graphRows([
      'C2AB A1 B3','A1B B1A C2 D1C','C8X B1C A2B D4AD','Z5 A5 X1AZ M3',
      'E1BC B2A C1D D1B A3','C3A E2BC F1A D4E A5 B2AF','G2H H1H M2X Z3 Y2Z X3Z Q1Y'
    ]),rows=>{
      const times=new Map();
      for(let i=0;i<rows.length;i++) for(const {key,needs,cost} of rows)
        if([...needs].every(k=>times.has(k))) times.set(key,cost+Math.max(0,...[...needs].map(k=>times.get(k))));
      const done=[...times.keys()].sort().sort((a,b)=>times.get(a)-times.get(b));
      return {done,times:done.map(k=>times.get(k)),blocked:rows.map(r=>r.key).filter(k=>!times.has(k)).sort()};
    },rows=>{
      function finish(k,path){
        const r=rows.find(x=>x.key===k);
        if(!r||path.includes(k)) return Infinity;
        return r.cost+Math.max(0,...[...r.needs].map(v=>finish(v,path+k)));
      }
      const all=rows.map(r=>r.key).sort().map(k=>[k,finish(k,'')]);
      const ok=all.filter(x=>isFinite(x[1])).sort((a,b)=>a[1]-b[1]);
      return {done:ok.map(x=>x[0]),times:ok.map(x=>x[1]),blocked:all.filter(x=>!isFinite(x[1])).map(x=>x[0])};
    });

  add(3,'hold','code-changes',
    '实现按文档独立处理的自动保存。输入事件按时间 t 非递减，同一时间按行序处理。每次事件前，先执行所有到期时刻≤t 的保存，按到期时间升序，同刻按文档 key 字母升序。edit 开启或更新该文档的一轮编辑，保存时刻改为本次 t+4 与本轮第一次编辑时间+9 中较早者。undo 丢弃该文档未保存的一轮，不影响已保存版本。save 立即保存该文档未保存的一轮，无未保存编辑则忽略。保存结束本轮。输入结束后继续处理至所有保存完成。按真实执行顺序返回文档数组 docs、对应保存时刻 times、各次保存包含的 edit 次数 counts。',
    {docs:strs,times:nums,counts:nums},table('t key op',[
      '0/A/edit 3/A/edit 8/B/edit','0/A/edit 1/A/undo 5/A/save',
      '0/B/edit 0/A/edit 4/B/undo 4/A/edit 4/A/save',
      '0/A/edit 3/A/edit 6/A/edit 8/A/edit 9/A/edit',
      '1/C/edit 3/B/edit 3/C/edit 4/B/save 4/B/edit 5/C/undo',
      '0/Z/edit 0/Z/edit 1/Z/save 1/Z/edit 1/Z/undo 1/Z/edit',
      '0/B/edit 1/A/edit 3/B/edit 4/A/edit 5/B/edit 7/A/edit 8/B/edit 9/A/save'
    ]),rows=>{
      const pending=new Map(),docs=[],times=[],counts=[];
      function flush(k,t){
        if(!pending.has(k)) return;
        docs.push(k);times.push(t);counts.push(pending.get(k).n);pending.delete(k);
      }
      function due(t){
        const order=[...pending.keys()].sort().sort((a,b)=>pending.get(a).due-pending.get(b).due);
        for(const k of order) if(pending.get(k).due<=t) flush(k,pending.get(k).due);
      }
      for(const {key:k,t,op} of rows){
        due(t);
        if(op==='save') flush(k,t);
        if(op==='undo') pending.delete(k);
        if(op==='edit'){
          const x=pending.get(k)??{start:t,n:0};
          pending.set(k,{...x,n:x.n+1,due:Math.min(x.start+9,t+4)});
        }
      }
      due(Infinity);return {docs,times,counts};
    },rows=>{
      const events=[];
      for(const k of unique(rows.map(r=>r.key))){
        let edits=[];
        for(const [i,r] of [...rows,{t:Infinity}].entries()){
          if(edits.length){
            const d=Math.min(edits[0]+9,edits.at(-1)+4);
            if(d<=r.t){events.push([d,-1,k,edits.length]);edits=[];}
          }
          if(r.key!==k) continue;
          if(r.op==='edit') edits.push(r.t);
          else {if(r.op==='save'&&edits.length) events.push([r.t,i,k,edits.length]);edits=[];}
        }
      }
      events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||(a[2]<b[2]?-1:a[2]>b[2]?1:0));
      return {docs:events.map(x=>x[2]),times:events.map(x=>x[0]),counts:events.map(x=>x[3])};
    });

  add(4,'dev','code-cpu',
    '修复可抢占的单核任务调度器。每行任务号 id 为不同正整数，release 是到达的非负整数时刻，work 为正整数工作量。时间从0开始。每个整数时刻 t 先纳入该时刻到达者，在全部已到达未完成者中选剩余工作量最小者，同量依次取更早到达、id 更小者。被选任务在 [t,t+1) 工作一单位。无候选则空闲。每次上一单位运行的任务尚未完成但被另一任务替换，计一次抢占。返回按完成顺序的任务数组 done、对应完成时刻 times、抢占总数 preempt 和所有任务等待时长之和 wait。等待等于完成时刻减到达时刻再减工作量。最多20个任务，release 和 work 均不超过一百万。',
    {done:nums,times:nums,preempt:int,wait:int},table('id release work',[
      '1/0/7 2/2/2 3/4/5','7/5/2 6/5/2 3/7/1',
      '8/1000000/1000000 2/0/1','5/3/1 8/0/9 2/1/5 4/2/3 9/3/1',
      '8/0/4 3/1/3 2/2/2 1/3/1','1/4/3 8/1/6 9/2/1 2/1/6',
      '10/7/4 2/7/4 3/8/2 4/11/1 7/22/3 5/0/2'
    ]),rows=>{
      const jobs=rows.map(r=>({...r,left:r.work})),done=[],times=[];
      let t=0,preempt=0,wait=0;
      while(jobs.length){
        t=Math.max(t,Math.min(...jobs.map(j=>j.release)));
        const available=jobs.filter(j=>j.release<=t).sort((a,b)=>a.left-b.left||a.release-b.release||a.id-b.id);
        const first=available[0];
        const dt=Math.min(first.left,...jobs.filter(j=>j.release>t).map(j=>j.release-t));
        first.left-=dt;
        t+=dt;
        wait+=dt*(available.length-1);
        if(!first.left){
          done.push(first.id);times.push(t);jobs.splice(jobs.indexOf(first),1);
        } else if(jobs.some(j=>j.release===t&&j.work<first.left)) preempt++;
      }
      return {done,times,preempt,wait};
    },rows=>{
      const left=rows.map(r=>r.work),done=[],times=[];
      let t=0,prev=-1,preempt=0,wait=0;
      while(done.length<rows.length){
        const active=range(rows.length).filter(i=>left[i]>0&&rows[i].release<=t);
        if(!active.length){t=Math.min(...rows.filter(x=>x.release>t).map(x=>x.release));continue;}
        let x=active[0];
        for(const i of active) if((left[i]-left[x]||rows[i].release-rows[x].release||rows[i].id-rows[x].id)<0) x=i;
        if(prev>=0&&prev!==x&&left[prev]>0) preempt++;
        prev=x;
        const dt=active.length===1&&rows.every(r=>r.release<=t)?left[x]:1;
        left[x]-=dt;t+=dt;
        if(!left[x]){done.push(rows[x].id);times.push(t);wait+=t-rows[x].release-rows[x].work;}
      }
      return {done,times,preempt,wait};
    });

  add(4,'dev','code-bookings',
    '修复录音棚排程。每行预订有唯一大写字母 id、整数起止时刻 start<end、收入 pay（非负整数）、设备模式 mode。最多22条。可任意选择子集，按开始时间排列。相邻预订之间的空闲时间必须至少为0，若模式不同则至少为2。目标先最大化总收入，再最大化录音总时长（不含间隔）。返回最优总收入 pay、对应总时长 minutes、同时达到这两项目标的不同子集数量 ties，以及这些最优方案中按时间拼接 id 字典序最小的方案，拆成单字母数组 ids。允许空方案。',
    {pay:int,minutes:int,ties:int,ids:strs},table('id start end pay mode',[
      'A/0/3/5/P B/3/5/6/Q C/3/4/2/P','B/0/5/5/P A/0/5/5/Q',
      'D/6/8/6/Q C/0/2/2/P B/2/6/6/P A/4/6/6/Q',
      'Z/1/4/4/A B/0/2/2/A A/2/4/2/A X/6/8/0/B',
      'A/0/1/0/Z B/1/2/0/Z C/0/2/0/Z D/4/9/0/Y',
      'F/1/3/3/A E/1/3/3/B D/5/7/2/A B/5/7/2/B C/7/8/1/B A/7/8/1/A',
      'K/0/10/12/Q J/0/2/4/X I/3/6/4/X H/8/12/4/Y G/12/16/1/Y F/14/18/1/Q'
    ]),rows=>{
      const jobs=[...rows].sort((a,b)=>a.start-b.start);
      let pay=0,minutes=0,ties=0,text='';
      for(let mask=0;mask<(1<<rows.length);mask++){
        const s=jobs.filter((_,i)=>mask&(1<<i));
        if(s.some((j,i)=>i&&j.start-s[i-1].end<(j.mode===s[i-1].mode?0:2))) continue;
        const p=sum(s.map(j=>j.pay)),m=sum(s.map(j=>j.end-j.start)),k=s.map(j=>j.id).join('');
        if(p>pay||(p===pay&&m>minutes)){pay=p;minutes=m;ties=1;text=k;}
        else if(p===pay&&m===minutes){ties++;if(k<text) text=k;}
      }
      return {pay,minutes,ties,ids:[...text]};
    },rows=>{
      const memo=new Map();
      function after(prev){
        if(memo.has(prev)) return memo.get(prev);
        const options=[{p:0,m:0,n:1,k:''}];
        for(const r of rows){
          if(prev&&r.start<prev.end+2*Number(r.mode!==prev.mode)) continue;
          const next=after(r);
          options.push({p:r.pay+next.p,m:r.end-r.start+next.m,n:next.n,k:r.id+next.k});
        }
        options.sort((a,b)=>b.p-a.p||b.m-a.m||(a.k<b.k?-1:a.k>b.k?1:0));
        const {p,m,k}=options[0];
        const best={p,m,k,n:sum(options.filter(o=>o.p===p&&o.m===m).map(o=>o.n))};
        memo.set(prev,best);return best;
      }
      const {p,m,k,n}=after(null);
      return {pay:p,minutes:m,ties:n,ids:[...k]};
    });

  add(4,'hold','code-journey',
    '实现班次接驳查询。rows 是不保证有序的单向班次表，班次 id 是唯一大写字母，站名 from 和 to 均是单个大写字母。整数 depart 和 arrive 满足 0≤depart<arrive，票价 fee 为非负整数。旅客从时刻0在 A 站出发，第一次抵达 Z 站就结束。可以等待或重复到站。首班可在0时刻乘坐，换乘必须预留至少2分钟。全程恰有一张可选用的优惠券，可任选一段将该段票价改为向下取整的一半。先求最早抵达，再在最早抵达方案里求最低实付总额，再选乘坐班次数最少的方案，仍相同则在按乘车顺序拼接的班次 id 字符串中字典序取最小。返回抵达时刻 arrival、最低费用 paid 和按乘车顺序的 id 数组 trip。不可达时两数字均为 -1，数组为空。最多26条班次。',
    {arrival:int,paid:int,trip:strs},table('id from to depart arrive fee',[
      'X/A/Z/0/6/8 Y/A/B/0/2/9 U/B/Z/4/5/1',
      'A/A/B/0/5/6 C/B/Z/6/7/1',
      'A/A/B/0/1/10 B/A/B/1/3/2 C/B/Z/5/9/11 D/A/Z/0/10/1',
      'M/A/B/0/1/1 N/B/Z/3/8/3 K/A/Z/0/8/4 G/A/Z/3/8/5',
      'Y/B/Z/8/12/4 A/A/C/0/2/5 B/C/B/4/6/5 H/A/B/0/6/8 C/B/Z/8/12/5',
      'D/A/B/0/1/0 Z/B/A/3/4/0 B/A/D/6/7/0 A/D/Z/9/10/0 X/A/Z/7/11/1',
      'U/D/Z/13/16/2 W/B/D/10/11/1 A/A/B/0/5/16 B/A/C/1/2/4 C/C/B/4/8/10 T/A/D/4/11/19'
    ]),rows=>{
      const options=[];
      function visit(place,t,route){
        if(place==='Z'){
          const fees=route.map(r=>r.fee);
          options.push({arrival:t,paid:sum(fees)-Math.ceil(Math.max(...fees)/2),trip:route.map(r=>r.id)});
          return;
        }
        for(const r of rows) if(r.from===place&&r.depart>=t+2) visit(r.to,r.arrive,[...route,r]);
      }
      visit('A',-2,[]);
      return options.sort((a,b)=>a.arrival-b.arrival||a.paid-b.paid||a.trip.length-b.trip.length||
        (a.trip.join('')<b.trip.join('')?-1:1))[0]??{arrival:-1,paid:-1,trip:[]};
    },rows=>{
      const states=[{where:'A',t:-2,p:0,used:false,k:''}];
      for(const r of [...rows].sort((a,b)=>a.depart-b.depart)){
        const candidates=states.filter(s=>s.where===r.from&&s.t<=r.depart-2&&s.where!=='Z');
        for(const s of candidates){
          const next={where:r.to,t:r.arrive,p:s.p+r.fee,used:s.used,k:s.k+r.id};
          states.push(next);
          if(!s.used) states.push({...next,p:s.p+Math.floor(r.fee/2),used:true});
        }
      }
      let best;
      for(const s of states.filter(s=>s.where==='Z')){
        if(!best||(s.t-best.t||s.p-best.p||s.k.length-best.k.length||(s.k<best.k?-1:0))<0) best=s;
      }
      return best?{arrival:best.t,paid:best.p,trip:[...best.k]}:{arrival:-1,paid:-1,trip:[]};
    });
  return collection;
}
