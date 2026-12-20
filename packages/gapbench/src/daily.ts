import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digest, sha } from '../../core/src/security.js';
import { resourceRoot } from '../../core/src/profileCatalog.js';
import { assignment, checkTask, domains, fits, object, type RecordValue, type TaskInput, type Kind } from '../../core/src/work.js';

export type DailyItem = TaskInput & {expected:RecordValue};
export const files=['operations.json','knowledge.json','rows-operations.json','rows-knowledge.json'];
const base=join(resourceRoot,'packages','gapbench','daily');

function kind(value:unknown):Kind {
  if (typeof value==='boolean') return 'boolean';
  if (Number.isSafeInteger(value)) return 'integer';
  if (typeof value==='string') return 'string';
  if (Array.isArray(value) && value.length>0) {
    if (value.every(v=>typeof v==='string')) return 'string[]';
    if (value.every(v=>Number.isSafeInteger(v))) return 'integer[]';
  }
  throw Error('Unsupported daily field type');
}

export function question(item:DailyItem):TaskInput {
  const {expected,...task}=item;
  checkTask(task);
  return task;
}

export function itemFrom(raw:unknown):DailyItem {
  if (!object(raw) || !object(raw.expected) || 'fields' in raw) throw Error('Missing reference fields');
  const {expected,...task}=raw;
  task.fields=Object.fromEntries(Object.entries(expected).map(([key,v])=>[key,kind(v)]));
  checkTask(task);
  if (!fits(task,expected)) throw Error('Invalid expected output');
  return {...task,expected};
}

export function dailyItems() {
  const lock=JSON.parse(readFileSync(join(base,'lock.json'),'utf8'));
  const items:DailyItem[]=[];
  for (const f of files) {
    const buf=readFileSync(join(base,f));
    if (sha(buf)!==lock[f]) throw Error('Daily task hash mismatch');
    for (const raw of JSON.parse(buf.toString())) items.push(itemFrom(raw));
  }
  if (items.length!==48 || new Set(items.map(t=>t.id)).size!==48) throw Error('Unexpected work suite cardinality');
  return items;
}

export function packets(items=dailyItems()) {
  const grouped:DailyItem[][]=[];
  for(let i=1;i<=6;i++) {
    const width=i<=4?4:2;
    for (let j=0;j<domains.length;j+=width) {
      const pack=domains.slice(j,j+width).map(d=>{
        const task=items.find(t=>t.id===d+'-'+i);
        if (!task || task.domain!==d || (i<=2)!==(task.level==='routine') || !!task.rows!==(i>4)) {
          throw Error('Invalid daily task grouping');
        }
        return task;
      });
      grouped.push(pack);
    }
  }
  return grouped.map((items,i)=>{
    const tasks=items.map(question);
    return {batch:i+1,tasks,prompt:assignment(tasks),hash:digest(tasks)};
  });
}

export function grade(item:DailyItem,answer:unknown) {
  const t=question(item);
  const wrong=Object.keys(item.expected).filter(k=>!object(answer) ||
    !Object.hasOwn(answer,k) || !isDeepStrictEqual(item.expected[k],answer[k]));
  const schema=fits(t,answer);
  return {id:t.id,domain:t.domain,level:t.level,table:!!t.rows,pass:schema && !wrong.length,
    schema,wrong,fields:Object.keys(t.fields).length};
}
