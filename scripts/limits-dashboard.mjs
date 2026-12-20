import { createHash } from 'node:crypto';

// Fixed denominators from the two public fixture generators. Stage counts in
// followup() are successes only. The fresh set has no stage 1 or 2 questions.
const samples = [
  { key:'hold', name:'首套题', total:18, sizes:[3,3,3,3,6],
    note:'这 18 题已用于策略迭代。适合追溯变化，不能再视为独立验证。',
    groups:['flash-classic','flash-auto','flash-focus','qwen-classic','qwen-auto','qwen-focus'] },
  { key:'confirm', name:'新增难题', total:10, sizes:[0,0,3,3,4],
    note:'这 10 题仅覆盖第 3 至第 5 档。每道题会影响 10 个百分点，请在本题集内比较。',
    groups:['flash-classic','flash-focus','flash-off','qwen-classic','qwen-control','qwen-focus','qwen-2048','pair-focus','glm-classic','glm-focus'] }
];
const models = {flash:'DeepSeek Flash',qwen:'千问 Qwen4-Max',glm:'GLM-5.4',pair:'千问写 · Flash 审'};
const tracks = {code:'编程',desk:'办公',ops:'运算'};
const label = key => {
  const [model,arm] = key.split('-');
  return models[model]+' / '+arm;
};
const esc = value => String(value).toWellFormed().replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const count = n => Number.isSafeInteger(n) && n>=0;
const sum = values => values.reduce((a,b)=>a+b,0);
const money = n => '¥'+Number(n.toPrecision(5));
function range(row,divisor=1) {
  if (!divisor) return '无通过题';
  const a=money(row.low/divisor), b=money(row.high/divisor);
  if (row.low===row.high) return a;
  return a===b ? '约 '+a : a+' – '+b;
}

function validate(row,sample) {
  const invalid = () => {throw new TypeError('Inconsistent limits dashboard summary');};
  if (!row || row.total!==sample.total || ![row.correct,row.calls,row.input,row.output,row.ms,row.clipped,
    row.errors].every(count) || row.clipped>row.calls || !Number.isFinite(row.low) || !Number.isFinite(row.high) ||
    row.low<0 || row.low>row.high || !Array.isArray(row.stages) || row.stages.length!==5 ||
    !sample.sizes.every((n,i)=>count(row.stages[i]) && row.stages[i]<=n) || sum(row.stages)!==row.correct) invalid();
  const pairs=Object.keys(tracks).map(k=>row.tracks?.[k]);
  if (!pairs.every(p=>Array.isArray(p) && count(p[0]) && count(p[1]) && p[0]<=p[1]) ||
    sum(pairs.map(p=>p[0]))!==row.correct || sum(pairs.map(p=>p[1]))!==row.total) invalid();
  for (const ids of [row.misses,row.hidden]) {
    if (!Array.isArray(ids) || new Set(ids).size!==ids.length ||
      !ids.every(id=>typeof id==='string' && /^(?:code|desk|ops|confirm)-[a-z0-9-]{1,48}$/.test(id))) invalid();
  }
  if (row.misses.length!==row.total-row.correct || row.errors>row.misses.length ||
    !row.hidden.every(id=>row.misses.includes(id))) invalid();
}

function fraction(n,total) {
  if (!total) return '<td class="empty">无题</td>';
  const shade=n===total?4:Math.floor(4*n/total);
  return `<td class="level level${shade}">${n}<span> / ${total}</span></td>`;
}
function card(key,r) {
  const percent=Number((100*r.correct/r.total).toFixed(1))+'%';
  return `<template data-key="${key}" data-count="${r.correct}">
    <div class="card-body">
      <h3>${esc(label(key))}</h3>
      <div class="score"><strong>${r.correct}<small> / ${r.total} 题</small></strong><b>${percent}</b></div>
      <progress value="${r.correct}" max="${r.total}" aria-label="整题通过数"></progress>
      <dl class="figures"><div><dt>估算总费用</dt><dd>${range(r)}</dd></div>
      <div><dt>每答对一题</dt><dd>${range(r,r.correct)}</dd></div>
      <div><dt>模型调用</dt><dd>${r.calls} 次</dd></div></dl>
    </div>
  </template>`;
}

function repeatNote(report) {
  if (!report.repeat) return '';
  const {initial,second}=report.repeat;
  const pair=report.confirm['pair-focus'];
  for (const r of [initial,second]) {
    if (r?.total!==4 || !count(r.correct) || !Array.isArray(r.misses) ||
      new Set(r.misses).size!==r.misses.length || r.correct+r.misses.length!==4 ||
      !r.misses.every(id=>typeof id==='string' && /^confirm-(?:js|work)-[a-z]$/.test(id)) ||
      !Number.isFinite(r.low) || !Number.isFinite(r.high) || r.low<0 || r.low>r.high) {
      throw new TypeError('Invalid stage 5 repeat summary');
    }
  }
  if (initial.correct!==pair.stages[4]) throw new TypeError('Inconsistent stage 5 repeat');
  const result=(title,r)=>`<span>${title} <strong>${r.correct}/4</strong> · ${range(r)}
    ${r.misses.length?'未通过 '+r.misses.map(id=>`<code>${esc(id)}</code>`).join(' '):''}</span>`;
  return `<aside aria-label="第 5 档复测" class="repeat">
    <b>千问写 · Flash 审　首轮 ${pair.correct}/${pair.total} 不能外推为稳定通过率</b>
    <p>取新增难题中第 5 档的全部 4 道原题，用相同策略再测一次。复测单列，不并入下方首轮统计。</p>
    <div>${result('首轮',initial)}${result('复测',second)}</div>
  </aside>`;
}

function panel(sample,report) {
  const {groups,key,name,total,note,sizes}=sample;
  const rows=report[key];
  for (const k of groups) validate(rows?.[k],sample);
  if (new Set(groups.flatMap(k=>rows[k].misses)).size>total) throw new TypeError('Inconsistent task set');
  const each=fn=>groups.map(k=>fn(k,rows[k])).join('');
  const options=each(k=>`<option value="${k}">${esc(label(k))}</option>`);
  const title=k=>`<th scope="row"><span class="pick"></span>${esc(label(k))}</th>`;
  const shortcut=(a,b,text)=>`<button type="button" data-left="${a}" data-right="${b}">${text}</button>`;
  return `<section id="${key}" class="experiment" aria-labelledby="${key}-heading">
    <h2 id="${key}-heading">${name} <small>${total} 题 · ${groups.length} 组</small></h2>
    <p class="context">${note}</p>
${key==='confirm'?repeatNote(report):''}
    <div class="compare" hidden>
      <div class="quick" role="group" aria-label="预设对照">
        ${shortcut('qwen-classic','qwen-focus','千问前后')}
        ${shortcut('flash-classic','flash-focus','Flash 前后')}
        ${key==='confirm'?shortcut('qwen-control','qwen-focus','千问关思考与开启')+
          shortcut('qwen-focus','qwen-2048','1,024 与 2,048')+shortcut('flash-focus','flash-off','Flash 首稿')+
          shortcut('qwen-focus','pair-focus','更换复审模型')+shortcut('glm-classic','glm-focus','GLM 前后'):
          shortcut('qwen-auto','qwen-focus','千问早期策略')+shortcut('flash-auto','flash-focus','Flash 早期策略')}
      </div>
      <div class="chooser">
        <label><span>A</span><select aria-label="A 对照组">${options}</select></label>
        <button type="button" class="swap" aria-label="交换 A 和 B">⇄</button>
        <label><span>B</span><select aria-label="B 比较组">${options}</select></label>
      </div>
      <div class="duo"><div class="card"></div><div class="card"></div></div>
      <div class="change"><strong role="status"></strong><span class="same"></span></div>
      <div class="difference"></div>
    </div>
    ${each(card)}
    <h3>各组通过题数</h3>
    <p>每格显示通过题数与该栏题量。按难度和按题型统计的是同一批题。</p>
    <div class="sheet" role="region" tabindex="0" aria-label="各档与各题型结果，可横向滚动">
      <table><caption class="sr">${name}各档与各题型通过数</caption>
        <thead><tr><th scope="col">模型 / 策略</th><th scope="col">整组</th>
          ${sizes.map((_,i)=>`<th scope="col">第 ${i+1} 档</th>`).join('')}
          ${Object.values(tracks).map(t=>`<th scope="col">${t}</th>`).join('')}</tr></thead>
        <tbody>${each((k,r)=>`<tr data-row="${k}">${title(k)}${fraction(r.correct,r.total)}
          ${sizes.map((n,i)=>fraction(r.stages[i],n)).join('')}
          ${Object.keys(tracks).map(t=>fraction(...r.tracks[t])).join('')}</tr>`)}</tbody>
      </table>
    </div>
    <h3>费用与执行记录</h3>
    <p>人民币估算包含失败调用。每答对一题的费用按整组估算除以通过题数计算。</p>
    <div class="sheet" role="region" tabindex="0" aria-label="各组费用与执行记录，可横向滚动">
      <table><caption class="sr">${name}各组费用与执行记录</caption>
        <thead><tr><th scope="col">模型 / 策略</th><th scope="col">估算总费用</th><th scope="col">每答对一题</th>
          <th scope="col">调用</th><th scope="col">输入 token</th><th scope="col">输出 token</th>
          <th scope="col">累计秒数</th><th scope="col">截断次数</th><th scope="col">出错题数</th></tr></thead>
        <tbody>${each((k,r)=>`<tr data-row="${k}">${title(k)}
          <td>${range(r)}</td><td><b>${range(r,r.correct)}</b></td><td>${r.calls}</td>
          <td>${r.input.toLocaleString('zh-CN')}</td><td>${r.output.toLocaleString('zh-CN')}</td>
          <td>${(r.ms/1000).toFixed(1)}</td><td>${r.clipped}</td><td>${r.errors}</td></tr>`)}</tbody>
      </table>
    </div>
    <details><summary>查看全部未通过题号</summary>
      <p>带星号的编程题通过了全部公开样例，但未通过隐藏测试。出错题也计入未通过。</p>
      <dl class="misses">${each((k,r)=>`<div data-misses="${k}"><dt>${esc(label(k))}</dt>
        <dd>${r.misses.map(id=>`<span><code>${esc(id)}</code>${r.hidden.includes(id)?'<sup aria-label="隐藏测试未通过">*</sup>':''}</span>`).join(' ')||'全部通过'}</dd></div>`)}</dl>
    </details>
  </section>`;
}

// The browser reads the pre-rendered counts and IDs. The input report is
// never serialized into JavaScript or inserted as HTML in the browser.
function start() {
  'use strict';
  for (const section of document.querySelectorAll('.experiment')) {
    const find=s=>section.querySelector(s), all=s=>[...section.querySelectorAll(s)];
    const [a,b]=all('select');
    const cards=all('.card');
    const templates=new Map(all('template').map(el=>[el.dataset.key,el]));
    const misses=new Map(all('[data-misses]').map(el=>[el.dataset.misses,
      [...el.querySelectorAll('code')].map(node=>node.textContent)]));
    let left='qwen-classic', right='qwen-focus';
    function select(x,y) {
      left=a.value=x;
      right=b.value=y;
      const one=templates.get(x), two=templates.get(y);
      cards[0].replaceChildren(one.content.cloneNode(true));
      cards[1].replaceChildren(two.content.cloneNode(true));
      for (const btn of all('[data-left]')) {
        btn.setAttribute('aria-pressed',String(x===btn.dataset.left && y===btn.dataset.right));
      }
      for (const row of all('[data-row]')) {
        const mark=row.dataset.row===x?'A':row.dataset.row===y?'B':'';
        row.querySelector('.pick').textContent=mark;
        row.dataset.active=mark;
      }
      const before=misses.get(x), after=misses.get(y);
      const gain=before.filter(id=>!after.includes(id)), loss=after.filter(id=>!before.includes(id));
      const both=before.filter(id=>after.includes(id));
      const diff=Number(two.dataset.count)-Number(one.dataset.count);
      find('[role=status]').textContent=diff===0?'两组通过题数相同':
        'B 比 A '+(diff>0?'多':'少')+'通过 '+Math.abs(diff)+' 题';
      find('.same').textContent='两组都通过 '+(Number(one.dataset.count)-loss.length)+' 题';
      const results=find('.difference');
      results.replaceChildren();
      for (const [name,ids] of [['仅 B 通过',gain],['仅 A 通过',loss],['两组都未通过',both]]) {
        const cell=document.createElement('div'), heading=document.createElement('b');
        heading.textContent=name+' · '+ids.length;
        cell.append(heading);
        for (const id of ids) {
          const code=document.createElement('code');
          code.textContent=id;
          cell.append(code);
        }
        if (!ids.length) cell.append('无');
        results.append(cell);
      }
    }
    a.addEventListener('change',()=>select(a.value,a.value===right?left:right));
    b.addEventListener('change',()=>select(b.value===left?right:left,b.value));
    find('.swap').addEventListener('click',()=>select(right,left));
    for (const btn of all('[data-left]')) {
      btn.addEventListener('click',()=>select(btn.dataset.left,btn.dataset.right));
    }
    select(left,right);
    find('.compare').hidden=false;
  }
}

const css=`
:root{--ink:#122f40;--muted:#486171;--line:#d5e0e5;--green:#076454;--blue:#2854a7;--paper:#f5f8f8}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main,header>div,footer{width:min(1160px,92%);margin:auto}
header{background:#0e2d3c;color:white;border-top:5px solid #69dabc;padding:26px 0 30px}
.brand,footer,.change,.score{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.brand{font-size:14px;letter-spacing:.04em;color:#a8c6d5}
.brand strong{color:#9beed2;letter-spacing:.12em}
h1,h2,h3,p,dl,dd{margin:0}
h1{font-size:clamp(28px,4vw,42px);line-height:1.3;margin:18px 0 8px;letter-spacing:.02em;text-wrap:balance}
header p{color:#d7e5eb}
h2{font-size:24px;margin:22px 0 4px}
h2 small{color:var(--muted);font-size:15px;font-weight:500;margin-left:6px}
h3{font-size:19px;margin-top:26px}
p,dt,.same{color:var(--muted);font-size:15px}
button,select,.sets label,summary{font:inherit;color:inherit;cursor:pointer}
button,select,.sets label{border-radius:9px;min-height:44px;background:white;border:1px solid #b3c7cf;padding:7px 14px}
button:hover,select:hover,.sets label:hover{border-color:var(--green)}
:focus-visible,#show-hold:focus-visible ~ .sets [for=show-hold],#show-confirm:focus-visible ~ .sets [for=show-confirm]{outline:3px solid #c45707;outline-offset:3px}
.sr{position:absolute;clip-path:inset(50%);height:1px;width:1px;overflow:hidden;white-space:nowrap}
.sets,.quick,.chooser label{display:flex;gap:10px;align-items:center}
.sets{margin:24px 0 12px;align-items:stretch}
.sets label{text-align:center;font-weight:700;flex:1;display:grid;align-items:center;text-wrap:balance}
#show-hold:checked ~ .sets [for=show-hold],#show-confirm:checked ~ .sets [for=show-confirm]{background:var(--ink);color:white;border-color:var(--ink)}
#show-hold:checked ~ #confirm,#show-confirm:checked ~ #hold{display:none}
.context{margin:4px 0 12px}
.repeat{border-left:4px solid #c77920;padding:12px 16px;color:#704416;background:#fff3dc;border-radius:0 8px 8px 0}
.repeat p{color:#644b31;margin:4px 0}
.repeat div{display:flex;gap:4px 28px;flex-wrap:wrap;font-size:15px}
.repeat strong{font-size:20px}
.repeat code{background:white}
.quick{flex-wrap:wrap;margin:18px 0 10px;gap:7px}
.quick button{font-size:14px;padding:6px 12px}
.quick [aria-pressed=true]{border-color:#568a81;color:#004c3d;background:#d7f2e9;font-weight:bold}
.chooser{display:grid;grid-template-columns:minmax(0,1fr) 50px minmax(0,1fr);align-items:center;gap:10px}
.chooser label{font-weight:700;min-width:0}
.chooser label span,.pick:not(:empty){display:inline-grid;place-items:center;background:var(--blue);color:white;border-radius:6px;min-width:28px;height:28px}
.chooser label:last-child span,[data-active=B] .pick{background:var(--green)}
select{min-width:0;width:100%}
.swap{font-size:22px;line-height:1.2}
.duo,.difference{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0}
.card,.difference>div,details,.sheet,.notes{background:white;border:1px solid var(--line);border-radius:12px}
.card{--accent:var(--blue);padding:15px 20px;border-top:3px solid var(--accent)}
.card+.card{--accent:var(--green)}
.card h3{margin:0;font-size:16px}
.score{margin:5px 0;color:var(--accent);line-height:1.25}
.score strong{font-size:36px}
.score b{font-size:23px}
.score small{font-size:15px;color:var(--muted)}
progress{display:block;width:100%;height:11px;accent-color:var(--accent)}
.figures{display:flex;gap:8px 22px;flex-wrap:wrap;margin-top:12px}
.figures dt{font-size:14px}
.figures dd{font-weight:bold;overflow-wrap:anywhere}
.change{margin-top:22px}
.change strong{font-size:19px}
.difference{grid-template-columns:repeat(3,minmax(0,1fr))}
.difference>div{padding:14px 16px;color:var(--muted)}
.difference b{display:block;margin-bottom:4px;color:var(--ink)}
.difference>div:first-child b{color:var(--green)}
.difference>div:nth-child(2) b{color:var(--blue)}
code{display:inline-block;max-width:100%;overflow-wrap:anywhere;color:var(--ink);font-size:14px;background:#f0f4f6;padding:2px 6px;border-radius:4px;margin:2px 4px 2px 0}
.sheet{overflow:auto;margin-top:10px}
table{width:100%;font-size:14px;white-space:nowrap;border-spacing:0;text-align:right}
td,th{padding:11px;border-bottom:1px solid var(--line)}
thead th{background:#e7eff2}
th:first-child{position:sticky;left:0;text-align:left;white-space:normal;min-width:218px}
tbody th{background:white}
tbody tr:last-child>*{border-bottom:none}
tbody tr:hover th{background:#eef5f6}
.level,.empty,thead th:not(:first-child){text-align:center}
.level{font-weight:700;border-left:1px solid white}
.level span{font-weight:400}
.level0,.empty{background:#f2f5f7;color:var(--muted)}
.level1{background:#dbf1eb}.level2{background:#acdfd1}.level3{background:#6bc6ae}.level4{background:#106859;color:white}
.pick:not(:empty){font-size:12px;margin-right:6px;min-width:20px;height:20px}
details,.notes{margin-top:18px;padding:16px 20px}
summary{font-weight:700}
.misses>div,.notes>dl>div{display:grid;grid-template-columns:minmax(155px,23%) 1fr;gap:10px;border-top:1px solid var(--line);margin-top:10px;padding-top:10px}
.misses dt,.notes dt{font-weight:700;color:var(--ink)}
.misses dd{min-width:0}
sup{color:#954317;font-weight:bold}
.notes h2{margin-top:0;font-size:19px}
.notes dd{font-size:15px;color:var(--muted)}
footer{padding:24px 0;color:var(--muted);font-size:14px}
a{color:var(--green)}
@media(max-width:740px){
  .sets{gap:6px}.sets label{padding:8px;font-size:14px}
  .chooser{grid-template-columns:minmax(0,1fr) 44px;gap:8px}
  .chooser label:last-child{grid-column:1;grid-row:2}
  .swap{grid-column:2;grid-row:1/3;padding:5px}
  select{font-size:16px;padding:6px}
  .card{padding:12px}.card h3{font-size:14px}.score b{font-size:17px}.score strong{font-size:28px}
  .figures{display:block;font-size:14px}.figures>div+div{margin-top:6px}
  .difference,.misses>div,.notes>dl>div{grid-template-columns:1fr;gap:6px}
  th:first-child{min-width:115px;max-width:125px;overflow-wrap:anywhere}
  th,td{padding:9px 7px}
  .quick button{padding:6px 9px}
  details,.notes{padding:12px}
}
@media(max-width:370px){.duo{grid-template-columns:1fr}}
@media print{
  body{background:white;font-size:12px}
  header{background:white;color:var(--ink);padding:8px}
  .sets,.quick,.chooser,footer,.brand{display:none}
  .experiment{display:block!important;break-before:page}
  .sheet{overflow:visible}
  table{font-size:9px;white-space:normal}
  td,th{padding:4px}th:first-child{min-width:85px;position:static}
  .level,header p{color:var(--ink)}
}
`;

// Deterministic hashes keep offline script and style permissions narrow.
const hash = source => createHash('sha256').update(source).digest('base64');

export function dashboard(report) {
  const script='('+start.toString().replaceAll('\r\n','\n')+')();';
  const csp="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-"+hash(script)+
    "'; style-src 'sha256-"+hash(css)+"'";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>国产模型同题策略对照 · CN Frontier</title>
<style>${css}</style>
</head>
<body>
<header id="top"><div>
  <div class="brand"><strong>CN FRONTIER</strong><span>离线实验报告 · 2026-12-20</span></div>
  <h1>同一批题，换策略能多答对几题？</h1>
  <p>厂商 API 直连实验，尚未测量宿主内增益。选择两组，比较整题通过数、估算费用和具体得失。</p>
</div></header>
<main>
  <input id="show-hold" name="set" type="radio" class="sr">
  <input id="show-confirm" name="set" type="radio" class="sr" checked>
  <div class="sets">
    <label for="show-hold">01 · 首套 18 题 · 已用于迭代</label>
    <label for="show-confirm">02 · 新增难题 10 题</label>
  </div>
  <noscript>当前可切换题集、查看完整表格和题号。启用 JavaScript 后可以进行两组对照。</noscript>
  ${samples.map(sample=>panel(sample,report)).join('\n')}
  <section class="notes"><h2>策略和统计口径</h2>
    <dl>
      <div><dt>classic / auto</dt><dd>classic 的编程题只生成一次，其他题走 execute 流程。auto 是早期的自动选择策略。</dd></div>
      <div><dt>focus / control</dt><dd>focus 按任务切换输出格式和思考设置。千问首稿的思考预算为 1,024 个 token，常规修复为 2,048 个，复审关闭思考。control 沿用对应流程，关闭千问思考预算。</dd></div>
      <div><dt>pair / 跨家族复审</dt><dd>千问写初稿并负责修复，DeepSeek Flash 复审。其他组如有复审，均为同家族降级复审。</dd></div>
      <div><dt>2048 / off</dt><dd>同题调参。2048 把千问首稿思考预算提高到 2,048 个 token，首轮 10/10，最高档四道原题复测 3/4。off 仅关闭 Flash 首稿思考，首稿上限 8,192。原 focus 的 Flash 编程首稿上限 3,072。</dd></div>
      <div><dt>费用区间</dt><dd>按实验时的模型单价和用量估算。千问缓存命中部分按零到完整输入单价计算上下界。费用含失败尝试，实际扣款以账单为准。</dd></div>
      <div><dt>样本边界</dt><dd>每组仅记录本批任务的结果。通过要求满足预设检查，无法涵盖开放写作质量。少量题目的变化可能来自调用波动，不能推断通用排名或长期收益。</dd></div>
    </dl>
  </section>
</main>
<footer><span>CN Frontier · 本地交互，无需联网</span><a href="#top">回到顶部 ↑</a></footer>
<script>${script}</script>
</body>
</html>
`;
}
