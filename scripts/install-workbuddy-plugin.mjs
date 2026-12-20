#!/usr/bin/env node
// Install the official WorkBuddy local plugin from a built source checkout.
// Usage:
//   node scripts/install-workbuddy-plugin.mjs [--workspace PROJECT]
//     [--config-dir DIR] [--review-mode fixture|live] [--no-bind]
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installWorkbuddyPlugin } from '../dist/packages/adapters/src/workbuddySetup.js';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const usage = 'Usage: node scripts/install-workbuddy-plugin.mjs [--workspace PROJECT] [--config-dir DIR] [--review-mode fixture|live] [--no-bind]';
let values;
try {
  ({ values } = parseArgs({
    allowPositionals: false,
    options: {
      workspace: { type: 'string' },
      'config-dir': { type: 'string' },
      'review-mode': { type: 'string' },
      'no-bind': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  }));
} catch {
  process.stderr.write(usage + '\n');
  process.exit(2);
}
if (values.help) {
  process.stdout.write(usage + '\n');
  process.exit(0);
}
const reviewMode = values['review-mode'];
if (reviewMode !== undefined && reviewMode !== 'fixture' && reviewMode !== 'live') {
  process.stderr.write('Invalid --review-mode (expected fixture or live)\n');
  process.exit(2);
}
if (values['no-bind'] && values.workspace) {
  process.stderr.write('Choose either --workspace or --no-bind\n');
  process.exit(2);
}
if (reviewMode !== undefined && values['no-bind']) {
  process.stderr.write('--review-mode requires --workspace (or a bound project later with cn-frontier workbuddy-bind)\n');
  process.exit(2);
}
let workspace;
if (!values['no-bind']) {
  if (values.workspace) workspace = resolve(values.workspace);
  else if (existsSync(join(process.cwd(), '.cn-frontier.json'))) workspace = process.cwd();
}
if (workspace) {
  if (!existsSync(join(workspace, '.cn-frontier.json'))) {
    process.stderr.write('The workspace needs a regular .cn-frontier.json first (run `cn-frontier init` in the project).\n');
    process.exit(2);
  }
}
try {
  const result = installWorkbuddyPlugin(packageRoot, {
    configDir: values['config-dir'],
    workspace,
    reviewMode,
  });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (error) {
  process.stderr.write('[cn-frontier] WorkBuddy plugin install failed: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  process.exit(1);
}
