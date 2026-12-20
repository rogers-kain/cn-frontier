import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const digest = (value: unknown) => sha(JSON.stringify(value));

const patterns = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi,
  /\b(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA|AIza|npm_)[\w.-]{8,}/g,
  /\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{5,}/g,
  /\b(?:bearer|basic)\s+[a-z0-9._+\/=-]{6,}/gi,
  /(?:https?|ssh):\/\/[^/\s]+:[^@\s/]+@/gi,
  /(?:["']?\b[\w.-]{0,64}(?:api[_-]?key|access[_-]?key|secret|password|passwd|authorization|token)["']?[ \t]*[:=][ \t]*["'\x60]?)(?!\$\{|(?:bearer|basic)\b|\(|process\.env)[^\s"'\x60,;}{\]]{5,}/gi,
];

export function redact(value: string, extra: string[] = []): string {
  let out = value;
  for (const secret of extra) if (secret) out = out.replaceAll(secret, '[REDACTED]');
  // Git prefixes each line of a private key with a +/-/space. Match the entire block.
  for (const pattern of patterns) out = out.replace(pattern, '[REDACTED]');
  return out;
}

export function clean<T>(value: T, extra: string[] = []): T {
  if (typeof value === 'string') return redact(value, extra) as T;
  if (Array.isArray(value)) return value.map(item => clean(item, extra)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .map(([k, v]) => [redact(k, extra), clean(v, extra)])) as T;
  }
  return value;
}

export function scanProject(root: string): { paths: string[]; skipped: number } {
  const paths: string[] = [];
  let skipped = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ['.git','node_modules','dist','.cn-frontier','.env'].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        if (lstatSync(path).size > 1024 * 1024) { skipped++; continue; }
        const data = readFileSync(path);
        if (data.includes(0)) { skipped++; continue; }
        const text = data.toString();
        if (redact(text) !== text) paths.push(redact(relative(root, path)));
      }
    }
  };
  walk(root);
  return { paths, skipped };
}

export function minimumEnv() {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','PATHEXT','ComSpec','LANG']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}
