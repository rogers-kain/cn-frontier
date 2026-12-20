import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, parse, sep } from 'node:path';
import { repairJson } from '../../core/src/profileTools.js';

type Target = 'workbuddy' | 'opencode';
const windows = process.platform === 'win32';
const manual = ():never => { throw Error('Pass an explicit absolute --runtime path'); };

// Reject network, device, relative and alternate spellings before joining paths.
// A normalized path would hide a traversal segment in the original root.
function localRoot(path:string) {
  if (!(windows ? /^[A-Za-z]:\\/ : /^\/(?!\/)/).test(path)) return manual();
  const suffix=path.slice(parse(path).root.length);
  if (suffix && suffix.split(sep).some(part=>!part || /[:\x00-\x1f]|[. ]$|~\d+(\.|$)/.test(part) ||
    (windows && part.includes('/')))) return manual();
  return path;
}

function canonical(path:string) {
  const actual=realpathSync.native(path);
  if (windows ? actual.toLowerCase()!==path.toLowerCase() : actual!==path) return manual();
  return actual;
}

// Walk from the volume root outwards so a link is rejected before inspecting
// any of its descendants. Only the absence of a candidate directory is benign.
function directory(path:string) {
  let current=parse(path).root;
  for (const segment of path.slice(current.length).split(sep)) {
    current=join(current,segment);
    const item=lstatSync(current,{throwIfNoEntry:false});
    if (!item) return false;
    if (!item.isDirectory() || item.isSymbolicLink()) return manual();
    canonical(current);
  }
  return true;
}

function file(path:string,limit=Number.MAX_SAFE_INTEGER) {
  const item=lstatSync(path);
  if (!item.isFile() || item.nlink!==1 || !item.size || item.size>limit) return manual();
  return canonical(path);
}

function metadata(path:string,limit=1024) {
  return new TextDecoder('utf8',{fatal:true}).decode(readFileSync(file(path,limit)));
}

function entry(target:Target,dir:string) {
  if (target==='opencode') {
    file(join(dir,'opencode-desktop.exe'));
    if (!/^2\.6\.5(?:\r?\n)?$/.test(metadata(join(dir,'opencode-cli.version')))) return manual();
    return file(join(dir,'opencode-cli.exe'));
  }
  file(join(dir,'WorkBuddy.exe'));
  const record=metadata(join(dir,'activation.record')).replaceAll('\r\n','\n');
  if (!/^WB-ACTIVATION-1\n1\nhealthy\n5\.13\.2\n-\n0\n?$/.test(record)) return manual();
  const build=join(dir,'versions','5.13.2');
  const cli=join(build,'resources','app.asar.unpacked','cli');
  if (!directory(join(cli,'dist'))) return manual();
  file(join(build,'WorkBuddy-app.exe'));
  const raw=metadata(join(cli,'package.json'),128*1024);
  JSON.parse(raw); // Strict JSON first. The shared parser also rejects duplicate fields.
  const pkg=repairJson(raw);
  if (!pkg || typeof pkg!=='object' || !('name' in pkg) || !('version' in pkg) ||
      pkg.name!=='@genie/agent-cli' || pkg.version!=='2.185.0') return manual();
  return file(join(cli,'dist','codebuddy-lite-wb.mjs'));
}

/** Auto-selection is narrower than detection. Only the exact desktop runtimes
 *  exercised in isolation are eligible. Never search PATH or execute a probe. */
export function desktopEntry(target:Target,env:NodeJS.ProcessEnv=process.env):string {
  try {
    if (target!=='workbuddy' && target!=='opencode') return manual();
    const roots:string[]=[];
    if (env.LOCALAPPDATA) roots.push(join(localRoot(env.LOCALAPPDATA),'Programs'));
    if (env.ProgramFiles) roots.push(localRoot(env.ProgramFiles));
    if (target==='workbuddy' && env.SystemDrive) {
      if (!windows || !/^[a-z]:$/i.test(env.SystemDrive)) return manual();
      roots.push(env.SystemDrive+sep);
    }
    const name=target==='workbuddy'?'WorkBuddy':'ai.opencode.desktop';
    const candidates=roots.map(root=>join(root,name)).filter(directory);
    if (candidates.length!==1) return manual();
    return entry(target,candidates[0]);
  } catch {
    // Filesystem errors may contain private installation paths.
    return manual();
  }
}
