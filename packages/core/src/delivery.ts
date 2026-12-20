import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { sha, clean, minimumEnv } from './security.js';
import { append } from './state.js';
import { currentMode } from './mode.js';

/**
 * Delivery evidence: receipts bind a passing local/fixture check (or a live
 * cross-family review) to one concrete Git working tree. A receipt is local
 * integrity data, not a cryptographic signature and not proof that a remote
 * model actually ran. Fixture receipts are always labelled as self-checks.
 */
export type ReviewStrength = 'self' | 'cross_family';
export type DeliveryTier = 'bare' | 'self' | 'cross_family' | 'hashed';

export type ReceiptEvidence = {
  revision: string;
  codeHash: string;
  hashes: Record<string, string>;
  actual: Record<string, string>;
  tests: number;
  failed: number;
  skipped: number;
  exitCode: number | null;
  commandHash: string;
  outputHash: string;
};

export type DeliveryReceipt = {
  version: 1;
  id: string;
  issuedAt: string;
  status: 'PASSED';
  mode: 'fixture' | 'live';
  reason: string;
  reviewMode: string;
  roles?: { author?: string; reviewer?: string; authorSource?: string };
  evidence: ReceiptEvidence;
  assessment?: { verdict?: string };
  receiptHash: string;
};

export type DeliveryStamp = {
  tier: DeliveryTier;
  label: '裸答' | '单族自查' | '跨族盲审' | '带证据哈希';
  review: 'none' | ReviewStrength;
  reviewLabel: '未复核' | '单族自查' | '跨族盲审';
  fullVerified: boolean;
  reason: string;
  detail: string;
  receiptId?: string;
  receiptHash?: string;
  codeHash?: string;
  tests?: number;
  issuedAt?: string;
};

type Dict = Record<string, unknown>;
type ReviewResultLike = {
  id?: unknown;
  mode?: unknown;
  status?: unknown;
  reason?: unknown;
  reviewMode?: unknown;
  roles?: unknown;
  evidence?: unknown;
  assessment?: unknown;
  receipt?: unknown;
};

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (isDict(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function stringMap(value: unknown): Record<string, string> | null {
  if (!isDict(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length || entries.some(([key, item]) => !key || typeof item !== 'string')) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

function evidenceOf(value: unknown): ReceiptEvidence | null {
  if (!isDict(value)) return null;
  const hashes = stringMap(value.hashes);
  const actual = stringMap(value.actual);
  const revision = value.revision;
  const codeHash = value.codeHash;
  const commandHash = value.commandHash;
  const outputHash = value.outputHash;
  if (!hashes || !actual || typeof revision !== 'string' || !/^[0-9a-f]{40}$/.test(revision)
    || typeof codeHash !== 'string' || typeof commandHash !== 'string' || typeof outputHash !== 'string') return null;
  if (![codeHash, commandHash, outputHash].every(item => /^[0-9a-f]{64}$/.test(item))) return null;
  if (!['tests', 'failed', 'skipped'].every(key => Number.isSafeInteger(value[key]) && (value[key] as number) >= 0)) return null;
  if (value.exitCode !== null && !Number.isSafeInteger(value.exitCode)) return null;
  return {
    revision, codeHash, hashes, actual, tests: value.tests as number, failed: value.failed as number,
    skipped: value.skipped as number, exitCode: value.exitCode as number | null, commandHash, outputHash,
  };
}

function payloadOf(receipt: Omit<DeliveryReceipt, 'receiptHash'>): Omit<DeliveryReceipt, 'receiptHash'> {
  const roles = isDict(receipt.roles) ? {
    ...(typeof receipt.roles.author === 'string' ? { author: receipt.roles.author } : {}),
    ...(typeof receipt.roles.reviewer === 'string' ? { reviewer: receipt.roles.reviewer } : {}),
    ...(typeof receipt.roles.authorSource === 'string' ? { authorSource: receipt.roles.authorSource } : {}),
  } : undefined;
  const assessment = isDict(receipt.assessment) && typeof receipt.assessment.verdict === 'string'
    ? { verdict: receipt.assessment.verdict } : undefined;
  return clean({
    version: 1 as const, id: receipt.id, issuedAt: receipt.issuedAt, status: 'PASSED' as const, mode: receipt.mode,
    reason: receipt.reason, reviewMode: receipt.reviewMode, ...(roles && Object.keys(roles).length ? { roles } : {}),
    evidence: receipt.evidence, ...(assessment ? { assessment } : {}),
  });
}

/** Hash the canonical receipt payload (the receiptHash field is excluded). */
export function receiptHash(receipt: Omit<DeliveryReceipt, 'receiptHash'> | DeliveryReceipt): string {
  const { receiptHash: _ignored, ...payload } = receipt as DeliveryReceipt;
  return sha(JSON.stringify(canonical(payload)));
}

/**
 * Turn a passing review into a sealed receipt and append it to the workspace
 * ledger. Returns undefined for anything that is not a PASSED review with a
 * complete evidence bundle. Never upgrades a fixture into a live review.
 */
export function sealReceipt(cwd: string, result: ReviewResultLike): DeliveryReceipt | undefined {
  try { if (currentMode(cwd) === 'bare') return undefined; } catch { return undefined; }
  if (result.status !== 'PASSED') return undefined;
  const evidence = evidenceOf(result.evidence);
  if (!evidence || evidence.tests <= 0 || evidence.exitCode !== 0 || evidence.failed !== 0 || evidence.skipped !== 0) return undefined;
  if (typeof result.id !== 'string' || typeof result.reason !== 'string' || typeof result.reviewMode !== 'string') return undefined;
  if (result.mode !== 'fixture' && result.mode !== 'live') return undefined;
  const mode: 'fixture' | 'live' = result.mode;
  const base = {
    version: 1 as const, id: result.id, issuedAt: new Date().toISOString(), status: 'PASSED' as const, mode,
    reason: result.reason, reviewMode: result.reviewMode,
    ...(isDict(result.roles) ? { roles: result.roles } : {}), evidence,
    ...(isDict(result.assessment) ? { assessment: result.assessment } : {}),
  };
  const payload = payloadOf(base);
  const receipt: DeliveryReceipt = { ...payload, receiptHash: receiptHash(payload) };
  append(join(cwd, '.cn-frontier', 'receipts.jsonl'), receipt);
  return receipt;
}

/** Read well-formed receipts, oldest first. Malformed rows are ignored. */
export function readReceipts(cwd: string): DeliveryReceipt[] {
  try {
    const file = join(cwd, '.cn-frontier', 'receipts.jsonl');
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 8_000_000) return [];
    const rows: DeliveryReceipt[] = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as unknown;
        if (isDict(row) && row.version === 1 && row.status === 'PASSED' && typeof row.id === 'string'
          && typeof row.issuedAt === 'string' && typeof row.receiptHash === 'string'
          && (row.mode === 'fixture' || row.mode === 'live') && typeof row.reason === 'string'
          && typeof row.reviewMode === 'string' && evidenceOf(row.evidence)) rows.push(row as unknown as DeliveryReceipt);
      } catch { /* one corrupt line must not erase other receipts */ }
    }
    return rows;
  } catch { return []; }
}

function gitEnv() {
  return { ...minimumEnv(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
}

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd, env: gitEnv(), timeout: 15_000, maxBuffer: 16_000_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function untrackedSource(cwd: string): boolean {
  const files = git(cwd, 'ls-files', '--others', '--exclude-standard', '-z').toString().split('\0');
  return files.some(file => file && !/^(?:\.cn-frontier(?:\/|\.json$)|local-profiles\/|\.env(?:\.example)?$)/.test(file)
    && (/\.(?:[cm]?[jt]sx?|py|go|rb|sh|ps1|cmd|bat|php|rs|java|kt|cs|lua|sql|c|cc|cpp|h|hpp|swift|vue|svelte|wasm|lock|toml)$/i.test(file)
      || /(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|go\.mod|requirements\.txt|Dockerfile|Makefile)$/.test(file)));
}

export type ReceiptVerification = {
  ok: boolean; reason: string; fullVerified: boolean; crossFamily: boolean; reviewStrength: ReviewStrength;
};

/**
 * Re-check a receipt against the current working tree. `full` also re-hashes
 * every locked test file. A fixture receipt is never promoted to cross_family.
 */
export function verifyReceipt(cwd: string, receipt: DeliveryReceipt, options: { full?: boolean } = {}): ReceiptVerification {
  const fail = (reason: string): ReceiptVerification => ({ ok: false, reason, fullVerified: false, crossFamily: false, reviewStrength: 'self' });
  try {
    if (!isDict(receipt) || receipt.version !== 1 || receipt.status !== 'PASSED') return fail('invalid_receipt');
    const evidence = evidenceOf(receipt.evidence);
    if (!evidence) return fail('invalid_evidence');
    if (typeof receipt.receiptHash !== 'string' || receipt.receiptHash !== receiptHash(receipt)) return fail('receipt_hash_mismatch');
    if (typeof receipt.id !== 'string' || typeof receipt.issuedAt !== 'string' || Number.isNaN(Date.parse(receipt.issuedAt))) return fail('invalid_receipt');
    if (receipt.mode !== 'fixture' && receipt.mode !== 'live') return fail('invalid_mode');
    if (evidence.tests <= 0 || evidence.failed !== 0 || evidence.skipped !== 0 || evidence.exitCode !== 0) return fail('evidence_not_passing');
    const testFiles = Object.keys(evidence.hashes).sort();
    const actualFiles = Object.keys(evidence.actual).sort();
    if (!testFiles.length || testFiles.join('\0') !== actualFiles.join('\0')) return fail('test_set_mismatch');
    if (Object.values(evidence.hashes).some(item => !/^[0-9a-f]{64}$/.test(item))) return fail('invalid_evidence');
    const root = realpathSync(cwd);
    if (git(root, 'rev-parse', '--show-prefix').toString().trim()) return fail('not_git_root');
    if (git(root, 'rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}').toString().trim() !== evidence.revision) return fail('revision_changed');
    if (untrackedSource(root)) return fail('untracked_source');
    const patch = git(root, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', evidence.revision, '--');
    if (sha(patch) !== evidence.codeHash) return fail('code_changed');
    const crossFamily = receipt.mode === 'live' && receipt.reviewMode === 'cross_family'
      && isDict(receipt.assessment) && receipt.assessment.verdict === 'pass';
    if (!options.full) return { ok: true, reason: '', fullVerified: false, crossFamily, reviewStrength: crossFamily ? 'cross_family' : 'self' };
    for (const file of testFiles) {
      const target = resolve(root, file);
      let real: string;
      try { real = realpathSync(target); } catch { return fail('test_hash_mismatch'); }
      if (relative(root, real).split(sep).join('/') !== file || !lstatSync(target).isFile()) return fail('test_hash_mismatch');
      if (sha(readFileSync(real)) !== evidence.hashes[file] || evidence.actual[file] !== evidence.hashes[file]) return fail('test_hash_mismatch');
    }
    return { ok: true, reason: '', fullVerified: true, crossFamily, reviewStrength: crossFamily ? 'cross_family' : 'self' };
  } catch { return fail('workspace_unreadable'); }
}

const BARE_DETAILS: Record<string, string> = {
  no_evidence_generated: '本轮没有生成交付证据回执。',
  no_receipt: '工作区还没有交付回执。',
  no_workspace: '当前会话没有可用的本地工作区。',
  not_git_workspace: '工作区不是可读取的 Git 仓库，无法绑定证据。',
  no_related_tests: '本次改动没有可运行的受跟踪测试。',
  tests_failed: '自动证据检查未通过（tests_failed）。',
  receipt_hash_mismatch: '回执完整性校验失败，已拒绝使用。',
  invalid_receipt: '回执格式无效，已拒绝使用。',
  invalid_evidence: '回执证据不完整，已拒绝使用。',
  evidence_not_passing: '回执记录的不是通过状态。',
  code_changed: '回执已过期：当前代码与回执绑定时的代码不一致。',
  revision_changed: '回执已过期：仓库提交已变化。',
  test_hash_mismatch: '回执已过期：测试文件与回执记录的不一致。',
  untracked_source: '工作区出现未跟踪的源文件，回执已过期。',
  workspace_unreadable: '无法复验回执与当前工作区。',
  invalid_mode: '回执模式无效。',
  test_set_mismatch: '回执测试集合不一致。',
  bare_mode: '已开启只裸答模式：不运行复核、不跑测试、不生成或引用证据回执。',
  mode_unreadable: '模式状态无法读取，已按裸答处理。',
  answer_rejected: '异族复核未通过：复核人列出了阻断问题，不能按已复核交付。',
  answer_not_reviewed: '本回答没有异族复核回执；复核模式下须调用 frontier_review_answer 并获通过。',
  answer_receipt_invalid: '回答复核回执无效，已拒绝使用。',
  answer_review_blocked: '未能完成异族复核（原因见 reason），按裸答处理。',
  no_cross_family_reviewer: '配置里没有与作答模型不同家族的可用复核模型，无法声称跨族复核。',
  no_usable_models: '没有可用的复核模型（缺少密钥或部署信息）。',
  empty_answer: '待复核的回答为空。',
  ledger_unwritable: '回答复核回执无法写入工作区或用户状态目录。',
  reviewer_unavailable: '复核模型鉴权失败或不可用。',
  reviewer_unreachable: '复核模型网络超时或不可达。',
  reviewer_invalid_output: '复核模型没有返回符合契约的 JSON 裁决。',
  reviewer_context_overflow: '待复核内容超出复核模型上下文。',
};

export function bareStamp(reason: string): DeliveryStamp {
  const detail = BARE_DETAILS[reason] ?? `没有有效回执（${reason}）。`;
  return { tier: 'bare', label: '裸答', review: 'none', reviewLabel: '未复核', fullVerified: false, reason, detail };
}

/** Convert a freshly returned review result into the stamp shown to the user. */
export function stampForReviewResult(cwd: string, result: ReviewResultLike): DeliveryStamp {
  try { if (currentMode(cwd) === 'bare') return bareStamp('bare_mode'); } catch { return bareStamp('mode_unreadable'); }
  if (result.status === 'PASSED' && isDict(result.receipt)) {
    const receipt = result.receipt as unknown as DeliveryReceipt;
    const verification = verifyReceipt(cwd, receipt, { full: true });
    if (verification.ok) return stampFromVerified(receipt, verification);
  }
  const reason = typeof result.reason === 'string' && result.reason ? result.reason : 'no_evidence_generated';
  return bareStamp(reason);
}

function stampFromVerified(receipt: DeliveryReceipt, verification: ReceiptVerification): DeliveryStamp {
  const cross = verification.crossFamily;
  const review: ReviewStrength = cross ? 'cross_family' : 'self';
  const reviewLabel: '单族自查' | '跨族盲审' = cross ? '跨族盲审' : '单族自查';
  const common = {
    review, reviewLabel, fullVerified: verification.fullVerified,
    receiptId: receipt.id, receiptHash: receipt.receiptHash, codeHash: receipt.evidence.codeHash,
    tests: receipt.evidence.tests, issuedAt: receipt.issuedAt,
  };
  if (verification.fullVerified) {
    return {
      tier: 'hashed', label: '带证据哈希', ...common, reason: '',
      detail: cross
        ? '证据哈希已绑定当前工作区；独立跨族盲审通过。'
        : '证据哈希已绑定当前工作区；复核等级：单族自查（本地/同族检查，不是跨族盲审）。',
    };
  }
  return {
    tier: cross ? 'cross_family' : 'self', label: cross ? '跨族盲审' : '单族自查', ...common,
    fullVerified: false, reason: '',
    detail: cross ? '跨族盲审回执存在；仅代码指纹已核验，全量证据哈希尚未复验。' : '仅单族自查；全量证据哈希尚未复验。',
  };
}

/** Current delivery stamp from the newest valid receipt. Defaults to full verification. */
export function deliveryStatus(cwd: string, options: { full?: boolean } = {}): DeliveryStamp {
  let mode: string;
  try { mode = currentMode(cwd); } catch { return bareStamp('mode_unreadable'); }
  if (mode === 'bare') return bareStamp('bare_mode');
  const receipts = readReceipts(cwd);
  if (!receipts.length) return bareStamp('no_receipt');
  let lastReason = 'no_receipt';
  for (let index = receipts.length - 1; index >= 0; index--) {
    const receipt = receipts[index]!;
    const verification = verifyReceipt(cwd, receipt, { full: options.full ?? true });
    if (verification.ok) return stampFromVerified(receipt, verification);
    lastReason = verification.reason;
  }
  return bareStamp(lastReason);
}

/**
 * Convenience view for hosts/CLIs: a quick stamp verifies the receipt hash and
 * code fingerprint, while the default full stamp also re-hashes test files.
 */
export function stampForReceipt(cwd: string, receipt: DeliveryReceipt, options: { full?: boolean } = {}): DeliveryStamp {
  const verification = verifyReceipt(cwd, receipt, options);
  return verification.ok ? stampFromVerified(receipt, verification) : bareStamp(verification.reason);
}

/**
 * Cheap fingerprint of the Git working tree, including untracked file stats.
 * Returns null outside a readable Git working tree. `.cn-frontier` state is excluded.
 */
export function workspaceFingerprint(cwd: string): string | null {
  try {
    const root = realpathSync(cwd);
    if (git(root, 'rev-parse', '--show-prefix').toString().trim()) return null;
    const head = git(root, 'rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}').toString().trim();
    const diff = git(root, 'diff', 'HEAD', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--', '.', ':(exclude).cn-frontier', ':(exclude).cn-frontier/**');
    const untracked = git(root, 'ls-files', '--others', '--exclude-standard', '-z').toString().split('\0')
      .filter(file => file && !/^(?:\.cn-frontier(?:\/|\.json$)|local-profiles\/|\.env(?:\.example)?$)/.test(file)).sort();
    const stats = untracked.map(file => {
      try {
        const stat = lstatSync(join(root, file));
        return `${file}:${stat.size}:${stat.mtimeMs}`;
      } catch { return `${file}:missing`; }
    });
    return sha([head, sha(diff), ...stats].join('\0'));
  } catch { return null; }
}

function trackedNodeTests(cwd: string, revision: string): string[] {
  const testFile = /\.(?:test|spec)\.[cm]?js$/i;
  return git(cwd, 'ls-tree', '-r', '--name-only', '-z', revision).toString().split('\0')
    .filter(file => testFile.test(file));
}

export type AutoEvidenceResult = {
  ran: boolean;
  reason: string;
  stamp: DeliveryStamp;
  result?: unknown;
};

/**
 * Run the deterministic local evidence check (fixture review) once for a
 * changed workspace when tracked Node tests exist. The check never calls a
 * model, never claims live approval, and skips when a current receipt exists
 * unless `force` is set.
 */
export async function autoEvidenceCheck(
  cwd: string,
  options: { requirement?: string; risk?: 'low' | 'medium' | 'high'; force?: boolean } = {},
): Promise<AutoEvidenceResult> {
  let mode: string;
  try { mode = currentMode(cwd); } catch { return { ran: false, reason: 'mode_unreadable', stamp: bareStamp('mode_unreadable') }; }
  if (mode === 'bare') return { ran: false, reason: 'bare_mode', stamp: bareStamp('bare_mode') };
  let root: string;
  try { root = realpathSync(cwd); } catch { return { ran: false, reason: 'not_git_workspace', stamp: bareStamp('not_git_workspace') }; }
  try {
    if (git(root, 'rev-parse', '--show-prefix').toString().trim()) return { ran: false, reason: 'not_git_workspace', stamp: bareStamp('not_git_workspace') };
  } catch { return { ran: false, reason: 'not_git_workspace', stamp: bareStamp('not_git_workspace') }; }
  if (!options.force) {
    const current = deliveryStatus(root, { full: true });
    if (current.tier !== 'bare') return { ran: false, reason: 'receipt_current', stamp: current };
  }
  let revision: string;
  try { revision = git(root, 'rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}').toString().trim(); }
  catch { return { ran: false, reason: 'not_git_workspace', stamp: bareStamp('not_git_workspace') }; }
  if (!trackedNodeTests(root, revision).length) {
    return { ran: false, reason: 'no_related_tests', stamp: bareStamp('no_related_tests') };
  }
  const { review } = await import('./review.js');
  const result = await review({
    cwd: root, mode: 'fixture', policy: 'auto', risk: options.risk ?? 'medium',
    requirement: options.requirement ?? 'Automatic post-change evidence check. Deterministic local fixture tests only; not a live cross-family review.',
  });
  const stamp = stampForReviewResult(root, result as unknown as ReviewResultLike);
  try {
    if (currentMode(root) === 'bare') return { ran: true, reason: 'bare_mode', stamp: bareStamp('bare_mode'), result };
  } catch { return { ran: true, reason: 'mode_unreadable', stamp: bareStamp('mode_unreadable'), result }; }
  return { ran: true, reason: String((result as { reason?: unknown }).reason ?? ''), stamp, result };
}

export const DELIVERY_GUIDE = [
  '交付前核对证据回执，并只按实际核验等级标注：',
  '- 裸答：本轮没有有效回执，或代码/测试已改动但未重新核验；不得暗示已经复核。',
  '- 单族自查：同族或本地检查；不等同于跨族盲审。',
  '- 跨族盲审：另一个模型家族实际复核并通过。',
  '- 带证据哈希：有效回执已绑定当前代码与测试；须同时写明复核等级（例如“带证据哈希 · 单族自查”）。',
  '代码改动后若有关联测试，运行 frontier_evidence_check 或等价 CLI 命令 evidence-check；交付前运行 frontier_delivery_stamp 或 delivery-check。',
  'fixture 是离线本地验证，不能冒充 live 跨族盲审。缺少、过期或被篡改的回执一律按裸答处理。',
  '回答类交付（复核模式）：最终答复定稿前调用 frontier_review_answer，answer 填准备交付的完整答复正文，requirement 填原始要求要点；只有返回 status=PASSED、reviewMode=cross_family 且 receipt 非空并验签通过，才能标注「跨族盲审」。',
  'frontier_review_answer 只调用不同家族的 live 复核模型，永不使用 fixture：返回 SKIPPED/BLOCKED（无密钥、无可用异族模型、网络失败等）时如实标注「裸答 · 未复核」；REJECTED 时按 blockingIssues 修改后重新送审。回答界面徽标只由本轮工具结果生成，未送审即显示「裸答 · 未复核」。',
  '额度有限时可切换到只裸答模式：cn-frontier mode bare（不核验、不复核、不写回执），恢复用 cn-frontier mode guarded；会话内调用 frontier_mode 工具。',
].join('\n');
