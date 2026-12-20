import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { clean } from './security.js';

export type Final = 'PASSED' | 'REJECTED' | 'BLOCKED';
export type Phase = 'PENDING' | 'ROUTED' | 'RUNNING' | 'VERIFYING' | 'REVIEWING' | Final;
const next: Partial<Record<Phase,Phase>> = {
  PENDING: 'ROUTED', ROUTED: 'RUNNING', RUNNING: 'VERIFYING',
  VERIFYING: 'REVIEWING', REVIEWING: 'PASSED',
};

export class Machine {
  #phase: Phase = 'PENDING';
  get phase() { return this.#phase; }
  constructor(private readonly write: (phase: Phase, reason: string) => void) {
    write('PENDING', 'created');
  }
  move(to: Phase, reason: string) {
    const expected = next[this.phase];
    if (!expected || (to !== expected && to !== 'BLOCKED' && to !== 'REJECTED')) {
      throw Error(`invalid transition ${this.phase} -> ${to}`);
    }
    this.write(to, reason);
    this.#phase = to;
  }
}

export function append(path: string, event: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(clean(event)) + '\n', { mode: 0o600 });
}
