import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import { resourceRoot } from '../../core/src/profileCatalog.js';
import { withProfiles, withPresets, loadConfig, liveConfig, validateProfile, compile, doctor, type Profile } from '../../core/src/profiles.js';
import { redact, digest, sha } from '../../core/src/security.js';
import { HarnessDetector } from './detect.js';
import { exportRules } from './exporters.js';
import type { workbuddy } from './workbuddy.js';

const presetsValid = new Ajv({strict:true}).compile(JSON.parse(readFileSync(join(resourceRoot,'presets/schema.json'),'utf8')));
type Pointer = { version: string; sha256: string };
type Locals = Record<string, Profile>;
const managed = (cwd:string) => join(cwd,'.cn-frontier','updates');
function regular(path:string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 1_048_576) throw Error('Expected bounded file, no links');
  return readFileSync(path);
}
function safeDir(path:string) {
  if (!lstatSync(path).isDirectory()) throw Error('Expected directory without symbolic links');
}
function release(dir:string, pin?:string) {
  safeDir(dir);
  safeDir(join(dir,'profiles'));
  safeDir(join(dir,'presets'));
  const raw = regular(join(dir,'release.json'));
  const sha256 = sha(raw);
  if (pin !== undefined && sha256 !== pin) throw Error('Untrusted release SHA-256');
  const manifest = JSON.parse(raw.toString());
  if (manifest.format !== 1 || !manifest.files || typeof manifest.files !== 'object') throw Error('Invalid release format');
  const entries = new Map<string,Buffer>([['release.json',raw]]);
  const profiles: Profile[] = [];
  let presets: unknown;
  for (const [file,hash] of Object.entries(manifest.files)) {
    if (!/^(?:profiles\/[a-z][a-z0-9_-]*|presets\/(?:aggregators|schema))\.json$/.test(file)) throw Error('Unsafe release path');
    const bytes = regular(join(dir,file));
    if (sha(bytes) !== hash) throw Error('SHA-256 mismatch in ' + file);
    entries.set(file,bytes);
    const text = bytes.toString();
    if (redact(text) !== text) throw Error('Secret-like value in release');
    const value: unknown = JSON.parse(text);
    if (file.endsWith('/schema.json')) {
      if (sha(regular(join(resourceRoot,file))) !== hash) throw Error('Schema version requires package upgrade');
    } else if (file.startsWith('profiles/')) {
      const p = validateProfile(value);
      if (file !== 'profiles/' + p.family + '.json') throw Error('Unexpected profile family');
      profiles.push(p);
    } else presets = value;
  }
  if (!presetsValid(presets) || !entries.has('presets/schema.json') || !entries.has('profiles/schema.json') ||
      !['deepseek','qwen','glm','kimi','minimax','seed','hunyuan','local'].every(f => entries.has('profiles/'+f+'.json'))) {
    throw Error('Invalid profile or preset collection');
  }
  return { sha256, entries, profiles, presets };
}
function active(cwd:string) {
  const path = join(managed(cwd),'active.json');
  if (!existsSync(path)) return null;
  const p: Pointer | null = JSON.parse(regular(path).toString());
  if (p && (!/^[0-9a-f-]{36}$/.test(p.version) || !/^[0-9a-f]{64}$/.test(p.sha256))) throw Error('Invalid active release');
  return p;
}

export function withInstalled<T>(cwd:string, local:Locals, fn:()=>T) {
  const p = active(cwd);
  if (!p) return withProfiles([],local,fn);
  const current = release(join(managed(cwd),p.version),p.sha256);
  return withProfiles(current.profiles,local,() => withPresets(current.presets,fn));
}
function atomic(cwd:string, p:Pointer | null) {
  const file = join(managed(cwd),'active.json');
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(p),{flag:'wx',mode:0o600,flush:true});
  renameSync(temp,file);
}
function transaction<T>(cwd:string, fn:()=>T) {
  for (const dir of [join(cwd,'.cn-frontier'),managed(cwd)]) {
    if (!existsSync(dir)) mkdirSync(dir);
    safeDir(dir);
  }
  const lock = join(managed(cwd),'writer.lock');
  writeFileSync(lock, String(process.pid),{flag:'wx'});
  try { return fn(); } finally { unlinkSync(lock); }
}
export type UpdateOptions = {
  cwd:string; source?:string; sha256?:string; target?:string; hostVersion?:string; dryRun?:boolean;
  local?:Locals; healthCheck?:()=>void;
  workbuddyExport?: typeof workbuddy;
};

function check(cwd:string, local:Locals) {
  return withInstalled(cwd,local,() => doctor(loadConfig(cwd)));
}

export function update(options: UpdateOptions) {
  const {cwd,local = {}} = options;
  if (options.source && !options.sha256) throw Error('Pin a trusted release.json with --sha256');
  const bundle = release(resolve(options.source ?? resourceRoot),options.sha256);
  const detected = new HarnessDetector().detect(options.target,options.hostVersion);
  const before = active(cwd);
  return withProfiles(bundle.profiles,local,() => withPresets(bundle.presets,() => {
    const config = loadConfig(cwd);
    const ready = doctor(config);
    const selection = ready.tier ? liveConfig(config) : config;
    const compiled = compile(selection,detected.host,'code','high');
    const details = {
      detected, tier:compiled.routing.tier, reviewMode:compiled.routing.reviewMode,
      usable:Boolean(ready.tier), localOverrides:Object.keys(local).length,
      diff: { previous:before?.sha256 ?? null, next:bundle.sha256, promptHash:digest(compiled.prompt),
        changes:[...bundle.entries].flatMap(([file,bytes]) => {
          const prev = before && join(managed(cwd),before.version,file);
          const oldHash = prev && existsSync(prev) ? sha(regular(prev)) : null;
          return oldHash === sha(bytes) ? [] : [{file,from:oldHash,to:sha(bytes)}];
        }) },
    };
    if (options.dryRun) return { status:'preview', ...details };
    return transaction(cwd,() => {
      if (digest(active(cwd)) !== digest(before)) throw Error('Active release changed; retry');
      const version = randomUUID();
      const output = join(managed(cwd), (detected.draftOnly ? 'draft-' : '') + version);
      mkdirSync(output);
      for (const [name,bytes] of bundle.entries) {
        const file = join(output,name);
        mkdirSync(dirname(file),{recursive:true});
        writeFileSync(file,bytes,{flag:'wx',mode:0o600});
      }
      const rules = join(output,'rules');
      if (detected.host === 'workbuddy' && options.workbuddyExport) {
        options.workbuddyExport(selection,rules,{task:'code',risk:'high',apply:false});
      } else exportRules(selection,detected.host,'code','high',rules);
      writeFileSync(join(output,'compiled.json'),JSON.stringify({
        ...details, prompt:compiled.prompt, parameters:compiled.parameters, tuning:compiled.tuning,
      },null,2),{flag:'wx',mode:0o600});
      if (detected.draftOnly) return {status:'draft',output,...details};
      release(output,bundle.sha256);
      writeFileSync(join(output,'previous.json'),JSON.stringify(before),{flag:'wx',mode:0o600,flush:true});
      atomic(cwd,{version,sha256:bundle.sha256});
      try {
        const health = check(cwd,local);
        options.healthCheck?.();
        return {status:'updated',output,...details, health:health.reviewMode};
      } catch {
        atomic(cwd,before);
        throw Error('Post-update health check failed. Previous version restored');
      }
    });
  }));
}

export function rollback(cwd:string, local:Locals = {}) {
  return transaction(cwd,() => {
    const current = active(cwd);
    if (!current) throw Error('No active update to roll back');
    const path = join(managed(cwd),current.version);
    safeDir(path);
    const previous = JSON.parse(regular(join(path,'previous.json')).toString()) as Pointer | null;
    if (previous && (!/^[0-9a-f-]{36}$/.test(previous.version) || !/^[a-f0-9]{64}$/.test(previous.sha256))) {
      throw Error('Invalid backup pointer');
    }
    if (previous) release(join(managed(cwd),previous.version),previous.sha256);
    atomic(cwd,previous);
    try { check(cwd,local); } catch {
      atomic(cwd,current);
      throw Error('Backup failed health check. Kept current version');
    }
    return { status:'rolled_back', from:current.version, to:previous?.version ?? 'bundled' };
  });
}
