import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { HarnessDetector, windowsDesktop } from '../packages/adapters/src/detect.js';

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(),'cf-desktop-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env = {PATH:'',LOCALAPPDATA:home};
  const install = (name:string, content = '') => {
    const file = join(home,'Programs',name);
    mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,content);
  };
  return {env,install};
}

test('OpenCode Desktop reads the bundled CLI version, never guesses from partial or invalid files',t=>{
  const {env,install} = fixture(t);
  const sidecar = 'ai.opencode.desktop/opencode-cli.version';
  install(sidecar,'2.6.5\n');
  install('ai.opencode.desktop/opencode-desktop.exe');
  assert.equal(windowsDesktop('opencode',env),null);
  install('ai.opencode.desktop/opencode-cli.exe');
  assert.deepEqual(windowsDesktop('opencode',env),{version:'2.6.5'});
  const detector = new HarnessDetector();
  const found = detector.detect('opencode',undefined,env);
  assert.equal(found.installed,process.platform === 'win32');
  assert.equal(found.version,process.platform === 'win32' ? '2.6.5' : null);
  assert.equal(detector.detect('opencode','98.0.0',env).draftOnly,true);
  for (const invalid of ['2.6.5\n3.0.0','2.6.5'+' '.repeat(1024)]) {
    install(sidecar,invalid);
    assert.deepEqual(windowsDesktop('opencode',env),{version:null});
    assert.equal(detector.detect('opencode',undefined,env).draftOnly,true);
  }
});

test('WorkBuddy identifies the active build only and keeps unverified majors in draft mode',t=>{
  const {env,install} = fixture(t);
  install('WorkBuddy/WorkBuddy.exe');
  install('WorkBuddy/versions/9.0.0/WorkBuddy-app.exe');
  const activation = 'WorkBuddy/activation.record';
  const header = 'WB-ACTIVATION-1\r\n1\r\nhealthy\r\n';
  install(activation,header+'5.13.2\r\n-\r\n0\r\n');
  assert.deepEqual(windowsDesktop('workbuddy',env),{version:null});
  install('WorkBuddy/versions/5.13.2/WorkBuddy-app.exe');
  assert.deepEqual(windowsDesktop('workbuddy',env),{version:'5.13.2'});
  const found = new HarnessDetector().detect('workbuddy',undefined,env);
  assert.equal(found.version,process.platform === 'win32' ? '5.13.2' : null);
  assert.equal(found.draftOnly,true);
  if (process.platform === 'win32') {
    const conflict = new HarnessDetector().detect('workbuddy','1.0.0',env);
    assert.equal(conflict.observedVersion,'5.13.2');
    assert.equal(conflict.draftOnly,true);
  }
  for (const invalid of [header+'../5.13.2', header.replace('healthy','pending')+'5.13.2']) {
    install(activation,invalid);
    assert.deepEqual(windowsDesktop('workbuddy',env),{version:null});
  }
});

test('explicit target, isolated env and PATH keep priority over Windows desktop discovery',t=>{
  const {env,install} = fixture(t);
  install('WorkBuddy/WorkBuddy.exe');
  const detector = new HarnessDetector();
  assert.equal(detector.detect('opencode',undefined,env).installed,false);
  assert.equal(detector.detect('generic',undefined,env).host,'generic');
  assert.equal(detector.detect(undefined,undefined,{PATH:''}).host,'generic');
  install('bin/cline');
  install('bin/package.json',JSON.stringify({name:'cline',version:'3.4.5'}));
  const fromPath = detector.detect(undefined,undefined,{...env,PATH:join(env.LOCALAPPDATA,'Programs','bin')});
  assert.equal(fromPath.host,'cline');
  assert.equal(fromPath.version,'3.4.5');
});

test('a declared older supported version cannot authorize writes on an unsupported host', t=>{
  const {env,install} = fixture(t);
  install('bin/workbuddy');
  install('bin/package.json',JSON.stringify({name:'workbuddy',version:'5.13.2'}));
  const detector = new HarnessDetector();
  const detected=detector.detect('workbuddy','1.0.0',{...env,PATH:join(env.LOCALAPPDATA,'Programs','bin')});
  assert.equal(detected.observedVersion,'5.13.2');
  assert.equal(detected.draftOnly,true);
  assert.equal(detector.detect('workbuddy','1.0.0',env).draftOnly,false);
});
