import assert from 'node:assert/strict';

// Each test has a human-computed target checked against an executable specification.
// Only the first two public cases belong in a request. Everything else stays local.
const int='integer',nums='integer[]',strs='string[]';
const expand=(schema,data)=>data.split(' ').map(s=>{
  const names=schema.split(' '),pieces=s.split('/');
  assert.equal(names.length,pieces.length);
  return Object.fromEntries(names.map((k,i)=>[k,/^-?\d+$/.test(pieces[i])?Number(pieces[i]):pieces[i]]));
});
export function advanced(){
  const collection=[];
  function add(split,id,description,fields,fixtures,reference){
    const cases=fixtures.map(([rows,answers],i)=>{
      rows.forEach(Object.freeze);
      Object.freeze(rows);
      const output=Object.fromEntries(Object.keys(fields).map((k,j)=>[k,answers[j]]));
      assert.equal(answers.length,Object.keys(fields).length);
      assert.deepEqual(reference(rows),output,id+' specification '+i);
      assert.ok(JSON.stringify(output).length<=500);
      for(const [k,type] of Object.entries(fields)){
        const v=output[k];
        assert.ok(type===int?Number.isSafeInteger(v):Array.isArray(v)&&
          v.every(x=>type===nums?Number.isSafeInteger(x):typeof x==='string'));
      }
      return {rows,output};
    });
    assert.ok(cases.length>=8);
    assert.equal(new Set(cases.map(c=>JSON.stringify(c.rows))).size,cases.length);
    const question='实现可复用的严格 JavaScript 函数体。唯一参数 rows 为只读数组，必须 return 指定字段对象。'+description;
    const task={id,domain:'logic',level:'moderate',question,fields,examples:cases.slice(0,2)};
    assert.ok(Buffer.byteLength(JSON.stringify(task))<10000);
    collection.push({id,track:'code',stage:5,split,task,hidden:cases.slice(2)});
  }

  add('dev','code-templates',
    '重写配置模板解析器。每行 name 是唯一单个大写字母，source 是模板。模板由任意数量普通字符和引用组成。反斜杠在普通文本中将下一个字符转为字面量（自身不输出），末尾落单则非法。未转义的 < 只能开始引用，未转义的 > 只能结束引用。引用格式为 <A> 或 <A?后备模板>，A 可为任意一个大写字母，名字前后不能插入别的字符，后备可空、可嵌套。? 在其他位置是普通字符。各行独立检查语法，连未用后备也必须合法。引用不存在、目标行语法非法、目标已在本次递归栈上，均当目标值为空串。否则先递归求目标值。目标值为空时才展开后备，无后备则填空。后备求值沿用发起本次引用之前的完整栈，不新增或移除任何名字。输出不二次解析。每个顶层行必须从全新栈求值，循环可令同一名字在不同上下文有不同结果。按原顺序返回各行展开字符串 values（非法行填空串）和仅自身语法非法的行名 bad。最多12行，每行不超过80字符，展开工作量不超过一万次引用。',
    {values:strs,bad:strs},[
      [['<B?x>','hi','<Z?>!'],[['hi','hi','!'],[]]],
      [['<A?ok>','<A?<B>>','<A>x>'],[['ok','ok',''],['C']]],
      [['<B?left>','<A?right>'],[['right','left'],[]]],
      [['x<B>','y<C>','z<A>','<A>|<B>|<C>'],[['xyz','yzx','zxy','xyz|yzx|zxy'],[]]],
      [['a','<A?<b>>','<B?c>','<B?<A?broken>','a\\'],[['a','','c','',''],['B','D','E']]],
      [['\\<B\\>','a\\?b','<A><B>','<Z?\\>\\<\\\\>','???'],[['<B>','a?b','<B>a?b','><\\','???'],[]]],
      [['<Z?<B?<A?self>>>','<C>','','<Z?<C?x>y?>'],[['self','','','xy?'],[]]],
      [['<B?e>','<A>','<B?none>','<Z>A','<AZ>','<>','<?x>'],[['e','e','e','A','','',''],['E','F','G']]],
      [['<B?<Z?\\>x>>','<B?>','<A???>','<D?<D?<D?end>>>','\\<A>'],[['>x','','>x','end',''],['E']]]
    ].map(([values,out])=>[values.map((source,i)=>({name:String.fromCharCode(65+i),source})),out]),
    rows=>{
      function parse(s){
        let i=0;
        function read(){
          const nodes=[];
          while(i<s.length&&s[i]!=='>'){
            const c=s[i++];
            if(c==='\\'){
              if(i>=s.length) throw 0;
              nodes.push(s[i++]);
            } else if(c==='<'){
              const k=s[i++];
              if(!k||!/^[A-Z]$/.test(k)) throw 0;
              let fallback=[];
              if(s[i]==='?'){i++;fallback=read();}
              if(s[i++]!=='>') throw 0;
              nodes.push({k,fallback});
            } else nodes.push(c);
          }
          return nodes;
        }
        const result=read();
        if(i!==s.length) throw 0;
        return result;
      }
      const tree=new Map(),bad=[];
      for(const r of rows){
        try{tree.set(r.name,parse(r.source));}catch{bad.push(r.name);}
      }
      function render(nodes,stack){
        return nodes.map(n=>{
          if(typeof n==='string') return n;
          const v=!tree.has(n.k)||stack.includes(n.k)?'':render(tree.get(n.k),stack+n.k);
          return v||render(n.fallback,stack);
        }).join('');
      }
      return {values:rows.map(r=>render(tree.get(r.name)??[],r.name)),bad};
    });

  add('dev','code-leases',
    '修复队列模拟器。初始无消息。事件按 t 非递减给出，同刻逐行执行。每行前先按实际到期时刻升序处理截至 t（含）的全部自动事件。同刻先清除寿命到期的消息，再处理租约到期，后者按 id 字母升序。send 插入一条寿命到 t+n 的消息到就绪队尾，id 为单个字母。若同名消息仍存活则忽略。take 忽略 id 和 n，取走就绪队首，获得3单位时间的租约，记录返回值为 id 拼该 id 自启动以来累计成功取出的次数（同名新消息不清零）。队空返回 "-"。ack、fail、extend 仅当对应 id 的租约仍有效、且 n 等于其累计次数时生效，否则计一次 stale。ack 删除消息，extend 从现有租约截止时刻再延长2，不延寿。fail 与租约到期均将消息放回就绪队尾，但本条消息已被取出3次时改为删除并记录死信 id。同名新消息的3次上限重新计算。寿命到期直接删除，绝不算死信。返回每次取出的结果 pulls、按发生顺序的死信 dead、无效操作次数 stale、最后一行执行完即刻的就绪队列 ready。未用字段忽略，所有发送寿命为正整数。',
    {pulls:strs,dead:strs,stale:int,ready:strs},[
      ['0/send/A/6 0/take/X/0 3/ack/A/1 4/take/X/0',[['A1','A2'],[],1,[]]],
      ['1/send/B/9 1/send/B/2 2/take/X/0 3/ack/B/1 4/take/X/0',[['B1','-'],[],0,[]]],
      ['0/send/Z/30 0/send/A/30 1/take/X/0 1/take/X/0 2/send/B/9 8/take/X/0',[['Z1','A1','B1'],[],0,['A','Z']]],
      ['0/send/A/20 0/take/X/0 1/extend/A/1 3/extend/A/1 6/take/X/0 7/fail/A/1',[['A1','-'],[],1,['A']]],
      ['0/send/A/20 0/take/X/0 1/fail/A/1 2/take/X/0 5/take/X/0 8/send/A/20 8/take/X/0 8/fail/A/1 9/fail/A/4',[['A1','A2','A3','A4'],['A'],1,['A']]],
      ['0/send/C/9 0/take/X/0 3/take/X/0 6/take/X/0 9/ack/C/3 9/send/C/1 9/take/X/0 10/take/X/0',[['C1','C2','C3','C4','-'],[],1,[]]],
      ['0/send/Z/20 0/send/A/20 0/take/X/0 1/take/X/0 2/send/B/3 2/extend/A/1 7/take/X/0 7/fail/A/1',[['Z1','A1','Z2'],[],1,['A']]],
      ['0/send/A/50 0/take/X/0 0/fail/A/1 0/take/X/0 0/fail/A/2 0/take/X/0 0/fail/A/3 0/send/A/9 0/take/X/0 0/ack/A/4',[['A1','A2','A3','A4'],['A'],0,[]]],
      ['0/send/B/50 0/take/X/0 0/send/B/2 0/send/A/3 1/extend/B/1 3/send/A/1 4/take/X/0 5/extend/B/1',[['B1','-'],[],1,['B']]]
    ].map(([s,v])=>[expand('t op id n',s),v]),
    rows=>{
      const pulls=[],dead=[],all=new Map(),seq={};
      let stale=0,ready=[];
      function fail(id){
        const m=all.get(id);
        if(m.used===3){all.delete(id);dead.push(id);}
        else {m.until=Infinity;ready.push(id);}
      }
      for(const {t,op,id,n} of rows){
        for(;;){
          const next=Math.min(...[...all.values()].map(m=>Math.min(m.life,m.until)));
          if(next>t) break;
          for(const [k,m] of all) if(m.life===next) all.delete(k);
          ready=ready.filter(k=>all.has(k));
          for(const k of [...all.keys()].sort()) if(all.get(k).until===next) fail(k);
        }
        const m=all.get(id);
        if(op==='send'){
          if(!m){all.set(id,{life:t+n,used:0,until:Infinity});ready.push(id);}
        } else if(op==='take'){
          const k=ready.shift();
          if(!k) pulls.push('-');
          else {
            all.get(k).used++;all.get(k).until=t+3;
            seq[k]=(seq[k]??0)+1;pulls.push(k+seq[k]);
          }
        } else if(!m||!isFinite(m.until)||seq[id]!==n) stale++;
        else if(op==='ack') all.delete(id);
        else if(op==='fail') fail(id);
        else m.until+=2;
      }
      return {pulls,dead,stale,ready};
    });

  add('dev','code-editor',
    '修复代码编辑器批量替换。首行 op=init，s 为初始内容，a、b 为两个书签的位置。索引按 Unicode 码点间的缝隙从0计，位置范围0到码点数。之后按行处理，op=edit 将 [a,b) 替换为 s，0≤a≤b≤当前长度。旧位置 p<a 不变，p>b 平移新旧长度差，a≤p≤b（含两端，即使纯插入）时左书签吸到 a，右书签吸到新串尾。op=mark 直接设置两个书签为 a、b，允许 a>b。edit 和 mark 都立即生效。begin 开启可嵌套事务。commit 保留本层修改，abort 恢复本层开始时的内容与书签。结束的内层事务并入外层。只有事务外的 edit 或 mark 以及最外层 commit 才可能增加一步撤销历史，且仅在操作前后完整状态不同的情况下增加并清空重做栈。abort 不清历史。undo 和 redo 在事务外按整步操作，空栈无效。输入保证事务配对，其他字段忽略。返回最终内容（按码点拆成数组 chars）、两个书签位置 marks、剩余可撤销与可重做步数 past、future。',
    {chars:strs,marks:nums,past:int,future:int},[
      [['abc',1,2],['edit/1/2/XY'],[['a','X','Y','c'],[1,3],1,0]],
      [['a',0,1],['begin','mark/1/1','edit/0/0/d','commit','undo'],[['a'],[0,1],0,1]],
      [['🙂x🧵',1,2],['edit/1/1/😂','edit/3/4/'],[['🙂','😂','x'],[1,3],2,0]],
      [['ab',0,1],['edit/1/1/x','undo','begin','mark/2/0','abort','redo'],[['a','x','b'],[0,2],1,0]],
      [['123',1,2],['begin','edit/0/3/','begin','edit/0/0/🌞','commit','abort'],[['1','2','3'],[1,2],0,0]],
      [['xy',1,1],['edit/1/1/1','undo','begin','edit/1/1/9','edit/1/2/','commit'],[['x','y'],[1,1],0,1]],
      [['😀🍵',2,0],['begin','mark/0/2','begin','edit/0/1/🍵🍵','abort','commit','mark/1/2','undo','edit/0/1/😀'],[['😀','🍵'],[0,2],1,1]],
      [['ab',2,1],['mark/1/1','begin','edit/1/1/X','begin','edit/1/2/','abort','commit','undo','edit/0/1/Y','redo'],[['Y','b'],[0,1],2,0]],
      [['a🚀c',2,0],['edit/0/2/a🚀','edit/0/0/K','undo','undo','redo'],[['a','🚀','c'],[0,2],1,1]]
    ].map(([[s,a,b],events,v])=>[[{op:'init',s,a,b},...events.map(e=>{
      const [op,x='0',y='0',text='']=e.split('/');
      return {op,s:text,a:+x,b:+y};
    })],v]),
    rows=>{
      const history=[],layers=[];let i=0;
      let state={s:rows[0].s,left:rows[0].a,right:rows[0].b};
      history.push(state);
      for(const {op,s,a,b} of rows.slice(1)){
        if(op==='begin'){layers.push(state);continue;}
        if(op==='abort'){state=layers.pop();continue;}
        if(op==='undo'||op==='redo'){
          i=Math.min(history.length-1,Math.max(0,i+(op==='undo'?-1:1)));
          state=history[i];continue;
        }
        if(op==='commit') layers.pop();
        if(op==='mark') state={s:state.s,left:a,right:b};
        if(op==='edit'){
          const chars=[...state.s],size=[...s].length;
          const move=(p,side)=>p<a?p:p>b?p+a+size-b:a+side*size;
          chars.splice(a,b-a,...s);
          state={s:chars.join(''),left:move(state.left,0),right:move(state.right,1)};
        }
        if(!layers.length&&JSON.stringify(state)!==JSON.stringify(history[i])){
          history.splice(++i,Infinity,state);
        }
      }
      return {chars:[...state.s],marks:[state.left,state.right],past:i,future:history.length-1-i};
    });

  add('hold','code-upgrade',
    '实现应用模块升级计划。每行是一个可用版本，模块名 k 为单个大写字母，版本 v 为1到9的整数，size 为正整数，live 布尔值表示该版本已安装。每模块最多一个已安装版本。deps 字符串按逗号分隔零或多个条件，形如 B23（要求选 B 的2至3版之一，含端点），或 !B12（禁止选 B 的1至2版，未安装 B 则满足）。同一行所有条件必须同时满足，条件可涉及自身、循环或不存在的模块。每个最终安装的模块选恰好一个版本。根模块 A 必装，且最终每个模块都必须能从 A 沿所选版本的正向要求到达，不能借禁用条件引入额外模块。初始安装可不合法。先使 A 版本最高，再使变化模块总数最少（增、删、换版各算1），再使最终总 size 最低。返回同时满足三目标的不同最终版本组合数量 count，以及其中按模块名字母排序、将名称和版本连续拼接所得字符串字典序最小的组合 plan（每元素如 A2）。changes 为变化数，size 为最终总量。无解时 plan 为空，count 为0，changes 和 size 皆为 -1。最多7个模块，每个至多3版。一个 k、v 组合只出现一次。',
    {count:int,plan:strs,changes:int,size:int},[
      ['A1/1/- A2/4/B11 B1/5/-',[1,['A2','B1'],2,9]],
      ['A2/1/B22 B1/2/-',[0,[],-1,-1]],
      ['A1/2/B12 B1/9/A11 B2/1/- C1/1/C11','A1 B1 C1',[1,['A1','B1'],1,11]],
      ['A3/3/B12,!C11 A2/1/- B2/1/C11 B1/8/C11 C1/1/-','A3 B2 C1',[1,['A2'],3,1]],
      ['B2/8/- B1/8/A22 A2/3/B12 D1/1/A22','D1',[2,['A2','B1'],3,11]],
      ['A3/2/B13,C11 B1/1/C11 B2/2/C11 B3/3/C11 C1/3/B23,!B22','B2 C1',[1,['A3','B3','C1'],2,8]],
      ['A1/2/!Z19,B11 B1/3/A11 C1/1/D11 D1/1/C11','C1 D1 B1',[1,['A1','B1'],3,5]],
      ['A1/1/B12 A2/1/!A22 B2/3/D11 B1/6/- D1/3/B22','A2 D1',[1,['A1','B2','D1'],2,7]],
      ['A9/2/B13,C13 B1/7/C23 B2/4/C12 B3/8/C11 C1/5/- C2/5/!B33 C3/1/B11','A9 B3 C3',[1,['A9','B1','C3'],1,10]]
    ].map(entry=>{
      const [data,initial='',out]=entry.length===3?entry:[entry[0],'',entry[1]];
      return [data.split(' ').map(item=>{
        const [kv,size,deps]=item.split('/');
        return {k:kv[0],v:+kv[1],size:+size,deps:deps==='-'?'':deps,live:initial.split(' ').includes(kv)};
      }),out];
    }),rows=>{
      const keys=[...new Set(rows.map(r=>r.k))].sort();
      const selected={};
      let count=0,plan=[],changes=-1,size=-1,root=0;
      function visit(i){
        if(i<keys.length){
          const k=keys[i];
          for(const r of rows.filter(r=>r.k===k)){selected[k]=r;visit(i+1);}
          delete selected[k];
          if(k!=='A') visit(i+1);
          return;
        }
        if(!selected.A) return;
        const reach=new Set(['A']);
        for(const name of reach){
          const r=selected[name];
          for(const clause of r.deps.split(',').filter(Boolean)){
            const negative=clause[0]==='!',key=clause.at(-3),n=selected[key]?.v;
            if((n>=+clause.at(-2)&&n<=+clause.at(-1))===negative) return;
            if(!negative) reach.add(key);
          }
        }
        const names=keys.filter(k=>selected[k]);
        if(names.length!==reach.size) return;
        const next=names.map(k=>k+selected[k].v);
        const cost=keys.filter(k=>selected[k]!==rows.find(r=>r.k===k&&r.live)).length;
        const bytes=names.reduce((s,k)=>s+selected[k].size,0);
        const diff=selected.A.v-root||changes-cost||size-bytes;
        if(diff>0){root=selected.A.v;changes=cost;size=bytes;plan=next;count=1;}
        else if(!diff){count++;if(next.join('')<plan.join('')) plan=next;}
      }
      visit(0);
      return {count,plan,changes,size};
    });

  add('hold','code-watermark',
    '实现流式更正报表。按到达顺序逐行处理，初始水位为 -1。id=W 表示把水位提升到 at（不下降），其他行是事件，时刻 at 为非负整数。窗口按偶数 s≥0 开始，覆盖 [s,s+4)。一条事件要在所有覆盖它的窗口内分别处理，按 s 升序执行。若当前水位≥s+6，该窗口已封存，丢弃此次写入，late 加1（每窗口单计，即使窗口从未写入过）。否则各窗口独立按 id 去重，仅保留最大 rev，同版本先到者优先。仅当更新目标窗口里已有相同 id 且新版本不大于旧版时，忽略此次更新并使 ignored 加1。值 value 可以为负或零。曾成功写入的窗口，在水位首次达到或越过 s+4 时发布一条汇总，同次水位按 s 升序发布，即使已到封存时刻也要发布。若首次写入发生在到达 s+4 之后（含）但尚未封存，立即发布。已发布的窗口在封存前接受更新时，仅当汇总不同于上一条发布结果时立即追加发布。相同汇总也须推进版本。末尾水位升至无穷。返回按发布顺序的字符串数组 feed，每条为 s:不同id数:值总和（均为十进制整数），以及 late 和 ignored。不遍历未写入的窗口。最多40行，所有数字绝对值最多一百万。',
    {feed:strs,late:int,ignored:int},[
      ['A/2/1/4 W/4 B/3/1/2',[['0:1:4','0:2:6','2:2:6'],0,0]],
      ['W/6 A/2/1/7 A/2/1/8',[['2:1:7'],2,1]],
      ['A/0/1/9 A/3/1/4 A/2/2/1 W/6 A/2/3/7',[['0:1:1','2:1:1','2:1:7'],1,1]],
      ['A/3/3/5 W/5 A/3/5/5 A/3/4/0 A/3/6/-1 W/8',[['0:1:5','0:1:-1','2:1:-1'],0,2]],
      ['A/6/1/3 B/1/2/1 C/5/2/0 W/1000000 D/999998/1/0',[['0:1:1','2:1:0','4:2:3','6:1:3','999996:1:0','999998:1:0'],0,0]],
      ['W/4 Z/0/1/0 Z/1/2/0 Z/0/2/7 W/6 Z/0/1/-9',[['0:1:0'],1,1]],
      ['X/2/6/1 W/5 X/4/2/8 W/7 X/4/4/3 X/3/7/-1 W/8 X/5/10/0',[['0:1:1','2:1:1','2:1:-1','4:1:3','4:1:0'],2,2]],
      ['W/88 A/0/1/3 A/6/1/3 W/88',[[],3,0]],
      ['A/5/1/-2 B/6/1/2 W/8 C/7/1/0 A/4/2/2 B/6/2/-2 W/10',[['2:1:-2','4:2:0','4:3:0','4:3:4','4:3:0','6:2:-2'],1,0]]
    ].map(([s,v])=>[expand('id at rev value',s.replace(/W\/(\d+)/g,'W/$1/0/0')),v]),
    rows=>{
      let late=0,ignored=0,water=-1;
      const windows=new Map(),latest=new Map(),feed=[];
      function emit(s){
        if(water<s+4) return;
        const bucket=windows.get(s);
        const text=s+':'+bucket.size+':'+[...bucket.values()].reduce((a,b)=>a+b.value,0);
        if(latest.get(s)!==text){feed.push(text);latest.set(s,text);}
      }
      for(const row of [...rows,{id:'W',at:Infinity}]){
        if(row.id==='W'){
          water=row.at;
          for(const s of [...windows.keys()].sort((a,b)=>a-b)) emit(s);
          continue;
        }
        const high=row.at-row.at%2;
        for(const s of [high-2,high]){
          if(s<0) continue;
          if(water>=s+6){late++;continue;}
          if(!windows.has(s)) windows.set(s,new Map());
          const bucket=windows.get(s);
          if(bucket.get(row.id)?.rev>=row.rev){ignored++;continue;}
          bucket.set(row.id,row);emit(s);
        }
      }
      return {feed,late,ignored};
    });

  add('hold','code-router',
    '实现日志分流。一行是一条独立匹配请求，text 是原文，rules 为用 | 分开的有序模式列表。所有模式保证语法合法且不含字面量 |。每个模式必须匹配完整原文。以 Unicode 码点为单位，反斜杠把下一个字符变为字面量。未转义的 ? 匹配任意一个码点。未转义的 * 后必有单个大写字母作为变量名，匹配任意长度（包括0）的码点串并捕获到该变量。同一变量在同一模式内再次出现必须匹配上次捕获的完全相同内容，即使为空。其他字符均为字面量。一个模式有多种绑定时，按变量首次出现顺序组成捕获长度向量，取字典序最小的数值向量。多个模式匹配时，优先字面量码点数最多者（转义对算一个），其次 ? 数量最少者，再选不同变量数最少者，仍同选行内最靠前的模式。返回每行胜出模式的零基下标 picks（无匹配填 -1），以及每行胜出模式的捕获说明 bindings 字符串，按变量首次出现顺序以逗号拼接 名字=值 ，不加空格；无匹配或没有变量时填空串。每行 text 长度≤18码点，每个模式至多4个不同变量，每行至多5个模式，最多10行。text 不含逗号与等号。',
    {picks:nums,bindings:strs},[
      [[['hi','*A|h?'],['abac','*A*B']],[[1,0],['','A=,B=abac']]],
      [[['aba','*Xa*X|*Yb*Y'],['b','??|a']],[[1,-1],['Y=a','']]],
      [[['','*Z*Z|?|*B*C'],['a','*X*Y*X'],['aaa','*X?*X|*Q*Q*Q']],[[0,0,1],['Z=','X=,Y=a','Q=a']]],
      [[['🍂✨🍂','*B?*B|??'],['😀😀','??|*Y*Y'],['x🙂','x?|?🙂']],[[0,1,0],['B=🍂','Y=😀','']]],
      [[['*A?','*A|\\*A\\?|?A?'],['\\','? |\\\\'],['?x?','*Zx*Z|\\?*K\\?']],[[1,1,1],['','','K=x']]],
      [[['abab','*B*A*B|*Z*Z|?*H'],['aabcaa','*Z*A*Z'],['xyyx','*B*A*A*B']],[[1,0,0],['Z=ab','Z=,A=aabcaa','B=x,A=y']]],
      [[['bb','*B*B|*A|?*A'],['xyz','*A*B|*B*B|*C*D'],['abcd','*Xa*Y*Xz|*Z*Z']],[[0,0,-1],['B=b','A=,B=xyz','']]],
      [[['abcabc','*Z*X*Z*X'],['abbccba','*X*Y*Z*Z*Y*X|a*Qb*Rba'],['a','*X*Y*X*Y']],[[0,1,-1],['Z=,X=abc','Q=,R=bcc','']]],
      [[['0a0a','0*A0*A|*A*B'],['foo','*X?*X|*Z*Z|f*B|foo'],['123123','*Z?*A?*Z|*Q*Q']],[[0,3,1],['A=a','','Q=123']]]
    ].map(([set,v])=>[set.map(([text,rules])=>({text,rules})),v]),
    rows=>{
      const picks=[],bindings=[];
      for(const {text,rules} of rows){
        const chars=[...text],matches=[];
        for(const [idx,rule] of rules.split('|').entries()){
          const p=[...rule],steps=[];
          let lit=0,one=0;
          for(let j=0;j<p.length;j++){
            if(p[j]==='*') steps.push({key:p[++j]});
            else if(p[j]==='?'){steps.push({single:true});one++;}
            else {steps.push({value:p[j]==='\\'?p[++j]:p[j]});lit++;}
          }
          const bound=new Map();
          function match(i,pos){
            if(i===steps.length) return pos===chars.length;
            const step=steps[i];
            if(!step.key) return pos<chars.length&&(step.single||chars[pos]===step.value)&&match(i+1,pos+1);
            if(bound.has(step.key)){
              const known=bound.get(step.key);
              return known.every((c,k)=>c===chars[pos+k])&&match(i+1,pos+known.length);
            }
            for(let end=pos;end<=chars.length;end++){
              bound.set(step.key,chars.slice(pos,end));
              if(match(i+1,end)) return true;
            }
            bound.delete(step.key);
            return false;
          }
          if(match(0,0)) matches.push({idx,lit,one,bound});
        }
        const best=matches.sort((a,b)=>b.lit-a.lit||a.one-b.one||a.bound.size-b.bound.size||a.idx-b.idx)[0];
        picks.push(best?.idx??-1);
        bindings.push(best?[...best.bound].map(([k,v])=>k+'='+v.join('')).join(','):'');
      }
      return {picks,bindings};
    });
  return collection;
}
