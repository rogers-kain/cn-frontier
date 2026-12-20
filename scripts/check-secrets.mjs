import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clean, minimumEnv, redact } from '../dist/packages/core/src/security.js';

// Scan the working tree, staged blobs and the publish allowlist independently.
// A cleaned working copy cannot conceal an older credential left in the index.
const issues = new Set();
const candidates = new Set();
const maxFile = 16 * 1024 * 1024;
let indexed = 0;
function git(args, input) {
  const result = spawnSync('git', args, {
    input, env: minimumEnv(), timeout: 30_000, maxBuffer: maxFile * 8, windowsHide: true
  });
  if (result.status !== 0 || result.error) throw new Error('Unable to inspect Git file list or index');
  return result.stdout;
}
function entries(args) {
  return git(args).toString('utf8').split('\0').filter(Boolean);
}
function secretPath(path) {
  return /(?:^|\/)(?:\.env(?:\..*)?|\.cn-frontier\.json|id_rsa|id_ed25519|[^/]+\.(?:key|pem|p12|pfx))$/i.test(path)
    && path !== '.env.example';
}
function inspect(file, data) {
  if (secretPath(file) || data.length > maxFile || redact(file) !== file) {
    issues.add(file);
    return;
  }
  const text = data.toString('utf8');
  if (redact(text) !== text || data.includes(0)) {
    issues.add(file);
    return;
  }
  // An example file may declare empty names only, including for short or novel credentials.
  if (file === '.env.example' && text.split(/\r?\n/).some(line =>
    line.trim() && !/^\s*(?:#.*|[A-Z_][A-Z0-9_]*=\s*)$/.test(line))) issues.add(file);
  if (file.endsWith('.json') || file.endsWith('.jsonl')) {
    try {
      const records = file.endsWith('.jsonl') ? text.split(/\r?\n/).filter(Boolean) : [text];
      for (const record of records) {
        const parsed = JSON.parse(record);
        const serialized = JSON.stringify(parsed);
        if (JSON.stringify(clean(parsed)) !== serialized || redact(serialized) !== serialized) issues.add(file);
      }
    } catch { issues.add(file); }
  }
}

function include(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) { issues.add(path); return; }
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) include(path + '/' + name);
  } else if (stat.isFile()) candidates.add(path);
  else issues.add(path);
}

function scanIndex() {
  const blobs = [];
  for (const record of entries(['ls-files', '--stage', '-z'])) {
    const match = /^(\d+) ([a-f0-9]+) (\d+)\t([\s\S]+)$/.exec(record);
    if (!match) throw new Error('Unrecognized Git index record');
    const [, mode, oid, stage, file] = match;
    if (!mode.startsWith('100') || stage !== '0' || secretPath(file)) issues.add(file);
    else blobs.push({ oid, file });
  }
  if (!blobs.length) return;
  const data = git(['cat-file', '--batch'], blobs.map(b => b.oid + '\n').join(''));
  let offset = 0;
  for (const { oid, file } of blobs) {
    const end = data.indexOf(10, offset);
    const [id, type, size] = data.toString('utf8', offset, end).split(' ');
    const length = Number(size);
    if (end < 0 || id !== oid || type !== 'blob' || !Number.isSafeInteger(length) ||
        length < 0 || end + length + 2 > data.length) throw new Error('Incomplete Git blob scan');
    inspect(file, data.subarray(end + 1, end + 1 + length));
    offset = end + length + 2;
    indexed++;
  }
}

try {
  if (git(['rev-parse', '--show-prefix']).toString().trim()) throw new Error('Run from repository root');
  scanIndex();
  for (const file of entries(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])) {
    candidates.add(file);
  }
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  for (const path of ['package.json', 'LICENSE', 'README.md', ...manifest.files]) {
    // This allowlist uses literal paths only. Fail closed if the package later adds globs or traversal.
    if (!/^[A-Za-z0-9_./-]+$/.test(path) || path.startsWith('/') ||
        path.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Unsafe package path');
    let parent = '.';
    for (const part of path.split('/').slice(0, -1)) {
      parent = join(parent, part);
      if (!lstatSync(parent).isDirectory()) throw new Error('Unsafe package directory');
    }
    include(path);
  }
  for (const file of candidates) {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) continue; // Locally deleted tracked file. Its index version was scanned above.
    if (secretPath(file) || !stat.isFile() || stat.size > maxFile) issues.add(file);
    else inspect(file, readFileSync(file));
  }
  if (issues.size) {
    for (const file of [...issues].sort()) console.error(JSON.stringify(redact(file)));
    process.exitCode = 1;
  }
  console.log(`Secret scan: ${candidates.size} paths, ${indexed} index blobs, ${issues.size} issues`);
} catch {
  console.error('Secret scan incomplete. Check build output, package allowlist and repository state.');
  process.exitCode = 1;
}
