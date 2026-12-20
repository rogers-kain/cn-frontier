import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { invoke, instructions, tools } from './tools.js';
import { readLocalProfiles } from '../../core/src/maintenanceFiles.js';
import { withInstalled } from './update.js';

export const name = 'cn-frontier';
export const inject = ['tools', 'systemPrompt'];

// Structural subset of the DSH 0.3 Cordis services. Raw registrations use
// JSON Schema directly. The shared validators run again before each execution.
interface HostTool {
  name: string;
  description: string;
  parameters: object;
  output: {
    schema: { type: 'string' };
    render: (args: unknown, value: string) => { type: 'text'; text: string }[];
  };
  execute: (args: unknown, exec: { signal: AbortSignal }) => Promise<string>;
}
interface Context {
  tools: { register: (tool: HostTool) => void };
  systemPrompt: { section: (entry: {
    name: string; order: number; interpolate: false; text: string; retirement: string;
  }) => void };
}

function trusted(cwd: string) {
  const root = process.env.CN_FRONTIER_TRUSTED_ROOT;
  try { return Boolean(root && isAbsolute(root) && realpathSync(root) === realpathSync(cwd)); }
  catch { return false; }
}

export function apply(ctx: Context) {
  const cwd = process.cwd();
  const ready = trusted(cwd);
  // A persistent DSH profile can be used by unrelated projects. Inert outside
  // the trusted root, including when this process predates the user's opt-in.
  if (!ready) return;
  let text: string;
  try {
    text = '[cn-frontier] ' + withInstalled(cwd, readLocalProfiles(cwd), () => instructions(cwd, 'dsh', {}).prompt) +
      '\nUse frontier_review_gate before claiming completion. A fixture never certifies a live review.';
  } catch {
    text = '[cn-frontier] Configuration unavailable. Run cn-frontier doctor. Review is blocked.';
  }
  ctx.systemPrompt.section({
    name: 'cn-frontier:contract', order: 210, interpolate: false, text,
    retirement: 'The cn-frontier review and model rules have been removed.',
  });
  for (const tool of tools) {
    ctx.tools.register({
      name: tool.name, description: tool.description, parameters: tool.inputSchema,
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, { signal }) {
        signal.throwIfAborted();
        try {
          if (!trusted(cwd) || process.cwd() !== cwd) throw new Error('Workspace changed');
          const result = await withInstalled(cwd, readLocalProfiles(cwd), () => invoke(tool.name, args, cwd, 'dsh'));
          signal.throwIfAborted();
          return JSON.stringify(result);
        } catch {
          signal.throwIfAborted();
          return JSON.stringify({ status: 'BLOCKED', reason: 'Tool unavailable. Check arguments and run cn-frontier doctor.' });
        }
      },
    });
  }
}
