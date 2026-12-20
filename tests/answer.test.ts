import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  answerReceiptHash, readAnswerReceipts, reviewAnswer, stampForAnswerResult, verifyAnswerReceipt, type AnswerReceipt,
} from '../packages/core/src/answer.js';
import { setMode } from '../packages/core/src/mode.js';
import { invoke } from '../packages/adapters/src/tools.js';

type Reply = (body: string) => { status?: number; content: string };
type Captured = { path: string; body: { model?: string; messages?: { role: string; content: string }[] } };

async function provider(reply: Reply) {
  const calls: Captured[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      calls.push({ path: req.url ?? '', body: JSON.parse(body) });
      const out = reply(body);
      res.statusCode = out.status ?? 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ model: 'mock-reviewer', choices: [{ finish_reason: 'stop', message: { content: out.content } }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return { calls, baseUrl: `http://127.0.0.1:${address.port}/v1`, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

function workspace(models: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'cn-frontier-answer-'));
  mkdirSync(join(dir, '.cn-frontier'), { recursive: true });
  writeFileSync(join(dir, '.cn-frontier.json'), JSON.stringify({ dataLevel: 'public', models }));
  return dir;
}

function pair(baseUrl: string) {
  return [
    { id: 'deepseek-chat', family: 'deepseek', baseUrl, local: true },
    { id: 'glm-4.7', family: 'glm', baseUrl, local: true },
  ];
}

const pass = (confidence = 0.9) => JSON.stringify({ verdict: 'pass', blockingIssues: [], confidence });
const reject = () => JSON.stringify({ verdict: 'reject', blockingIssues: ['第 2 段结论与所给数据矛盾'], confidence: 0.8 });

test('answer review: a live cross-family pass seals a receipt bound to the answer hash', async () => {
  delete process.env.CN_FRONTIER_MODE;
  delete process.env.CN_FRONTIER_AUTHOR_ID;
  const mock = await provider(() => ({ content: pass() }));
  try {
    const cwd = workspace(pair(mock.baseUrl));
    const answer = '结论：应选方案 A，因为成本更低。';
    const result = await reviewAnswer({ cwd, answer, requirement: '比较方案 A/B 并给出结论' });
    assert.equal(result.status, 'PASSED');
    assert.equal(result.reviewMode, 'cross_family');
    assert.equal(result.reviewer?.family, 'glm');
    assert.equal(result.author?.family, 'deepseek');
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0]!.body.model, 'glm-4.7');
    const sent = mock.calls[0]!.body.messages!.map(m => m.content).join('\n');
    assert.match(sent, /应选方案 A/);
    assert.match(sent, /比较方案 A\/B/);
    assert.ok(result.receipt);
    assert.equal(verifyAnswerReceipt(result.receipt).ok, true);
    assert.equal(verifyAnswerReceipt(result.receipt, { answer }).ok, true);
    assert.equal(verifyAnswerReceipt(result.receipt, { answer: answer + '（改动）' }).reason, 'answer_changed');
    const stamp = stampForAnswerResult(cwd, result);
    assert.equal(stamp.tier, 'cross_family');
    assert.equal(stamp.label, '跨族盲审');
    assert.equal(stamp.reviewLabel, '跨族盲审');
    assert.equal(stamp.receiptHash, result.receipt.receiptHash);
    const ledger = readAnswerReceipts(cwd);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0]!.answerHash, result.receipt.answerHash);
  } finally { await mock.close(); }
});

test('answer review: a reject seals nothing and yields a bare stamp with the blocking issues', async () => {
  delete process.env.CN_FRONTIER_MODE;
  const mock = await provider(() => ({ content: reject() }));
  try {
    const cwd = workspace(pair(mock.baseUrl));
    const result = await reviewAnswer({ cwd, answer: '结论：方案 B 更好。', requirement: '比较方案' });
    assert.equal(result.status, 'REJECTED');
    assert.equal(result.receipt, null);
    assert.deepEqual(result.assessment?.blockingIssues, ['第 2 段结论与所给数据矛盾']);
    assert.equal(readAnswerReceipts(cwd).length, 0);
    const stamp = stampForAnswerResult(cwd, result);
    assert.equal(stamp.tier, 'bare');
    assert.equal(stamp.reviewLabel, '未复核');
    assert.equal(stamp.reason, 'answer_rejected');
  } finally { await mock.close(); }
});

test('answer review: a same-family-only configuration is blocked before any model call', async () => {
  delete process.env.CN_FRONTIER_MODE;
  const mock = await provider(() => ({ content: pass() }));
  try {
    const cwd = workspace([{ id: 'deepseek-chat', family: 'deepseek', baseUrl: mock.baseUrl, local: true }]);
    const result = await reviewAnswer({ cwd, answer: '任意回答' });
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.reason, 'no_cross_family_reviewer');
    assert.equal(result.receipt, null);
    assert.equal(mock.calls.length, 0);
    assert.equal(stampForAnswerResult(cwd, result).tier, 'bare');
  } finally { await mock.close(); }
});

test('answer review: bare mode skips without calling the reviewer', async () => {
  delete process.env.CN_FRONTIER_MODE;
  const mock = await provider(() => ({ content: pass() }));
  try {
    const cwd = workspace(pair(mock.baseUrl));
    setMode(cwd, 'bare');
    const result = await reviewAnswer({ cwd, answer: '任意回答' });
    assert.equal(result.status, 'SKIPPED');
    assert.equal(result.reason, 'bare_mode');
    assert.equal(mock.calls.length, 0);
    assert.equal(stampForAnswerResult(cwd, result).reason, 'bare_mode');
    setMode(cwd, 'guarded');
  } finally { await mock.close(); }
});

test('answer review: malformed reviewer output is retried and finally blocked, never counted as pass', async () => {
  delete process.env.CN_FRONTIER_MODE;
  const mock = await provider(() => ({ content: JSON.stringify({ verdict: 'pass', blockingIssues: [], confidence: 0.9, extra: true }) }));
  try {
    const cwd = workspace(pair(mock.baseUrl));
    const result = await reviewAnswer({ cwd, answer: '任意回答' });
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.reason, 'reviewer_invalid_output');
    assert.equal(result.receipt, null);
    assert.equal(mock.calls.length, 3);
    assert.equal(stampForAnswerResult(cwd, result).tier, 'bare');
  } finally { await mock.close(); }
});

test('answer review: tampering with a sealed receipt invalidates it', async () => {
  delete process.env.CN_FRONTIER_MODE;
  const mock = await provider(() => ({ content: pass() }));
  try {
    const cwd = workspace(pair(mock.baseUrl));
    const result = await reviewAnswer({ cwd, answer: '一个回答' });
    const receipt = result.receipt as AnswerReceipt;
    assert.equal(verifyAnswerReceipt({ ...receipt, answerChars: receipt.answerChars + 1 }).reason, 'receipt_hash_mismatch');
    const forged = { ...receipt, reviewer: { id: 'glm-4.7', family: 'deepseek' } };
    assert.equal(verifyAnswerReceipt({ ...forged, receiptHash: answerReceiptHash(forged) }).reason, 'same_family_reviewer');
    const lines = readFileSync(join(cwd, '.cn-frontier', 'answer-receipts.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
  } finally { await mock.close(); }
});

test('answer review: the DSH tool schema and invoke path enforce the contract', async () => {
  delete process.env.CN_FRONTIER_MODE;
  const mock = await provider(() => ({ content: pass() }));
  try {
    const cwd = workspace(pair(mock.baseUrl));
    await assert.rejects(() => invoke('frontier_review_answer', { answer: 'x', mode: 'live' }, cwd, 'dsh'), /Invalid tool arguments/);
    const result = await invoke('frontier_review_answer', { answer: '工具路径回答', requirement: '原始要求' }, cwd, 'dsh') as unknown as {
      status: string; reviewMode: string; receipt: AnswerReceipt | null;
    };
    assert.equal(result.status, 'PASSED');
    assert.equal(result.reviewMode, 'cross_family');
    assert.ok(result.receipt && verifyAnswerReceipt(result.receipt).ok);
    assert.equal(mock.calls.length, 1);
  } finally { await mock.close(); }
});
