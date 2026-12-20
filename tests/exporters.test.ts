import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { exportRules } from '../packages/adapters/src/exporters.js';
import type { Config } from '../packages/core/src/profiles.js';

const cfg: Config = {
  models: [{ id: 'qwen-plus', family: 'qwen', baseUrl: 'https://private.example.org/v1', apiKeyEnv: 'EXPORT_API_KEY' }],
  dataLevel: 'public'
};
function workspace(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'cnf-export-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8');

test('all client exports share the compiled profile, without endpoint or credential references', t => {
  const cwd = workspace(t);
  for (const [client, rule] of [
    ['opencode', 'AGENTS.md'], ['cline', '.clinerules/cn-frontier.md'], ['claude-code', 'CLAUDE.md'],
    ['mcp', 'cn-frontier.rules.md'], ['dsh', 'cn-frontier.rules.md'], ['ci', 'cn-frontier.rules.md']
  ]) {
    const dir = join(cwd, client);
    const outputs = exportRules(cfg, client, 'cn_prose', 'high', dir);
    assert.equal(outputs.length, 2);
    assert.match(read(dir, rule), /同源.*独立新会话/);
    assert.match(read(dir, rule), /same_family_degraded/);
    for (const file of outputs) assert.doesNotMatch(readFileSync(file, 'utf8'), /private\.example|EXPORT_API_KEY/);
  }
  const opencode = JSON.parse(read(join(cwd, 'opencode'), 'opencode.jsonc')).mcp.servers['cn-frontier'];
  assert.equal(opencode.type, 'local');
  assert.equal(opencode.command[0], process.execPath);
  assert.equal(opencode.command[2], 'mcp');
  assert.ok(isAbsolute(opencode.command[1]) && opencode.command[1].endsWith('cli.js'));
  for (const [client, file] of [
    ['cline', 'cline_mcp_settings.json'], ['claude-code', '.mcp.json'], ['mcp', 'mcp.json']
  ]) {
    const entry = JSON.parse(read(join(cwd, client), file)).mcpServers['cn-frontier'];
    assert.deepEqual([entry.command, ...entry.args], opencode.command);
    if (client === 'cline') assert.deepEqual(entry.autoApprove, []);
    if (client === 'claude-code') assert.equal(entry.type, 'stdio');
  }
});

test('generic, Cursor, Trae and unknown hosts get a portable checklist and fixed output names', t => {
  for (const host of ['generic', 'Cursor', 'Trae', '../other']) {
    const cwd = workspace(t);
    assert.equal(exportRules(cfg, host, 'simple', 'low', cwd, 'efficiency').length, 3);
    assert.match(read(cwd, 'CHECKLIST.md'), /frontier_list_profiles/);
    assert.match(read(cwd, 'cn-frontier.rules.md'), /efficiency/);
    assert.ok(JSON.parse(read(cwd, 'mcp.json')).mcpServers['cn-frontier']);
  }
});

test('desktop numerical audit guidance names the offline tool only for relevant tasks', t => {
  const cwd = workspace(t);
  for (const task of ['audit_strict','finance','code']) {
    const dir = join(cwd,task);
    exportRules(cfg,'opencode',task,'low',dir);
    assert.equal(read(dir,'AGENTS.md').includes('frontier_calculate'), task !== 'code');
  }
});

test('export preflights the whole target set', t => {
  const cwd = workspace(t);
  for (const file of ['AGENTS.md', 'opencode.json', 'opencode.jsonc']) {
    const dir = join(cwd, file);
    mkdirSync(dir);
    writeFileSync(join(dir, file), 'preserve');
    assert.throws(() => exportRules(cfg, 'opencode', 'code', 'high', dir));
    assert.deepEqual(readdirSync(dir), [file]);
    assert.equal(read(dir, file), 'preserve');
  }
  writeFileSync(join(cwd, '.mcp.json'), 'preserve');
  assert.throws(() => exportRules(cfg, 'claude-code', 'code', 'high', cwd));
  assert.equal(existsSync(join(cwd, 'CLAUDE.md')), false);
});

test('export does not follow linked Cline workspace rule directories', t => {
  const cwd = workspace(t);
  const outside = workspace(t);
  symlinkSync(outside, join(cwd, '.clinerules'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => exportRules(cfg, 'cline', 'code', 'high', cwd), /symlink/);
  assert.deepEqual(readdirSync(outside), []);
});
