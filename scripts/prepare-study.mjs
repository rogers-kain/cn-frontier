// Reconstruct the effective prompt override from public probe observations.
// This program never reads an existing config or starts a benchmark.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileFor, validateConfig } from '../dist/packages/core/src/index.js';
import { persistLocal } from '../dist/packages/core/src/maintenanceFiles.js';

const root = fileURLToPath(new URL('../docs/live/',import.meta.url));
const read = file => JSON.parse(readFileSync(join(root,file),'utf8'));
export const config = validateConfig(read('replication.json'));
const model = config.models.find(m=>m.id==='qwen4-max');
const observation = read('observations.json')[model.id].probe;
export const qwen = profileFor(model);
qwen.verified = false;
qwen.modelVersion = model.version;
qwen.snapshotAt = observation.at.slice(0,10);
qwen.pricing = {unit:'per_million_tokens',...model.pricing};
qwen.constraints.notes = 'Historical synthetic probe. Recheck rates and deployment before use.';
if (observation.valid<4) qwen.prefixes.strict = '仅返回合法、闭合的 JSON 对象，不要加围栏。'+qwen.prefixes.strict;
if (observation.exact<4) qwen.prefixes.strict = '核对金额单位并显式标出缺失字段。'+qwen.prefixes.strict;

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const dest = process.argv[2];
  if (!dest || process.argv.length!==3) throw Error('Provide one new, empty study directory name');
  mkdirSync(dest,{mode:0o700});
  writeFileSync(join(dest,'.cn-frontier.json'),JSON.stringify(config,null,2)+'\n',{mode:0o600,flag:'wx'});
  persistLocal(dest,model.id,qwen);
  console.log('Prepared an offline copy. Review endpoint permissions and historical pricing before any paid run.');
}
