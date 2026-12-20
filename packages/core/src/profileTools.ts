import { Ajv } from 'ajv';
import type { Profile } from './profileCatalog.js';

interface Contract {
  requirement: string;
  acceptance: string[];
  prohibitions: string[];
}
export function compactContext(contract: Contract, history: string[], maxChars: number, profile?: Profile): string {
  const fixed = JSON.stringify(contract);
  if (!Number.isSafeInteger(maxChars) || fixed.length > maxChars) {
    throw new Error('context_overflow: immutable contract exceeds budget');
  }
  if (profile && !profile.patches.compactContext) {
    const full = [fixed, ...history].join('\n');
    if (full.length > maxChars) throw new Error('context_overflow: history pruning disabled');
    return full;
  }
  const kept: string[] = [];
  let remaining = maxChars - fixed.length;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].length + 1 > remaining) break;
    kept.push(history[i]);
    remaining -= history[i].length + 1;
  }
  return [fixed, ...kept.reverse()].join('\n');
}

// Only remove leading model metadata. Tags in quoted JSON, HTML or source code are data.
export function stripThinking(text: string, profile?: Profile): string {
  if (profile && !profile.patches.stripThinking) return text;
  let body = text.trim();
  while (true) {
    const tag = /^<(think|analysis)>/i.exec(body);
    if (!tag || (profile && !profile.constraints.stripTags.includes(tag[1].toLowerCase()))) return body;
    const end = new RegExp(`</${tag[1]}>`, 'i').exec(body);
    if (!end) return '';
    body = body.slice(end.index + end[0].length).trimStart();
  }
}
const fail = (): never => { throw new Error('tool_error: invalid or ambiguous JSON'); };

// Track strings so escaped delimiters never become inferred structure. Reject duplicate
// object keys before JSON.parse collapses them and cap nesting before schema traversal.
function closeContainers(input: string, enabled: boolean) {
  const stack: { close: string; keys: Set<string> }[] = [];
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '{' || c === '[') {
      if (stack.length >= 64) fail();
      stack.push({ close: c === '{' ? '}' : ']', keys: new Set() });
    } else if (c === '}' || c === ']') {
      if (stack.pop()?.close !== c) fail();
    } else if (c === '"') {
      const start = i;
      for (i++; i < input.length && input[i] !== '"'; i++) if (input[i] === '\\') i++;
      if (i >= input.length) fail();
      let next = i + 1;
      while (next < input.length && /\s/.test(input[next])) next++;
      const container = stack.at(-1);
      if (container?.close === '}' && input[next] === ':') {
        const key: string = JSON.parse(input.slice(start, i + 1));
        if (container.keys.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) fail();
        container.keys.add(key);
      }
    }
  }
  if (!enabled && stack.length) fail();
  return input + stack.reverse().map(item => item.close).join('');
}
function record(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}
function coerce(value: unknown, schema: unknown): unknown {
  if (!record(schema)) return value;
  if (schema.type === 'object' && record(value) && record(schema.properties)) {
    for (const name of Object.keys(value)) {
      if (Object.hasOwn(schema.properties, name)) value[name] = coerce(value[name], schema.properties[name]);
    }
  }
  if (schema.type === 'array' && Array.isArray(value)) return value.map(v => coerce(v, schema.items));
  if (typeof value !== 'string') return value;
  if (schema.type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
  if (schema.type === 'number' || schema.type === 'integer') {
    const n = Number(value);
    if (Number.isFinite(n) && String(n) === value && (!Number.isInteger(n) || Number.isSafeInteger(n))) return n;
  }
  return value;
}

const ajv = new Ajv({ strict: true, ownProperties: true, addUsedSchema: false });
/** The optional schema is trusted application code; never accept schema definitions from a model. */
export function repairJson(text: string, schema?: object, profile?: Profile): unknown {
  if (text.length > 1_048_576) fail();
  const enabled = (key: 'stripFence' | 'closeContainers' | 'safeCoercion') =>
    !profile || (profile.patches[key] && profile.repair[key]);
  let content = stripThinking(text, profile);
  if (enabled('stripFence') && /^```(?:json)?\s/i.test(content)) {
    content = content.replace(/^```(?:json)?\s+/i, '').replace(/```$/, '').trim();
  }
  let value: unknown;
  try {
    value = JSON.parse(closeContainers(content, enabled('closeContainers')), (_key: string, v: unknown) => {
      if (typeof v === 'number' && (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))) fail();
      return v;
    });
  } catch { return fail(); }
  if (!schema) return value;
  const normalized = enabled('safeCoercion') ? coerce(value, schema) : value;
  if (!ajv.validate(schema, normalized)) throw new Error('schema_error: tool arguments rejected');
  return normalized;
}
