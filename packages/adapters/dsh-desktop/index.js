// Desktop bundle shim. The compiled adapter binds prompts, tools and delivery
// hooks to each calling DSH session workspace instead of process.cwd().
export { name, inject, apply } from '../../../dist/packages/adapters/src/dsh.js';
