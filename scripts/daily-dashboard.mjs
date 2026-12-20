import { createHash } from 'node:crypto';

// Keep private run metadata (prompts, traces and answers) outside this artifact.
function projection({ date, arms }) {
  const used = new Set();
  const items = new Map();
  return {
    date: String(date),
    arms: arms.map(({ id, label, kind, costLow, costHigh, calls, ms, results }) => {
      if (used.has(id)) throw new TypeError('Duplicate system ID');
      used.add(id);
      const seen = new Set();
      const rows = results.map(({ id, domain, level, table, pass, schema, issue, wrong, fields }) => {
        const key = JSON.stringify([domain, level, table, fields]);
        if (seen.has(id) || (items.has(id) && items.get(id) !== key)) {
          throw new TypeError('Duplicate or inconsistent task metadata');
        }
        seen.add(id);
        items.set(id, key);
        if (!Number.isSafeInteger(fields) || fields < 1 || !Array.isArray(wrong) || wrong.length > fields) {
          throw new TypeError('Invalid field count');
        }
        return { id, domain, level, table, pass, schema, issue, wrong: wrong.map(String), fields };
      });
      return { id, label, kind, costLow, costHigh, calls, ms, results: rows };
    }),
  };
}

// This entire function runs inside the local HTML file. The arguments are data,
// never markup. No remote fonts, requests, browser storage or third-party code.
function start(data) {
  'use strict';
  const { date, arms } = data;
  const $ = id => document.getElementById(id);
  function node(tag, cls = '', value = '') {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value !== '') el.textContent = String(value);
    return el;
  }
  function option(select, value, label) {
    const item = node('option', '', label);
    item.value = value;
    select.append(item);
  }
  const domains = new Map([
    ['ledger', '账务核算'], ['schedule', '时间安排'], ['tables', '表格汇总'], ['decision', '方案选择'],
    ['reading', '阅读理解'], ['writing', '写作编辑'], ['service', '客户服务'], ['logic', '逻辑排查'],
  ]);
  const kinds = new Map([['packet', '分批作答'], ['single', '逐题作答'], ['assist', '逐题增强']]);
  const outcomes = new Map([
    ['all', '全部'], ['gain', '修复'], ['loss', '退步'], ['miss', '均未通过'], ['both', '均通过'], ['missing', '未配对'],
  ]);
  const questions = new Map();
  const systems = new Map();
  for (const arm of arms) {
    const records = new Map(arm.results.map(r => [r.id, r]));
    systems.set(arm.id, { ...arm, records });
    for (const row of arm.results) questions.set(row.id, row);
    for (const selector of [$('control'), $('target')]) {
      option(selector, arm.id, arm.label + ' · ' + kinds.get(arm.kind));
    }
  }
  const pool = [...questions.values()];
  const left = $('control'), right = $('target');
  for (const [key, name] of domains) {
    if (pool.some(r => r.domain === key)) option($('domain'), key, name);
  }
  const enough = arms.length > 1;
  if (!arms.length) option(left, '', '暂无记录');
  if (!enough) {
    right.replaceChildren();
    option(right, '', '需要另一个系统');
  }
  left.disabled = right.disabled = $('swap').disabled = !enough;
  $('date').textContent = date;
  $('scope').textContent = arms.length + ' 个系统 · ' + pool.length + ' 道题';
  const buttons = new Map();
  let focus = 'all';
  for (const [key] of outcomes) {
    const b = node('button', 'filter ' + key);
    b.type = 'button';
    b.addEventListener('click', () => {
      focus = key;
      render();
    });
    $('modes').append(b);
    buttons.set(key, b);
  }

  const number = x => Number.isFinite(x) && x >= 0;
  const percent = (n, total) => total ? (100 * n / total).toFixed(1) + '%' : '—';
  const f = n => new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 6 }).format(n);
  function money({ costLow: lo, costHigh: hi }) {
    if (!number(lo) || !number(hi) || lo > hi) return '未知';
    if (lo === hi) return '¥' + f(lo);
    const precise = f(lo) === f(hi);
    return '¥' + (precise ? lo : f(lo)) + ' – ' + (precise ? hi : f(hi));
  }
  function elapsed(ms) {
    if (!number(ms) || ms === 0) return '未知';
    return ms < 1000 ? f(ms) + ' ms' : f(ms / 1000) + ' 秒';
  }
  function score(rows) {
    const fields = rows.reduce((n, r) => n + r.fields, 0);
    const wrong = rows.reduce((n, r) => n + r.wrong.length, 0);
    return {
      task: [rows.filter(r => r.pass).length, rows.length],
      field: [fields - wrong, fields],
      invalid: rows.filter(r => !r.schema).length,
    };
  }
  function outcome(a, b) {
    if (!a || !b) return 'missing';
    return a.pass ? (b.pass ? 'both' : 'loss') : (b.pass ? 'gain' : 'miss');
  }
  function progress([n, total]) {
    const bar = node('progress');
    bar.max = total || 1;
    bar.value = n;
    bar.setAttribute('aria-hidden', 'true');
    return bar;
  }
  function drawMetric(id, [before, n], [after, m]) {
    const card = $(id);
    const delta = n && m ? (after / m - before / n) * 100 : null;
    const big = node('strong', 'value', percent(after, m));
    const change = node('span', 'diff');
    change.textContent = delta === null ? '暂无配对' :
      (delta > 0 ? '+' : '') + delta.toFixed(1) + ' 个百分点';
    if (delta) change.classList.add(delta > 0 ? 'gain' : 'loss');
    const title = node('div', 'metricTitle', id === 'task' ? '整题通过率' : '字段命中率');
    title.append(node('small', '', id === 'task' ? '主指标' : '辅助指标'));
    const headline = node('div', 'headline');
    headline.append(big, change);
    card.replaceChildren(title, headline);
    for (const [caption, num, den, key] of [['对照', before, n, 'base'], ['目标', after, m, 'goal']]) {
      const row = node('div', 'bar ' + key);
      row.append(node('span', '', caption), progress([num, den]), node('b', '', percent(num, den)),
        node('span', 'raw', den ? num + '/' + den : '—'));
      card.append(row);
    }
  }

  function rowScore(pair) {
    const cell = node('td', 'score');
    const self = node('div', 'rate');
    self.append(node('b', '', percent(...pair)), node('span', 'muted', pair[0] + '/' + pair[1]));
    cell.append(self, progress(pair));
    return cell;
  }
  function drawSystems(inScope) {
    const body = $('systemsBody');
    body.replaceChildren();
    for (const arm of arms) {
      const result = score(arm.results.filter(inScope));
      const row = node('tr');
      const name = node('th');
      name.scope = 'row';
      const role = left.value === arm.id ? '对照' : right.value === arm.id ? '目标' : '';
      if (role) {
        row.className = role === '目标' ? 'selected' : 'reference';
        name.append(node('span', 'role', role));
      }
      name.append(node('b', '', arm.label), node('small', '', kinds.get(arm.kind)));
      const cells = [
        name, rowScore(result.task), rowScore(result.field), node('td', '', result.invalid),
        node('td', 'price', money(arm)), node('td', '', number(arm.calls) && arm.calls ? arm.calls : '未知'),
        node('td', '', elapsed(arm.ms)),
      ];
      const labels = ['系统', '整题通过', '字段命中', '无效或缺答', '整组估算', '调用次数', '累计耗时'];
      for (const [i, cell] of cells.entries()) {
        cell.dataset.title = labels[i];
        row.append(cell);
      }
      body.append(row);
    }
    $('emptySystems').hidden = !!arms.length;
  }
  function verdict(row) {
    const box = node('div', 'verdict');
    if (!row) {
      box.append(node('span', 'muted', '无记录'));
    } else if (row.pass) {
      box.append(node('span', 'yes', '通过'));
    } else {
      if (!row.schema) box.append(node('b', 'invalid', row.issue || '格式未过'));
      if (!row.issue && row.wrong.length) box.append(node('code', '', row.wrong.join(' · ')));
      if (row.schema && !row.wrong.length) box.append(node('span', '', '未通过'));
    }
    return box;
  }
  function drawRows(pairs, counts) {
    for (const [key, button] of buttons) {
      button.textContent = outcomes.get(key) + ' ' + counts.get(key);
      button.setAttribute('aria-pressed', String(key === focus));
    }
    const dest = $('rows');
    dest.replaceChildren();
    for (const { task, a, b, state } of pairs) {
      if (focus !== 'all' && state !== focus) continue;
      const line = node('li', 'question');
      const meta = node('div', 'identity');
      const kinds = [domains.get(task.domain), task.level === 'routine' ? '日常' : '中等', task.table ? '附表' : '纯文本'];
      meta.append(node('code', '', task.id), node('small', 'muted', kinds.join(' · ')));
      line.append(meta, verdict(a), verdict(b), node('span', 'flag ' + state, outcomes.get(state)));
      dest.append(line);
    }
    $('emptyRows').hidden = !!dest.childElementCount;
  }

  function render() {
    const a = systems.get(left.value);
    const b = systems.get(right.value);
    const domain = $('domain').value, level = $('level').value, type = $('type').value;
    const inScope = r => (!domain || domain === r.domain) && (!level || level === r.level)
      && (!type || r.table === (type === 'table'));
    const tasks = pool.filter(inScope);
    const counts = new Map([...outcomes.keys()].map(k => [k, 0]));
    const pairs = [];
    for (const task of tasks) {
      const x = a?.records.get(task.id), y = b?.records.get(task.id);
      if (!x && !y) continue;
      const state = outcome(x, y);
      counts.set(state, counts.get(state) + 1);
      pairs.push({ task, a: x, b: y, state });
    }
    counts.set('all', pairs.length);
    const paired = pairs.filter(r => r.state !== 'missing');
    const control = score(paired.map(r => r.a));
    const target = score(paired.map(r => r.b));
    const matched = paired.length + ' 道配对题';
    $('coverage').textContent = '筛选命中 ' + tasks.length + ' 题 · ' + matched +
      (counts.get('missing') ? ' · 单侧缺记录 ' + counts.get('missing') + ' 题' : '') +
      (tasks.length > pairs.length ? ' · 双侧缺记录 ' + (tasks.length - pairs.length) + ' 题' : '');
    $('controlLabel').textContent = a?.label ?? '暂无对照';
    $('targetLabel').textContent = b?.label ?? '暂无目标';
    let conditions = '';
    if (!enough) conditions = '需要两组记录才能比较。下方保留各系统已记录的结果。';
    else if (!paired.length) conditions = '当前筛选没有同时出现在两组中的题目。请调整筛选或切换系统。';
    else {
      conditions = kinds.get(a.kind) + ' → ' + kinds.get(b.kind);
      conditions += a.kind === b.kind ? '。同题对照，差值按目标减对照计算。'
        : '。两组作答条件不同，差异包含流程与工具的影响。';
    }
    $('condition').textContent = conditions;
    drawMetric('task', control.task, target.task);
    drawMetric('field', control.field, target.field);
    const strip = $('strip');
    strip.replaceChildren();
    for (const k of ['gain', 'loss', 'both', 'miss']) {
      $(k).textContent = paired.length ? counts.get(k) : '—';
      for (let i = 0; i < counts.get(k); i++) strip.append(node('i', k));
    }
    drawSystems(inScope);
    drawRows(pairs, counts);
  }

  function reset() {
    const target = systems.get('flash-assist') ?? arms.find(arm => arm.kind === 'assist' && arm.id !== 'flash-single') ??
      arms.find(arm => arm.id !== 'flash-single' && arm !== arms[0]) ?? arms.find(arm => arm.id !== 'flash-single');
    const control = systems.get('flash-single') ?? arms.find(arm => arm.id !== target?.id);
    left.value = control?.id ?? arms[0]?.id ?? '';
    right.value = enough ? target.id : '';
    for (const k of ['domain', 'level', 'type']) $(k).value = '';
    focus = 'all';
    render();
  }
  let previousControl = '', previousTarget = '';
  function remember() {
    previousControl = left.value;
    previousTarget = right.value;
  }
  for (const key of ['control', 'target', 'domain', 'level', 'type']) {
    $(key).addEventListener('change', () => {
      if (enough && left.value === right.value) {
        if (key === 'control') right.value = previousControl;
        else left.value = previousTarget;
      }
      remember();
      focus = 'all';
      render();
    });
  }
  $('swap').addEventListener('click', () => {
    [left.value, right.value] = [right.value, left.value];
    remember();
    focus = 'all';
    render();
  });
  $('reset').addEventListener('click', () => { reset(); remember(); });
  reset();
  remember();
}
const styles = `
:root {
  color-scheme: light;
  --ink:#172f36;
  --teal:#006c5a;
  --muted:#546a70;
  --line:#d9e3e2;
  --paper:#fff;
  --green:#66ecc0;
  --red:#ffb399;
  --mono:ui-monospace,Consolas,monospace;
}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;color:var(--ink);background:#f3f6f5;font:15px/1.55 system-ui,"Microsoft YaHei","PingFang SC",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
button,select{font:inherit;color:inherit;cursor:pointer;border:1px solid #b9caca;border-radius:8px;background:#fff}
button{padding:7px 12px;font-size:14px;font-weight:600}
button:hover,select:hover{background:#eff9f6;border-color:#65a79a}
:disabled{cursor:default;opacity:.7}
:focus-visible{outline:3px solid #0788b7;outline-offset:3px}
a{color:var(--teal);text-underline-offset:4px}
h1,h2,p{margin:0}
p{color:var(--muted);line-height:1.7}
small{font-size:13px}
code,.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.muted,small{color:var(--muted)}
main,header,footer{max-width:1224px;margin:auto;padding-inline:36px}
header,nav,.brand,.meta,.heading,.sub,.metricTitle,.headline,.rate,.rawControls{display:flex;align-items:center;gap:12px}
header,.heading,.sub,.metricTitle,.rate{justify-content:space-between}
header{min-height:68px;border-bottom:1px solid var(--line)}
.brand{font-size:16px;font-weight:800;letter-spacing:.015em}
.brand span{color:var(--teal);font-weight:500}
.logo{display:flex;align-items:end;gap:3px;transform:skewX(-14deg);height:23px}
.logo i{width:6px;background:#115852;border-radius:1px;height:100%}
.logo i:nth-child(2){height:70%;background:#0b8977}
.logo i:last-child{height:40%;background:#28b68f}
nav{gap:22px}
nav a{font-size:14px;font-weight:600;text-decoration:none}
nav a:hover{text-decoration:underline}
.heading{padding:32px 0 21px;align-items:flex-end}
h1{font-size:clamp(26px,3.4vw,40px);font-weight:780;letter-spacing:-.03em;line-height:1.35}
.meta{margin-top:7px;font-size:14px;gap:10px;color:var(--muted);flex-wrap:wrap}
.meta .mono{border-right:1px solid #abc0c0;padding-right:10px;font-size:13px}
#reset{background:transparent}
#reset:hover{background:white}
.compare{overflow:hidden;background:var(--paper);border-radius:18px;box-shadow:0 6px 22px #1737380a;border:1px solid var(--line)}
.panel{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:end;gap:14px;padding:22px 26px 16px}
label{display:flex;flex-direction:column;min-width:0;gap:6px;color:var(--muted);font-size:13px;font-weight:600}
select{color:var(--ink);width:100%;font-size:15px;font-weight:600;height:44px;padding-inline:10px;text-overflow:ellipsis}
#swap{font-size:22px;line-height:1;padding:0;width:44px;height:44px;color:var(--teal)}
.filterBar{display:flex;align-items:center;gap:12px;padding:0 26px 19px}
.rawControls{min-width:0;flex:1}
.rawControls label{display:block;flex:1;max-width:140px}
.rawControls select{font-size:14px;height:38px;background:#f6f9f9;border-color:var(--line)}
#coverage{font-size:13px;color:var(--muted);text-align:right;max-width:48%}
.summary{color:white;background:radial-gradient(ellipse at 0 0,#1b4848,transparent 52%),#102e36;display:grid;grid-template-columns:1fr 1fr .95fr;padding:28px 0 0}
.metric{padding:0 26px;min-width:0}
.metric+.metric{border-left:1px solid #ffffff24}
.metricTitle{font-weight:650;color:#f1fafa}
.metricTitle small{color:#accacb;font-size:12px;font-weight:400}
.headline{margin:10px 0 15px;align-items:baseline;gap:10px;flex-wrap:wrap}
.value{font-size:clamp(36px,4vw,50px);line-height:1.14;font-weight:660;letter-spacing:-.045em}
.diff{font-size:13px;color:#c1d4d7;font-weight:600}
.diff.gain{color:var(--green)}
.diff.loss{color:var(--red)}
.bar{display:grid;align-items:center;grid-template-columns:auto minmax(20px,1fr) 54px 62px;font-size:13px;gap:10px;margin-top:6px}
.raw,.bar b{text-align:right}
.raw,.bar span{color:#c7ddde}
progress{color:#198775;accent-color:#198775;appearance:none;width:100%;background:#e6edec;border:none;border-radius:8px;display:block;height:6px;overflow:hidden}
progress::-webkit-progress-bar{background:transparent}
progress::-webkit-progress-value{background:currentColor;border-radius:6px}
progress::-moz-progress-bar{background:currentColor;border-radius:6px}
.bar progress{background:#ffffff23;color:var(--green)}
.base progress{color:#90b6cc}
#strip{display:flex;gap:1px;min-height:9px;background:#ffffff14;border-radius:3px;overflow:hidden;margin:19px 0}
#strip i{flex:1}
#strip .gain{background:var(--green)}
#strip .loss{background:var(--red)}
#strip .both{background:#a6c9df}
#strip .miss{background:#65808c}
.split{display:grid;grid-template-columns:1fr 1fr;gap:9px 22px}
.split div{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:13px;color:#c7dbde}
.split b{font-size:21px;color:white;line-height:1.2}
.split #gain,.split div:first-child{color:var(--green)}
.split #loss,.split div:nth-child(2){color:var(--red)}
#condition{grid-column:1/-1;color:#d0e6e5;font-size:13px;margin:22px 26px 0;padding:14px 0;border-top:1px solid #ffffff24}
section{scroll-margin-top:20px}
section+section{margin-top:34px}
.sub{margin-bottom:13px;align-items:baseline}
h2{font-size:22px;letter-spacing:-.02em}
.sub p{font-size:13px}
.sheet{border:1px solid var(--line);background:var(--paper);border-radius:14px;overflow:hidden}
table{width:100%;border-collapse:collapse;table-layout:fixed;text-align:right;font-size:14px}
th,td{padding:12px 14px}
th{text-align:left}
thead th{background:#e9efee;color:#485f64;font-size:13px;text-align:right}
thead th:first-child{width:24%;text-align:left}
thead th:nth-child(2),thead th:nth-child(3){width:16%;text-align:left}
thead th:nth-child(4){width:9%}
thead th:nth-child(5){width:14%}
tbody th,td{border-top:1px solid #e5eceb}
tbody th{font-size:15px}
tbody small{display:block;font-weight:400;margin-top:2px}
tr.selected{background:#e7f7f1}
tr.reference{background:#edf4f8}
.role,.flag,.invalid{display:inline-block;border-radius:5px;padding:3px 7px;font-size:12px;font-weight:600;line-height:1.5;background:#d5e9f6;color:#285976}
.role{margin-right:7px;vertical-align:2px}
.selected .role,.flag.gain{background:#c9f2e3;color:#00624b}
.rate{font-size:14px;gap:5px;margin-bottom:5px}
.rate .muted{font-size:12px}
.reference progress{color:#497c9b}
tbody tr:hover{background:#f3fafa}
#modes{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:12px}
.filter{font-size:13px;padding:8px 13px;border:1px solid var(--line);border-radius:20px}
.filter[aria-pressed=true]{color:#fff;background:#163e42;border-color:#163e42}
.filter.gain[aria-pressed=true]{background:#006b56}
.filter.loss[aria-pressed=true]{background:#a13f29}
.question{display:grid;grid-template-columns:1.05fr 1.3fr 1.3fr 90px;gap:20px;padding:14px 20px;align-items:center;font-size:14px}
.question>*{min-width:0}
.column{background:#e9efee;color:#465e65;font-size:13px;font-weight:600}
.column b,.identity small{display:block}
.column b{font-size:14px;color:var(--ink)}
#rows{list-style:none;padding:0;margin:0}
li.question{border-top:1px solid #e5eceb}
.question:hover:not(.column){background:#f8fbfa}
.identity code{font-weight:650}
.verdict code{font-size:13px;color:#853b26;display:block}
.invalid,.flag.loss{color:#973720;background:#ffe2d8}
.invalid{margin-bottom:3px}
.yes{color:var(--teal)}
.flag{justify-self:start}
.flag.miss,.flag.missing{color:#45585e;background:#e7eeee}
.empty{font-size:15px;padding:28px;text-align:center}
.notes{padding:24px 26px;border-top:3px solid #28675f;background:#e9f0ee}
.notes h2{font-size:19px}
.notes dl{display:grid;grid-template-columns:110px 1fr;gap:12px 22px;font-size:14px;margin-bottom:0}
.notes dt{font-weight:650}
.notes dd{margin:0;line-height:1.8;color:#3b575b}
footer{display:flex;justify-content:space-between;padding-block:26px;color:var(--muted);font-size:13px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:1050px){
  main,header,footer{padding-inline:24px}
  .metric{padding-inline:18px}
  .bar{gap:7px}
  th,td{padding:11px 9px}
  .summary{grid-template-columns:1fr 1fr}
  .metric.transitions{grid-column:1/-1;margin:21px 18px 0;border-left:0;border-top:1px solid #ffffff24;padding:15px 0 0}
  .split{grid-template-columns:repeat(4,1fr)}
  #strip{margin:10px 0}
  #condition{margin:18px 18px 0}
  .sub{align-items:start;flex-direction:column;gap:5px}
}
@media(max-width:830px){
  .filterBar{flex-wrap:wrap;gap:8px}
  #coverage{text-align:left;max-width:none;flex-basis:100%}
  .rawControls label{max-width:none}
  .question{grid-template-columns:1fr 1fr 1fr 72px;gap:12px;padding-inline:12px}
  .price{font-size:13px}
  thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  table,tbody{display:block}
  tbody tr{display:grid;grid-template-columns:1fr 1fr;padding:17px;gap:10px 19px;border-top:1px solid var(--line)}
  tbody tr:first-child{border:0}
  tbody th,td{padding:0;border:0;min-width:0}
  tbody th{grid-column:1/-1}
  tbody small{display:inline;margin-left:7px;font-size:12px}
  td[data-title]{display:flex;justify-content:space-between;gap:5px;font-size:13px}
  td[data-title]::before{content:attr(data-title);color:var(--muted);font-size:12px;flex-shrink:0}
  td.score[data-title]{display:block;text-align:left}
  td.score .rate{font-size:16px}
}
@media(max-width:640px){
  main,header,footer{padding-inline:14px}
  header{min-height:53px}
  .brand{font-size:14px;gap:8px}
  .logo{height:18px;gap:2px}
  .logo i{width:5px}
  nav{gap:12px}
  nav a{font-size:13px}
  nav a:last-child{display:none}
  .heading{padding:22px 0 16px;align-items:center;gap:6px}
  #reset{font-size:13px;padding:7px 10px;flex-shrink:0}
  .meta{font-size:12px;gap:6px}
  .meta .mono{font-size:12px;padding-right:6px}
  .compare{border-radius:13px}
  .panel{padding:15px;grid-template-columns:minmax(0,1fr) auto;gap:10px}
  .panel label{grid-column:1}
  .panel label:last-child{grid-row:2}
  #swap{grid-column:2;grid-row:1/3;align-self:center;margin-top:20px;transform:rotate(90deg);height:37px;width:37px}
  select{font-size:14px;height:42px;padding-inline:7px}
  .filterBar{padding:0 15px 13px}
  .rawControls{gap:5px}
  .rawControls select{font-size:13px;padding-inline:4px}
  .summary{display:block;padding-top:18px}
  .metric{padding-inline:16px}
  .metric+.metric{border-left:0;border-top:1px solid #ffffff24;padding:15px 0 0;margin:15px 16px 0}
  .value{font-size:38px}
  .headline{margin:6px 0 10px}
  .split{grid-template-columns:1fr 1fr;gap:6px 22px}
  .split b{font-size:19px}
  #condition{margin:15px 16px 0}
  section+section{margin-top:26px}
  h2{font-size:20px}
  .column{display:none}
  .question{grid-template-columns:1fr 1fr;gap:9px 16px;padding:13px 15px}
  li.question:first-child{border-top:0}
  .identity{grid-column:1/-1;padding-right:72px;grid-row:1}
  .flag{grid-column:2;grid-row:1;justify-self:end}
  .verdict{align-self:start}
  .verdict::before{display:block;color:var(--muted);font-size:12px;margin-bottom:3px}
  .verdict:nth-child(2)::before{content:"对照"}
  .verdict:nth-child(3)::before{content:"目标"}
  .notes{padding:16px}
  .notes dl{display:block}
  .notes dt{margin:13px 0 4px}
  footer{font-size:12px}
}
@media(max-width:390px){
  .brand span{display:none}
  h1{font-size:23px}
  tbody tr{padding:13px;gap:9px 13px}
  td[data-title]:not(.score){display:block;text-align:left}
  td:not(.score)::before{display:block}
  .filter{padding:7px 11px}
}
@media print{
  *{print-color-adjust:exact}
  header,main,footer{padding-inline:0}
  nav,#swap,#reset,.filter[aria-pressed=false]{display:none}
  .panel{grid-template-columns:1fr 1fr}
  section,.sheet{overflow:visible}
  .question,tr,.summary,.notes{break-inside:avoid}
}
`;

// Normalize CRLF before hashing to match HTML parser line-ending handling.
const normalize = text => text.replace(/\r\n?/g, '\n');
const fingerprint = text => createHash('sha256').update(text).digest('base64');

export function dashboard(data) {
  const json = JSON.stringify(projection(data)).replace(/[<>&\u2028\u2029]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const script = normalize('(' + start.toString() + ')(' + json + ');');
  const css = normalize(styles);
  const policy = "default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; "
    + "script-src 'sha256-" + fingerprint(script) + "'; style-src 'sha256-" + fingerprint(css) + "'";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>日常任务对照 · GapBench · CN Frontier</title>
<style>${css}</style>
</head>
<body>
<header>
  <div class="brand"><div class="logo" aria-hidden="true"><i></i><i></i><i></i></div>CN Frontier <span>GapBench</span></div>
  <nav aria-label="报告目录"><a href="#systems">各组结果</a><a href="#questions">逐题对照</a><a href="#methods">评测说明</a></nav>
</header>
<main>
  <noscript>请在本地浏览器中启用 JavaScript 以查看交互报告。所有数据均已嵌入此文件。</noscript>
  <div class="heading" id="top">
    <div><h1>日常任务对照</h1><div class="meta"><span id="date" class="mono"></span><span id="scope"></span></div></div>
    <button type="button" id="reset">恢复默认</button>
  </div>
  <section class="compare" aria-label="对照设置与配对结果">
    <div class="panel">
      <label>对照系统<select id="control"></select></label>
      <button id="swap" type="button" aria-label="交换对照与目标" title="交换对照与目标">⇄</button>
      <label>目标系统<select id="target"></select></label>
    </div>
    <div class="filterBar">
      <div class="rawControls">
        <label><span class="sr">任务领域</span><select id="domain"><option value="">全部领域</option></select></label>
        <label><span class="sr">任务难度</span><select id="level"><option value="">全部难度</option><option value="routine">日常</option><option value="moderate">中等</option></select></label>
        <label><span class="sr">题目形式</span><select id="type"><option value="">全部形式</option><option value="table">附表题</option><option value="text">纯文本题</option></select></label>
      </div>
      <div id="coverage" role="status"></div>
    </div>
    <div class="summary" aria-live="polite">
      <div id="task" class="metric"></div>
      <div id="field" class="metric"></div>
      <div class="metric transitions">
        <div class="metricTitle">逐题变化<small>对照 → 目标</small></div>
        <div id="strip" aria-hidden="true"></div>
        <div class="split">
          <div>修复<b id="gain"></b></div><div>退步<b id="loss"></b></div>
          <div>均通过<b id="both"></b></div><div>均未通过<b id="miss"></b></div>
        </div>
      </div>
      <p id="condition"></p>
    </div>
  </section>
  <section id="systems">
    <div class="sub"><h2>各组结果</h2><p>准确率按各组筛选后的有记录题目计算。费用、调用与耗时保留整组统计。</p></div>
    <div class="sheet">
      <table aria-label="各系统通过情况和整组资源用量">
        <thead><tr><th>系统</th><th>整题通过</th><th>字段命中</th><th>无效或缺答</th><th>整组估算</th><th>调用次数</th><th>累计耗时</th></tr></thead>
        <tbody id="systemsBody"></tbody>
      </table>
      <p id="emptySystems" class="empty" hidden>没有可展示的系统记录。</p>
    </div>
  </section>
  <section id="questions">
    <div class="sub"><h2>逐题对照</h2><p>修复指仅目标通过，退步指仅对照通过。未通过时列出错误字段或格式问题。</p></div>
    <div id="modes" role="group" aria-label="仅筛选下方题目"></div>
    <div class="sheet">
      <div class="question column"><span>题号与分类</span><span>对照<b id="controlLabel"></b></span><span>目标<b id="targetLabel"></b></span><span>结果</span></div>
      <ul id="rows"></ul><p id="emptyRows" class="empty" hidden>当前条件下没有这类题目。</p>
    </div>
  </section>
  <section id="methods" class="notes">
    <h2>如何解读结果</h2>
    <dl>
      <dt>同题配对</dt><dd>顶部只比较两组都有记录的题目。百分比旁为通过数与总数，差值取目标减对照。单侧缺记录的题目单列，双方均缺记录的题目不进入逐题清单。</dd>
      <dt>整题与字段</dt><dd>字段名、数量、类型和各项值都符合参考答案，整题才通过。字段命中率按所有预期字段合计，数组按顺序整体计一个字段。额外字段可能使格式未通过，即使预期字段全部命中。</dd>
      <dt>作答条件</dt><dd>分批组每次提交多题，逐题组每次提交一题。客户端题面要求不使用外部资料或工具，反重力的文件交接除外。逐题增强组使用领域提示、按需算式和附表隔离脚本。质量模式采用双路独立解答与分歧裁决，具体配置见配套报告。</dd>
      <dt>异常与歧义</dt><dd>主测中千问首次中断的 14 题按交付失败计入分母。恢复组保留前 34 题，只补测无答案的 14 题。两行共享前 34 题，费用不可相加。Flash 唯一分差在 reading-4，题面未明确单独授权过期后总协议能否重新适用。追加题使用另一套题面。</dd>
      <dt>费用与时间</dt><dd>金额为人民币元，区间表示估算上下界。未知费用不能视作免费。不同系统的调用与累计耗时统计范围可能不同，整组数据不随题目筛选而缩放。</dd>
      <dt>适用范围</dt><dd>结果仅描述本次记录中这些中文任务的精确匹配表现。小样本差异可能受题型、批次、工具和运行波动影响，无法据此推断通用模型排名或开放式写作质量。</dd>
    </dl>
  </section>
</main>
<footer><span>CN Frontier · 离线报告</span><a href="#top">返回顶部 ↑</a></footer>
<script>${script}</script>
</body>
</html>
`;
}
