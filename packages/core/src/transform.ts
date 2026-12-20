import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { types } from 'node:util';

const worker = fileURLToPath(new URL('./transformWorker.js', import.meta.url));
const maxInput = 256 * 1024;
const maxOutput = 64 * 1024;
const forbidden = new Set(['constructor', '__proto__', 'prototype']);
const rejected = () => new Error('Table transform rejected');

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

// Do not let JSON.stringify silently drop invalid values, invoke custom accessors,
// coerce invalid numbers to null, or expand a deeply nested shared object graph.
function validate(value: unknown, bytes: number) {
  let remaining = bytes;
  let nodes = 32768;
  function visit(v: unknown, depth: number) {
    if (depth > 20 || --nodes < 0 || --remaining < 0) throw rejected();
    if (v === null || typeof v === 'boolean') return;
    if (typeof v === 'string') {
      remaining -= Buffer.byteLength(v);
      if (remaining < 0) throw rejected();
      return;
    }
    if (typeof v === 'number' && Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v))) return;
    if (types.isProxy(v) || (!Array.isArray(v) && !record(v))) throw rejected();
    const keys = Reflect.ownKeys(v);
    if (Array.isArray(v) && (Object.getPrototypeOf(v) !== Array.prototype || keys.length !== v.length + 1)) throw rejected();
    for (const [i, key] of keys.entries()) {
      if (typeof key !== 'string' || forbidden.has(key)) throw rejected();
      if (Array.isArray(v)) {
        if (key === 'length') continue;
        if (key !== String(i)) throw rejected();
      }
      remaining -= Buffer.byteLength(key);
      const descriptor = Object.getOwnPropertyDescriptor(v, key);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw rejected();
      visit(descriptor.value, depth + 1);
    }
  }
  visit(value, 0);
}

function execute(cwd: string, input: string): Promise<string> {
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['--max-old-space-size=64', worker], {
      cwd, windowsHide: true, shell: false, timeout: 5000, killSignal: 'SIGKILL',
      env, encoding: 'utf8', maxBuffer: maxOutput
    }, (error, stdout) => {
      if (error) reject(rejected());
      else resolve(stdout);
    });
    // Pipe source and rows as data. No model code or business data in argv or on disk.
    child.stdin?.on('error', () => { child.kill('SIGKILL'); });
    child.stdin?.end(input);
  });
}

/** Execute an untrusted, synchronous table function in a fresh, disconnected QuickJS VM. */
export async function transform(rows: ReadonlyArray<Record<string, unknown>>, body: string): Promise<Record<string, unknown>> {
  try {
    if (!Array.isArray(rows) || types.isProxy(rows) || rows.length > 4096 || typeof body !== 'string' ||
        body.length > 8192 || !body.trim() || body.includes('\0') || Buffer.byteLength(body) > 8192) throw rejected();
    validate(rows, maxInput);
    if (!rows.every(record)) throw rejected();
    const input = JSON.stringify({ rows, body });
    if (Buffer.byteLength(input) > maxInput) throw rejected();
    const cwd = mkdtempSync(join(tmpdir(), 'cn-frontier-table-'));
    try {
      const text = await execute(cwd, input);
      if (Buffer.byteLength(text) > maxOutput) throw rejected();
      const result: unknown = JSON.parse(text);
      if (!record(result)) throw rejected();
      validate(result, maxOutput);
      return result;
    } finally {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  } catch {
    throw rejected();
  }
}
