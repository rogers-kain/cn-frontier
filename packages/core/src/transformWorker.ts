import { readFileSync } from 'node:fs';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { DefaultIntrinsics, newQuickJSWASMModuleFromVariant, Scope } from 'quickjs-emscripten-core';

// This constant is compiled only by QuickJS inside WebAssembly. The guest's own
// function constructor parses a body, with no access to the validator's closure.
// No model-supplied text is interpolated into JavaScript source on the host.
const harness = String.raw`(() => {
  'use strict';
  const compileBody = Function;
  const { freeze, getPrototypeOf, getOwnPropertyDescriptor, hasOwn, defineProperty } = Object;
  const { isFinite, isInteger, isSafeInteger } = Number;
  const { stringify, parse } = JSON;
  const { ownKeys } = Reflect;
  const { isArray } = Array;
  const plain = Object.prototype;
  const list = Array.prototype;
  const disable = (obj, key) => defineProperty(obj, key, {
    value: undefined, writable: false, configurable: false
  });
  disable(Math, 'random');
  disable(globalThis, 'eval');
  disable(globalThis, 'Function');
  disable(globalThis, 'Promise');
  for (const fn of [() => {}, function*(){}, async () => {}, async function*(){}]) {
    disable(getPrototypeOf(fn), 'constructor');
  }
  freeze(plain);
  freeze(list);
  freeze(Math);

  function lock(value) {
    if (value && typeof value === 'object') {
      for (const key of ownKeys(value)) lock(value[key]);
      freeze(value);
    }
  }

  // Validate before serialization: no user-defined getters, toJSON hooks,
  // sparse arrays, dropped values, cycles or non-JSON class instances.
  let left = 32768;
  function check(value, depth) {
    if (--left < 0 || depth > 20) throw 0;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number' && isFinite(value) && (!isInteger(value) || isSafeInteger(value))) return;
    if (typeof value !== 'object') throw 0;
    const keys = ownKeys(value);
    const proto = getPrototypeOf(value);
    const array = isArray(value);
    if (array ? (proto !== list || keys.length !== value.length + 1) : (proto !== plain && proto !== null)) throw 0;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k !== 'string' || k === 'constructor' || k === '__proto__' || k === 'prototype') throw 0;
      if (array && k === 'length') continue;
      if (array && k !== '' + i) throw 0;
      const desc = getOwnPropertyDescriptor(value, k);
      if (!desc.enumerable || !hasOwn(desc, 'value')) throw 0;
      check(desc.value, depth + 1);
    }
  }
  return input => {
    const { rows, body } = parse(input);
    lock(rows);
    const fn = compileBody('rows', '"use strict";\n' + body);
    const result = fn(rows);
    if (!result || typeof result !== 'object' || isArray(result)) throw 0;
    check(result, 0);
    const text = stringify(result);
    if (text.length > 65536) throw 0;
    return text;
  };
})()`;

async function run() {
  const input = readFileSync(0, 'utf8');
  if (Buffer.byteLength(input) > 256 * 1024) throw new Error();
  const engine = await newQuickJSWASMModuleFromVariant(variant.default ?? variant);
  const context = engine.newContext({
    // Promise intrinsics initialize async function prototypes. Keep them for
    // VM consistency, hide the global and never execute queued guest jobs.
    intrinsics: { ...DefaultIntrinsics, Date: false, Proxy: false, TypedArrays: false }
  });
  try {
    const deadline = performance.now() + 300;
    let interrupted = false;
    context.runtime.setMemoryLimit(16 * 1024 * 1024);
    context.runtime.setMaxStackSize(256 * 1024);
    context.runtime.setInterruptHandler(() => (interrupted ||= performance.now() > deadline));
    return Scope.withScope(scope => {
      // Avoid dumping guest exceptions. Even their message or stack may be
      // attacker-controlled. The only host-visible result is a JSON string.
      const loader = context.evalCode(harness, 'table.js', { type: 'global' });
      if (loader.error) {
        scope.manage(loader.error);
        throw new Error();
      }
      const runner = scope.manage(loader.value);
      const payload = scope.manage(context.newString(input));
      const answer = context.callFunction(runner, context.undefined, payload);
      if (answer.error) {
        scope.manage(answer.error);
        throw new Error();
      }
      const result = scope.manage(answer.value);
      if (interrupted || performance.now() > deadline || context.runtime.hasPendingJob() ||
          context.typeof(result) !== 'string') throw new Error();
      const json = context.getString(result);
      if (Buffer.byteLength(json) > 64 * 1024) throw new Error();
      return json;
    });
  } finally {
    context.dispose();
  }
}

try {
  process.stdout.write(await run());
} catch {
  process.exitCode = 1;
}
