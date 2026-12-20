import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, type Config, type Goal } from '../../core/src/profiles.js';

function json(value: object) {
  return JSON.stringify(value, null, 2) + '\n';
}

// Use the current Node binary and built CLI. This also works on Windows without
// a shell, a global package install or a .cmd shim in the editor's PATH.
function outputs(config: Config, client: string, task: string, risk: string, goal: Goal): Record<string, string> {
  const { prompt, routing, parameters, tuning } = compile(config, client, task, risk, goal);
  const { tier, reviewMode, reviewRequired } = routing;
  const instructions = [
    '# cn-frontier', '', prompt, '',
    ...(tuning?[tuning.note,'该建议来自直连测试，未修改宿主模型参数。','']:[]),
    `配置为 Tier ${tier}，复核策略为 ${reviewMode}。以本次实际执行的状态和证据为准。`,
    `路由目标为 ${goal}，${reviewRequired ? '必须复审' : '允许简单任务直接核验'}。`,
    '在提交前核对复审门禁，离线回放不能证明云端审批通过。', ''
  ].join('\n');
  const command = process.execPath;
  const args = [fileURLToPath(new URL('./cli.js', import.meta.url)), 'mcp'];
  const server = { command, args };
  const generic = json({ mcpServers: { 'cn-frontier': server } });
  const patch = { 'cn-frontier.rules.md': instructions };
  switch (client) {
    case 'opencode':
      return {
        'AGENTS.md': instructions,
        'opencode.jsonc': json({
          $schema: 'https://opencode.ai/config.json',
          mcp: { servers: { 'cn-frontier': { type: 'local', command: [command, ...args], cwd: '.' } } }
        })
      };
    case 'cline':
      return {
        '.clinerules/cn-frontier.md': instructions,
        'cline_mcp_settings.json': json({ mcpServers: {
          'cn-frontier': { ...server, disabled: false, autoApprove: [] }
        } })
      };
    case 'claude-code':
      return {
        'CLAUDE.md': instructions,
        '.mcp.json': json({ mcpServers: { 'cn-frontier': { type: 'stdio', ...server } } })
      };
    case 'mcp':
      return { ...patch, 'mcp.json': generic };
    case 'dsh':
    case 'ci':
      return { ...patch, 'cn-frontier.rules.json': json({ prompt, tier, reviewMode, parameters, tuning, goal, reviewRequired }) };
    default:
      return {
        ...patch, 'mcp.json': generic,
        'CHECKLIST.md': [
          '# 通用 MCP 接入清单', '',
          '- [ ] 在目标项目根目录启动客户端，确认工作区可信。',
          '- [ ] 核对 mcp.json 内的 Node 和 CLI 绝对路径，只合并 cn-frontier 条目。',
          '- [ ] 将 cn-frontier.rules.md 添加为项目规则，保留既有约束。',
          '- [ ] 启动 stdio 服务，运行 frontier_list_profiles 与 frontier_route_task。',
          '- [ ] 检查用户授权、数据分级与复核模式，离线模式不签发真实审批。', ''
        ].join('\n')
      };
  }
}

/** Write to a user-selected workspace or a staging directory. Never merge into host settings. */
export function exportRules(config: Config, client: string, task: string, risk: string, dir: string, goal: Goal = 'quality'): string[] {
  const files = outputs(config, client.toLowerCase(), task, risk, goal);
  const root = resolve(dir);
  const targets = Object.entries(files).map(([file, content]) => ({ path: join(root, file), content }));
  const directories = [...new Set([root, ...targets.map(f => dirname(f.path))])];
  for (const directory of directories) {
    const existing = lstatSync(directory, { throwIfNoEntry: false });
    if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) {
      throw new Error('Export requires a real directory, without symlinks');
    }
  }
  // OpenCode reads alternate config names. Refuse to add a competing file.
  const paths = targets.map(t => t.path);
  const conflicts = client.toLowerCase() === 'opencode' ? [...paths, join(root, 'opencode.json')] : paths;
  if (conflicts.some(p => lstatSync(p, { throwIfNoEntry: false }))) {
    throw new Error('Existing client configuration. Export to a new directory and merge manually.');
  }
  for (const directory of directories) mkdirSync(directory, { recursive: true });
  for (const { path, content } of targets) writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
  return paths;
}
