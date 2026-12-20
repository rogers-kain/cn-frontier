import { isDeepStrictEqual, types } from 'node:util';
import { checkAdaptive } from './adaptive.js';
import { clean, digest, redact } from './security.js';
import { transform } from './transform.js';
import { checkTask, fits, type RecordValue, type TaskInput } from './work.js';

// Detach all inputs before the first await. JSON.stringify alone would run
// accessors/toJSON, drop properties and convert holes or nonfinite numbers.
// The byte counter bounds traversal, including repeated references. The
// contract validators enforce exact serialized sizes on the resulting tree.
function snapshot(value: unknown, remaining: number): unknown {
  const reject = (): never => { throw Error('Invalid JSON data'); };
  function copy(v: unknown, depth: number): unknown {
    if (depth > 8 || --remaining < 0) return reject();
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v === 0 ? 0 : v;
    if (typeof v === 'string') {
      remaining -= Buffer.byteLength(v);
      return remaining < 0 ? reject() : v;
    }
    if (typeof v !== 'object' || types.isProxy(v)) return reject();
    const proto = Object.getPrototypeOf(v);
    const array = Array.isArray(v);
    if (array ? proto !== Array.prototype : proto !== null && proto !== Object.prototype) return reject();
    const keys = Reflect.ownKeys(v);
    if (array && (keys.pop() !== 'length' || keys.length !== v.length)) return reject();
    if (keys.length > remaining) return reject();
    const entries = keys.map((key, index) => {
      if (typeof key !== 'string' || (array && key !== String(index))) return reject();
      if (!array) remaining -= Buffer.byteLength(key);
      const property = Object.getOwnPropertyDescriptor(v, key);
      if (!property?.enumerable || !Object.hasOwn(property, 'value')) return reject();
      return [key, copy(property.value, depth + 1)] as const;
    });
    if (array) return entries.map(([, item]) => item);
    return Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  }
  return copy(value, 0);
}

function sensitive(value: unknown) {
  const encoded = JSON.stringify(value);
  return redact(encoded) !== encoded || JSON.stringify(clean(value)) !== encoded;
}

function contract(input: unknown, program: unknown) {
  try {
    if (typeof program !== 'string' || Buffer.byteLength(program) > 8192 ||
        !program.trim() || program.includes('\0') || sensitive(program)) throw Error();
    const task = snapshot(input, 23000);
    checkAdaptive(task);
    if (!task.examples) throw Error();
    const { examples, ...base } = task;
    return { base, examples, program, sha256: digest({ program, task }) };
  } catch {
    throw Error('Invalid or sensitive reuse contract');
  }
}

/** Preview the digest of the exact source and public contract. This executes no guest code. */
export function prepareReuse(task: unknown, program: unknown): { sha256: string } {
  return { sha256: contract(task, program).sha256 };
}

function table(base: TaskInput, input: unknown): RecordValue[] {
  try {
    const rows = snapshot(input, 23500);
    if (!Array.isArray(rows)) throw Error();
    if (!rows.length) return [];
    const task: unknown = { ...base, rows };
    checkTask(task);
    return task.rows!;
  } catch {
    throw Error('Invalid or sensitive reuse rows');
  }
}

/** The caller supplies the previously approved digest. Fresh rows are never part of that digest. */
export async function reuse(task: unknown, program: unknown, rows: unknown, sha256: string) {
  const locked = contract(task, program);
  if (sha256 !== locked.sha256) throw Error('Reuse approval hash mismatch');
  const input = table(locked.base, rows);
  const run = async (data: RecordValue[], expected?: RecordValue) => {
    try {
      const answer = await transform(data, locked.program);
      if (!fits(locked.base, answer) || sensitive(answer) ||
          (expected && !isDeepStrictEqual(answer, expected))) throw Error();
      return answer;
    } catch {
      // Never forward guest errors, partial results or source in diagnostics.
      throw Error(expected ? 'Reuse public example rejected' : 'Reuse result rejected');
    }
  };
  for (const example of locked.examples) await run(example.rows, example.output);
  const answer = await run(input);
  return { mode: 'offline', calls: 0, reviewMode: null, sha256, publicCases: locked.examples.length, answer } as const;
}
