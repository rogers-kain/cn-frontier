import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { HarnessDetector } from '../packages/adapters/src/detect.js';
import { update, rollback, withInstalled } from '../packages/adapters/src/update.js';
import { listProfiles, loadConfig, compile } from '../packages/core/src/profiles.js';
import { sha } from '../packages/core/src/security.js';

const config = JSON.stringify({models:[{id:'qwen3:8b',family:'qwen',local:true,
  baseUrl:'http://127.0.0.1:11434/v1'}],dataLevel:'confidential'});
const fixture = (t:TestContext) => {
  const cwd = mkdtempSync(join(tmpdir(),'cf-update-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  writeFileSync(join(cwd,'.cn-frontier.json'),config);
  const source = join(cwd,'source');
  for (const file of ['profiles','presets','release.json']) cpSync(file,join(source,file),{recursive:true});
  const pin = () => sha(readFileSync(join(source,'release.json')));
  return {cwd,source,pin,active:join(cwd,'.cn-frontier/updates/active.json')};
};

test('read-only detector inspects presence without ever reading key values, unknown host becomes generic',()=>{
  const env = new Proxy({PATH:'',DEEPSEEK_API_KEY:'xx'},{
    get(obj,key,receiver){ if (key === 'DEEPSEEK_API_KEY') throw Error('read value'); return Reflect.get(obj,key,receiver); },
  });
  const info = new HarnessDetector().detect('future-shell',undefined,env);
  assert.equal(info.host,'generic');
  assert.deepEqual(info.availableSources,['DEEPSEEK_API_KEY']);
  assert.equal(new HarnessDetector().detect('opencode','98.0.0',env).draftOnly,true);
});

test('dry run does not write and unknown host major gets draft files only',t=>{
  const {cwd,active} = fixture(t);
  assert.equal(update({cwd,target:'generic',dryRun:true}).status,'preview');
  assert.equal(existsSync(join(cwd,'.cn-frontier')),false);
  const draft = update({cwd,target:'workbuddy',hostVersion:'78.2.0'});
  assert.equal(draft.status,'draft');
  assert.ok('output' in draft && existsSync(join(draft.output,'compiled.json')));
  assert.equal(existsSync(active),false);
});

test('untrusted, corrupted and schema-invalid releases fail before any write',t=>{
  const {cwd,source,pin,active} = fixture(t);
  assert.throws(()=>update({cwd,source}),/Pin/);
  assert.throws(()=>update({cwd,source,sha256:'0'.repeat(64)}),/Untrusted/);
  const file = 'presets/aggregators.json';
  writeFileSync(join(source,file),'{}');
  assert.throws(()=>update({cwd,source,sha256:pin()}),/SHA-256/);
  const manifest = JSON.parse(readFileSync(join(source,'release.json'),'utf8'));
  manifest.files[file] = sha('{}');
  writeFileSync(join(source,'release.json'),JSON.stringify(manifest));
  assert.throws(()=>update({cwd,source,sha256:pin()}),/Invalid profile or preset/);
  assert.equal(existsSync(active),false);
});

test('snapshot switch, backup, failed post-check and repeated rollback preserve overrides and user config',t=>{
  const {cwd,active,source,pin} = fixture(t);
  const profile = listProfiles().find(p=>p.family==='qwen')!;
  profile.systemPatch = 'local override';
  const local = {'qwen3:8b':profile};
  const first = update({cwd,source,sha256:pin(),target:'generic',local});
  assert.ok('output' in first);
  const pointer = readFileSync(active,'utf8');
  assert.equal(JSON.parse(readFileSync(join(first.output,'previous.json'),'utf8')),null);
  assert.match(readFileSync(join(first.output,'compiled.json'),'utf8'),/local override/);
  assert.match(withInstalled(cwd,local,()=>compile(loadConfig(cwd),'ci','code','high').prompt),/local override/);
  assert.throws(()=>update({cwd,target:'generic',healthCheck(){throw Error('unhealthy');}}),/restored/);
  assert.equal(readFileSync(active,'utf8'),pointer);
  const second = update({cwd,target:'generic'});
  assert.ok('output' in second);
  assert.equal(readFileSync(join(second.output,'previous.json'),'utf8'),pointer);
  assert.notEqual(readFileSync(active,'utf8'),pointer);
  rollback(cwd);
  assert.equal(readFileSync(active,'utf8'),pointer);
  assert.equal(rollback(cwd).to,'bundled');
  assert.equal(readFileSync(join(cwd,'.cn-frontier.json'),'utf8'),config);
});
