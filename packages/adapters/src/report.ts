import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { Journal, notice, type Snapshot, type Row } from '../../gapbench/src/trace.js';
import { redact } from '../../core/src/security.js';

export const escapeXml = (value: unknown) => redact(String(value)).toWellFormed()
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&apos;');
const pct = (n: number) => (100 * n).toFixed(1) + '%';
const money = (n: number) => String(Number(n.toPrecision(8)));
type CostRange = { min:number; max:number; currency:string };
const validAmount = (value:unknown):value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

// Only the cache-hit rate is unknown in this specific tariff. An absent
// usage record, ambiguous currency or unrelated spending cap is not a price.
function cacheBounds(entry:Entry):CostRange|undefined {
  const { model, hit, miss, output, pricing, costUpperBound:upper } = entry;
  if (entry.cost !== null || model !== 'qwen4-max' || !pricing || !entry.cacheReported ||
      hit === null || hit <= 0 || miss === null || output === null ||
      ![hit,miss,output].every(n=>Number.isSafeInteger(n) && n>=0) ||
      !validAmount(upper) || !validAmount(pricing.miss) || !validAmount(pricing.output) ||
      !/^[A-Z]{3}$/.test(pricing.currency)) return;
  const min = (miss*pricing.miss + output*pricing.output)/1e6;
  const max = min + hit*pricing.miss/1e6;
  if (!Number.isFinite(max) || upper<min || Math.abs(upper-max)>Math.max(1,max)*1e-12) return;
  return { min, max:upper, currency:pricing.currency };
}

function priceRange(rows:Row[]):CostRange|undefined {
  let min=0, max=0, currency='', uncertain=false;
  for (const {ledger} of rows) {
    if (ledger.cost !== null) {
      if (!validAmount(ledger.cost) || !ledger.currency || (currency && currency!==ledger.currency)) return;
      currency = ledger.currency;
      min += ledger.cost;
      max += ledger.cost;
      continue;
    }
    if (!ledger.entries.length) return;
    let bounded = false;
    for (const e of ledger.entries) {
      if (!e.pricing || (currency && currency!==e.pricing.currency)) return;
      currency = e.pricing.currency;
      if (validAmount(e.cost)) {
        min += e.cost;
        max += e.cost;
      } else {
        const range = cacheBounds(e);
        if (!range) return;
        min += range.min;
        max += range.max;
        bounded = true;
      }
    }
    if (!bounded) return;
    uncertain = true;
  }
  return uncertain && Number.isFinite(max) ? { min,max,currency } : undefined;
}

export function groups(rows: Row[]) {
  const buckets = new Map<string,Row[]>();
  for (const row of rows) {
    if (!buckets.has(row.series)) buckets.set(row.series,[]);
    buckets.get(row.series)!.push(row);
  }
  return [...buckets].map(([name,items]) => {
    const currency = items[0].ledger.currency;
    const known = currency && /^[A-Z]{3}$/.test(currency) && items.every(r =>
      r.ledger.currency === currency && r.ledger.cost !== null && Number.isFinite(r.ledger.cost) && r.ledger.cost >= 0);
    const totalCost = known ? items.reduce((n,r) => n + (r.ledger.cost ?? 0),0) : null;
    const costRange = known ? undefined : priceRange(items);
    const passed = items.filter(r => r.status === 'PASSED').length;
    const tools = items.filter(r => r.category === 'tool');
    return { name, passed, total:items.length, rate:passed / items.length,
      cost:Number.isFinite(totalCost) ? totalCost : null,
      ...(costRange ? { costRange } : {}),
      malformed:tools.length ? tools.filter(r => r.malformed > 0).length / tools.length : null,
      currency:Number.isFinite(totalCost) ? currency : null };
  });
}
export function frontier<T extends { cost: number; rate: number }>(points: T[]): T[] {
  const sorted = points.filter(p => Number.isFinite(p.cost) && p.cost >= 0 && p.rate >= 0 && p.rate <= 1)
    .sort((a,b) => a.cost - b.cost || b.rate - a.rate);
  let best = -1;
  return sorted.filter(p => {
    if (p.rate <= best) return false;
    best = p.rate;
    return true;
  });
}

const ink = '#102539', muted = '#49637a', green = '#006a59', rule = '#d6e1ea', warm = '#9f421f';
const label = (x:number, y:number, s:string, size=15, color=ink, anchor='start', weight=500) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" fill="${color}" font-weight="${weight}">${escapeXml(s)}</text>`;
const line = (x1:number, y1:number, x2:number, y2:number, color=rule) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}"/>`;
const badge = (s:Snapshot) => s.mode === 'fixture' ? notice : 'LIVE  /  ' + (s.createdAt ?? 'timestamp unavailable');
const estimated = (cost:number|null, currency:string|null, range?:CostRange) =>
  range ? money(range.min)+' – '+money(range.max)+' '+range.currency :
    !validAmount(cost) || !currency ? '未定价' : money(cost) + ' ' + currency;

// Approximate text advances conservatively for SVG viewers without a shared
// font. Long deployment IDs wrap in the legend rather than losing their suffix.
function wrap(value:string, em:number) {
  const lines:string[] = [];
  let text = '', used = 0;
  for (const char of redact(value).replace(/\s+/g,' ')) {
    const width = /[a-z0-9_./:+-]/.test(char) ? 0.65 : 1.04;
    if (used + width > em) {
      lines.push(text);
      text = '';
      used = 0;
    }
    text += char;
    used += width;
  }
  return [...lines, text];
}
function short(value:string) {
  if (value==='orchestrated-kit') return '编排套件';
  const parts = wrap(value.replace(/^base \d+ · /,'').split('/').at(-1) ?? value, 9.8);
  return parts[0] + (parts.length > 1 ? '…' : '');
}

function reviewLabel(s:Snapshot) {
  if (s.mode==='fixture') return '';
  const modes=new Set(s.results.filter(r=>r.arm==='orchestrated-kit').map(r=>r.reviewMode));
  if (modes.size>1) return 'reviewMode · 多种模式，逐题核对';
  if (modes.has('same_family_degraded')) return '同家族新会话 · reviewMode: same_family_degraded';
  if (modes.has('cross_family')) return '跨家族盲审 · reviewMode: cross_family';
  return '';
}

function frame(title:string, height:number, s:Snapshot, body:string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 ${height}" width="960" height="${height}" role="img" font-family="system-ui, sans-serif">
<title>${escapeXml(title)} · ${escapeXml(badge(s))}</title>
<rect width="960" height="${height}" rx="18" fill="#f7fafc"/>
${label(36,38,'CN-FRONTIER   /   GAPBENCH',14,green,'start',700)}
${label(924,38,badge(s),15,s.mode === 'fixture' ? warm : green,'end',700)}
${label(36,84,title,27,ink,'start',700)}${label(924,82,reviewLabel(s),14,muted,'end',650)}${body}
${line(36,height-50,924,height-50)}${label(36,height-19,'SHA-256   ' + s.checksum.slice(0,20),13,muted)}
${label(924,height-19,s.mode === 'fixture' ? 'PENDING_LIVE_RUN' : '通过率分母包含拒绝与阻塞的任务',13,muted,'end')}
</svg>`;
}

type Mark = {
  left:number; right:number; y:number; index:number; name:string; title:string;
  color:string; kind:'frontier'|'point'|'interval';
};
type Slot = { x:number; y:number };
function labelSlots(marks:Mark[],top:number,rows:number) {
  // Leave room for the whole interval and both end caps, including when
  // the interval crosses grid lines or sits against the edge of the frame.
  return Array.from({ length:(rows+3)*5 }, (_,i) => ({
    x:160 + i%5 * 166, y:top - 34 + Math.floor(i/5)*34,
  })).filter(slot => !marks.some(m => slot.x > m.left-84 && slot.x < m.right+84 &&
    Math.abs(m.y-slot.y)<(m.kind==='interval' ? 23 : 20)));
}

function markers(marks:Mark[], slots:Slot[]) {
  let leaders = '', bars = '', dots = '', captions = '';
  for (const m of [...marks].sort((a,b)=>a.left-b.left || a.y-b.y)) {
    // A label attaches to the nearest location along the bar. Its center
    // never becomes an observation or a candidate in frontier().
    const contact = (x:number) => Math.min(m.right,Math.max(m.left,x));
    const distance = (q:Slot) => (q.x-contact(q.x))**2 + (q.y-m.y)**2;
    const nearest = slots.reduce((best,q) => distance(q)<distance(best) ? q : best);
    slots.splice(slots.indexOf(nearest),1);
    const {x,y} = nearest;
    const title = escapeXml(m.title);
    leaders += line(contact(x),m.y,x,y,m.color);
    if (m.kind==='interval') {
      const segment = (part:string,x1:number,y1:number,x2:number,y2:number,width:number) =>
        `<line data-mark="${part}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${warm}" stroke-width="${width}"><title>${title}</title></line>`;
      bars += segment('cost-range',m.left,m.y,m.right,m.y,3);
      for (const end of [m.left,m.right]) bars += segment('range-cap',end,m.y-7,end,m.y+7,2);
    } else {
      // Two equal-pass-rate deployments may differ by only a few pixels.
      // Shrink their marks instead of offsetting or rounding their costs.
      const tight = marks.some(other=>other!==m &&
        Math.hypot(Math.max(other.left-m.left,m.left-other.right,0),other.y-m.y)<12);
      dots += `<circle data-mark="${m.kind}" cx="${m.left}" cy="${m.y}" r="${tight ? 3 : 5}" fill="${m.color}" stroke="white" stroke-width="${tight ? 0.8 : 1.5}"><title>${title}</title></circle>`;
    }
    captions += `<rect x="${x-76}" y="${y-12}" width="152" height="24" rx="6" fill="${m.color}"><title>${title}</title></rect>`;
    captions += label(x,y+4,String(m.index).padStart(2,'0')+'   '+short(m.name),12,'white','middle',650);
  }
  return leaders + bars + dots + captions;
}

export function pareto(s:Snapshot) {
  const all = groups(s.results);
  const hasRanges = all.some(g=>g.costRange);
  const colors = new Map<string,string>();
  const units = [...new Set(all.map(p => p.currency ?? p.costRange?.currency).filter((c):c is string=>!!c))];
  let y = 145;
  let body = label(36,112,s.mode === 'fixture'
    ? '离线夹具演示 · 不代表模型表现，费用与时间未实测'
    : '横轴为 API 用量按声明费率估算的系列总成本 · 左上更优 · 仅同币种、单值估价的系列参与前沿比较',14,muted);
  for (const unit of units.length ? units : ['']) {
    const pts = all.flatMap((p,i) => p.currency === unit && p.cost !== null
      ? [{cost:p.cost, rate:p.rate, index:i+1}] : []);
    const edge = frontier(pts);
    const series = all.flatMap<CostRange & Pick<Mark,'index'|'name'|'kind'> & {rate:number}>((p,i) => {
      const index = i+1;
      if (p.costRange?.currency === unit) {
        return [{...p.costRange, index, name:p.name, rate:p.rate, kind:'interval' as const}];
      }
      if (p.currency !== unit || p.cost===null) return [];
      const onEdge = edge.some(q=>p.cost===q.cost && p.rate===q.rate);
      return [{min:p.cost,max:p.cost,currency:unit,index,name:p.name,rate:p.rate,
        kind:onEdge ? 'frontier' as const : 'point' as const}];
    });
    const max = series.reduce((n,p) => Math.max(n,p.max),0);
    const x = (n:number) => max ? 92 + n/max*792 : 92;
    const top = y + 58;
    let rows = Math.max(6,Math.ceil(2*series.length/5));
    const py = (rate:number) => top + (1-rate)*rows*34;
    let marks:Mark[], slots:Slot[];
    do {
      marks = series.map(p=>{
        const color = p.kind==='interval' ? warm : p.kind==='frontier' ? green : ink;
        colors.set(p.name,color);
        const amount = p.kind==='interval' ? estimated(null,null,p) : estimated(p.min,unit);
        return { ...p,left:x(p.min),right:x(p.max),y:py(p.rate),color,
          title:`${p.name} · ${pct(p.rate)} · ${amount}` };
      });
      slots = labelSlots(marks,top,rows);
      if (slots.length>=marks.length) break;
      rows += 2;
    } while (true);
    const caption = edge.length>1 ? `绿色折线 · ${edge.length} 个前沿点` :
      edge.length===1 ? '单点前沿 · 绿色标记' : series.length ? '仅有区间 · 无可比较的前沿点' : '';
    body += label(36,y,'通过率',14,muted) + label(490,y,caption,14,edge.length ? green : muted,'middle',650) +
      label(924,y,unit || '未定价',14,muted,'end',700);
    for (let i=0; i<=4; i++) {
      const v = i/4;
      body += line(92,py(v),884,py(v)) + label(75,py(v)+5,v*100+'%',13,muted,'end');
      if (series.length && (max || i===0)) {
        body += line(x(max*v),top,x(max*v),py(0)) + label(x(max*v),py(0)+70,money(max*v),13,muted,'middle');
      }
    }
    if (!series.length) {
      body += label(490,top+94,'No cost observations',22,muted,'middle',700);
      body += label(490,top+126,'缺少完整计价证据，保留系列统计并从前沿排除。',15,muted,'middle');
    } else {
      if (edge.length>1) {
        body += `<polyline fill="none" stroke="${green}" stroke-width="3" points="${edge.map(p=>x(p.cost)+','+py(p.rate)).join(' ')}"/>`;
      }
      body += markers(marks,slots);
    }
    body += label(490,py(0)+98,'估算总成本 · '+(unit || '未定价'),15,muted,'middle');
    y = py(0)+137;
  }
  if (hasRanges) {
    body += label(36,y,'橙色横线为成本区间 · 缓存命中单价按零至未命中单价估算。区间系列不计入前沿。',14,warm);
    y += 33;
  }
  body += label(36,y,'系列 / 模型',14,muted) + label(573,y,'通过 / 总数',14,muted,'end') +
    label(696,y,'通过率',14,muted,'end') + label(920,y,'估算总成本',14,muted,'end');
  y += 12;
  for (const [index,g] of all.entries()) {
    const color = colors.get(g.name) ?? ink;
    const lines = wrap(g.name,23);
    body += line(36,y,924,y) + label(36,y+26,String(index+1).padStart(2,'0'),14,color,'start',700);
    body += lines.map((part,i)=>label(83,y+26+i*21,part,15,color,'start',650)).join('');
    body += label(573,y+26,`${g.passed} / ${g.total}`,15,muted,'end') +
      label(696,y+26,pct(g.rate),16,color,'end',700);
    if (g.costRange) {
      const {min,max,currency} = g.costRange;
      body += label(920,y+20,'下界 '+money(min)+' '+currency,13,warm,'end') +
        label(920,y+40,'上界 '+money(max)+' '+currency,13,warm,'end');
    } else body += label(920,y+26,estimated(g.cost,g.currency),15,ink,'end');
    y += Math.max(43+(lines.length-1)*21,g.costRange ? 54 : 0);
  }
  return frame('估算成本与通过率  /  Pareto',y+60,s,body);
}

export function failures(s:Snapshot) {
  const counts = new Map<string,number>();
  for (const row of s.results) if (row.status !== 'PASSED') counts.set(row.reason,(counts.get(row.reason) ?? 0)+1);
  let y = 136, body = counts.size ? '' : label(36,y,'全部任务通过',17,muted);
  const max = Math.max(...counts.values(),1);
  for (const [key,count] of [...counts].sort((a,b) => b[1]-a[1])) {
    const lines = wrap(key,24);
    body += lines.map((part,i)=>label(36,y+i*20,part,15)).join('') +
      `<rect x="438" y="${y-14}" width="${420 * count / max}" height="15" rx="5" fill="${warm}"/>`;
    body += label(920,y,String(count),15,ink,'end');
    y += 36+(lines.length-1)*20;
  }
  return frame('未通过任务  /  按原因分布',y+76,s,body);
}

const controls = `const rows=Array.from(document.querySelectorAll('details'));
const statusFilter=document.querySelector('#status');
const seriesFilter=document.querySelector('#series');
const search=document.querySelector('#search');
const count=document.querySelector('#count');
const filter=()=>{
  let visible=0;
  for(const row of rows){
    row.hidden=!!((statusFilter.value&&statusFilter.value!==row.dataset.status)
      ||(seriesFilter.value&&seriesFilter.value!==row.dataset.series)
      ||!row.querySelector('summary').textContent.toLowerCase().includes(search.value.trim().toLowerCase()));
    if(!row.hidden)visible++;
  }
  count.textContent=visible+' / '+rows.length;
};
statusFilter.onchange=seriesFilter.onchange=search.oninput=filter;
document.querySelector('#expand').onclick=()=>rows.forEach(r=>r.open=!r.hidden);
document.querySelector('#collapse').onclick=()=>rows.forEach(r=>r.open=false);
filter();
for(const row of rows){
  const stages=Array.from(row.querySelectorAll('li'));
  const slider=row.querySelector('input');
  if(!slider)continue;
  const output=row.querySelector('output');
  const draw=()=>{
    const n=Number(slider.value);
    stages.forEach((stage,i)=>{stage.hidden=i>=n;});
    output.textContent=n+' / '+stages.length;
  };
  slider.oninput=draw;
  draw();
}`;

const styles = `
*{box-sizing:border-box}body{font:15px/1.65 system-ui,sans-serif;color:#102539;background:#f5f8fa;margin:auto;max-width:1200px;padding:3vw}
h1,h2,h3,p{margin:0}h1{font-size:clamp(25px,4vw,38px);letter-spacing:-.03em}h2{font-size:21px;margin:1.6em 0 .5em}
h3{font-size:16px;margin:1em 0 .4em}header{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;border-top:5px solid #006a59;padding:18px 0}
strong{color:#006a59}header strong{padding:5px 12px;background:#daf4ed;border-radius:6px;font-size:14px}header .demo{color:#923b19;background:#ffebd9}
p,small,ol{color:#425c72}small{font-size:13px;overflow-wrap:anywhere}svg{width:100%;min-width:740px;height:auto;display:block}
section,details,figure{background:white;border:1px solid #d6e1ea;border-radius:12px;padding:18px;margin:12px 0}
figure,.scroll{overflow:auto}figure{padding:0}table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:10px 11px;border-bottom:1px solid #dce5ed;text-align:right;white-space:nowrap;vertical-align:top}th{color:#405b71;background:#edf4f8;font-weight:600}
th:first-child,td:first-child,.wrap{text-align:left;white-space:normal;overflow-wrap:anywhere;min-width:160px}tr:last-child td{border:0}
.tag{font-size:12px;letter-spacing:.04em;font-weight:750;color:#006a59}details:not([data-status="PASSED"]) .tag{color:#9f421f}
summary,button,select{cursor:pointer}summary{font-weight:650;overflow-wrap:anywhere}summary small{display:block;font-weight:450;padding:4px 0 0 18px}
nav{display:flex;flex-wrap:wrap;align-items:center;gap:10px}button,select,input{border:1px solid #b0c3d1;background:white;border-radius:6px;font:inherit;padding:.4em .75em;max-width:100%;color:#102539}
input{accent-color:#006a59}button{background:#102539;color:white}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f8fa;padding:1em;border-radius:8px;font-size:13px}
ol,p,td{overflow-wrap:anywhere}details[open] summary{padding-bottom:.8em;border-bottom:1px solid #d6e1ea;margin-bottom:.8em}
@media(max-width:620px){section,details{padding:12px}nav label{display:block;width:100%}select{display:block;width:100%}}`;
const format = (n:number|null) => n === null ? '—' : n.toLocaleString('en-US');
type Entry = Row['ledger']['entries'][number];
function usage(rows:Row[]) {
  const entries = rows.flatMap(row=>row.ledger.entries);
  const complete = rows.length > 0 && rows.every(row=>row.ledger.entries.length>0);
  const sum = (key:'hit'|'miss'|'output') => complete && entries.every(e=>e[key]!==null)
    ? entries.reduce((n,e)=>n+(e[key] ?? 0),0) : null;
  const hit = sum('hit'), miss = sum('miss');
  return {
    input:format(hit===null || miss===null ? null : hit+miss),
    output:format(sum('output')),
    retries:format(complete ? rows.reduce((n,r)=>n+r.ledger.retries,0) : null),
    ms:format(complete ? rows.reduce((n,r)=>n+r.ledger.ms,0) : null),
  };
}
function table(columns:string[], rows:string[]) {
  return `<div class="scroll"><table><thead><tr>${columns.map(c=>'<th>'+escapeXml(c)+'</th>').join('')}</tr></thead>
<tbody>${rows.join('')}</tbody></table></div>`;
}
const cell = (value:unknown, wrap=false) => `<td${wrap ? ' class="wrap"' : ''}>${escapeXml(value)}</td>`;
function rates(entries:Entry[]) {
  const seen = new Map<string,Entry>();
  const rateKey = (e:Entry) => JSON.stringify([e.model,e.pricing]);
  const uncertain = new Set(entries.filter(e=>cacheBounds(e) ||
    (e.model==='qwen4-max' && e.pricing?.sourceNote.includes('upper bound'))).map(rateKey));
  for (const e of entries) seen.set(JSON.stringify([e.model,e.returnedModel,e.version,e.pricing]),e);
  if (!seen.size) return '';
  const rows = [...seen.values()].map(e=>{
    const p = e.pricing;
    return `<tr>${cell(e.model)}${cell(e.returnedModel ?? '未返回',true)}${cell(e.version ?? '未声明',true)}
${cell(p?.currency ?? '—')}${cell(uncertain.has(rateKey(e)) ? '未核价' : p?.hit ?? '—')}${cell(p?.miss ?? '—')}${cell(p?.output ?? '—')}
${cell(p?.lastVerifiedAt ?? '—')}${cell(p?.sourceNote ?? '未提供',true)}</tr>`;
  });
  const note = uncertain.size ? '<p>缓存命中单价未核实。若仅此项缺价且命中量可核对，按零至同档未命中单价估算区间。下界包含已知费用、未命中输入及输出，上界再计入命中量的成本上限。原始记录中的占位命中价仅作上限，区间系列不计入前沿。</p>' : '';
  return '<h3>模型与声明费率 · 每百万 token</h3>' + note +
    table(['请求模型','API 返回模型','声明版本','币种','命中输入','未命中输入','输出','核价日','来源说明'],rows);
}
function calls(entries:Entry[]) {
  if (!entries.length) return '';
  return table(['请求模型','API 返回模型','命中输入','未命中输入','输出','重试序号','耗时 ms','估算成本','错误'],entries.map(e =>
    `<tr>${cell(e.model)}${cell(e.returnedModel ?? '—',true)}${cell(e.cacheReported ? format(e.hit) : '—')}
${cell(e.cacheReported ? format(e.miss) : '—')}${cell(format(e.output))}${cell(e.retry)}${cell(format(e.ms))}
${cell(estimated(e.cost,e.pricing?.currency ?? null,cacheBounds(e)))}${cell(e.error ?? '—')}</tr>`));
}
export function html(s:Snapshot, steps:Journal['steps']) {
  const hash = createHash('sha256').update(controls).digest('base64');
  const fixture = s.mode === 'fixture';
  const series = groups(s.results);
  const summary = table(['系列 / 作者与复审模型','通过 / 总数','通过率','估算总成本','输入 token','输出 token','重试','累计 API ms'],series.map(g=>{
    const members = s.results.filter(r=>r.series===g.name);
    const models = [...new Set(members.flatMap(r=>r.reviewer ? [r.author,r.reviewer] : [r.author]))];
    const {input,output,retries,ms} = usage(members);
    return `<tr><td><b>${escapeXml(g.name)}</b><br><small>${escapeXml(models.join(' · '))}</small></td>
${cell(g.passed+' / '+g.total)}<td><strong>${pct(g.rate)}</strong></td>${cell(estimated(g.cost,g.currency,g.costRange))}
${cell(input)}${cell(output)}${cell(retries)}${cell(ms)}</tr>`;
  }));
  const rows = s.results.map(row=>{
    const events = steps.filter(step=>step.id===row.id);
    const n = events.length;
    const {input,output,retries,ms} = usage([row]);
    const cost = estimated(row.ledger.cost,row.ledger.currency,priceRange([row]));
    const replay = n ? `<p><label>逐步回放 <input type="range" min="1" max="${n}" value="${n}"></label> <output></output></p>
<ol>${events.map(step=>`<li><b>${escapeXml(step.phase)}</b> · ${escapeXml(step.reason)} ${step.at ? ' · '+escapeXml(step.at) : ''}</li>`).join('')}</ol>` : '';
    return `<details data-status="${escapeXml(row.status)}" data-series="${escapeXml(row.series)}">
<summary><span class="tag">${escapeXml(row.status)}</span>　${escapeXml(row.task)} · ${escapeXml(row.series)}
<small>${escapeXml(row.author)} → ${escapeXml(row.reviewer ?? '确定性裁判')}　·　${escapeXml(row.reason)}</small>
<small>输入 ${input}　输出 ${output}　重试 ${retries}　累计 API 耗时 ${ms} ms　估算成本 ${escapeXml(cost)}</small></summary>
<p>reviewMode · ${escapeXml(row.reviewMode)}　/　${escapeXml(row.author)} → ${escapeXml(row.reviewer ?? 'deterministic')}</p>
${calls(row.ledger.entries)}${replay}<h3>原始结果记录</h3><pre>${escapeXml(JSON.stringify(row,null,2))}</pre></details>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>GapBench · cn-frontier</title>
<style>${styles}</style></head>
<body><header><h1>cn-frontier / GapBench</h1><strong class="${fixture ? 'demo' : 'live'}">${escapeXml(badge(s))}</strong></header>
<h2>${fixture ? '离线夹具对照' : '实测对照'}</h2><section>${reviewLabel(s) ? '<p><b>'+reviewLabel(s)+'</b></p>' : ''}${summary}
<p>${fixture ? 'PENDING_LIVE_RUN · 仅演示裁判与流程。' : '按系列统计所有任务，费用含重试和复审。累计 API 耗时为请求时长之和，并发时与实际运行时长不同。'}</p>
<small>拒绝、阻塞均计入分母。横线表示缺少完整观测，缺失用量或费率的系列不进入成本前沿。各币种独立比较。</small></section>
<figure>${pareto(s)}</figure><figure>${failures(s)}</figure>
<h2>快照与计价口径</h2><section>
<p>${fixture ? '离线回放不产生模型用量。' : '成本按 API 返回的 usage 和运行时声明费率估算。费用以厂商账单为准。返回的模型别名不能证明具体权重。'}</p>
<p>快照时间　${escapeXml(s.createdAt ?? '离线固定样本')}</p>
<p>跳过项　${escapeXml(s.skipped.join(' · ') || '无')}</p>
<small>SHA-256　${escapeXml(s.checksum)}<br>任务集　${escapeXml(s.suite)}</small>
${rates(s.results.flatMap(row=>row.ledger.entries))}</section>
<h2>运行追踪</h2><nav>
<label>状态 <select id="status"><option value="">全部</option><option>PASSED</option><option>BLOCKED</option><option>REJECTED</option></select></label>
<label>系列 <select id="series"><option value="">全部</option>${series.map(g=>`<option value="${escapeXml(g.name)}">${escapeXml(g.name)}</option>`).join('')}</select></label>
<input id="search" type="search" aria-label="搜索任务、模型或原因" placeholder="搜索任务、模型或原因">
<button id="expand">展开筛选结果</button><button id="collapse">折叠</button><output id="count"></output></nav>
${rows}<script>${controls}</script></body></html>`;
}
export function report(trace:string, dir:string, readme?:string, pinned?:string) {
  const journal = new Journal(trace,undefined,pinned);
  const s = journal.snapshot;
  if (!s) throw Error('Incomplete trace. Resume the benchmark first.');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'pareto.svg'),pareto(s));
  writeFileSync(join(dir,'failures.svg'),failures(s));
  writeFileSync(join(dir,'report.html'),html(s,journal.steps));
  if (readme) {
    const original = readFileSync(readme,'utf8');
    const block = /<!-- cn-frontier:start -->[\s\S]*?<!-- cn-frontier:end -->/g;
    if (original.match(block)?.length !== 1) throw Error('Expected exactly one cn-frontier README block');
    const link = relative(dirname(readme),join(dir,'pareto.svg')).replaceAll('\\','/');
    if (!/^[A-Za-z0-9._/-]+$/.test(link) || link.startsWith('../')) throw Error('Use a report directory inside the README project');
    const title = s.watermark ? 'PENDING_LIVE_RUN · ' + s.watermark : 'LIVE · ' + escapeXml(s.createdAt) + ' · SHA-256 ' + s.checksum;
    const replacement = ['<!-- cn-frontier:start -->',title,'','![GapBench Pareto](' + link + ')','<!-- cn-frontier:end -->'].join('\n');
    writeFileSync(readme,original.replace(block,() => replacement));
  }
  const reviewMode = [...new Set(s.results.filter(r=>r.arm==='orchestrated-kit').map(r=>r.reviewMode))];
  return { mode:s.mode,watermark:s.watermark,dir,checksum:s.checksum,groups:groups(s.results),
    reviewMode:reviewMode.length === 1 ? reviewMode[0] : reviewMode };
}
