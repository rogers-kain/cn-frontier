// Regenerate the eight table exercises with --write. Running without flags
// verifies the checked-in rows and answer keys without modifying any file.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const path = new URL('../packages/gapbench/daily/rows-knowledge.json', import.meta.url);
const seed = 0x72c41b;
const asc = (a, b) => a - b;
const byNumber = (a, b) => a.n - b.n;
const sum = values => values.reduce((s, x) => s + x, 0);

// Each exercise uses its own reproducible shuffle. All business rules define
// their own ordering, so sorting the input before solving must preserve answers.
function shuffle(rows, salt) {
  let state = seed + salt;
  const copy = [...rows];
  for (let i = copy.length - 1; i > 0; --i) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((i + 1) * state / 2 ** 32);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const tasks = [];
function exercise(domain, number, salt, question, input, solve) {
  const id = domain + '-' + number;
  const rows = shuffle(input.map(Object.freeze), salt);
  const expected = solve(Object.freeze(rows));
  assert.deepEqual(solve([...rows].reverse()), expected, id + ': row order changed answer');
  tasks.push({ id, domain, level: 'moderate', question, rows, expected });
}

exercise('reading', 5, 105,
  '审核一批差旅报销单。每行的 n 为单号，v 为修订版号，kind 为费用类别，fee 为申报元数，bill 表示票据是否齐全。同一单号只看版号最大的一行，新版整行替代旧版，即使新版缺票也不得退回旧版。通常缺票整单拒付，唯一例外是单笔不超过30元的车费可以免票。通过票据审核后，车费按实报销，餐费每单最多60元，住宿每单最多320元，超出部分由个人承担。请给出整单拒付的单号数组 deny、获准报销但金额被削减的单号数组 cut（均为整数升序，二者不重叠）、所有车费的实报总额 ride 和全部类别合计实报总额 total，金额单位为元。',
  [
    [11, 1, '车费', 31, false], [12, 1, '餐费', 84, true], [13, 1, '住宿', 310, true],
    [14, 1, '车费', 24, false], [15, 1, '餐费', 49, true], [16, 1, '住宿', 355, false],
    [17, 1, '餐费', 60, true], [18, 1, '车费', 76, true], [19, 1, '餐费', 55, false],
    [20, 1, '住宿', 320, true], [21, 1, '餐费', 79, true], [22, 1, '车费', 30, false],
    [23, 1, '住宿', 408, true], [24, 1, '车费', 52, true], [25, 1, '餐费', 70, false],
    [12, 2, '餐费', 54, true], [13, 2, '住宿', 310, false], [16, 2, '住宿', 355, true],
    [18, 2, '车费', 76, false], [21, 2, '餐费', 51, true], [21, 3, '餐费', 68, true],
    [24, 2, '车费', 28, false],
  ].map(([n, v, kind, fee, bill]) => ({ n, v, kind, fee, bill })),
  rows => {
    const deny = [], cut = [];
    let ride = 0, total = 0;
    const latest = new Map([...rows].sort((a, b) => a.v - b.v).map(r => [r.n, r]));
    for (const { n, kind, fee, bill } of [...latest.values()].sort(byNumber)) {
      if (!bill && !(kind === '车费' && fee <= 30)) {
        deny.push(n);
        continue;
      }
      const allowed = Math.min(fee, { 车费: fee, 餐费: 60, 住宿: 320 }[kind]);
      if (allowed < fee) cut.push(n);
      if (kind === '车费') ride += allowed;
      total += allowed;
    }
    return { deny, cut, ride, total };
  },
);

exercise('reading', 6, 106,
  '科技馆周末活动招募志愿者。每行的 n 是唯一报名顺序号，shift 为早班或晚班，age 是周岁，trained 表示是否完成培训，consent 表示是否取得监护人同意。简章要求年满18岁且完成培训。补充通知允许早班放宽到16岁，但未满18岁者须同时取得监护人同意，培训要求不变。晚班仍执行原简章。早班录取4人，晚班录取3人，各班按 n 从小到大录取合格者，名额不互通。超额合格者进入统一候补名单。请给出早班录取编号数组 morning、晚班录取编号数组 evening、全部候补编号数组 wait（各数组按整数升序），以及因不符合资格而落选的总人数 rejected（不含候补）。',
  [
    [1, '早班', 17, true, false], [2, '晚班', 17, true, true], [3, '早班', 16, true, true],
    [4, '晚班', 22, false, false], [5, '早班', 25, true, false], [6, '晚班', 18, true, false],
    [7, '早班', 15, true, true], [8, '晚班', 34, true, false], [9, '早班', 17, false, true],
    [10, '早班', 21, true, true], [11, '晚班', 17, true, true], [12, '早班', 18, true, false],
    [13, '早班', 17, true, true], [14, '晚班', 20, true, false], [15, '早班', 35, false, false],
    [16, '晚班', 19, true, false], [17, '早班', 16, true, false], [18, '晚班', 45, true, true],
    [19, '早班', 37, true, false], [20, '晚班', 16, true, true],
  ].map(([n, shift, age, trained, consent]) => ({ n, shift, age, trained, consent })),
  rows => {
    const eligible = rows.filter(r => r.trained &&
      (r.age >= 18 || (r.shift === '早班' && r.age >= 16 && r.consent))).sort(byNumber);
    const ids = shift => eligible.filter(r => r.shift === shift).map(r => r.n);
    const am = ids('早班'), pm = ids('晚班');
    return {
      morning: am.slice(0, 4), evening: pm.slice(0, 3), wait: [...am.slice(4), ...pm.slice(3)].sort(asc),
      rejected: rows.length - eligible.length,
    };
  },
);

exercise('writing', 5, 205,
  '为文化馆整理6月活动简报。每行的 n 为稿件编号，day 为6月的日期，hall 为场馆，name 为活动原名，live 表示准予发布。先剔除未获准发布的稿件。编辑时去掉活动名开头的「【推荐】」和末尾的中文叹号，再将「摄影体验」统一为「摄影」。场馆调整通知规定，6月15日及以后的北馆活动全部迁至西馆。编辑完成后，同日、同馆、同名视为同一场，只保留编号最大的稿件。简报按日期升序排列，同日按保留的编号升序。请给出最终场次数 count、排在最前面的三篇稿件编号数组 picks（整数，按简报顺序）和对应的标题数组 titles。每条标题依次写6月的日号加「日」、场馆、活动名，日号不补零，三段用全角竖线「｜」分隔，不加空格。',
  [
    [1, 15, '北馆', '摄影体验！', true], [2, 14, '南馆', '【推荐】版画！', true],
    [3, 15, '西馆', '摄影', true], [4, 16, '北馆', '篆刻', true],
    [5, 14, '北馆', '摄影体验', true], [6, 13, '东馆', '茶艺！', false],
    [7, 14, '南馆', '版画', true], [8, 14, '西馆', '摄影！', false],
    [9, 15, '东馆', '【推荐】茶艺', true], [10, 17, '西馆', '摄影体验！', true],
    [11, 16, '西馆', '【推荐】篆刻！', true], [12, 18, '南馆', '书法', true],
    [13, 17, '北馆', '摄影', true], [14, 18, '东馆', '书法！', true],
    [15, 15, '北馆', '【推荐】摄影！', false], [16, 16, '东馆', '篆刻', true],
    [17, 18, '南馆', '【推荐】书法', true], [18, 18, '北馆', '版画！', true],
  ].map(([n, day, hall, name, live]) => ({ n, day, hall, name, live })),
  rows => {
    const unique = new Map();
    for (const { n, day, hall, name, live } of [...rows].sort(byNumber)) {
      if (!live) continue;
      const venue = hall === '北馆' && day >= 15 ? '西馆' : hall;
      const title = name.replace(/^【推荐】/, '').replace(/！$/, '').replace(/^摄影体验$/, '摄影');
      const heading = [day + '日', venue, title].join('｜');
      unique.set(heading, { n, day, heading });
    }
    const first = [...unique.values()].sort((a, b) => a.day - b.day || a.n - b.n).slice(0, 3);
    return { count: unique.size, picks: first.map(r => r.n), titles: first.map(r => r.heading) };
  },
);

exercise('writing', 6, 206,
  '校对英文帮助中心的操作说明。每行的 n 是段落号，os 为平台，quote 表示原样引用，text 为原句。引用句不作任何改动。其余句子均由动作词、一个半角空格、按钮名及英文句号组成。桌面端 PC 的动作词必须用 Click，移动端 App 用 Tap。按钮名执行独立的术语规范，Log in 改为 Sign in，Save As 改为 Save as，Ok 改为 OK，其他按钮名保持不变。严格区分大小写，保留原有空格和句末英文句号。请给出实际需要改动的段落号数组 fix（按整数升序）、同时需要改动作词和按钮名的段落数 both，以及 fix 中最小、最大段落号对应的修改后完整句子 first 和 last。每个段落只在 fix 中出现一次。',
  [
    [1, 'App', true, 'Click Log in.'], [2, 'PC', false, 'Tap Log in.'],
    [3, 'App', false, 'Tap Back.'], [4, 'PC', false, 'Click Save As.'],
    [5, 'App', false, 'Click Ok.'], [6, 'PC', false, 'Click OK.'],
    [7, 'App', false, 'Click Next.'], [8, 'PC', true, 'Tap Save As.'],
    [9, 'App', false, 'Tap Log in.'], [10, 'PC', false, 'Tap Back.'],
    [11, 'App', false, 'Tap Sign in.'], [12, 'PC', false, 'Click Ok.'],
    [13, 'PC', false, 'Tap Save As.'], [14, 'App', false, 'Tap Save as.'],
    [15, 'PC', true, 'Tap OK.'], [16, 'App', false, 'Click Back.'],
    [17, 'App', false, 'Tap Save As.'], [18, 'PC', false, 'Click Next.'],
  ].map(([n, os, quote, text]) => ({ n, os, quote, text })),
  rows => {
    const changes = [];
    for (const { n, os, quote, text } of [...rows].sort(byNumber)) {
      if (quote) continue;
      const [, verb, label] = text.match(/^(\w+) (.+)\.$/);
      const action = os === 'PC' ? 'Click' : 'Tap';
      const button = { 'Log in': 'Sign in', 'Save As': 'Save as', Ok: 'OK' }[label] ?? label;
      const edited = action + ' ' + button + '.';
      if (edited !== text) changes.push({ n, edited, double: verb !== action && label !== button });
    }
    return {
      fix: changes.map(r => r.n), both: changes.filter(r => r.double).length,
      first: changes[0].edited, last: changes.at(-1).edited,
    };
  },
);

exercise('service', 5, 305,
  '客服在为已核实的缺件申请安排补发。每行的 n 是唯一受理顺序号，sku 为配件型号，qty 为申请件数，urgent 表示是否加急，state 为当前状态。仓库现有A型12件、B型11件，不得互相替代。只处理状态为「待补发」的行，先处理所有加急单，再处理普通单，同一优先级按 n 升序。每单必须一次满足，能满足就立即扣减相应库存，否则整单进入缺货队列，不预留库存，继续尝试后面的单。请给出本轮可以发货的单号数组 send、因缺货需等待的单号数组 wait（均用整数，分别保留实际处理先后顺序），以及本轮结束时A型和B型的剩余件数 leftA 和 leftB。冻结和撤销的申请不进入任何数组。',
  [
    [1, 'A', 4, false, '待补发'], [2, 'B', 2, false, '待补发'], [3, 'A', 4, true, '待补发'],
    [4, 'B', 1, true, '冻结'], [5, 'A', 3, false, '待补发'], [6, 'B', 5, true, '待补发'],
    [7, 'A', 7, false, '撤销'], [8, 'B', 4, false, '待补发'], [9, 'A', 5, true, '待补发'],
    [10, 'B', 8, true, '待补发'], [11, 'A', 1, false, '待补发'], [12, 'B', 3, true, '待补发'],
    [13, 'A', 2, false, '待补发'], [14, 'B', 1, false, '待补发'], [15, 'A', 4, true, '待补发'],
    [16, 'B', 2, false, '冻结'], [17, 'A', 1, true, '待补发'], [18, 'B', 2, true, '撤销'],
  ].map(([n, sku, qty, urgent, state]) => ({ n, sku, qty, urgent, state })),
  rows => {
    const stock = { A: 12, B: 11 };
    const send = [], wait = [];
    const active = rows.filter(r => r.state === '待补发');
    active.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.n - b.n);
    for (const { n, sku, qty } of active) {
      if (stock[sku] < qty) wait.push(n);
      else {
        stock[sku] -= qty;
        send.push(n);
      }
    }
    return { send, wait, leftA: stock.A, leftB: stock.B };
  },
);

exercise('service', 6, 306,
  '交班时需要恢复各工单的最新状态。每行的 n 是工单号，t 是从当天开班起经过的分钟数，op 为事件。同一工单的事件按 t 升序处理，时间不会重复。「建单」或「追问」均转为待客服，从该事件起重新计时，即使之前已结单也要重新打开。「回复」转为待客户，「结单」转为关闭，「备注」不影响状态或计时。现在是开班后第180分钟，不扣除任何休息时间。请给出所有待客服工单号数组 queue（按当前等待分钟从长到短，同长按工单号升序）、其中已等待至少30分钟的单数 overdue、待客户工单号数组 waiting 和关闭工单号数组 closed（后两者按工单号升序）。三个数组都用整数，每个工单只列一次。',
  [
    [1, 5, '建单'], [1, 31, '回复'], [1, 90, '追问'], [1, 165, '备注'],
    [2, 7, '建单'], [2, 52, '回复'], [2, 98, '结单'],
    [3, 16, '建单'], [3, 21, '回复'], [3, 45, '结单'], [3, 150, '追问'],
    [4, 18, '建单'], [4, 30, '回复'], [4, 105, '备注'],
    [5, 28, '建单'], [5, 61, '追问'], [5, 95, '追问'], [5, 171, '追问'],
    [6, 40, '建单'], [6, 75, '回复'], [6, 110, '结单'], [6, 179, '备注'],
    [7, 62, '建单'], [7, 130, '回复'], [7, 140, '追问'], [7, 162, '回复'],
    [8, 90, '建单'], [8, 111, '备注'], [9, 97, '建单'], [9, 131, '追问'],
  ].map(([n, t, op]) => ({ n, t, op })),
  rows => {
    const tickets = new Map();
    for (const row of [...rows].sort((a, b) => a.t - b.t)) {
      if (row.op !== '备注') tickets.set(row.n, row);
    }
    const states = [...tickets.values()].sort(byNumber);
    const pending = states.filter(r => ['追问', '建单'].includes(r.op)).sort((a, b) => a.t - b.t || a.n - b.n);
    return {
      queue: pending.map(r => r.n), overdue: pending.filter(r => 180 - r.t >= 30).length,
      waiting: states.filter(r => r.op === '回复').map(r => r.n),
      closed: states.filter(r => r.op === '结单').map(r => r.n),
    };
  },
);

exercise('logic', 5, 405,
  '统计四台打印机从开店到打烊的实际打印量。每行的 p 为机器编号，t 是开店后经过的分钟数，pages 为当时显示的累计页数。每台机器都有开店与打烊读数。先按机器和时间去掉完全相同的重复记录，再按各自的时间升序计算。开店读数只作基线。若本次读数不低于上次，区间打印量为两者之差。若读数变小，说明上次采样后立即清零过一次，该区间打印量直接取本次读数。请给出按机器编号1至4排列的各机全天打印页数整数数组 counts、所有机器的总打印页数 total、清零事件总次数 resets 和打印页数最多的机器编号 top（并列时取编号小的）。',
  [
    [1, 0, 810], [1, 60, 835], [1, 120, 12], [1, 180, 44], [1, 240, 60],
    [2, 0, 23], [2, 60, 45], [2, 120, 61], [2, 180, 61], [2, 240, 134],
    [3, 0, 512], [3, 60, 22], [3, 120, 45], [3, 180, 5], [3, 240, 15],
    [4, 0, 88], [4, 60, 100], [4, 120, 154], [4, 180, 32], [4, 240, 45],
    [1, 120, 12], [2, 60, 45], [3, 240, 15], [4, 180, 32],
  ].map(([p, t, pages]) => ({ p, t, pages })),
  rows => {
    let resets = 0;
    const counts = [1, 2, 3, 4].map(p => {
      const samples = new Map(rows.filter(r => r.p === p).map(r => [r.t, r.pages]));
      const readings = [...samples.keys()].sort(asc).map(t => samples.get(t));
      let pages = 0;
      for (let i = 1; i < readings.length; i++) {
        const delta = readings[i] - readings[i - 1];
        if (delta < 0) resets++;
        pages += delta < 0 ? readings[i] : delta;
      }
      return pages;
    });
    return { counts, total: sum(counts), resets, top: counts.indexOf(Math.max(...counts)) + 1 };
  },
);

exercise('logic', 6, 406,
  '冷藏柜监测程序每5分钟采样一次，有时漏报。每行的 box 为柜号，t 为从监测开始起经过的分钟数，c 为整数摄氏度。同一柜的记录时间唯一，各柜独立按时间升序处理。温度严格高于5度算异常。连续两次异常且两次恰好相隔5分钟时，在第二次触发一次告警。同一段连续异常只告警一次，直到出现正常值或相邻记录相隔超过5分钟才中断。中断后的异常记录可以作为新一段的第一次。请给出每次触发告警的柜号数组 boxes 和对应的触发分钟数组 times（均用整数，按触发时间升序，同一时刻按柜号升序，同一柜多次告警需重复列出），以及所有柜中最长一段连续异常包含的记录条数 longest。',
  [
    [1, 0, 6], [1, 5, 8], [1, 10, 7], [1, 15, 4], [1, 20, 6], [1, 25, 8],
    [2, 0, 5], [2, 5, 6], [2, 15, 9], [2, 20, 6], [2, 25, 7], [2, 30, 8],
    [3, 0, 2], [3, 5, 4], [3, 10, 8], [3, 15, 9], [3, 20, 4], [3, 25, 6], [3, 30, 7],
    [4, 0, 10], [4, 5, 6], [4, 10, 4], [4, 20, 8], [4, 30, 9],
  ].map(([box, t, c]) => ({ box, t, c })),
  rows => {
    const runs = new Map(), boxes = [], times = [];
    let longest = 0;
    for (const { box, t, c } of [...rows].sort((a, b) => a.t - b.t || a.box - b.box)) {
      const prev = runs.get(box);
      const prior = prev?.t === t - 5 ? prev.length : 0;
      const length = c > 5 ? prior + 1 : 0;
      runs.set(box, { t, length });
      longest = Math.max(longest, length);
      if (length === 2) {
        boxes.push(box);
        times.push(t);
      }
    }
    return { boxes, times, longest };
  },
);

const scalar = x => typeof x === 'string' || typeof x === 'boolean' || Number.isSafeInteger(x);
assert.equal(tasks.length, 8);
for (const [index, task] of tasks.entries()) {
  const { id, domain, question, rows, expected } = task;
  assert.equal(domain, ['reading', 'writing', 'service', 'logic'][Math.floor(index / 2)]);
  assert.equal(id, domain + '-' + (5 + index % 2));
  assert.ok(question.length >= 180 && question.length <= 500, id);
  assert.ok(rows.length >= 15 && rows.length <= 32, id);
  assert.ok(Buffer.byteLength(JSON.stringify(rows), 'utf8') < 2500, id);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row), Object.keys(rows[0]), id);
    assert.ok(Object.values(row).every(scalar), id);
  }
  assert.ok(Object.keys(expected).length >= 2 && Object.keys(expected).length <= 6, id);
  assert.ok(JSON.stringify(expected).length <= 120, id);
  for (const name of [...Object.keys(rows[0]), ...Object.keys(expected)]) {
    assert.match(question, new RegExp('\\b' + name + '\\b'), id + ': missing field ' + name);
  }
  for (const value of Object.values(expected)) {
    if (Array.isArray(value)) {
      assert.ok(value.length > 0 && value.every(x => typeof x === typeof value[0] &&
        (typeof x === 'string' || Number.isSafeInteger(x))), id);
    } else assert.ok(scalar(value), id);
  }
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--write'), 'Usage: node scripts/generate-knowledge.mjs [--write]');
if (args.length) {
  const body = tasks.map(task => {
    const lines = Object.entries(task).map(([field, value]) => {
      const data = field === 'rows'
        ? '[\n' + value.map(r => '      ' + JSON.stringify(r)).join(',\n') + '\n    ]'
        : JSON.stringify(value);
      return '    ' + JSON.stringify(field) + ': ' + data;
    });
    return '  {\n' + lines.join(',\n') + '\n  }';
  });
  writeFileSync(path, '[\n' + body.join(',\n') + '\n]\n', 'utf8');
}
assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), tasks);
console.log('Verified ' + tasks.length + ' table tasks, seed ' + seed + '.');
