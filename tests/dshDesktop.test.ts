import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { apply, inject, name } from '../packages/adapters/src/dsh.js';
import { DSH_DESKTOP_PACKAGE } from '../packages/adapters/src/dshDoctor.js';

type VNode = { type: string; props: Record<string, unknown>; children: unknown[] };
type HookCleanup = (() => void) | undefined;
type BadgeProps = { sessionId?: string; turn?: { turn?: number } };
type DeliveryBadge = (props: BadgeProps) => VNode;

function textOf(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const tree = node as VNode;
  return tree.children.map(textOf).join('');
}

function loadBadge(fetchImpl: (url: string, options: Record<string, unknown>) => Promise<unknown>) {
  const source = readFileSync(new URL('../../packages/adapters/dsh-desktop/client.js', import.meta.url), 'utf8');
  const captured: { id?: string; factory?: (require: (id: string) => unknown) => unknown } = {};
  const window = { __ModuleLoader__: { load(entry: typeof captured) { Object.assign(captured, entry); } } };
  runInNewContext(source, { window, fetch: fetchImpl, AbortController }, { filename: 'client.js' });
  assert.equal(captured.id, DSH_DESKTOP_PACKAGE);
  assert.equal(typeof captured.factory, 'function');

  const state: unknown[] = [];
  const effectDeps: (unknown[] | undefined)[] = [];
  const cleanups: HookCleanup[] = [];
  let pending: (() => unknown)[] = [];
  let stateCursor = 0;
  let effectCursor = 0;
  const React = {
    createElement(type: string, props: Record<string, unknown> | null, ...children: unknown[]): VNode {
      return { type, props: props ?? {}, children: children.flat() };
    },
    useState<T>(initial: T): [T, (next: T | ((prior: T) => T)) => void] {
      const index = stateCursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index] as T, (next: T | ((prior: T) => T)) => {
        state[index] = typeof next === 'function' ? (next as (prior: T) => T)(state[index] as T) : next;
      }];
    },
    useEffect(effect: () => HookCleanup, deps?: unknown[]) {
      const index = effectCursor++;
      const prior = effectDeps[index];
      const changed = !prior || !deps || deps.some((value, i) => !Object.is(value, prior[i]));
      if (changed) {
        if (cleanups[index]) cleanups[index]!();
        cleanups[index] = undefined;
        pending.push(effect);
      }
      effectDeps[index] = deps;
    },
  };
  const plugin = captured.factory!(id => {
    assert.equal(id, 'react');
    return React;
  }) as {
    inject: string[];
    apply(ctx: { slots: { inject: (name: string, callback: () => unknown) => void; register: (options: object, component: DeliveryBadge) => void } }): void;
  };
  let slotName = '';
  let slotOptions: { name?: string; id?: string; order?: number; inject?: (sessionId: string) => unknown } = {};
  let Badge: DeliveryBadge | undefined;
  assert.deepEqual([...plugin.inject], ['slots']);
  plugin.apply({
    slots: {
      inject(target, callback) { slotName = target; callback(); },
      register(options, component) { slotOptions = options as typeof slotOptions; Badge = component; },
    },
  });
  assert.equal(slotName, 'conversation.chat.turnTail');
  assert.equal(slotOptions.name, 'conversation.chat.turnTail');
  assert.equal(slotOptions.order, 30);
  assert.equal(JSON.stringify(slotOptions.inject?.('session-a')), JSON.stringify({ sessionId: 'session-a' }));
  assert.equal(slotOptions.id, DSH_DESKTOP_PACKAGE + '/delivery-badge');
  assert(Badge);
  const render = (props: BadgeProps) => {
    stateCursor = 0;
    effectCursor = 0;
    pending = [];
    return Badge!(props);
  };
  const runEffects = async () => {
    const effects = pending;
    pending = [];
    effects.forEach((effect, i) => { cleanups[i] = effect() as HookCleanup; });
    await new Promise(resolve => setImmediate(resolve));
  };
  return { render, runEffects };
}

test('DSH desktop bundle manifest declares the official session-bound bundle and web badge client', async () => {
  const dir = new URL('../../packages/adapters/dsh-desktop/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8')) as {
    name: string; version: string; private: boolean; main: string; files: string[];
    exports: Record<string, string>;
    dsh: { bundle: { patch: string }; client: { platform: string; immediately: boolean; inject: string[] } };
  };
  assert.equal(pkg.name, DSH_DESKTOP_PACKAGE);
  assert.equal(pkg.name, 'dsh-cn-frontier-desktop');
  assert.equal(pkg.version, '0.4.0');
  assert.equal(pkg.private, true);
  assert.equal(pkg.main, './index.js');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'docs', 'README.md']) {
    assert(pkg.files.includes(file), 'missing packaged file: ' + file);
  }
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.dsh.client.immediately, true);
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-conversation']);
  const patch = readFileSync(new URL(pkg.dsh.bundle.patch, dir), 'utf8');
  assert.match(patch, /^- insert:/);
  assert.match(patch, /^\s+name: dsh-cn-frontier-desktop\s*$/m);
  assert.doesNotMatch(patch, /@local\//);
  const zh = JSON.parse(readFileSync(new URL('locale/zh.json', dir), 'utf8')) as { meta: { title: string; description: string; detail: string } };
  const en = JSON.parse(readFileSync(new URL('locale/en.json', dir), 'utf8')) as { meta: { title: string; description: string; detail: string } };
  assert.match(zh.meta.description, /7 个/);
  for (const field of ['title', 'description', 'detail']) {
    assert.equal(typeof zh.meta[field as keyof typeof zh.meta], 'string');
    assert.equal(typeof en.meta[field as keyof typeof en.meta], 'string');
  }
  assert.match(readFileSync(new URL('icon.svg', dir), 'utf8'), /^<svg /);
  assert.match(readFileSync(new URL('docs/DETAIL.md', dir), 'utf8'), /交付等级/);
  const plugin = await import(new URL(pkg.main, dir).href) as { apply: unknown; name: string; inject: string[] };
  assert.equal(plugin.apply, apply);
  assert.equal(plugin.name, name);
  assert.deepEqual(plugin.inject, inject);
  const rootPkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { files: string[] };
  assert(rootPkg.files.includes('packages/adapters/dsh-desktop'));
});

test('DSH desktop delivery badge displays all four honest levels and falls back to 裸答 on failure', async () => {
  const calls: { url: string; options: Record<string, unknown> }[] = [];
  let response: () => Promise<unknown> = async () => ({ ok: true, json: async () => ({ ok: true, stamp: {
    tier: 'hashed', label: '带证据哈希', reviewLabel: '单族自查', detail: '证据与测试文件已绑定。',
  } }) });
  const badge = loadBadge((url, options) => { calls.push({ url, options }); return response(); });

  const loading = badge.render({ sessionId: 'session/with space', turn: { turn: 2 } });
  assert.equal(loading.props['data-cn-frontier-delivery'], 'loading');
  assert.equal(textOf(loading), '交付等级读取中…');
  await badge.runEffects();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/cn-frontier/delivery?session=session%2Fwith%20space&turn=2');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal((calls[0].options.headers as Record<string, string>).accept, 'application/json');

  const hashed = badge.render({ sessionId: 'session/with space', turn: { turn: 2 } });
  assert.equal(hashed.props['data-cn-frontier-delivery'], 'hashed');
  assert.equal(textOf(hashed), '交付等级：带证据哈希 · 单族自查');
  assert.match(String(hashed.props.title), /fixture 本地测试不等于 live 盲审/);
  assert.match(String(hashed.props.title), /证据与测试文件已绑定/);

  response = async () => ({ ok: true, json: async () => ({ ok: true, stamp: {
    tier: 'cross_family', label: '跨族盲审', reviewLabel: '跨族盲审', detail: '另一家族复核通过。',
  } }) });
  badge.render({ sessionId: 's1', turn: { turn: 3 } });
  await badge.runEffects();
  const cross = badge.render({ sessionId: 's1', turn: { turn: 3 } });
  assert.equal(cross.props['data-cn-frontier-delivery'], 'cross_family');
  assert.equal(textOf(cross), '交付等级：跨族盲审');

  response = async () => ({ ok: true, json: async () => ({ ok: true, stamp: {
    tier: 'self', label: '单族自查', reviewLabel: '单族自查', detail: '同族复核。',
  } }) });
  badge.render({ sessionId: 's1', turn: { turn: 4 } });
  await badge.runEffects();
  const self = badge.render({ sessionId: 's1', turn: { turn: 4 } });
  assert.equal(self.props['data-cn-frontier-delivery'], 'self');
  assert.equal(textOf(self), '交付等级：单族自查');

  response = async () => ({ ok: true, json: async () => ({ ok: true, stamp: {
    tier: 'bare', label: '裸答', reviewLabel: '未复核', detail: '本轮没有证据。',
  } }) });
  badge.render({ sessionId: 's1', turn: { turn: 5 } });
  await badge.runEffects();
  const bare = badge.render({ sessionId: 's1', turn: { turn: 5 } });
  assert.equal(bare.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(bare), '交付等级：裸答 · 未复核');

  // A rejected request or malformed payload must never borrow a prior badge's level.
  const beforeFailure = calls.length;
  response = async () => { throw new Error('offline'); };
  badge.render({ sessionId: 's1', turn: { turn: 6 } });
  await badge.runEffects();
  const failed = badge.render({ sessionId: 's1', turn: { turn: 6 } });
  assert.equal(calls.length, beforeFailure + 1);
  assert.equal(failed.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(failed), '交付等级：裸答 · 未复核');
  assert.match(String(failed.props.title), /保守按裸答处理/);

  response = async () => ({ ok: true, json: async () => ({ ok: true, stamp: { tier: 'unknown-from-server', label: '伪造等级', reviewLabel: 'x' } }) });
  badge.render({ sessionId: 's1', turn: { turn: 7 } });
  await badge.runEffects();
  const malformed = badge.render({ sessionId: 's1', turn: { turn: 7 } });
  assert.equal(malformed.props['data-cn-frontier-delivery'], 'bare');

  const beforeMissing = calls.length;
  const noSession = badge.render({ turn: { turn: 8 } });
  await badge.runEffects();
  assert.equal(calls.length, beforeMissing);
  const noSessionAfter = badge.render({ turn: { turn: 8 } });
  assert.equal(noSessionAfter.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(noSessionAfter), '交付等级：裸答 · 未复核');
  assert.equal(noSession.props['data-cn-frontier-delivery'], 'bare');
});
