import { createPublicKey, generateKeyPairSync, sign, verify, createPrivateKey } from 'node:crypto';
import { readFileSync, appendFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { clean, digest } from '../../core/src/security.js';
import type { Final, Phase } from '../../core/src/state.js';
import type { summarize } from '../../core/src/engine.js';

export const notice = 'DEMO / FIXTURE — NOT LIVE BENCHMARK';
export type Mode = 'fixture' | 'live';
export type Arm = 'orchestrated-kit' | 'single-baseline' | 'frontier-ref';
export type Row = {
  id: string; task: string; category: string; arm: Arm; series: string;
  author: string; family: string; reviewer: string | null; reviewMode: string; status: Final; reason: string;
  version: string | null; malformed: number; ledger: ReturnType<typeof summarize>;
  evidence?: { exitCode: number; tests: number; failed: number; skipped: number;
    hashes: Record<string,string>; diffHash: string };
};
type Header = {
  v: 1; mode: Mode; createdAt: string | null; fingerprint: string; suite: string;
  plans: string[]; skipped: string[]; watermark: string | null;
};
export type Snapshot = Header & {
  results: Row[]; traceDigest: string; checksum: string; signature?: string; publicKey?: string;
};
type Item = { type: 'start'; header: Header } | { type: 'step'; id: string; phase: Phase; reason: string; at?: string }
  | { type: 'result'; row: Row } | { type: 'seal'; checksum: string; publicKey?: string; signature?: string };
type Envelope = { previous: string; item: Item; hash: string };

export function validateSnapshot(s: Snapshot, pinned?: string) {
  const { checksum, signature, publicKey, ...body } = s;
  const ids = new Set(s.results.map(row => row.id));
  if (s.v !== 1 || !['fixture','live'].includes(s.mode) || digest(body) !== checksum ||
      !ids.size || s.plans.length !== ids.size || s.results.length !== ids.size ||
      s.plans.some(id => !ids.has(id)) || new Set(s.plans).size !== ids.size ||
      (s.mode === 'fixture' ? s.watermark !== notice : s.watermark !== null)) throw Error('Invalid snapshot or checksum');
  if (s.mode === 'live') {
    if (!signature || !publicKey) throw Error('Missing live signature');
    const key = createPublicKey(pinned ?? publicKey);
    if (key.asymmetricKeyType !== 'ed25519' || key.export({type:'spki', format:'pem'}) !== publicKey ||
        !verify(null,Buffer.from(checksum),key,Buffer.from(signature,'base64'))) throw Error('Invalid live signature');
  }
  return s;
}

export function readSnapshot(path: string, pinned?: string) {
  return validateSnapshot(JSON.parse(readFileSync(path,'utf8')), pinned);
}

export class Journal {
  readonly rows = new Map<string,Row>();
  readonly steps: Extract<Item, { type:'step' }>[] = [];
  snapshot?: Snapshot;
  header!: Header;
  private previous = '0'.repeat(64);
  constructor(readonly path: string, start?: Header, pinned?: string) {
    if (start) {
      this.header = clean(start);
      writeFileSync(path,'',{flag:'wx',mode:0o600});
      this.push({ type: 'start', header: this.header });
    } else {
      const lines = readFileSync(path,'utf8').trimEnd().split('\n');
      for (const line of lines) {
        const {previous, item, hash}: Envelope = JSON.parse(line);
        if (this.snapshot || previous !== this.previous || hash !== digest({ previous, item })) throw Error('Trace hash chain broken');
        if (item.type === 'start' && !this.header) this.header = item.header;
        else if (!this.header) throw Error('Trace must begin with manifest');
        else if (item.type === 'step') this.steps.push(item);
        else if (item.type === 'result' && !this.rows.has(item.row.id)) this.rows.set(item.row.id,item.row);
        else if (item.type === 'seal') {
          const { type, ...seal } = item;
          this.snapshot = validateSnapshot({ ...this.body(), ...seal }, pinned);
        } else throw Error('Unexpected or duplicate trace record');
        this.previous = hash;
      }
    }
  }
  private body() {
    return { ...this.header, results: this.header.plans.map(id => this.rows.get(id)!), traceDigest: this.previous };
  }
  private push(item: Item) {
    if (this.snapshot) throw Error('Trace sealed');
    const data = { previous: this.previous, item };
    const hash = digest(data);
    appendFileSync(this.path, JSON.stringify({ ...data, hash }) + '\n');
    this.previous = hash;
  }
  step(id: string, phase: Phase, reason: string) {
    const step = clean({ type: 'step' as const, id, phase, reason,
      ...(this.header.mode === 'live' ? { at:new Date().toISOString() } : {}) });
    this.steps.push(step);
    this.push(step);
  }
  complete(result: Row) {
    const row = JSON.parse(JSON.stringify(clean(result))) as Row;
    if (this.rows.has(row.id)) throw Error('Already completed');
    this.rows.set(row.id,row);
    this.push({ type: 'result', row });
  }
  seal(dir: string, signingPath?: string) {
    // Fixture scheduling order is not a measurement. Canonicalize concurrent
    // events only after all jobs have completed, preserving crash recovery.
    if (!this.snapshot && this.header.mode === 'fixture') {
      const items: Item[] = [{type:'start', header:this.header}];
      for (const id of this.header.plans) {
        const events = this.steps.filter(step=>step.id===id);
        const start = events.findLastIndex(event=>event.phase==='PENDING');
        const row = this.rows.get(id);
        if (start < 0 || !row || events.at(-1)?.phase !== row.status) throw Error('Incomplete fixture history');
        items.push(...events.slice(start),{type:'result',row});
      }
      let previous = '0'.repeat(64);
      const lines = items.map(item=>{
        const data = {previous,item};
        previous = digest(data);
        return JSON.stringify({...data,hash:previous});
      });
      writeFileSync(this.path+'.tmp',lines.join('\n')+'\n',{mode:0o600,flush:true});
      renameSync(this.path+'.tmp',this.path);
      this.previous = previous;
    }
    if (!this.snapshot) {
      const body = this.body();
      const checksum = digest(body);
      let proof = {};
      if (body.mode === 'live') {
        const key = signingPath ? createPrivateKey(readFileSync(signingPath)) : generateKeyPairSync('ed25519').privateKey;
        if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected Ed25519 signing key');
        proof = { publicKey: createPublicKey(key).export({ type: 'spki', format: 'pem' }),
          signature: sign(null,Buffer.from(checksum),key).toString('base64') };
      }
      const snapshot = validateSnapshot({ ...body, checksum, ...proof });
      this.push({ type:'seal',checksum,...proof });
      this.snapshot = snapshot;
    }
    const name = join(dir,'snapshot.json');
    writeFileSync(name + '.tmp',JSON.stringify(this.snapshot,null,2) + '\n',{mode:0o600});
    renameSync(name + '.tmp',name);
    return this.snapshot;
  }
}
