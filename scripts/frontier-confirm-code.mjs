import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

// Independent reference functions stay outside the objects returned by
// confirmCode(). They have no free variables, so both can run in QuickJS.
function build(verify) {
  const items=[];
  function add(stage,letter,description,fields,inputs,first,second) {
    const id='confirm-js-'+letter;
    const cases=inputs.map((rows,i)=>{
      rows.forEach(Object.freeze);
      Object.freeze(rows);
      const output=first(rows);
      assert.ok(isDeepStrictEqual(output,second(rows)),id+' independent references disagree at case '+i);
      assert.ok(Buffer.byteLength(JSON.stringify(output))<=500);
      assert.deepEqual(Object.keys(output).sort(),Object.keys(fields).sort());
      for(const [key,kind] of Object.entries(fields)){
        const target=kind.endsWith('[]')?output[key]:[output[key]];
        assert.ok(Array.isArray(target)&&target.every(x=>kind.startsWith('integer')?Number.isSafeInteger(x):typeof x==='string'));
      }
      return {rows,output};
    });
    assert.equal(cases.length,9);
    assert.equal(new Set(cases.map(c=>JSON.stringify(c.rows))).size,cases.length);
    const question='实现可复用的严格 JavaScript 函数体。唯一参数 rows 为只读数组，必须 return 指定字段对象。'+description;
    const task={id,domain:'logic',level:'moderate',question,fields,examples:cases.slice(0,2)};
    assert.ok(Buffer.byteLength(JSON.stringify(task))<10000);
    const item={id,track:'code',stage,split:'confirm',task,hidden:cases.slice(2)};
    items.push(item);
    if(verify) verify(item,[first,second]);
  }

  add(3,'a',
    '分发整数额度。首行只含总额 quota，其余每行含唯一大写字母 id、正权重 w、上限 cap。只处理尚未分配的人，按剩余额度和剩余总权重算每人精确比例份额。如果有人份额大于或等于自身上限，则本轮仅给这些人各自的上限，将他们全部移出，剩余额度重新按权重分配。若无人达到上限，则先给每人份额的整数部分，再把余下单位按小数部分降序、并列按 id 升序逐人发1个，至此结束。无人可分时保留余额。返回按输入顺序（不含首行）的实发整数数组 grants、最后补发1个单位的 id 数组 extras（按补发次序），以及未分配金额 left。所有数值为0至一百万的整数，比较比例须精确。',
    {grants:'integer[]',extras:'string[]',left:'integer'},[
      '7 C/1/5 B/2/6 A/1/3',
      '9 F/3/2 A/1/5',
      '11 Z/8/3 D/4/4 P/1/8 Q/1/8',
      '0 C/7/0 D/8/9',
      '4',
      '13 R/1/5 C/1/4 Q/3/4 T/9/0',
      '32 E/7/8 B/6/7 F/4/6 D/1/15 A/1/8',
      '999998 B/999999/1000000 A/999997/1000000 C/2/1000000',
      '6 Z/2/5 C/2/5 A/2/5 H/2/5'
    ].map(s=>{
      const [quota,...parts]=s.split(' ');
      return [{quota:+quota},...parts.map(p=>{
        const [id,w,cap]=p.split('/');
        return {id,w:+w,cap:+cap};
      })];
    }),
    rows=>{
      let left=rows[0].quota,active=rows.slice(1);
      const grants=new Map(),extras=[];
      while(active.length){
        const total=active.reduce((v,r)=>v+r.w,0);
        const capped=active.filter(r=>left*r.w>=total*r.cap);
        if(capped.length){
          for(const r of capped){grants.set(r,r.cap);left-=r.cap;}
          active=active.filter(r=>!grants.has(r));
          continue;
        }
        const share=left;
        const fraction=r=>share*r.w%total;
        active.sort((a,b)=>fraction(b)-fraction(a)||(a.id<b.id?-1:1));
        for(const r of active){
          const n=Math.floor(share*r.w/total);
          grants.set(r,n);left-=n;
        }
        for(const r of active.slice(0,left)){
          grants.set(r,grants.get(r)+1);extras.push(r.id);left--;
        }
        break;
      }
      return {grants:rows.slice(1).map(r=>grants.get(r)),extras,left};
    },
    rows=>{
      const order=rows.slice(1).sort((a,b)=>a.cap*b.w-b.cap*a.w);
      const amounts={},extras=[];
      let balance=rows[0].quota;
      while(order.length){
        const {id,cap,w}=order[0];
        const denominator=order.map(x=>x.w).reduce((a,b)=>a+b);
        if(cap*denominator>balance*w) break;
        amounts[id]=cap;balance-=cap;order.shift();
      }
      if(order.length){
        const sum=order.reduce((n,x)=>n+BigInt(x.w),0n);
        const remainder={};
        let units=balance;
        for(const {w,id} of order){
          const product=BigInt(balance)*BigInt(w);
          amounts[id]=Number(product/sum);
          remainder[id]=product%sum;
          units-=amounts[id];
        }
        while(units-->0){
          const k=Object.keys(remainder).sort().reduce((a,b)=>remainder[b]>remainder[a]?b:a);
          delete remainder[k];extras.push(k);amounts[k]++;
        }
        balance=0;
      }
      return {grants:rows.slice(1).map(r=>amounts[r.id]),extras,left:balance};
    });

  add(4,'b',
    '模拟无人搬运车同步移位。每行一车，id 是唯一大写字母，start 是互不相同的起始站（单个大写字母）。字符串 moves 逐字符列出每轮申请的目标站。各车指令串可以不同长，直到最长者结束。指令缺失、为 - 或目标等于自己本轮开始时所在站均为原地等待，不申请且不计失败。每轮先把申请同一目标的全部车辆判失败。其余申请若目标上有等待或失败的车，也判失败，连锁传播至稳定。剩下的全部同时成功移动，包括完整的互换和长环。失败车仍占原站。每轮结束后进入下一字符，失败不重试。按 id 升序返回最终所在站数组 final 和各车失败申请总数数组 failed。再返回 rotations，即逐轮统计成功移动且属于闭环的车辆数后求和，移向空位的链条不计。',
    {final:'string[]',failed:'integer[]',rotations:'integer'},[
      'A:P:Q B:Q:R',
      'Y:C:A X:B:A Z:A:B',
      'B:Q:PR A:P:QS',
      'M:B:C- A:E:A- Z:C:A- H:A:B-',
      'A:A:B B:B:C C:C:D D:D:-',
      'C:L:L--M A:M:L B:N:M---',
      'H:A:BD-C K:B:CDAB F:C:ADCA G:D:--AB',
      'Q:P:Q-PZ K:Q:P-ZP M:Z:ZPQ- R:A:-MPM',
      'B:B: A:C: C:A:'
    ].map(s=>s.split(' ').map(x=>{
      const [id,start,moves]=x.split(':');return {id,start,moves};
    })),
    rows=>{
      const cars=[...rows].sort((a,b)=>a.id<b.id?-1:1);
      let final=cars.map(r=>r.start),rotations=0;
      const failed=cars.map(()=>0);
      for(let t=0;t<Math.max(...cars.map(r=>r.moves.length));t++){
        const to=cars.map((r,i)=>r.moves[t]==='-'?final[i]:r.moves[t]??final[i]);
        const active=new Set(),requests=[];
        for(const [i,x] of to.entries()) if(x!==final[i]){active.add(i);requests.push(i);}
        for(const i of requests) if(requests.some(j=>j!==i&&to[j]===to[i])) active.delete(i);
        for(let n=0;n<cars.length;n++) for(const i of active){
          const j=final.indexOf(to[i]);
          if(j!==-1&&!active.has(j)) active.delete(i);
        }
        for(const i of requests){
          if(!active.has(i)){failed[i]++;continue;}
          let j=i;
          do {j=final.indexOf(to[j]);} while(j!==i&&j!==-1);
          if(j===i) rotations++;
        }
        final=final.map((x,i)=>active.has(i)?to[i]:x);
      }
      return {final,failed,rotations};
    },
    rows=>{
      const here={},errors={};
      let rotations=0;
      for(const r of rows){here[r.id]=r.start;errors[r.id]=0;}
      for(let t=0;rows.some(r=>t<r.moves.length);t++){
        const owners={},next={},incoming={};
        for(const {id,moves} of rows){
          const x=moves[t];
          owners[here[id]]=id;
          if(x&&x!=='-'&&x!==here[id]){
            next[id]=x;
            incoming[x]=(incoming[x]??0)+1;
          }
        }
        for(const start of Object.keys(next)){
          const path=[];
          let k=start;
          while(k&&!path.includes(k)&&next[k]&&incoming[next[k]]===1){
            path.push(k);k=owners[next[k]];
          }
          if(!k||(path.length&&k===start)){here[start]=next[start];if(k) rotations++;}
          else errors[start]++;
        }
      }
      const ids=Object.keys(here).sort();
      return {final:ids.map(k=>here[k]),failed:ids.map(k=>errors[k]),rotations};
    });

  add(5,'c',
    '实现文本校对对齐器。每行独立把 before 变成 after，以 Unicode 码点计，每串最多10个码点。脚本从两串开头向右消费，必须恰好耗尽两串。M 同时消费两个当前码点且要求相等，费用0。R 同时消费两个当前码点且要求不同，费用2。T 同时从两串各取接下来两个码点且要求两码点不同、两串此处顺序恰好相反，费用1。D 只消费 before 的一个，I 只消费 after 的一个。D 和 I 默认各花2，若紧前一步就是同一种操作则本步只花1。除费用外没有优化目标。按原行顺序返回最小费用数组 costs、达到最小费用的不同操作字母串数量数组 counts、最优操作串中字典序最小者的数组 scripts（字母顺序 D I M R T）。另返回 anchors 字符串数组，每行对应一个字符串，将该行全部最优脚本均通过 M 匹配的相同位置对依 before 位置升序写成 i:j 并用半角逗号连接，i 和 j 是两串各自从0起算的码点位置。无这种位置对用空串。',
    {costs:'integer[]',counts:'integer[]',scripts:'string[]',anchors:'string[]'},[
      [['hat','hat'],['aba','aa']],
      [['x',''],['ab','ba'],['a','b']],
      [['',''],['','汉字🙂'],['纸🙂','🙂纸']],
      [['aab','baa'],['xyxy','yxyx'],['aaaa','aa']],
      [['abcxabc','abcyabc'],['abxc','axbc'],['ca','abc']],
      [['🐟天🐟','天🐟天'],['🌱🌱树','树🌱🌱']],
      [['0123456789','abcdefghij'],['abcdef','xay']],
      [['aaaaabbbbb','aaabbb'],['abcabc','acbabc'],['zzzza','azzzz']],
      [['123123','321321'],['abbcdb','babdc'],['abba','baba']]
    ].map(cases=>cases.map(([before,after])=>({before,after}))),
    rows=>{
      const costs=[],counts=[],scripts=[],anchors=[];
      for(const {before,after} of rows){
        const a=[...before],b=[...after],memo=new Map();
        function solve(i,j,last){
          if(i===a.length&&j===b.length) return {cost:0,n:1,s:'',shared:[]};
          const key=i+':'+j+last;
          if(memo.has(key)) return memo.get(key);
          let best={cost:Infinity};
          function tryStep(k,x,y,extra){
            const tail=solve(i+x,j+y,k);
            const cost=extra+tail.cost;
            if(cost>best.cost) return;
            const shared=k==='M'?[i+':'+j,...tail.shared]:tail.shared;
            if(cost<best.cost) best={cost,n:tail.n,s:k+tail.s,shared};
            else {
              best.n+=tail.n;
              if(k+tail.s<best.s) best.s=k+tail.s;
              best.shared=best.shared.filter(v=>shared.includes(v));
            }
          }
          if(i<a.length) tryStep('D',1,0,last==='D'?1:2);
          if(j<b.length) tryStep('I',0,1,last==='I'?1:2);
          if(i<a.length&&j<b.length){
            if(a[i]===b[j]) tryStep('M',1,1,0);
            else {
              tryStep('R',1,1,2);
              if(a[i]===b[j+1]&&a[i+1]===b[j]) tryStep('T',2,2,1);
            }
          }
          memo.set(key,best);
          return best;
        }
        const best=solve(0,0,'');
        costs.push(best.cost);counts.push(best.n);scripts.push(best.s);anchors.push(best.shared.join(','));
      }
      return {costs,counts,scripts,anchors};
    },
    rows=>{
      const answer={costs:[],counts:[],scripts:[],anchors:[]};
      for(const row of rows){
        const x=Array.from(row.before),y=Array.from(row.after),m=x.length,n=y.length;
        const grid=Array.from({length:m+1},()=>Array.from({length:n+1},()=>({})));
        grid[0][0].other={d:0,count:1,edges:[]};
        const vertices=[];
        for(let i=0;i<=m;i++) for(let j=0;j<=n;j++){
          for(const [last,v] of Object.entries(grid[i][j])){
            vertices.push(v);
            function edge(k,di,dj,w){
              const mode=k==='D'||k==='I'?k:'other';
              const dest=grid[i+di][j+dj][mode]??={d:Infinity,count:0,edges:[]};
              v.edges.push({k,w,dest,point:i+':'+j});
              const cost=v.d+w;
              if(cost<dest.d){dest.d=cost;dest.count=0;}
              if(cost===dest.d) dest.count+=v.count;
            }
            if(i<m) edge('D',1,0,1+Number(last!=='D'));
            if(j<n) edge('I',0,1,1+Number(last!=='I'));
            if(i<m&&j<n){
              const match=x[i]===y[j];
              edge(match?'M':'R',1,1,match?0:2);
              if(!match&&i+2<=m&&j+2<=n&&x.slice(i,i+2).reverse().join('')===y.slice(j,j+2).join(''))
                edge('T',2,2,1);
            }
          }
        }
        const price=Math.min(...Object.values(grid[m][n]).map(v=>v.d));
        const support={};
        for(const v of vertices.reverse()){
          v.tail=!v.edges.length&&v.d===price?1:0;
          for(const {k,dest,w,point} of v.edges) if(dest.d===v.d+w&&dest.tail){
            v.tail+=dest.tail;
            if(!v.pick) v.pick={k,dest};
            if(k==='M') support[point]=(support[point]??0)+v.count*dest.tail;
          }
        }
        let it=grid[0][0].other,script='';
        const total=it.tail;
        while(it.pick){script+=it.pick.k;it=it.pick.dest;}
        const marks=Object.keys(support).filter(p=>support[p]===total).sort((a,b)=>parseInt(a)-parseInt(b));
        answer.costs.push(price);answer.counts.push(total);answer.scripts.push(script);answer.anchors.push(marks.join(','));
      }
      return answer;
    });

  add(5,'d',
    '修复可分支的传感器一致性审计。每个传感器 A 至 H 都有未知二元状态。第 i 行（从1起）从编号 base 的版本复制出新版本 i，0 是空版本，0≤base<i。op=put 用唯一索引 key（单个小写字母）写入一条声明，已有此 key 则替换。声明 x、y 两个传感器在 v=0 时相同，在 v=1 时不同，允许 x=y。不同 key 的声明可以重复或冲突。op=del 删除该 key，不存在则忽略。op=ask 只查询 x、y，版本内容与 base 完全一致。每次查询允许临时删除当前全表最多两条声明，使剩余所有声明同时可满足，删除条数越少越好。各次查询不改动任何版本。按查询顺序返回四个平行数组。cuts 为最少删除数，ways 为该数量下可行的不同删除 key 集合数（不是状态赋值数），keys 为这些集合各自将 key 升序拼接后字典序最小的字符串（不删除时空串，方案数为1）。answers 要综合所有最少删除方案下的全部满足赋值，若 x、y 总相同填 same，总不同填 different，两者都可能填 unknown。两条以内仍不能恢复时分别填 -1、0、空串、broken。最多40行，同时存在至多16条声明。',
    {cuts:'integer[]',ways:'integer[]',keys:'string[]',answers:'string[]'},[
      '0+aAB1 1+bBC1 2?AC 1?AC',
      '0+xAB1 1+yBA0 2?AB 3-y 4?AB',
      '0?AA 1?AB 2-c 3+fDD1 4?AB 4?DD',
      '0+zAB0 1+yAB1 2+xBA1 3?AB 4+yAA1 5?AB 2?AB 1?AB',
      '0+aAB0 1+bBC0 2+cCA1 3+dDE1 4+eED0 5?AC 5?AD 6?DE 3?AB',
      '0+aAA1 1+bBB1 2+cCC1 3?DD 4-b 5?AB 6-c 7+aAA0 8?AA',
      '0+aAB0 1+bBC0 2+cCD0 3+dDA1 4+eAC1 5?BC 5?AD 5?AC 4?BC 4?AC',
      '0+bAC0 1+cCD1 2?AD 2+bCA1 4?AD 3+dDA0 6?AD 6-c 8?CD 3?DA',
      '0+pAB1 1+oBC1 2+nCD1 3+mDE1 4+lEF1 5+kFG1 6+jGH1 7+iHA0 8?HA 8?AE 8+eBD1 11?AE 11+bGE1 13?HB 13+aFA1 15?AC'
    ].map(s=>s.split(' ').map((word,i)=>{
      const [,base,sign,key,x,y,v]=/^(\d+)([+?-])([a-z]?)([A-H]?)([A-H]?)([01]?)$/.exec(word);
      assert.ok(+base<=i);
      if(sign==='?'){assert.ok(!key&&x&&y&&!v);return {base:+base,op:'ask',x,y};}
      if(sign==='-'){assert.ok(key&&!x&&!y&&!v);return {base:+base,op:'del',key};}
      assert.ok(key&&x&&y&&v);
      return {base:+base,op:'put',key,x,y,v:+v};
    })),
    rows=>{
      const versions=[new Map()],cuts=[],ways=[],keys=[],answers=[];
      for(const r of rows){
        const facts=new Map(versions[r.base]);
        versions.push(facts);
        if(r.op==='put') facts.set(r.key,r);
        if(r.op==='del') facts.delete(r.key);
        if(r.op!=='ask') continue;
        const names=[...facts.keys()].sort();
        const fixes=[],values=new Set();
        function attempt(drop){
          const graph={};
          for(const [k,{x,y,v}] of facts) if(!drop.includes(k)){
            (graph[x]??=[]).push([y,v]);
            (graph[y]??=[]).push([x,v]);
          }
          const color={},component={};
          for(const root of 'ABCDEFGH') if(!(root in color)){
            const stack=[root];
            color[root]=0;component[root]=root;
            while(stack.length){
              const p=stack.pop();
              for(const [q,v] of graph[p]??[]){
                const c=color[p]^v;
                if(q in color){if(color[q]!==c) return;}
                else {color[q]=c;component[q]=root;stack.push(q);}
              }
            }
          }
          fixes.push(drop);
          if(component[r.x]!==component[r.y]){values.add(0);values.add(1);}
          else values.add(color[r.x]^color[r.y]);
        }
        attempt('');
        if(!fixes.length) for(const k of names) attempt(k);
        if(!fixes.length) for(const a of names) for(const b of names) if(a<b) attempt(a+b);
        cuts.push(fixes.length?fixes[0].length:-1);
        ways.push(fixes.length);keys.push(fixes[0]??'');
        answers.push(!fixes.length?'broken':values.size===2?'unknown':values.has(1)?'different':'same');
      }
      return {cuts,ways,keys,answers};
    },
    rows=>{
      const out={cuts:[],ways:[],keys:[],answers:[]};
      for(const query of rows) if(query.op==='ask'){
        const seen=new Set(),claims=[];
        for(let pos=query.base;pos;pos=rows[pos-1].base){
          const e=rows[pos-1];
          if(e.op==='ask'||seen.has(e.key)) continue;
          seen.add(e.key);
          if(e.op==='put') claims.push(e);
        }
        let best=2;
        const plans=new Set(),results=new Set();
        for(let mask=0;mask<256;mask++){
          const state=k=>(mask>>(k.charCodeAt(0)-65))&1;
          const dropped=claims.filter(c=>Number(state(c.x)!==state(c.y))!==c.v);
          if(dropped.length>best) continue;
          if(dropped.length<best){plans.clear();results.clear();best=dropped.length;}
          plans.add(dropped.map(c=>c.key).sort().join(''));
          results.add(state(query.x)===state(query.y)?'same':'different');
        }
        out.cuts.push(plans.size?best:-1);out.ways.push(plans.size);
        out.keys.push([...plans].sort()[0]??'');
        out.answers.push(!results.size?'broken':results.size>1?'unknown':[...results][0]);
      }
      return out;
    });
  return items;
}

export function confirmCode(){return build();}

// Run the optional, offline self-check explicitly after building the project.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {digest,clean,redact}=await import('../dist/packages/core/src/security.js');
  const {checkAdaptive}=await import('../dist/packages/core/src/adaptive.js');
  const {checkTask,fits}=await import('../dist/packages/core/src/work.js');
  const {judge}=await import('./frontier-study.mjs');
  const refs=new Map();
  const items=build((item,bodies)=>refs.set(item.id,bodies));
  const sha256=digest(items);
  assert.equal(digest(confirmCode()),sha256);
  let visible=0,hidden=0,executions=0;
  for(const item of items){
    checkAdaptive(item.task);
    const {examples,...base}=item.task;
    visible+=examples.length;hidden+=item.hidden.length;
    for(const c of [...examples,...item.hidden]){
      checkTask({...base,rows:c.rows});
      assert.ok(fits(base,c.output));
      const encoded=JSON.stringify(c);
      assert.ok(encoded===redact(encoded)&&encoded===JSON.stringify(clean(c)));
    }
    for(const fn of refs.get(item.id)){
      const program='return ('+fn.toString()+')(rows);';
      assert.ok(Buffer.byteLength(program)<=8192);
      const verdict=await judge(item,{program});
      assert.ok(verdict.pass,item.id+' sandbox reference mismatch');
      executions+=verdict.checks.length;
    }
  }
  assert.deepEqual({visible,hidden,executions},{visible:8,hidden:28,executions:72});
  console.log(JSON.stringify({sha256,tasks:items.length,visible,hidden,executions}));
}
