// No external SVG resources. Keep the counts visible even without color.
const palette = [
  ['#f2f4f6', '#445468'], ['#e2f0ee', '#235d5b'], ['#c2e7dc', '#17534e'],
  ['#95dac7', '#0a443f'], ['#167563', '#ffffff'], ['#075347', '#ffffff']
];
const ink = '#163348';
const muted = '#536b79';
const safe = value => String(value).toWellFormed()
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, '\ufffd')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function percent(n, total) {
  const raw = 100 * (n / total);
  if (n > 0 && raw < 0.1) return '<0.1%';
  if (n < total && raw > 99.9) return '>99.9%';
  return Number(raw.toFixed(1)) + '%';
}

function yuan(value) {
  if (value === null) return '费用未知';
  if (value === 0) return '¥0';
  if (value < 0.0001) return '<¥0.0001';
  if (value >= 100000) return '¥' + value.toExponential(2);
  return '¥' + value.toFixed(value < 1 ? 4 : 2);
}

function check(row) {
  const count = n => Number.isSafeInteger(n) && n >= 0;
  if (!row || typeof row.label !== 'string' || !row.label.trim() ||
      !count(row.total) || !row.total || row.total % 4 !== 0 || !count(row.calls) ||
      !count(row.correct) || !Array.isArray(row.stages) || row.stages.length !== 4 ||
      ![...row.stages].every(n => count(n) && n <= row.total / 4) ||
      row.stages.reduce((a, b) => a + b, 0) !== row.correct ||
      !(row.cost === null || (Number.isFinite(row.cost) && row.cost >= 0))) {
    throw Error('Invalid stage counts, label or cost');
  }
}

// Approximate width in em, then bound unusual labels with SVG textLength.
function labelWidth(s) {
  return Array.from(s).reduce((w, c) => w + (/^[ -~]$/.test(c) ? 0.67 : 1), 0);
}

/**
 * Cost is the complete group cost in CNY, including failed attempts.
 * Each row represents a balanced four-stage set. The original row order is kept.
 */
export function limitsChart(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 8) {
    throw Error('Expected one to eight comparison groups');
  }
  for (const row of rows) check(row);
  const width = 1104, top = 155, stride = 80;
  const bottom = top + stride * rows.length;
  const height = bottom + 91;
  const sameSize = rows.every(row => row.total === rows[0].total);
  const rates = rows.map(r => r.cost === null || !r.correct ? null : r.cost / r.correct);
  const peak = Math.max(0, ...rates.map(v => v ?? 0));
  const title = '四级任务通过率与每答对一题的成本';
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif" lang="zh-CN">`,
    '<title>' + title + '</title>',
    '<desc>从左到右为四级任务、总通过率和每答对一题的人民币成本。每格列出通过率、通过题数和总题数。档位只表示本套试题的难度。</desc>'
  ];
  function rect(x, y, w, h, color, radius = 0) {
    svg.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${color}"/>`);
  }
  function text(x, y, str, size, weight = 400, color = ink, align = 'start', limit = 0) {
    const fit = limit && labelWidth(str) * size > limit ? ` textLength="${limit}" lengthAdjust="spacingAndGlyphs"` : '';
    svg.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${align}"${fit}>${safe(str)}</text>`);
  }
  rect(0, 0, width, height, '#ffffff', 15);
  rect(0, 0, width, 100, '#112f42', 15);
  rect(0, 70, width, 30, '#112f42');
  rect(35, 25, 5, 53, '#76dfbf', 2);
  text(56, 49, title, 28, 700, '#ffffff');
  text(56, 77, '色块越深，通过率越高。橙线越短，平均答对一题花费越少。', 15, 400, '#d2e5ed');
  text(1065, 45, 'cn-frontier', 22, 700, '#8de9cd', 'end');
  const size = sameSize ? '每组 ' + rows[0].total + ' 题 · 每级 ' + rows[0].total / 4 + ' 题' : '各组题数见格内分母';
  text(1065, 76, size, 15, 400, '#e3edf1', 'end', 300);
  rect(0, 100, width, top - 100, '#f0f5f8');
  text(37, 134, '模型与策略', 17, 700);
  for (let i = 0; i < 4; i++) text(405 + i * 108, 134, '第 ' + (i + 1) + ' 级', 16, 700, ink, 'middle');
  text(850, 134, '总通过率', 16, 700, ink, 'middle');
  text(1065, 134, '每答对一题', 16, 700, ink, 'end');

  function score(x, y, n, total, aggregate) {
    const [fill, fg] = palette[n === total ? 5 : Math.floor(5 * n / total)];
    if (!aggregate) rect(x - 49, y + 9, 98, 62, fill, 9);
    text(x, y + 36, percent(n, total), aggregate ? 22 : 19, 700, aggregate ? ink : fg, 'middle', 91);
    text(x, y + 57, n + ' / ' + total, 14, 400, aggregate ? muted : fg, 'middle', 87);
  }

  rows.forEach((row, i) => {
    const y = top + stride * i, rate = rates[i];
    if (i % 2) rect(0, y, width, stride, '#f9fbfc');
    rect(32, y, 1040, 1, '#dce6eb');
    text(37, y + 35, row.label, 17, 700, ink, 'start', 303);
    text(37, y + 58, row.calls + ' 次调用', 14, 400, muted);
    row.stages.forEach((n, j) => score(405 + j * 108, y, n, row.total / 4, false));
    score(850, y, row.correct, row.total, true);
    rect(915, y + 19, 1, 42, '#dce6eb');
    if (rate === null) {
      text(1065, y + 46, row.correct === 0 ? '无通过题' : yuan(null), 16, 400, muted, 'end');
    } else {
      text(1065, y + 36, yuan(rate), 19, 700, '#9c440e', 'end', 129);
      rect(937, y + 49, 128, 7, '#f4e9df', 3);
      if (rate > 0) rect(937, y + 49, Math.max(1, Math.round(128 * (rate / peak))), 7, '#d9772d', 3);
    }
  });
  rect(32, bottom, 1040, 1, '#cbdce3');
  text(37, bottom + 33, '每格下方为通过题数 / 该级题数。成本按整组费用除以通过题数计算，包含失败尝试。费用未知时不按零元处理。', 15, 400, muted);
  text(37, bottom + 62, '四个档位仅代表本次题目分层，不能据此推断通用模型能力或实际业务的成功率。', 16, 700);
  svg.push('</svg>');
  return svg.join('\n') + '\n';
}
