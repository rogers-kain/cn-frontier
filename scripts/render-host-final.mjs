#!/usr/bin/env node
// Only named public categories and integer aggregates reach the offline page.
import assert from 'node:assert/strict';
import {lstatSync, readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const hosts={workbuddy:'WorkBuddy',opencode:'OpenCode'};
const models={glm:'GLM',qwen:'千问',kimi:'Kimi'};
const tasks={logic:'积分流水',tables:'奖金分摊',decision:'物资装车',schedule:'用电排期'};
const states={
  pass:'通过',wrong:'答案错误',noCall:'未发请求',contract:'格式或执行失败',
  incomplete:'响应不完整',provider:'服务请求失败',host:'宿主未交付',other:'其他未完成'
};

function classify({pass,result,error,usage}){
  if(pass)return 'pass';
  if(result?.answer!=null)return 'wrong';
  if(!usage.length)return 'noCall';
  if(/incomplete|truncated|finish.reason|length limit/i.test(error))return 'incomplete';
  if(/public contract|invalid program|schema|invalid answer|format/i.test(error))return 'contract';
  if(/provider request|http \d+|timeout|timed out|fetch failed/i.test(error))return 'provider';
  if(/missing host completion|host session|host exit/i.test(error))return 'host';
  return 'other';
}

function summarize(row){
  assert.equal(typeof row.pass,'boolean');
  assert.ok(Array.isArray(row.usage));
  let cost=0,held=0,reserve=0;
  for(const u of row.usage){
    assert.ok(Number.isSafeInteger(u.charge)&&u.charge>=0);
    assert.equal(typeof u.held,'boolean');
    cost+=u.charge;
    if(u.held){held++;reserve+=u.charge;}
  }
  assert.ok(Number.isSafeInteger(cost));
  return {status:classify(row),calls:row.usage.length,held,cost,reserve};
}

function pairs(records){
  const index=new Map();
  for(const row of records){
    if(!['control','upgrade'].includes(row.phase))continue;
    assert.ok(Array.isArray(row.families)&&row.families.length===1,'Expected one family per comparison arm');
    const key=[row.host,row.families[0],row.task,row.phase].join('/');
    assert.ok(!index.has(key),'Duplicate comparison arm');
    index.set(key,summarize(row));
  }
  const result=[];
  for(const host of Object.keys(hosts))for(const family of Object.keys(models))for(const task of Object.keys(tasks)){
    const arms=['control','upgrade'].map(phase=>{
      const key=[host,family,task,phase].join('/');
      assert.ok(index.has(key),'Missing comparison arm '+key);
      return index.get(key);
    });
    result.push({host,family,task,arms});
  }
  assert.equal(index.size,result.length*2,'Unexpected extra comparison arms');
  return result;
}

// Serialized as a self-contained browser script. No answer or provider message is interpolated.
function dashboard(){
  const byId=id=>document.getElementById(id);
  const {hosts,models,tasks,states,rows}=JSON.parse(byId('data').textContent);
  const fields={host:hosts,family:models,task:tasks};
  const filters=Object.keys(fields);
  const sum=(list,fn)=>list.reduce((acc,x)=>acc+Number(fn(x)),0);
  const won=(r,i)=>r.arms[i].status==='pass';
  const hasAnswer=a=>a.status==='pass'||a.status==='wrong';
  const done=r=>r.arms.every(hasAnswer);
  const accounted=r=>r.arms.every(a=>a.calls>0&&!a.held);
  const money=n=>'¥'+(n/1e6).toFixed(6);
  const fraction=(x,n)=>n?x+'/'+n:'—';
  const delta=(a,b)=>b===a?'持平':(b>a?'+':'−')+Math.abs(b-a);
  const rate=(a,b)=>!a?'—':a===b?'持平':(b>a?'+':'−')+(Math.abs(b-a)*100/a).toFixed(1)+'%';
  const passN=(list,i)=>sum(list,r=>won(r,i));
  const passes=(list,i)=>fraction(passN(list,i),list.length);
  const text=(id,v)=>{byId(id).textContent=v;};
  const html=(id,v)=>{byId(id).innerHTML=v;};
  function change(r){
    if(won(r,0)===won(r,1))return won(r,1)?'均通过':'均未过';
    return won(r,1)?'改善':'回退';
  }
  function split(list,key){
    let body='';
    for(const [value,label] of Object.entries(fields[key])){
      const set=list.filter(r=>r[key]===value);
      if(!set.length)continue;
      const a=passN(set,0),b=passN(set,1),n=set.length;
      body+='<div class="segment"><div class="legend"><b>'+label+'</b><span>'+a+'/'+n+' → '+b+'/'+n+
        '</span><strong class="'+(b>a?'good':b<a?'bad':'')+'">'+delta(a,b)+'</strong></div>'+
        '<div class="tracks" aria-hidden="true"><i style="width:'+100*a/n+'%"></i></div>'+
        '<div class="tracks" aria-hidden="true"><i class="teal" style="width:'+100*b/n+'%"></i></div></div>';
    }
    html(key+'Split',body);
  }
  function compare(list){
    const n=list.length;
    const a=passN(list,0),b=passN(list,1);
    text('sample',n+' 组');
    text('control',fraction(a,n));
    text('upgrade',fraction(b,n));
    text('difference',a===b?'通过率持平':(b>a?'提高 ':'下降 ')+(100*Math.abs(b-a)/n).toFixed(1)+' 个百分点');
    const groups=['改善','回退','均通过','均未过'];
    html('changes',groups.map(label=>'<span>'+label+' <b>'+sum(list,r=>change(r)===label)+'</b></span>').join(''));
    for(const key of filters)split(list,key);
    const both=list.filter(done);
    text('answered','双方都交付了可判分答案的有 '+both.length+' 组。'+(both.length?
      '在这些组中，通过数为 '+passes(both,0)+' → '+passes(both,1)+'。':''));
    const counts=[0,1].map(i=>{
      const attempts=list.map(r=>r.arms[i]);
      const n=key=>sum(attempts,a=>a[key]);
      const count=s=>sum(attempts,a=>a.status===s);
      const unfinished=attempts.filter(a=>!hasAnswer(a)).length;
      const details=Object.entries(states).filter(([s])=>s!=='pass'&&s!=='wrong'&&count(s))
        .map(([s,name])=>name+' '+count(s)).join('，');
      return {pass:count('pass'),wrong:count('wrong'),unfinished,details,
        calls:n('calls'),held:n('held'),cost:n('cost'),reserve:n('reserve')};
    });
    html('completion',counts.map((v,i)=>
      '<div><h3>'+(i?'增强':'对照')+'</h3><div class="outcomes"><span>通过 <b>'+v.pass+
      '</b></span><span>答案错误 <b>'+v.wrong+'</b></span><span>未完成 <b>'+v.unfinished+
      '</b></span></div><p>'+(v.details||'全部交付了可判分答案')+'</p><p>共 '+v.calls+
      ' 笔请求，有回执 '+(v.calls-v.held)+' 笔，预留 '+v.held+' 笔。</p></div>').join(''));
    const common=list.filter(accounted);
    const totals=counts.map(c=>c.cost);
    const comparable=[0,1].map(i=>sum(common,r=>r.arms[i].cost));
    function costRow(label,size,values){
      return '<tr><th>'+label+'</th><td>'+size+'</td><td>'+(size?money(values[0]):'—')+
        '</td><td>'+(size?money(values[1]):'—')+'</td><td>'+(size?rate(...values):'—')+'</td></tr>';
    }
    const answered=common.filter(done);
    const passed=answered.filter(r=>won(r,0)&&won(r,1));
    const costOf=items=>[0,1].map(i=>sum(items,r=>r.arms[i].cost));
    html('costs',costRow('含预留',n,totals)+costRow('双方回执齐全',common.length,comparable)+
      costRow('双方可判分',answered.length,costOf(answered))+costRow('双方通过',passed.length,costOf(passed)));
    text('reserve','对照预留 '+money(counts[0].reserve)+'，增强预留 '+money(counts[1].reserve)+
      '。预留已计入首行，实际扣费以供应商账单为准。');
    html('details',list.slice().sort((x,y)=>groups.indexOf(change(x))-groups.indexOf(change(y)))
      .map(r=>'<tr><th>'+hosts[r.host]+'</th><td>'+models[r.family]+'</td><td>'+tasks[r.task]+
        '</td>'+r.arms.map(a=>'<td>'+states[a.status]+'</td>').join('')+
        '<td class="'+(change(r)==='改善'?'good':change(r)==='回退'?'bad':'')+'">'+change(r)+'</td>'+
        r.arms.map(a=>'<td>'+money(a.cost)+(a.held?' *':'')+'</td>').join('')+'</tr>').join(''));
    text('detailCount','逐组结果与费用（'+n+' 组）');
  }
  function render(){
    compare(rows.filter(r=>filters.every(k=>!byId(k).value||byId(k).value===r[k])));
  }
  for(const [k,labels] of Object.entries(fields)){
    html(k,'<option value="">全部</option>'+Object.entries(labels)
      .map(([v,name])=>'<option value="'+v+'">'+name+'</option>').join(''));
    byId(k).addEventListener('change',render);
  }
  byId('clear').addEventListener('click',()=>{
    for(const k of filters)byId(k).value='';
    render();
  });
  render();
}

const template=`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>四道新题的宿主实测 · CN Frontier</title>
<style>
:root{--ink:#162e40;--slate:#506575;--line:#dce5e8;--green:#066654;--warn:#a13726;--blue:#567399}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);background:#f3f6f6;font:16px/1.6 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1050px;margin:auto;padding:30px 22px}
header{display:flex;justify-content:space-between;border-top:4px solid var(--ink);padding-top:12px;font-size:14px;letter-spacing:.08em}
h1{font-size:clamp(27px,4vw,40px);line-height:1.3;margin:22px 0 10px}
h2,summary{font-weight:700;font-size:20px;margin:0 0 12px;line-height:1.4}
h3{font-size:16px;margin:0 0 10px}
p{margin:6px 0;color:var(--slate)}
.controls{display:flex;flex-wrap:wrap;align-items:center;gap:10px 20px;margin:22px 0 14px}
label{display:flex;align-items:center;gap:8px;font-weight:600}
select,button{font:inherit;font-size:15px;font-weight:500;padding:8px 10px;border:1px solid #a6b9c0;border-radius:7px;background:white;color:var(--ink);cursor:pointer}
button{margin-left:auto}
button:hover,select:hover{border-color:var(--green)}
:focus-visible{outline:3px solid #0c83a2;outline-offset:3px}
section,details{background:white;border:1px solid var(--line);border-radius:15px;padding:22px 26px;margin-bottom:16px}
.hero{background:var(--ink);color:white;display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:14px 30px;border:none;padding:26px}
.hero h2{font-size:16px;font-weight:500;color:#d1e3ef}
.hero p{color:#d1e3ef;margin:0}
.score{display:flex;gap:14px;align-items:center;font-size:clamp(35px,5vw,55px);line-height:1.25;letter-spacing:-.02em}
.score span{font-size:.65em;color:#a4c0d4}
#upgrade{color:#9aead4}
#changes{display:grid;grid-template-columns:1fr 1fr;gap:8px 18px}
#changes span{display:flex;align-items:baseline;justify-content:space-between;border-bottom:1px solid #466072;padding:3px 0}
#changes b{font-size:21px}
#answered{grid-column:1/-1;font-size:15px}
.split,.pair{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:16px}
.pair{grid-template-columns:1fr 1fr}
.pair>div,.split>div{min-width:0;background:#f5f8f8;padding:16px;border-radius:10px}
.legend,.outcomes{display:flex;align-items:center;justify-content:space-between;font-size:15px;gap:6px;flex-wrap:wrap}
.legend strong{text-align:right;min-width:30px}
.segment+.segment{margin-top:15px}
.tracks{height:6px;background:#e0e8ec;margin-top:5px;border-radius:2px;overflow:hidden}
.tracks i,.key i{background:var(--blue);height:100%;display:block}
i.teal{background:var(--green)}
.key i{display:inline-block;height:8px;width:14px;margin:0 6px 0 4px;border-radius:2px}
.good{color:var(--green)}.bad{color:var(--warn)}.good,.bad{font-weight:650}
.pair p,.key,.small,footer{font-size:14px}
.outcomes b{font-size:19px}
.scroll{overflow-x:auto;margin:12px 0}
table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:15px;text-align:left}
th,td{padding:10px;border-bottom:1px solid var(--line)}
thead{color:var(--slate);background:#f3f6f8;font-size:14px}
tbody tr:last-child>*{border-bottom:0}
tbody tr:hover{background:#f5f9fb}
.amount :is(td,th:not(:first-child)){text-align:right}
summary{cursor:pointer}details:not([open]) summary{margin:0}
footer{overflow-wrap:anywhere;padding:6px 4px}
@media(max-width:880px){.split{grid-template-columns:1fr 1fr}.split>div:last-child{grid-column:1/-1}.controls{gap:10px}.pair{grid-template-columns:1fr}}
@media(max-width:670px){
 main{padding:16px 12px}header{font-size:12px}
 section,details,.hero{padding:16px}
 .controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
 select{width:100%;min-width:0;font-size:16px;padding:7px 4px}
 label{font-size:14px;white-space:nowrap;gap:4px}
 button{margin-left:0}
 .hero,.split{grid-template-columns:1fr;gap:14px}
 .hero h2,.legend{font-size:14px}.legend strong{min-width:20px}
 .score{font-size:clamp(29px,9.5vw,38px);gap:10px}
 .pair>div,.split>div{padding:12px}
 th,td{font-size:14px;padding:8px 10px}
 .amount,.amount tbody,.amount tr,.amount th,.amount td{display:block}
 .amount thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 .amount tr{background:#f5f8f8;border-radius:8px;padding:8px 12px;margin-bottom:10px}
 .amount th,.amount td{border:0;padding:3px 0}
 .amount td:before{float:left;color:var(--slate)}
 .amount td:nth-child(2):before{content:"配对组数"}
 .amount td:nth-child(3):before{content:"对照"}
 .amount td:nth-child(4):before{content:"增强"}
 .amount td:nth-child(5):before{content:"费用变化"}
}
</style>
</head>
<body>
<main>
<header><b>CN FRONTIER</b><span>真实宿主　/　独立留出题</span></header>
<h1>增强前后，答对几题？</h1>
<p>在 Windows 随附引擎中进行受控对照，未操作图形界面。四道新题在实测前已锁定。两款宿主、三个模型家族，每组各跑一次对照和增强，共 24 对。</p>
<p>WorkBuddy 启用精简提示和自动执行（compact + auto），OpenCode 启用自动执行（auto）。</p>
<noscript>请启用 JavaScript 查看本地内嵌的实测数据。</noscript>
<div class="controls">
<label>宿主<select id="host"></select></label>
<label>家族<select id="family"></select></label>
<label>题目<select id="task"></select></label>
<button type="button" id="clear">重置筛选</button>
</div>
<section class="hero" aria-live="polite" aria-atomic="true">
<div>
<h2>通过数　/　对照 → 增强　· <span id="sample"></span></h2>
<div class="score"><b id="control"></b><span>→</span><b id="upgrade"></b></div>
<p id="difference"></p>
</div>
<div id="changes"></div>
<p id="answered"></p>
</section>
<section>
<h2>哪些组合有改善，哪些有回退？</h2>
<p class="key"><i></i>对照　<i class="teal"></i>增强　横条为通过率，右侧为通过组数的净变化。</p>
<div class="split">
<div><h3>按宿主</h3><div id="hostSplit"></div></div>
<div><h3>按模型家族</h3><div id="familySplit"></div></div>
<div><h3>按题目</h3><div id="taskSplit"></div></div>
</div>
</section>
<section>
<h2>回答错误与未完成</h2>
<p>交付了可判分答案但未通过的，计为答案错误。没有可判分答案的，计为未完成。两类都计入总样本。</p>
<div class="pair" id="completion"></div>
<p class="small">一次任务尝试可能包含多笔请求，例如程序格式不合格后自动回退。有用量回执只说明请求可核账。</p>
</section>
<section>
<h2>完成同一批任务花了多少？</h2>
<p>按用量和全价上界估算。第二行起只看双方用量回执齐全的配对，包含输出截断。第三行限双方都有可判分的答案，第四行只看双方都答对的任务。各行有重叠。</p>
<div class="scroll">
<table class="amount" aria-label="四种费用口径的配对比较">
<thead><tr><th>统计口径</th><th>配对组数</th><th>对照</th><th>增强</th><th>费用变化</th></tr></thead>
<tbody id="costs"></tbody>
</table>
</div>
<p id="reserve" class="small"></p>
</section>
<details>
<summary id="detailCount">逐组结果与费用</summary>
<p class="small">先列出结果发生变化的组。金额后的 * 表示含无回执请求的全额预留。</p>
<div class="scroll" tabindex="0" role="region" aria-label="逐组结果，可横向滚动">
<table aria-label="逐组结果明细">
<thead><tr><th>宿主</th><th>家族</th><th>题目</th><th>对照</th><th>增强</th><th>变化</th><th>对照费用</th><th>增强费用</th></tr></thead>
<tbody id="details"></tbody>
</table>
</div>
</details>
<footer>
<b>解读边界</b>
<p>24 对重复使用同样的 4 道中文题，覆盖流水、分摊、组合优化和排期。每个组合只有一次尝试，结果无法代表其他工作、模型版本或多次运行的稳定性。WorkBuddy 同时调整了两项设置，无法单独归因。</p>
<p>数据来自 docs/host-final.jsonl 的 control 与 upgrade，题目位于 docs/host-holdout/。按宿主、家族与题目配对。页面内嵌汇总数据，离线运行。</p>
</footer>
</main>
<script id="data" type="application/json">__SOURCE__</script>
<script>__SCRIPT__</script>
</body>
</html>
`;

export function renderHostFinal(records){
  const data=JSON.stringify({hosts,models,tasks,states,rows:pairs(records)}).replaceAll('<','\\u003c');
  return template.replace('__SOURCE__',()=>data)
    .replace('__SCRIPT__',()=> '('+dashboard.toString()+')();').replaceAll('\r\n','\n');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  assert.ok(!args.length||(args.length===1&&args[0]==='--check'),'Usage: node scripts/render-host-final.mjs [--check]');
  const input=new URL('../docs/host-final.jsonl',import.meta.url);
  const output=new URL('../docs/host-final.html',import.meta.url);
  const records=readFileSync(input,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const html=renderHostFinal(records);
  if(args.length){
    const existing=readFileSync(output,'utf8').replaceAll('\r\n','\n');
    assert.ok(existing===html,'Run node scripts/render-host-final.mjs to refresh docs/host-final.html');
    console.log('Verified offline comparison of 24 pairs in docs/host-final.html');
  }else{
    const old=lstatSync(output,{throwIfNoEntry:false});
    assert.ok(!old||(old.isFile()&&old.nlink===1),'Refusing linked or non-file report target');
    writeFileSync(output,html,'utf8');
    console.log('Rendered docs/host-final.html from 24 pairs');
  }
}
