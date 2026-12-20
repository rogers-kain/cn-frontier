import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const hash = data => createHash('sha256').update(data).digest('hex');
const entries = ['profiles','presets'].flatMap(dir =>
  readdirSync(dir).sort().filter(f => f.endsWith('.json')).map(file => dir + '/' + file));
const files = Object.fromEntries(entries.map(path => [path,hash(readFileSync(path))]));
const text = JSON.stringify({format:1,files},null,2) + '\n';
if (process.argv.includes('--write')) writeFileSync('release.json',text);
else if (readFileSync('release.json','utf8') !== text) throw Error('Release manifest is stale. Audit changes before regenerating.');
console.log('release.json SHA-256 ' + hash(text));
