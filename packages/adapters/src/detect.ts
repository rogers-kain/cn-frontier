import { closeSync, existsSync, lstatSync, openSync, readSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

export const supportedHostVersions = {
  dsh: ['0.3.0-rc.4'], workbuddy: ['1'], opencode: ['2'], cline: ['3'], 'claude-code': ['2'],
  generic: ['*'], mcp: ['*'], ci: ['*'],
} as const;
export type Host = keyof typeof supportedHostVersions;
const bins: Partial<Record<Host,string>> = {
  dsh:'dsh', workbuddy:'workbuddy', opencode:'opencode', cline:'cline', 'claude-code':'claude',
};
export const hostName = (s?: string): Host => s && Object.hasOwn(supportedHostVersions,s) ? s as Host : 'generic';
const versionRE = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;
const hints = ['CN_FRONTIER_AGGREGATOR_API_KEY','CN_FRONTIER_AGGREGATOR_BASE_URL','DEEPSEEK_API_KEY',
  'DASHSCOPE_API_KEY','ZHIPU_API_KEY','MOONSHOT_API_KEY','OLLAMA_BASE_URL','VLLM_BASE_URL'];

// Read metadata without executing an untrusted PATH entry, CLI startup or auto-updaters.
function versionOf(path: string, host: Host) {
  const dir = dirname(realpathSync(path));
  for (const base of [dir,dirname(dir),join(dir,'node_modules',host),join(dir,'node_modules','@anthropic-ai','claude-code')]) {
    try {
      const file = join(base,'package.json');
      if (statSync(file).size > 128_000) continue;
      const { version, name } = JSON.parse(readFileSync(file,'utf8'));
      if (typeof name === 'string' && name.includes(host) && typeof version === 'string' && versionRE.test(version)) return version;
    } catch { /* Native executables need not ship a JS manifest. */ }
  }
  if (process.platform === 'win32') {
    const exe = host === 'dsh' ? resolve(dir,'../../../../DeepSeek Harness.exe') : join(dir,bins[host]+'.exe');
    if (existsSync(exe)) {
      const fd = openSync(exe,'r');
      try {
        const size = statSync(exe).size;
        const part = Buffer.alloc(Math.min(size,2_097_152));
        readSync(fd,part,0,part.length,size - part.length);
        for (const label of ['FileVersion','ProductVersion']) {
          const index = part.indexOf(Buffer.from(label,'utf16le'));
          if (index < 0) continue;
          const version = /\0+([\w.+-]+)/.exec(part.subarray(index,index+128).toString('utf16le'))?.[1];
          if (version && versionRE.test(version)) return version;
        }
      } finally { closeSync(fd); }
    }
  }
  return null;
}

// Desktop installers may not publish a CLI on PATH. Only inspect known local
// installation files, never launch the desktop, its updater or a registry tool.
function installationText(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  return file?.isFile() && file.nlink === 1 && file.size <= 1024 ? readFileSync(path,'utf8').trim() : '';
}

export function windowsDesktop(host: Host, env: NodeJS.ProcessEnv) {
  if (host !== 'workbuddy' && host !== 'opencode') return null;
  const roots = [
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'),
    env.ProgramFiles,
    host === 'workbuddy' && env.SystemDrive && /^[a-z]:$/i.test(env.SystemDrive) && env.SystemDrive + '\\',
  ];
  const regular = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile();
  for (const root of roots) {
    if (!root || !isAbsolute(root) || /^[\\/]{2}/.test(root)) continue;
    const dir = join(root, host === 'workbuddy' ? 'WorkBuddy' : 'ai.opencode.desktop');
    try {
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      if (host === 'opencode') {
        if (!regular(join(dir,'opencode-desktop.exe')) || !regular(join(dir,'opencode-cli.exe'))) continue;
        // The bundled executable's PE version can refer to the runtime.
        const version = installationText(join(dir,'opencode-cli.version'));
        return {version:versionRE.test(version) ? version : null};
      }
      if (!regular(join(dir,'WorkBuddy.exe'))) continue;
      // Old builds can coexist with the active one. Never pick the newest directory.
      const [header,format,status,version] = installationText(join(dir,'activation.record')).split(/\r?\n/);
      const active = header === 'WB-ACTIVATION-1' && format === '1' && status === 'healthy' &&
        versionRE.test(version) && regular(join(dir,'versions',version,'WorkBuddy-app.exe'));
      return {version:active ? version : null};
    } catch { /* Ignore inaccessible or changing installations. */ }
  }
  return null;
}

export class HarnessDetector {
  detect(target?: string, declared?: string, env: NodeJS.ProcessEnv = process.env) {
    if (declared && !versionRE.test(declared)) throw Error('Expected a semantic host version');
    const candidates = target ? [hostName(target)] : Object.keys(bins) as Host[];
    let host = target ? hostName(target) : 'generic' as Host;
    let observed: string | null = null;
    let installed = false;
    outer: for (const name of candidates) {
      if (!bins[name]) continue;
      for (const folder of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
        for (const ext of process.platform === 'win32' ? ['.cmd','.exe','.ps1',''] : ['']) {
          const path = join(folder,bins[name]+ext);
          try {
            if (!statSync(path).isFile()) continue;
            host = name;
            installed = true;
            observed = versionOf(path,name);
            break outer;
          } catch { /* Ignore unreadable PATH entries. */ }
        }
      }
    }
    if (!installed && process.platform === 'win32') {
      for (const name of candidates) {
        const desktop = windowsDesktop(name,env);
        if (!desktop) continue;
        host = name;
        installed = true;
        observed = desktop.version;
        break;
      }
    }
    const versions: readonly string[] = supportedHostVersions[host];
    const version = declared ?? observed;
    const accepts = (v:string|null) => versions.includes('*') || (!!v &&
      (versions.includes(v) || versions.includes(v.split('.')[0])));
    // A declaration can supply missing metadata but cannot approve a known unsupported installation.
    const supported = accepts(version) && (!observed || accepts(observed));
    return { host, installed, version, versionSource: declared ? 'declared' : 'metadata',
      ...(observed && declared && observed !== declared ? {observedVersion:observed} : {}),
      supportedHostVersions: versions, draftOnly:!supported,
      availableSources:hints.filter(key => Object.hasOwn(env,key)) };
  }
}
