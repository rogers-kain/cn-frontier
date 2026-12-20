import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { apply, inject, name } from '../packages/adapters/src/dsh.js';
import { DSH_DESKTOP_PACKAGE } from '../packages/adapters/src/dshDoctor.js';

type VNode = { type: string; props: Record<string, unknown>; children: unknown[] };
type HookCleanup = (() => void) | undefined;
type BadgeProps = { sessionId?: string; turn?: { turn?: number } };
type ToggleProps = { sessionId?: string };
type Component = (props: Record<string, unknown>) => VNode | null;
type FetchCall = { url: string; options: Record<string, unknown> };
type FetchResult = { ok: boolean; status: number; json: () => Promise<unknown> };
type FetchImpl = (url: string, options: Record<string, unknown>) => Promise<FetchResult>;

function textOf(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const tree = node as VNode;
  return tree.children.map(textOf).join('');
}

function reply(payload: unknown, status = 200): FetchResult {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function loadClient(fetchImpl: FetchImpl) {
  const source = readFileSync(new URL('../../packages/adapters/dsh-desktop/client.js', import.meta.url), 'utf8');
  const captured: { id?: string; factory?: (require: (id: string) => unknown) => unknown } = {};
  class FakeCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) { this.type = type; this.detail = init?.detail; }
  }
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const events: unknown[] = [];
  const window = {
    __ModuleLoader__: { load(entry: typeof captured) { Object.assign(captured, entry); } },
    addEventListener(type: string, listener: (event: unknown) => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) { listeners.get(type)?.delete(listener); },
    dispatchEvent(event: unknown) {
      events.push(event);
      const type = (event as { type?: string }).type ?? '';
      for (const listener of listeners.get(type) ?? []) listener(event);
      return true;
    },
  };
  runInNewContext(source, { window, fetch: fetchImpl, AbortController, CustomEvent: FakeCustomEvent }, { filename: 'client.js' });
  assert.equal(captured.id, DSH_DESKTOP_PACKAGE);
  assert.equal(typeof captured.factory, 'function');

  type HookState = { values: unknown[]; deps: (unknown[] | undefined)[]; cleanups: HookCleanup[] };
  const hookStates = new Map<Component, HookState>();
  let rendering: Component | null = null;
  let stateCursor = 0;
  let effectCursor = 0;
  let pending: { component: Component; index: number; effect: () => HookCleanup }[] = [];
  const React = {
    createElement(type: string, props: Record<string, unknown> | null, ...children: unknown[]): VNode {
      return { type, props: props ?? {}, children: children.flat() };
    },
    useState<T>(initial: T): [T, (next: T | ((prior: T) => T)) => void] {
      const bucket = hookStates.get(rendering!)!;
      const index = stateCursor++;
      if (!(index in bucket.values)) bucket.values[index] = initial;
      return [bucket.values[index] as T, (next: T | ((prior: T) => T)) => {
        bucket.values[index] = typeof next === 'function' ? (next as (prior: T) => T)(bucket.values[index] as T) : next;
      }];
    },
    useEffect(effect: () => HookCleanup, deps?: unknown[]) {
      const bucket = hookStates.get(rendering!)!;
      const index = effectCursor++;
      const prior = bucket.deps[index];
      const changed = !prior || !deps || deps.some((value, i) => !Object.is(value, prior[i]));
      if (changed) {
        if (bucket.cleanups[index]) bucket.cleanups[index]!();
        bucket.cleanups[index] = undefined;
        pending.push({ component: rendering!, index, effect });
      }
      bucket.deps[index] = deps;
    },
  };
  const plugin = captured.factory!(id => {
    assert.equal(id, 'react');
    return React;
  }) as {
    inject: string[];
    apply(ctx: { slots: { inject: (name: string, callback: () => unknown) => void; register: (options: object, component: Component) => void } }): void;
  };
  type Registration = { options: { name?: string; id?: string; order?: number; inject?: (sessionId: string) => unknown }; component: Component };
  const registrations = new Map<string, Registration>();
  assert.deepEqual([...plugin.inject], ['slots']);
  plugin.apply({
    slots: {
      inject(target, callback) { callback(); },
      register(options, component) { registrations.set((options as { name: string }).name, { options: options as Registration['options'], component }); },
    },
  });
  const render = <P extends Record<string, unknown>>(component: Component, props: P): VNode => {
    rendering = component;
    let bucket = hookStates.get(component);
    if (!bucket) { bucket = { values: [], deps: [], cleanups: [] }; hookStates.set(component, bucket); }
    stateCursor = 0;
    effectCursor = 0;
    const node = component(props as Record<string, unknown>);
    assert(node, 'component rendered no node for this input');
    return node;
  };
  const runEffects = async () => {
    const effects = pending;
    pending = [];
    for (const entry of effects) {
      hookStates.get(entry.component)!.cleanups[entry.index] = entry.effect() as HookCleanup;
    }
    await new Promise(resolve => setImmediate(resolve));
  };
  const badge = registrations.get('conversation.chat.turnTail')!;
  const toggle = registrations.get('conversation.input.left')!;
  return {
    registrations,
    renderBadge: (props: BadgeProps) => render(badge.component, props),
    renderToggle: (props: ToggleProps) => render(toggle.component, props),
    runEffects,
    emitModeChanged: (detail: unknown) => window.dispatchEvent(new FakeCustomEvent('cn-frontier:mode-changed', { detail })),
    events: () => events as { type?: string; detail?: unknown }[],
  };
}

test('DSH desktop bundle manifest declares the official session-bound bundle, badge and mode control client', async () => {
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
  assert.match(zh.meta.description, /8 个/);
  assert.match(zh.meta.description, /一键/);
  for (const field of ['title', 'description', 'detail']) {
    assert.equal(typeof zh.meta[field as keyof typeof zh.meta], 'string');
    assert.equal(typeof en.meta[field as keyof typeof en.meta], 'string');
  }
  assert.match(readFileSync(new URL('icon.svg', dir), 'utf8'), /^<svg /);
  const detailDoc = readFileSync(new URL('docs/DETAIL.md', dir), 'utf8');
  assert.match(detailDoc, /交付等级/);
  assert.match(detailDoc, /模式：复核/);
  assert.match(detailDoc, /模式：只裸答/);
  const plugin = await import(new URL(pkg.main, dir).href) as { apply: unknown; name: string; inject: string[] };
  assert.equal(plugin.apply, apply);
  assert.equal(plugin.name, name);
  assert.deepEqual(plugin.inject, inject);
  const rootPkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { files: string[] };
  assert(rootPkg.files.includes('packages/adapters/dsh-desktop'));
  const registrations = loadClient(async () => reply({ ok: true })).registrations;
  assert.deepEqual([...registrations.keys()].sort(), ['conversation.chat.turnTail', 'conversation.input.left']);
  assert.deepEqual([registrations.get('conversation.chat.turnTail')!.options.order, registrations.get('conversation.input.left')!.options.order], [30, 20]);
  assert.equal(registrations.get('conversation.chat.turnTail')!.options.id, DSH_DESKTOP_PACKAGE + '/delivery-badge');
  assert.equal(registrations.get('conversation.input.left')!.options.id, DSH_DESKTOP_PACKAGE + '/mode-toggle');
  assert.equal(JSON.stringify(registrations.get('conversation.input.left')!.options.inject?.('session-a')), JSON.stringify({ sessionId: 'session-a' }));
});

test('DSH desktop delivery badge displays all four honest levels, falls back to 裸答, and refreshes on a mode change', async () => {
  const calls: FetchCall[] = [];
  let response: () => Promise<FetchResult> = async () => reply({ ok: true, stamp: {
    tier: 'hashed', label: '带证据哈希', reviewLabel: '单族自查', detail: '证据与测试文件已绑定。',
  } });
  const client = loadClient((url, options) => { calls.push({ url, options }); return response(); });

  const loading = client.renderBadge({ sessionId: 'session/with space', turn: { turn: 2 } });
  assert.equal(loading.props['data-cn-frontier-delivery'], 'loading');
  assert.equal(textOf(loading), '交付等级读取中…');
  await client.runEffects();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/cn-frontier/delivery?session=session%2Fwith%20space&turn=2');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal((calls[0].options.headers as Record<string, string>).accept, 'application/json');

  const hashed = client.renderBadge({ sessionId: 'session/with space', turn: { turn: 2 } });
  assert.equal(hashed.props['data-cn-frontier-delivery'], 'hashed');
  assert.equal(textOf(hashed), '交付等级：带证据哈希 · 单族自查');
  assert.match(String(hashed.props.title), /fixture 本地测试不等于 live 盲审/);
  assert.match(String(hashed.props.title), /证据与测试文件已绑定/);

  // The mode button's event makes the current answer's badge re-read the host
  // stamp immediately instead of leaving an old level on screen.
  response = async () => reply({ ok: true, stamp: { tier: 'bare', label: '裸答', reviewLabel: '未复核', detail: '已切换为只裸答。', reason: 'bare_mode' } });
  client.emitModeChanged({ sessionId: 'other-session', mode: 'bare' });
  const unchanged = client.renderBadge({ sessionId: 'session/with space', turn: { turn: 2 } });
  assert.equal(unchanged.props['data-cn-frontier-delivery'], 'hashed');
  await client.runEffects();
  assert.equal(calls.length, 1);
  client.emitModeChanged({ sessionId: 'session/with space', mode: 'bare' });
  client.renderBadge({ sessionId: 'session/with space', turn: { turn: 2 } });
  await client.runEffects();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, calls[0].url);
  const refreshed = client.renderBadge({ sessionId: 'session/with space', turn: { turn: 2 } });
  assert.equal(refreshed.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(refreshed), '交付等级：裸答 · 未复核');

  response = async () => reply({ ok: true, stamp: {
    tier: 'cross_family', label: '跨族盲审', reviewLabel: '跨族盲审', detail: '另一家族复核通过。',
  } });
  client.renderBadge({ sessionId: 's1', turn: { turn: 3 } });
  await client.runEffects();
  const cross = client.renderBadge({ sessionId: 's1', turn: { turn: 3 } });
  assert.equal(cross.props['data-cn-frontier-delivery'], 'cross_family');
  assert.equal(textOf(cross), '交付等级：跨族盲审');

  response = async () => reply({ ok: true, stamp: {
    tier: 'self', label: '单族自查', reviewLabel: '单族自查', detail: '同族复核。',
  } });
  client.renderBadge({ sessionId: 's1', turn: { turn: 4 } });
  await client.runEffects();
  const self = client.renderBadge({ sessionId: 's1', turn: { turn: 4 } });
  assert.equal(self.props['data-cn-frontier-delivery'], 'self');
  assert.equal(textOf(self), '交付等级：单族自查');

  response = async () => reply({ ok: true, stamp: {
    tier: 'bare', label: '裸答', reviewLabel: '未复核', detail: '本轮没有证据。',
  } });
  client.renderBadge({ sessionId: 's1', turn: { turn: 5 } });
  await client.runEffects();
  const bare = client.renderBadge({ sessionId: 's1', turn: { turn: 5 } });
  assert.equal(bare.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(bare), '交付等级：裸答 · 未复核');

  // A rejected request or malformed payload must never borrow a prior badge's level.
  const beforeFailure = calls.length;
  response = async () => { throw new Error('offline'); };
  client.renderBadge({ sessionId: 's1', turn: { turn: 6 } });
  await client.runEffects();
  const failed = client.renderBadge({ sessionId: 's1', turn: { turn: 6 } });
  assert.equal(calls.length, beforeFailure + 1);
  assert.equal(failed.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(failed), '交付等级：裸答 · 未复核');
  assert.match(String(failed.props.title), /保守按裸答处理/);

  response = async () => reply({ ok: true, stamp: { tier: 'unknown-from-server', label: '伪造等级', reviewLabel: 'x' } });
  client.renderBadge({ sessionId: 's1', turn: { turn: 7 } });
  await client.runEffects();
  const malformed = client.renderBadge({ sessionId: 's1', turn: { turn: 7 } });
  assert.equal(malformed.props['data-cn-frontier-delivery'], 'bare');

  const beforeMissing = calls.length;
  const noSession = client.renderBadge({ turn: { turn: 8 } });
  await client.runEffects();
  assert.equal(calls.length, beforeMissing);
  const noSessionAfter = client.renderBadge({ turn: { turn: 8 } });
  assert.equal(noSessionAfter.props['data-cn-frontier-delivery'], 'bare');
  assert.equal(textOf(noSessionAfter), '交付等级：裸答 · 未复核');
  assert.equal(noSession.props['data-cn-frontier-delivery'], 'bare');
});

test('DSH desktop mode button reads the session mode, switches in one click, announces it and fails visibly', async () => {
  const calls: FetchCall[] = [];
  let next: (url: string, options: Record<string, unknown>) => Promise<FetchResult> = async () => reply({
    ok: true, mode: 'guarded', source: 'workspace', envOverride: null, canSwitch: true, detail: 'Workspace mode is guarded.',
  });
  const client = loadClient((url, options) => { calls.push({ url, options }); return next(url, options); });

  const loading = client.renderToggle({ sessionId: 's/1' });
  assert.equal(loading.props.disabled, true);
  assert.equal(textOf(loading), '模式读取中…');
  await client.runEffects();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/cn-frontier/mode?session=s%2F1');
  assert.equal(calls[0].options.method, undefined);
  assert.equal(calls[0].options.credentials, 'same-origin');

  const guarded = client.renderToggle({ sessionId: 's/1' });
  assert.deepEqual([guarded.props['data-cn-frontier-mode'], guarded.props['data-cn-frontier-mode-target'], guarded.props.disabled], ['guarded', 'bare', false]);
  assert.equal(textOf(guarded), '模式：复核');
  assert.match(String(guarded.props.title), /当前为复核模式/);
  assert.match(String(guarded.props['aria-label']), /点击/);

  next = async () => reply({ ok: true, mode: 'bare', source: 'workspace', envOverride: null, canSwitch: true, detail: 'Workspace mode is bare.' });
  await (guarded.props.onClick as () => Promise<void>)();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, '/cn-frontier/mode?session=s%2F1&mode=bare');
  assert.deepEqual([calls[1].options.method, calls[1].options.credentials], ['POST', 'same-origin']);
  const bare = client.renderToggle({ sessionId: 's/1' });
  assert.deepEqual([bare.props['data-cn-frontier-mode'], bare.props['data-cn-frontier-mode-target'], bare.props.disabled], ['bare', 'guarded', false]);
  assert.equal(textOf(bare), '模式：只裸答');
  assert.match(String(bare.props.title), /当前只裸答/);
  const announced = client.events().filter(event => event.type === 'cn-frontier:mode-changed');
  assert.deepEqual({ ...(announced.at(-1)?.detail as Record<string, unknown>) }, { sessionId: 's/1', mode: 'bare' });

  next = async () => reply({ ok: true, mode: 'guarded', source: 'workspace', envOverride: null, canSwitch: true, detail: 'Workspace mode is guarded.' });
  await (bare.props.onClick as () => Promise<void>)();
  assert.equal(calls[2].url, '/cn-frontier/mode?session=s%2F1&mode=guarded');
  const restored = client.renderToggle({ sessionId: 's/1' });
  assert.equal(textOf(restored), '模式：复核');
  assert.equal(restored.props['data-cn-frontier-mode-target'], 'bare');

  // A refused switch leaves the old mode on screen and shows the failure.
  next = async () => reply({ ok: false, error: 'mode_locked', detail: 'Mode is locked by CN_FRONTIER_MODE=bare; unset it before switching', mode: 'bare', canSwitch: false }, 409);
  await (restored.props.onClick as () => Promise<void>)();
  const failed = client.renderToggle({ sessionId: 's/1' });
  assert.deepEqual([failed.props['data-cn-frontier-mode'], failed.props.disabled], ['guarded', false]);
  assert.equal(textOf(failed), '模式：复核 · 切换失败');
  assert.match(String(failed.props.title), /切换没有成功/);
  assert.match(String(failed.props.title), /Mode is locked by CN_FRONTIER_MODE=bare/);

  // A locked environment mode renders disabled with the lock explained.
  next = async () => reply({ ok: true, mode: 'bare', source: 'environment', envOverride: 'bare', canSwitch: false, detail: 'CN_FRONTIER_MODE overrides the workspace mode for this process tree.' });
  const relaunched = loadClient((url, options) => { calls.push({ url, options }); return next(url, options); });
  relaunched.renderToggle({ sessionId: 's/1' });
  await relaunched.runEffects();
  const locked = relaunched.renderToggle({ sessionId: 's/1' });
  assert.deepEqual([locked.props['data-cn-frontier-mode'], locked.props.disabled], ['bare', true]);
  assert.equal(textOf(locked), '模式：只裸答（已锁定）');
  assert.match(String(locked.props.title), /锁定/);
  const countBefore = calls.length;
  await (locked.props.onClick as () => Promise<void>)();
  assert.equal(calls.length, countBefore);

  // A failed read never claims a mode and cannot be clicked.
  const offline = loadClient(async () => { throw new Error('offline'); });
  offline.renderToggle({ sessionId: 's/1' });
  await offline.runEffects();
  const unreadable = offline.renderToggle({ sessionId: 's/1' });
  assert.deepEqual([unreadable.props['data-cn-frontier-mode'], unreadable.props.disabled], ['unknown', true]);
  assert.equal(textOf(unreadable), '模式不可用');
  assert.match(String(unreadable.props.title), /无法读取当前核验模式/);

  // No session means no request and no button.
  const beforeNoSession = calls.length;
  const blank = relaunched.registrations.get('conversation.input.left')!.component({});
  assert.equal(blank, null);
  assert.equal(calls.length, beforeNoSession);
});
