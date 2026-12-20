import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { compile, profileFor, validateConfig, type Config, type Goal, type Model } from '../../core/src/profiles.js';

type Options = { modelsPath?: string; apply?: boolean; task: string; risk: string; goal?: Goal };
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n';
const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function checkDirectories(path: string) {
  // lstat every existing ancestor so a junction cannot redirect the write.
  for (let dir = path; ; dir = dirname(dir)) {
    const item = exists(dir);
    if (item && (!item.isDirectory() || item.isSymbolicLink())) throw Error('Unsafe WorkBuddy directory');
    if (dir === dirname(dir)) return;
  }
}

function connector(project: boolean) {
  const server = {
    type: 'stdio', command: process.execPath, args: [fileURLToPath(new URL('./cli.js', import.meta.url)), 'mcp'],
    // The 5.13.2 bundled engine treats workspaceFolder as a literal path.
    // Pin both scopes to the same directory as the server's trust check.
    cwd: process.cwd(),
    env: { CN_FRONTIER_REVIEW_MODE: 'fixture', CN_FRONTIER_TRUSTED_ROOT: process.cwd() },
  };
  return { mcpServers: { [project ? 'cn-frontier-project' : 'cn-frontier-user']: server } };
}

function row(model: Model) {
  const profile = profileFor(model);
  const base = model.baseUrl.replace(/\/+$/, '');
  return {
    id: model.id, name: model.id, vendor: model.family,
    url: base.endsWith('/chat/completions') ? base : base + '/chat/completions',
    supportsToolCall: profile.supportsToolCalling,
    supportsImages: profile.supportsImageInput,
    supportsReasoning: profile.supportsReasoning,
  };
}

type Row = ReturnType<typeof row>;
type Edit = { position: number; text: string };
function checkedFile(path: string) {
  checkDirectories(dirname(path));
  const file = exists(path);
  if (basename(path) !== 'models.json' || !file?.isFile() || file.nlink !== 1 || file.size > 4_000_000) {
    throw Error('Expected an existing non-linked models.json under 4 MB');
  }
  return readFileSync(path);
}

// Parse strict JSON, then insert only inside the relevant object/array.
// Re-serializing the host document could change unrelated large numbers,
// escape sequences, whitespace, and even duplicate properties.
function plan(source: string, desired: Row[]) {
  const raw: unknown = JSON.parse(source.replace(/^\uFEFF/, ''));
  if (!raw || typeof raw !== 'object' || !('models' in raw) || !Array.isArray(raw.models)) throw Error();
  for (const key of ['version','schemaVersion']) {
    if (Object.hasOwn(raw, key) && Reflect.get(raw, key) !== '1.0.0') throw Error();
  }
  const doc = ts.parseJsonText('models.json', source);
  const statement = doc.statements[0];
  if (!ts.isExpressionStatement(statement) || !ts.isObjectLiteralExpression(statement.expression)) throw Error();
  function properties(object: ts.ObjectLiteralExpression) {
    const map = new Map<string,ts.Expression>();
    for (const p of object.properties) {
      if (!ts.isPropertyAssignment(p) || !ts.isStringLiteral(p.name) || map.has(p.name.text)) throw Error();
      map.set(p.name.text, p.initializer);
    }
    return map;
  }
  const models = properties(statement.expression).get('models');
  if (!models || !ts.isArrayLiteralExpression(models) || models.elements.length !== raw.models.length) throw Error();
  const index = new Map<string,ts.ObjectLiteralExpression>();
  for (const entry of models.elements) {
    if (!ts.isObjectLiteralExpression(entry)) throw Error();
    const id = properties(entry).get('id');
    if (!id || !ts.isStringLiteral(id) || !id.text || index.has(id.text.toLowerCase())) throw Error();
    index.set(id.text.toLowerCase(), entry);
  }
  const edits: Edit[] = [];
  const additions: Row[] = [];
  const diff: string[] = [];
  let conflicts = 0;
  for (const item of desired) {
    const old = index.get(item.id.toLowerCase());
    if (!old) {
      additions.push(item);
      diff.push('+ /models/- ' + JSON.stringify(item));
      continue;
    }
    const fields = properties(old);
    const url = fields.get('url');
    // Never add an endpoint to an existing credential-bearing entry, or
    // assign the capabilities of a different deployment to the same ID.
    if (!url || !ts.isStringLiteral(url) || url.text !== item.url) { conflicts++; continue; }
    const keys = Object.entries(item).filter(([key]) => !fields.has(key));
    if (!keys.length) continue;
    const change = JSON.stringify(Object.fromEntries(keys)).slice(1,-1);
    edits.push({ position: old.end - 1, text: ',' + change });
    diff.push('+ /models[id=' + item.id + '] {' + change + '}');
  }
  if (additions.length) {
    const prefix = models.elements.length ? ',' : '';
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    edits.push({ position: models.end - 1, text: prefix + newline +
      additions.map(item => '    ' + JSON.stringify(item)).join(',' + newline) + newline + '  ' });
  }
  let after = source;
  for (const { position, text } of edits.sort((a,b) => b.position - a.position)) {
    after = after.slice(0,position) + text + after.slice(position);
  }
  JSON.parse(after.replace(/^\uFEFF/, ''));
  return { after, diff, conflicts };
}

function exclusive(path: string, data: string | Buffer) {
  const fd = openSync(path, 'wx', 0o600);
  try { writeFileSync(fd, data); fsyncSync(fd); }
  finally { closeSync(fd); }
}

function persist(path: string, before: Buffer, after: string) {
  const backup = path + '.cn-frontier-' + randomUUID() + '.bak';
  const staging = path + '.' + randomUUID() + '.tmp';
  if (!checkedFile(path).equals(before)) throw Error('WorkBuddy file changed. Preview again.');
  exclusive(backup, before);
  let pending = false;
  try {
    if (!readFileSync(backup).equals(before)) throw Error('Backup verification failed');
    exclusive(staging, after);
    pending = true;
    if (!checkedFile(path).equals(before)) throw Error('WorkBuddy file changed. Preview again.');
    renameSync(staging, path);
    pending = false;
    if (!checkedFile(path).equals(Buffer.from(after))) throw Error('Check the saved WorkBuddy backup');
    return backup;
  } finally {
    if (pending) unlinkSync(staging);
  }
}

export function workbuddy(input: Config, dir: string, options: Options) {
  const config = validateConfig(input);
  if (config.dataLevel === 'confidential') config.models = config.models.filter(m => m.local);
  if (!config.models.length) throw Error('Confidential data requires a local model');
  const desired = config.models.map(row);
  if (new Set(desired.map(m => m.id.toLowerCase())).size !== desired.length) {
    throw Error('WorkBuddy model IDs must be unique across deployments');
  }
  const path = options.modelsPath ? resolve(options.modelsPath) : undefined;
  if (options.apply && !path) throw Error('--apply needs an explicit --models-path');
  const before = path ? checkedFile(path) : undefined;
  const source = before?.toString('utf8') ?? '{"models":[]}';
  let changes: ReturnType<typeof plan>;
  try {
    if (before && !before.equals(Buffer.from(source))) throw Error();
    changes = plan(source, desired);
  } catch {
    // JSON parser errors include snippets of the target, which can contain keys.
    throw Error('Unsupported models.json structure, encoding, duplicate ID, or version. No host file modified.');
  }
  const { prompt, routing, tuning } = compile(config, 'workbuddy', options.task, options.risk, options.goal);
  const files = {
    'connector.user.json': json(connector(false)),
    'connector.project.json': json(connector(true)),
    'RULES.md': ['# cn-frontier · WorkBuddy', '', prompt, '',
      ...(tuning?[tuning.note,'仅为直连参数建议，未在 WorkBuddy 启用。','']:[]),
      '涉及代码变更时，调用 frontier_route_task 核对分工，取得授权后再用 frontier_review_gate 核验变更。',
      '使用 ' + routing.reviewMode + ' 策略。fixture 结果仅供演练。', ''].join('\n'),
    'models.json.patch': json({
      models: desired,
      // These are metadata placeholders for the human reviewer, never merged.
      metadata: config.models.map(m => ({
        id: m.id, profileVerified: profileFor(m).verified, version: m.version ?? null,
        maxInputTokens: null, maxOutputTokens: null, credential: m.local ? 'local' : 'configure in WorkBuddy',
      })),
    }),
  };
  const root = resolve(dir);
  checkDirectories(root);
  mkdirSync(root, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const target = join(root, name);
    const old = exists(target);
    if (old) {
      if (!old.isFile() || old.nlink !== 1 || old.size !== Buffer.byteLength(text) || !readFileSync(target).equals(Buffer.from(text))) {
        throw Error('Keep existing drafts. Export to an empty directory.');
      }
    } else exclusive(target, text);
  }
  const changed = source !== changes.after;
  const backup = options.apply && changed && path && before ? persist(path, before, changes.after) : undefined;
  return {
    directory: root, files: Object.keys(files), diff: changes.diff, conflicts: changes.conflicts,
    dryRun: !options.apply, applied: Boolean(backup), backup, comparedExisting: Boolean(path),
  };
}
