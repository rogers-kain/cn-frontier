// Independent answer checks. Source facts are transcribed separately or read
// from the prompt, never taken from the answer key. No model or network needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const path = new URL('../packages/gapbench/daily/knowledge.json', import.meta.url);
const tasks = JSON.parse(readFileSync(path, 'utf8'));
const ascending = (a, b) => a - b;
const pad = n => String(n).padStart(2, '0');
const clock = minutes => pad(Math.floor(minutes / 60) % 24) + ':' + pad(minutes % 60);
const time = (day, hour, minute = 0) => (day * 24 + hour) * 60 + minute;

const checks = {
  'reading-1'() {
    const ordered = 120;
    const billable = 120 - 6 + 4;
    const supplierError = true;
    const rush = 18 < 24 && !supplierError;
    return { billable, pending: ordered - billable, rush, balance: billable * 6 + (rush ? 80 : 0) - 300 };
  },

  'reading-2'() {
    const books = [35, 7, 42, 28, 51].sort(ascending);
    const reserved = new Set([35, 51]);
    reserved.delete(35);
    const blocked = new Set([7, 42, ...reserved]); // journal, prior renewal, current holds
    const next = new Date(Date.UTC(2001, 5, 30 + 14));
    return {
      renew: books.filter(n => !blocked.has(n)),
      returnByOriginal: books.filter(n => blocked.has(n)),
      due: next.toISOString().slice(5, 10),
    };
  },

  'reading-3'() {
    const closedOnEventDay = true;
    const notice = 23, request = 24;
    const amended = closedOnEventDay && request >= notice && request <= notice + 1;
    const prices = { A: 520, B: 180, C: 230, D: 90 };
    prices.A = 460;
    const approved = ['A', 'B', 'C'];
    const refundable = ['B'];
    const items = approved.filter(k => !refundable.includes(k)).sort();
    const subtotal = items.reduce((sum, k) => sum + prices[k], 0);
    const refund = amended ? 4800 - Math.min(600, subtotal) : 4800 * 40 / 100;
    return { rule: amended ? '补充条款' : '原合同', items, subtotal, refund };
  },

  'reading-4'() {
    const all = [9, 3, 5, 7, 2, 8].sort(ascending);
    const both = ['board', 'web'];
    const licenses = new Map();
    // The latest individual grant replaces the earlier one even if it expires.
    for (const [n, from, through, uses] of [
      [5, 1, 31, ['board']], [7, 1, 17, both], [2, 18, 31, ['board']],
      [8, 1, 31, both], [5, 17, 20, ['web']],
    ]) {
      licenses.set(n, from <= 18 && 18 <= through ? uses : []);
    }
    licenses.set(8, []);
    const permitted = n => licenses.get(n) ?? both;
    return {
      board: all.filter(n => permitted(n).includes('board')),
      web: all.filter(n => permitted(n).includes('web')),
      hold: all.filter(n => !permitted(n).length),
    };
  },

  'writing-1'(question) {
    const [oldSubject, oldBody] = [...question.matchAll(/「([^」]+)」/gu)].map(match => match[1]);
    const contacts = { quote: 'Maya', ship: 'Lee' };
    const action = 'quote';
    const subject = oldSubject.replace('Order confirmation', 'Revised quote');
    const body = oldBody.replace('ship', action).replace('60', '48').replace('12 June', '9 June');
    return { to: contacts[action], subject, body };
  },

  'writing-2'() {
    const restored = [1], follow = [2];
    const updates = [
      ...restored.map(n => n + '号楼已恢复供水'),
      ...follow.map(n => n + '号楼预计' + clock(time(0, 17, 30)) + '恢复供水'),
    ];
    return { title: '东区停水预告'.replace('预告', '进展'), text: updates.join('；') + '。', follow };
  },

  'writing-3'(question) {
    const candidates = new Map([...question.matchAll(/(\d+)「([^」]+)」/gu)].map(m => [Number(m[1]), m[2]]));
    assert.equal(candidates.size, 6);
    const order = ['小程序', '截至', '上课时间', '地点'].map(term => {
      const matches = [...candidates].filter(([, sentence]) => sentence.includes(term));
      assert.equal(matches.length, 1);
      return matches[0][0];
    });
    const day = 13;
    const text = order.map(n => candidates.get(n)
      .replace('北馆一楼', '南馆二楼')
      .replace('5月10日', '5月' + day + '日')
      .replace('5月8日', '5月' + (day - 3) + '日')).join('');
    return { title: '摄影课' + '报名通知', order, text };
  },

  'writing-4'() {
    const attending = new Set(['Ana', 'Bo', 'Cal']);
    attending.delete('Cal');
    attending.add('Dee');
    const to = [...attending].filter(name => name !== 'Bo').sort();
    const utc = new Date('2001-04-26T06:30:00+08:00');
    const subject = ['Demo', pad(utc.getUTCDate()) + ' Apr', utc.toISOString().slice(11, 16) + ' UTC'].join(' | ');
    const body = 'Join in Room A.'.replace('in Room A', 'via the calendar link');
    return { to, subject, body };
  },

  'service-1'() {
    const posted = [89], order = 89;
    const elapsed = (time(2, 16) - time(0, 10)) / 60;
    const hoursLeft = Math.max(0, 72 - elapsed);
    const refund = Math.max(0, posted.reduce((sum, n) => sum + n, 0) - order);
    const queue = refund ? '退款组' : '支付组';
    const action = refund ? '申请退款' : hoursLeft ? '等待释放' : '提交核查';
    return { queue, action, refund, hoursLeft };
  },

  'service-2'() {
    const day = 7 - 5 + 1 + 1; // From Friday (5) to the following Monday (1), inclusive.
    const type = day <= 7 ? '换货' : '维修';
    const inStock = true, returned = false;
    const shipNow = inStock && returned;
    const status = !inStock ? '协商方案' : shipNow ? '发出新品' : '待寄回';
    return { day, type, payer: '商家', status, shipNow };
  },

  'service-3'() {
    // Day zero is Friday. Count chargeable minutes explicitly, skipping
    // the weekend, lunch and the wait for the requested evidence.
    const tickets = [['T3', time(3, 9, 10)], ['T9', time(0, 16, 20)]].sort((a, b) => a[1] - b[1]);
    const [[main, start], [merged]] = tickets;
    const now = time(3, 13, 50);
    let used = 0, spent = 0, due;
    for (let t = start; t < time(3, 17); t++) {
      const weekday = Math.floor(t / 1440);
      if (weekday === 1 || weekday === 2) continue;
      if (t >= time(0, 16, 50) && t < time(3, 11, 40)) continue;
      const hour = Math.floor(t / 60) % 24;
      if (hour < 9 || hour === 12 || hour >= 17) continue;
      if (t < now) used++;
      if (++spent === 120) due = clock(t + 1);
    }
    return { main, merged, used, due, urgent: 120 - used <= 30 };
  },

  'service-4'() {
    const prices = new Map([[31, 120], [12, 80], [24, 100]]);
    const gross = [...prices.values()].reduce((sum, n) => sum + n, 0);
    const paid = n => prices.get(n) * (gross - 60) / gross;
    const requested = new Set([31, 12]);
    requested.delete(12);
    requested.add(24);
    const credited = new Set([31]);
    const items = [31, 24].filter(n => requested.has(n) && !credited.has(n)).sort(ascending);
    const shipping = new Set([...credited, ...items]).size === prices.size ? 12 : 0;
    const refund = items.reduce((sum, n) => sum + paid(n), shipping);
    const total = [...credited].reduce((sum, n) => sum + paid(n), refund);
    return { items, shipping, refund, total, net: gross - 60 + 12 - total };
  },

  'logic-1'() {
    const values = ['no', 'yes', '', 'no', 'yes'];
    const legal = ['yes', 'no', ''];
    const options = { A: x => x !== '', B: x => x === 'yes', C: x => x !== 'no' };
    const valid = Object.keys(options).filter(k => legal.every(x => options[k](x) === (x === 'yes')));
    assert.equal(valid.length, 1);
    const patch = valid[0];
    const wrong = values.flatMap((x, i) => x && !options[patch](x) ? [i + 1] : []);
    return { before: values.filter(Boolean).length, patch, after: values.filter(options[patch]).length, wrong };
  },

  'logic-2'(question) {
    const args = question.match(/实际命令为 report ([^。]+)/u)[1].split(' ');
    let format = 'xlsx', limit = 80, write = true;
    while (args.length) {
      const arg = args.shift();
      if (arg === '--') break;
      if (arg === '--format') format = args.shift();
      else if (arg === '--limit') limit = Number(args.shift());
      else if (arg === '--preview') write = false;
      else assert.fail('Unexpected report option ' + arg);
    }
    return { format, limit, write, sheets: args };
  },

  'logic-3'(question) {
    const latest = new Map();
    for (const [, id, version, op, qty] of question.matchAll(/「(\d+) (\d+) (SET|DEL) (\d+)」/gu)) {
      if ((latest.get(id)?.version ?? -1) >= Number(version)) continue;
      latest.set(id, { id: Number(id), version: Number(version), op, qty: Number(qty) });
    }
    const listed = [...latest.values()].filter(r => r.op === 'SET');
    const low = listed.filter(r => r.qty < 5).sort((a, b) => a.qty - b.qty || a.id - b.id);
    const products = low.map(r => r.id);
    const qty = low.map(r => 8 - r.qty);
    const total = qty.reduce((sum, n) => sum + n, 0);
    const stock = listed.reduce((sum, r) => sum + r.qty, total);
    return { products, qty, total, stock };
  },

  'logic-4'() {
    const config = { 启动参数: '', 环境变量: 'P1', 配置文件: 'P2' };
    const boot = () => {
      const key = ['启动参数', '环境变量', '配置文件'].find(k => config[k]);
      return { source: key, target: config[key] };
    };
    const jobs = new Map([[17, boot()]]);
    config.配置文件 = 'P3';
    let running = boot();
    jobs.set(8, running);
    config.环境变量 = '';
    jobs.set(23, running);
    running = boot();
    jobs.set(6, running);
    const fixed = jobs.get(8).target === 'P3' ? '09:05' : '09:25';
    const resend = [...jobs].filter(([, job]) => job.target !== 'P3').map(([id]) => id).sort(ascending);
    return { source: jobs.get(8).source, target: jobs.get(23).target, fixed, resend };
  },
};

function validAnswer(value) {
  const scalar = x => typeof x === 'string' || Number.isSafeInteger(x);
  if (!Array.isArray(value)) return scalar(value) || typeof value === 'boolean';
  return value.length > 0 && value.every(x => scalar(x) && typeof x === typeof value[0]);
}

assert.ok(Array.isArray(tasks));
assert.equal(tasks.length, 16);
const domains = ['reading', 'writing', 'service', 'logic'];
for (const [index, task] of tasks.entries()) {
  const { id, domain, level, question, expected } = task;
  const position = index % 4 + 1;
  assert.deepEqual(Object.keys(task).sort(), ['domain', 'expected', 'id', 'level', 'question']);
  assert.equal(domain, domains[Math.floor(index / 4)]);
  assert.equal(id, domain + '-' + position);
  assert.equal(level, position <= 2 ? 'routine' : 'moderate', id);
  assert.ok(question.length >= 180 && question.length <= 500, id);
  assert.ok(!question.includes(id) && !question.includes(level), id);
  assert.ok(Object.keys(expected).length >= 2 && Object.keys(expected).length <= 6, id);
  assert.ok(JSON.stringify(expected).length <= 120, id);
  for (const [name, value] of Object.entries(expected)) {
    assert.match(question, new RegExp('\\b' + name + '\\b'), id + ' missing field ' + name);
    assert.ok(validAnswer(value), id + ' invalid value for ' + name);
  }
  const computed = checks[id](question);
  assert.deepEqual(expected, computed);
}
console.log('Knowledge audit passed for ' + tasks.length + ' tasks and all answer fields.');
