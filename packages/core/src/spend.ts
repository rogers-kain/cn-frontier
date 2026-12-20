import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync, unlinkSync, lstatSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Model } from './profiles.js';
import { isDeepSeekDirect, isFlash, validDay } from './profileCatalog.js';
import { digest } from './security.js';
import type { Entry } from './engine.js';

export type BudgetOptions = {
  path:string; amount:number; currency:string; maxCalls:number; maxOutput:number; phase:string;
  // Optional exact deployment allowlist. Ceilings are per million tokens.
  allowed?: Array<{id:string;baseUrl:string;apiKeyEnv?:string;input:number;output:number}>;
};
type Ticket = {
  phase:string; model:string; at:string; reserved:number; inputLimit:number; outputLimit:number;
  inputRate:number; outputRate:number; requestHash:string; charge?:number; usage?:Entry;
};
type Book = {id:string;policy:string;currency:string;limit:number;maxCalls:number;calls:Ticket[];halted?:boolean};
const units = 1_000_000;
const spent = (book:Book) => book.calls.reduce((sum,c)=>sum+(c.charge ?? c.reserved),0);
const charge = (input:number,output:number,a:number,b:number) => Math.ceil(input*a+output*b);
const scope = new AsyncLocalStorage<SpendBook>();
export const budgetScope = () => scope.getStore();

export function requirePrice(model:Model) {
  const price = model.pricing;
  if (!price || !validDay(price.lastVerifiedAt) || price.lastVerifiedAt>new Date().toISOString().slice(0,10) ||
      !price.sourceNote.trim() || /^(?:pending|unknown|tbd|placeholder|unverified)/i.test(price.sourceNote.trim()) ||
      ![price.hit,price.miss,price.output].every(p=>Number.isFinite(p) && p>=0) ||
      (!model.local && (Math.max(price.hit,price.miss)===0 || price.output===0))) {
    throw Error('A dated, trusted price card for the selected model is required');
  }
  return price;
}

export function supportsQwenBudget(model: Model) {
  return model.family==='qwen' && model.id==='qwen4-max' &&
    model.baseUrl.replace(/\/$/,'')==='https://dashscope.aliyuncs.com/compatible-mode/v1';
}
export function limitedParameters(model: Model, data: Record<string,unknown>, cap: number) {
  // A single bounded text completion is all the reservation covers.
  if (Object.keys(data).some(k=>!['stream','temperature','max_tokens','max_completion_tokens','thinking_budget'].includes(k)) ||
      ('thinking_budget' in data && (!supportsQwenBudget(model)||
        (data.thinking_budget!==1024 && data.thinking_budget!==2048))) ||
      (data.temperature!==undefined && !Number.isFinite(data.temperature))) {
    throw Error('Unsupported parameter in budgeted text generation');
  }
  const result = {...data};
  const n = Math.min(cap,Number(result.max_completion_tokens ?? result.max_tokens ?? cap));
  if (!Number.isSafeInteger(n) || n<1) throw Error('Invalid generation bound');
  delete result.max_tokens;
  delete result.max_completion_tokens;
  if (model.family === 'kimi' && /^kimi-k3/i.test(model.id)) {
    delete result.temperature;
    result.reasoning_effort = 'low';
    result.max_completion_tokens = n;
  } else if (model.family === 'qwen' && /^qwen4/i.test(model.id)) {
    // Keep at least 512 output tokens for the answer. The combined hard limit is unchanged.
    if (typeof data.thinking_budget==='number' && data.thinking_budget+512<=n) result.enable_thinking=true;
    else {
      delete result.thinking_budget;
      result.enable_thinking=false;
    }
    result.max_completion_tokens = n;
  } else {
    result.max_tokens = n;
    if (model.family === 'glm' && /^glm-5\.4/i.test(model.id)) {
      delete result.temperature;
      result.reasoning_effort = 'low';
    }
    if (model.family === 'deepseek' && (/^deepseek-v4-pro/i.test(model.id) ||
        (isDeepSeekDirect(model.baseUrl) && isFlash(model.id)))) {
      if (result.temperature !== undefined) result.thinking = {type:'disabled'};
      else result.reasoning_effort = 'low';
    }
  }
  return result;
}

export function envelope(model:Model, request:Record<string,unknown>, policy?:{input:number;output:number}) {
  const price = requirePrice(model);
  const inputRate = Math.max(price.hit,price.miss,policy?.input ?? 0);
  const outputRate = Math.max(price.output,policy?.output ?? 0);
  const inputLimit = Buffer.byteLength(JSON.stringify(request)) + 2048;
  const outputLimit = Number(request.max_completion_tokens ?? request.max_tokens) + 64;
  const reserved = charge(inputLimit,outputLimit,inputRate,outputRate);
  return {inputRate,outputRate,inputLimit,outputLimit,reserved};
}

// One writer across all arms, stages and retries. Persist a reservation before
// dispatch. Interrupted calls keep the whole reservation until reconciliation.
class SpendBook {
  private book:Book;
  private closed=false;
  close() { this.closed=true; }
  get identity() {
    const {id,policy,limit,maxCalls,currency}=this.book;
    return digest([id,policy,limit,maxCalls,currency,this.options.maxOutput]);
  }
  constructor(readonly options:BudgetOptions) {
    const { amount, maxCalls, currency, maxOutput, path } = options;
    const limit = Math.floor(amount*units);
    const policy = digest(options.allowed?.map(({id,baseUrl,apiKeyEnv,input,output}) =>
      [id,baseUrl,apiKeyEnv,input,output]) ?? null);
    if (![limit,maxCalls,maxOutput].every(v=>Number.isSafeInteger(v) && v>0) ||
        maxOutput>131072 || !/^[A-Z]{3}$/.test(currency) || !/^[\w.-]{1,64}$/.test(options.phase)) {
      throw Error('Invalid cumulative budget');
    }
    if (existsSync(path)) {
      if (!lstatSync(path).isFile()) throw Error('Invalid budget file');
      const {book,checksum} = JSON.parse(readFileSync(path,'utf8'));
      if (digest(book)!==checksum || !book.id || book.policy!==policy ||
          book.limit!==limit || book.currency!==currency || book.maxCalls!==maxCalls ||
          !Array.isArray(book.calls) || book.calls.length>maxCalls ||
          !book.calls.every((c:Ticket)=>Number.isSafeInteger(c.reserved) && c.reserved>=0 &&
            (c.charge===undefined || (Number.isSafeInteger(c.charge) && c.charge>=0 && c.charge<=c.reserved)))) {
        throw Error('Budget identity or checksum changed');
      }
      this.book = book;
    } else {
      this.book = {id:randomUUID(),policy,currency,limit,maxCalls,calls:[]};
      this.persist();
    }
  }
  private persist() {
    const path = this.options.path;
    const tmp = path+'.'+randomUUID();
    writeFileSync(tmp,JSON.stringify({book:this.book,checksum:digest(this.book)})+'\n',
      {flag:'wx',mode:0o600,flush:true});
    renameSync(tmp,path);
  }
  reserve(model:Model, request:Record<string,unknown>) {
    if (this.closed) throw Error('Budget session closed');
    const {allowed,phase} = this.options;
    const price = model.pricing;
    const policy = allowed?.find(m=>m.id===model.id && m.baseUrl===model.baseUrl && m.apiKeyEnv===model.apiKeyEnv);
    if (this.book.halted || !price || price.currency!==this.book.currency || (allowed && !policy)) {
      throw Error('Unapproved account or unpriced request');
    }
    const {inputRate,outputRate,inputLimit,outputLimit,reserved} = envelope(model,request,policy);
    if (!Number.isSafeInteger(outputLimit) || outputLimit<=64 || outputLimit>this.options.maxOutput+64 ||
        !Number.isSafeInteger(reserved) || reserved<0 || inputLimit>32768 ||
        spent(this.book)+reserved>this.book.limit || this.book.calls.length>=this.book.maxCalls) {
      throw Error('Cumulative budget exhausted');
    }
    const ticket:Ticket = {phase,model:model.id,at:new Date().toISOString(),reserved,inputLimit,
      outputLimit,inputRate,outputRate,requestHash:digest(request)};
    this.book.calls.push(ticket);
    this.persist();
    return (entry:Entry) => {
      // A detached or late request retains its durable reservation. Never
      // overwrite the next lock owner's book with an obsolete snapshot.
      if (this.closed || ticket.usage) throw Error('Budget session closed or ticket already settled');
      const {hit,miss,output} = entry;
      ticket.usage = entry;
      if (hit!==null && miss!==null && output!==null) {
        ticket.charge = charge(hit+miss,output,inputRate,outputRate);
        if (hit+miss>inputLimit || output>outputLimit || ticket.charge>reserved) this.book.halted=true;
      } else if (!entry.error) this.book.halted=true;
      this.persist();
      if (this.book.halted) throw Error('Usage outside the verified envelope');
    };
  }
  summary() {
    return {currency:this.book.currency,limit:this.book.limit/units,calls:this.book.calls.length,
      heldOrCharged:spent(this.book)/units,unsettled:this.book.calls.filter(t=>t.charge===undefined).length};
  }
}

export async function withBudget<T>(options:BudgetOptions, fn:()=>Promise<T>) {
  if (scope.getStore()) throw Error('Budget scopes cannot be nested');
  mkdirSync(dirname(options.path),{recursive:true});
  const lock = options.path+'.lock';
  writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  try {
    const book = new SpendBook(structuredClone(options));
    try {
      const result = await scope.run(book,fn);
      return {result,budget:book.summary()};
    } finally { book.close(); }
  } finally { unlinkSync(lock); }
}
