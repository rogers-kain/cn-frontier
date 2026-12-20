import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { test, type TestContext } from 'node:test';
import { desktopEntry } from '../packages/adapters/src/desktopEntry.js';

const application='ai.opencode.desktop';
const cli='WorkBuddy/versions/5.13.2/resources/app.asar.unpacked/cli';
const good='WB-ACTIVATION-1\n1\nhealthy\n5.13.2\n-\n0\n';
const pkg='{"name":"@genie/agent-cli","version":"2.185.0"}';
const manual={message:'Pass an explicit absolute --runtime path'};

function fixture(t:TestContext) {
  const home=mkdtempSync(join(realpathSync.native(tmpdir()),'cf-runtime-'));
  t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const user=join(home,'Local AppData');
  const programs=join(user,'Programs');
  const system=join(home,'Program Files');
  const env={LOCALAPPDATA:user,ProgramFiles:system};
  function write(path:string,data='fixture only') {
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,data);
    return path;
  }
  function open(root=programs) {
    write(join(root,application,'opencode-cli.version'),'2.6.5\r\n');
    write(join(root,application,'opencode-desktop.exe'));
    return write(join(root,application,'opencode-cli.exe'));
  }
  function buddy(root=system) {
    write(join(root,'WorkBuddy','WorkBuddy.exe'));
    write(join(root,'WorkBuddy','activation.record'),good.replaceAll('\n','\r\n'));
    write(join(root,'WorkBuddy','versions','5.13.2','WorkBuddy-app.exe'));
    write(join(root,cli,'package.json'),pkg);
    return write(join(root,cli,'dist','codebuddy-lite-wb.mjs'));
  }
  return {env,home,user,programs,system,write,open,buddy};
}

test('auto accepts exact installed builds using only desktop installation roots',t=>{
  const {env,open,buddy}=fixture(t);
  const cliPath=open(),wbPath=buddy();
  const scoped=new Proxy(env,{
    get(object,name) {
      assert.ok(name==='LOCALAPPDATA'||name==='ProgramFiles'||name==='SystemDrive');
      return Reflect.get(object,name);
    },
  });
  assert.equal(desktopEntry('workbuddy',scoped),wbPath);
  assert.equal(desktopEntry('opencode',scoped),cliPath);
  assert.throws(()=>desktopEntry('opencode',{PATH:dirname(cliPath)}),manual);
  assert.throws(()=>desktopEntry('workbuddy',{PATH:dirname(wbPath)}),manual);
});

test('auto rejects multiple installations including an unknown second build',t=>{
  const {env,open,buddy,programs,system,write}=fixture(t);
  open();
  open(system);
  buddy();
  buddy(programs);
  assert.throws(()=>desktopEntry('opencode',env),manual);
  assert.throws(()=>desktopEntry('workbuddy',env),manual);
  write(join(system,application,'opencode-cli.version'),'3.0.0');
  assert.throws(()=>desktopEntry('opencode',env),manual);
});

test('auto requires a complete OpenCode layout and a bounded exact version',t=>{
  const {env,programs,open,write}=fixture(t);
  const entry=open();
  const sidecar=join(programs,application,'opencode-cli.version');
  for (const invalid of ['','2.6.6','2.6.5-dev','2.6.5\n2.6.5','2.6.5'+' '.repeat(1100)]) {
    write(sidecar,invalid);
    assert.throws(()=>desktopEntry('opencode',env),manual);
  }
  open();
  unlinkSync(entry);
  assert.throws(()=>desktopEntry('opencode',env),manual);
  open();
  unlinkSync(join(programs,application,'opencode-desktop.exe'));
  assert.throws(()=>desktopEntry('opencode',env),manual);
});

test('auto requires healthy WorkBuddy activation, exact CLI identity and complete runtime',t=>{
  const {env,system,buddy,write}=fixture(t);
  const entry=buddy();
  const activation=join(system,'WorkBuddy','activation.record');
  for (const invalid of [good.replace('healthy','pending'),good.replace('5.13.2','5.13.3'),
    good.replace('5.13.2','../5.13.2'),good.replace('\n-\n0\n',''),good+'unexpected\n','']) {
    write(activation,invalid);
    assert.throws(()=>desktopEntry('workbuddy',env),manual);
  }
  write(activation,good);
  const manifest=join(system,cli,'package.json');
  for (const invalid of [pkg.replace('agent-cli','another'),pkg.replace('2.185.0','2.185.1'),
    pkg.replace('{','{"version":"1.0.0",'),pkg.slice(0,-1),pkg+' '.repeat(131072)]) {
    write(manifest,invalid);
    assert.throws(()=>desktopEntry('workbuddy',env),manual);
  }
  write(manifest,pkg);
  assert.equal(desktopEntry('workbuddy',env),entry);
  unlinkSync(entry);
  assert.throws(()=>desktopEntry('workbuddy',env),manual);
  buddy();
  unlinkSync(join(system,'WorkBuddy','versions','5.13.2','WorkBuddy-app.exe'));
  assert.throws(()=>desktopEntry('workbuddy',env),manual);
});

test('network, device, relative and aliased roots cannot be used for auto-selection',t=>{
  const {env,open,user}=fixture(t);
  open();
  for(const path of ['\\\\server\\share','//server/share','\\\\?\\C:\\Apps','\\\\.\\C:\\Apps',
    '.','..',user+sep+'.',user+sep+'sub'+sep+'..',user+sep+'..'+sep+'Local AppData']){
    // Even with one valid installation, the unsafe root must stop auto-selection.
    assert.throws(()=>desktopEntry('opencode',{...env,ProgramFiles:path}),manual);
  }
  assert.throws(()=>desktopEntry('workbuddy',{SystemDrive:'\\\\server\\share'}),manual);
});

test('auto refuses linked directories, metadata and runtime files',t=>{
  const {env,home,programs,system,open,buddy}=fixture(t);
  const oc=open();
  const alias=join(home,'alias');
  symlinkSync(programs,alias,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>desktopEntry('opencode',{ProgramFiles:alias}),manual);
  linkSync(oc,join(home,'other.exe'));
  assert.throws(()=>desktopEntry('opencode',env),manual);
  buddy();
  linkSync(join(system,cli,'package.json'),join(home,'shadow.json'));
  assert.throws(()=>desktopEntry('workbuddy',env),manual);
});
