import { notice, type Snapshot, type Row } from '../../gapbench/src/trace.js';
import { groups, escapeXml } from './report.js';

const md = (s:string) => escapeXml(s).replace(/[\r\n|]/g,' ').replace(/[\\*_\x60[\]()!]/g,'\\$&');
const percent = (n:number | null) => n === null ? 'n/a' : (n*100).toFixed(1)+'%';
const amount = (n:number) => Number(n.toPrecision(8));
const names = (rows:Row[]) => rows.map(row=>md(row.task)).join(', ') || '无';
const versions = (rows:Row[]) => [...new Set(rows.flatMap(r => [r.author + '@' + (r.version ?? '?'),
  ...r.ledger.entries.map(e => (e.returnedModel ?? e.model) + '@' + (e.version ?? '?'))]))].map(md).join(', ');

type Summary = ReturnType<typeof groups>[number];
function bounds(g:Summary) {
  if (g.costRange) return { ...g.costRange, uncertain:true };
  if (g.cost !== null && g.currency) return { min:g.cost, max:g.cost, currency:g.currency, uncertain:false };
  return null;
}

// Compare the same precision shown in the report. A point inside a range has no known direction of change.
function fees(x:Summary, y:Summary) {
  const a = bounds(x), b = bounds(y);
  const show = (p:typeof a) => !p ? 'n/a' :
    (p.uncertain ? amount(p.min)+' – '+amount(p.max) : String(amount(p.min)))+' '+p.currency;
  const pair = show(a)+' → '+show(b);
  if (!a || !b) return { text:pair+'（计价证据不足）', higher:false };
  if (a.currency !== b.currency) return { text:pair+'（币种不同，无法比较）', higher:false };
  const higher = amount(b.min) > amount(a.max);
  if (!a.uncertain && !b.uncertain) {
    return { text:amount(a.min)+' → '+amount(b.min)+' '+b.currency, higher };
  }
  const direction = higher ? '成本上升' : amount(b.max) < amount(a.min) ? '成本下降' : '区间重叠，方向未定';
  return { text:pair+'（'+direction+'）', higher };
}

function index(s:Snapshot) {
  const scopes = new Map<string,Map<string,Row[]>>();
  for (const row of s.results) {
    const key = row.arm === 'single-baseline' ? row.arm+'/'+row.family : row.arm;
    const series = scopes.get(key) ?? new Map<string,Row[]>();
    const rows = series.get(row.series) ?? [];
    if (rows.some(r=>r.task===row.task)) throw Error('Duplicate task within a series');
    rows.push(row);
    series.set(row.series,rows);
    scopes.set(key,series);
  }
  return scopes;
}

type Pair = { key:string; old?:Row[]; now?:Row[] };
function pairSeries(a:Snapshot,b:Snapshot) {
  const left = index(a), right = index(b);
  const pairs:Pair[] = [];
  for (const key of new Set([...left.keys(),...right.keys()])) {
    const before = [...(left.get(key)?.values() ?? [])], after = [...(right.get(key)?.values() ?? [])];
    if (before.length <= 1 && after.length <= 1) {
      pairs.push({key,old:before[0],now:after[0]});
      continue;
    }
    // Display names include a configuration index. Prefer stable IDs after reordering.
    // Never guess which of two same-ID deployments moved after a configuration change.
    const matched = new Set<Row[]>();
    for (const old of before) {
      const same = (rows:Row[]) => rows[0].author === old[0].author;
      const candidates = after.filter(same);
      const unique = before.filter(same).length === 1 && candidates.length === 1;
      const now = unique ? candidates[0] : a.fingerprint === b.fingerprint
        ? candidates.find(rows=>rows[0].series===old[0].series) : undefined;
      pairs.push({key:key+'/'+old[0].series,old,now});
      if (now) matched.add(now);
    }
    for (const now of after) if (!matched.has(now)) pairs.push({key:key+'/'+now[0].series,now});
  }
  return pairs;
}

function rates(rows:Row[]) {
  // Ignore billing volume and repeated requests. An absent reviewer call does not change a tariff.
  const result = new Map<string,Set<string>>();
  for (const entry of rows.flatMap(row=>row.ledger.entries)) {
    const prices = result.get(entry.model) ?? new Set<string>();
    const p = entry.pricing;
    prices.add(JSON.stringify(p ? [p.currency,p.hit,p.miss,p.output,p.lastVerifiedAt,p.sourceNote] : null));
    result.set(entry.model,prices);
  }
  return result;
}

function differences(before:Row[], after:Row[]) {
  const changes:string[] = [];
  const differs = (key:(row:Row)=>unknown) => before.some((row,i)=>key(row)!==key(after[i]));
  if (differs(r=>r.author) || differs(r=>r.family)) changes.push('作者模型');
  if (differs(r=>r.version)) changes.push('声明版本');
  if (differs(r=>r.reviewer) || differs(r=>r.reviewMode)) changes.push('复审配置');
  // Reviewer prompts and retries naturally depend on generated answers. Compare only initial requests.
  if (before.some((row,i)=>{
    const a = row.ledger.entries[0]?.requestHash, b = after[i].ledger.entries[0]?.requestHash;
    return a && b && a!==b;
  })) changes.push('首轮请求');
  const prior = rates(before), current = rates(after);
  for (const [model,prices] of prior) {
    const next = current.get(model);
    if (next && (prices.size!==next.size || [...prices].some(p=>!next.has(p)))) {
      changes.push('费率或计价来源');
      break;
    }
  }
  return changes;
}

export function drift(a:Snapshot,b:Snapshot) {
  if (a.mode !== b.mode || a.suite !== b.suite) throw Error('Cannot compare different task digests or fixture/live modes');
  const pairs = pairSeries(a,b);
  const changed = !a.fingerprint || !b.fingerprint || a.fingerprint!==b.fingerprint;
  const out = ['# GapBench · '+(changed ? '跨配置对照' : '版本漂移观察'), '', a.mode === 'fixture' ? notice : 'LIVE', '',
    md(a.createdAt ?? 'fixture')+' → '+md(b.createdAt ?? 'fixture'), '',
    '旧快照 '+md(a.checksum), '', '新快照 '+md(b.checksum), '',
    changed ? '**运行指纹不同或缺失**。模型、路由、画像、预算或程序版本可能不同，无法单独归因于厂商权重变化。'
      : '运行指纹一致。单次结果、声明版本及 API 返回别名均不能证明厂商权重变化。', '',
    '按共同任务比较，通过率分母包含拒绝和阻塞。同族多基线按唯一模型 ID 配对。问号表示版本未声明。', '',
    '费用按用量与声明费率估算，仅比较同币种金额。缓存命中单价未核实时展示区间，缺少计价证据记作 n/a。', ''];
  for (const {key,old,now} of pairs) {
    out.push('## '+md(key),'');
    if (!old || !now) {
      out.push((old ? '已移除或无法配对 ' : '新增或无法配对 ')+versions(old ?? now ?? []),'');
      continue;
    }
    const earlier = new Map(old.map(r=>[r.task,r])), later = new Map(now.map(r=>[r.task,r]));
    const removed = old.filter(r=>!later.has(r.task)), added = now.filter(r=>!earlier.has(r.task));
    if (removed.length || added.length) out.push('仅在旧快照 '+names(removed)+'，仅在新快照 '+names(added),'');
    const before = old.filter(r=>later.has(r.task)), after = before.map(r=>later.get(r.task)!);
    if (!before.length) { out.push('没有共同任务，无法比较。',''); continue; }
    const [x] = groups(before), [y] = groups(after);
    const lost = before.filter((r,i)=>r.status==='PASSED' && after[i].status!=='PASSED');
    const gained = after.filter((r,i)=>r.status==='PASSED' && before[i].status!=='PASSED');
    const cost = fees(x,y);
    const alert = lost.length || (x.malformed !== null && y.malformed !== null && x.malformed < y.malformed) || cost.higher;
    const changes = differences(before,after);
    const cross = a.mode==='live' && (changed || changes.length>0);
    if (changes.length) out.push('观测到的口径差异 '+changes.join('、')+'。','');
    out.push(alert ? '**告警 · 请复测**' : '未发现可比较指标退化','',
      '模型 '+versions(before)+' → '+versions(after),'',
      '| 指标 | 旧 → 新 |','|---|---|',
      '| 通过率 | '+percent(x.rate)+' → '+percent(y.rate)+' |',
      '| 总成本 | '+md(cost.text)+' |',
      '| 工具题出现畸形的比例 | '+percent(x.malformed)+' → '+percent(y.malformed)+' |','',
      (cross ? '由通过变为未通过 ' : '退化任务 ')+names(lost),'',
      (cross ? '由未通过变为通过 ' : '改善任务 ')+names(gained),'');
  }
  return out.join('\n');
}
