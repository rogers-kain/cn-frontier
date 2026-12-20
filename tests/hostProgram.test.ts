import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHostProgram as normalize } from '../packages/core/src/hostProgram.js';

const body='const n = rows.length;\nreturn {n};';
const wrapped='function solve(rows) {\n'+body+'\n}';
const fence=(text:string,tag='js')=>'```'+tag+'\r\n'+text+'\r\n```';
function rejects(samples:string[]) {
  for (const [i,sample] of samples.entries()) {
    assert.throws(()=>normalize(sample),{message:'Invalid host program'},'unexpected acceptance at index '+i);
  }
}

test('bare host programs keep local helpers, branches and original statements',()=>{
  for (const text of [body,'return {wrong:7};','return {n:undefinedVariable};',
    'function count(data) { return data.length; }\nreturn {n:count(rows)};',wrapped+'; return solve(rows);',
    'const f = x => x.n; const values = rows.map(f); return {values};',
    'if (!rows.length) return {n:0}; else return {n:rows.length};',
    'return {total:process.env.VALUE};']) {
    assert.deepEqual(normalize('  '+text+'\n'),{body:text,format:'body'});
  }
});

test('functions and arrows unwrap complete AST nodes without matching delimiters in data',()=>{
  for (const text of [wrapped,wrapped+';', 'function(rows) {\n'+body+'\n}', 'function(rows) {\n'+body+'\n};',
    'function(rows) {\n'+body+'\n} // trailing', '(rows) => { '+body+' };', 'rows=>{'+body+'}',
    '(function solve(rows){'+body+'})', '/* generated */ '+wrapped+' // end']) {
    assert.deepEqual(normalize(text),{body,format:'function'});
  }
  const tricky='const r=/[}]/; /* } */ const x=`a${rows.length}}`; return {r:r.test(x)};';
  assert.deepEqual(normalize('function solve(rows){'+tricky+'}'),{body:tricky,format:'function'});
  const expr='({n: rows.filter(x=>x.active).length})';
  assert.deepEqual(normalize('rows => '+expr+';'),{body:'return ('+expr+');',format:'function'});
  assert.deepEqual(normalize('(rows) => rows[0]'),{body:'return (rows[0]);',format:'function'});
});

test('one JS fence or strict one-field JSON is reported as the outer format',()=>{
  for (const tag of ['js','javascript','JavaScript','']) {
    assert.deepEqual(normalize(fence(body,tag)),{body,format:'fence'});
    assert.deepEqual(normalize(fence(wrapped,tag)),{body,format:'fence'});
    assert.deepEqual(normalize(fence('function(rows) {\n'+body+'\n}',tag)),{body,format:'fence'});
  }
  assert.deepEqual(normalize(JSON.stringify({body})),{body,format:'wrapped'});
  assert.deepEqual(normalize(JSON.stringify({body:wrapped})),{body,format:'wrapped'});
  rejects(['{"body":"return {}", "body":"return {}"}','{"body":"return {}", "\\u0062ody":"return {}"}',
    '{"body":false}','{"body":"return {}", "explanation":""}','{"body":"return {}",}',
    '{"body":"return {}"','{"code":"return {}"}',JSON.stringify({body:fence(body)})]);
});

test('rejects extra blocks, trailing code, text, syntax recovery and ambiguous wrappers',()=>{
  rejects([fence(body)+'\n'+fence(body),'here:\n'+fence(body),fence(body)+'\nDone.',
    fence(body,'python'),fence(body,'ts'),'```js\n'+body,body+'\nDone',
    body+'\nextra();',wrapped+'\n'+wrapped,wrapped+'\nextra();','before();\n'+wrapped,
    'rows=>({}); rows=>({})','rows=>({}); return {}',wrapped+'; return {}','Answer: return {};',
    'rows=>({n:1}','function solve(rows) { return {}','return {n:1,"n":2};','rows=>({n:1,["n"]:2})',
    'const s: string="text"; return {s};',
    'function solve(rows){return {};} //ok\nextra();','function solve(rows){return {}; other();}',
    'function(rows){return {};}; extra();','function(rows){return {};} extra();','function(rows){}',
    'function(){return {};}','function(data){return {};}',
    'function(rows){return {};})(); return ({a:1}',
    'function(rows){return {a:1};}).toString(); return ({a:1}',
    'function(wrong, extra){return {};})(); return ({a:1}',
    'function(rows){return {a:1};}; // comment',
    'function(rows){return {};})(); return ({a:"'+'x'.repeat(8147)+'"}',
    'function solve(rows){return solve(rows)}','function solve(rows){}','return\n{}','return {n:;};',
    'const text="return {};";','// return {n:0};','Done\nreturn {};','return {n:0}; return {n:1};']);
});

test('only a synchronous function with one plain rows parameter can be unwrapped',()=>{
  rejects(['function solve(){return {}}','function solve(data){return {}}',
    'function solve(rows,x){return {}}','function solve(...rows){return {}}','function solve(rows=[]){return {}}',
    'async function solve(rows){return {}}','async rows=>({})','(rows:unknown[])=>({})',
    '(x)=>({})','()=>({})','({rows})=>({})','([rows])=>({})','(rows=[])=>({})',
    'function* solve(rows){yield {}; return {}}','export default function solve(rows){return {}}',
    'const f=async()=>1; return {n:f()};','return {n:await Promise.resolve(1)};']);
});

test('byte bounds and secret checks cover raw, decoded and normalized programs with fixed errors',()=>{
  const secret='sk-'+'x'.repeat(22);
  const literal='return {message:"'+secret+'"};';
  const padded='return {};';
  const boundary=padded+' '.repeat(8192-padded.length);
  assert.deepEqual(normalize(boundary),{body:padded,format:'body'});
  rejects(['','\n\t','return {x:"\0"};',boundary+' ', 'return {x:"'+'测'.repeat(2800)+'"};',
    'rows=>"'+'x'.repeat(8183)+'"',literal,fence(literal),JSON.stringify({body:literal}).replace('sk-','\\u0073k-'),
    literal.replace('sk-','\\x73k-'), 'return {'+'pass'+'word:"private-marker"};']);
});

test('the normalizer only parses code and does not execute it in the host process',()=>{
  const name='__cnf_test_normalize_parse_only';
  assert.equal(Object.hasOwn(globalThis,name),false);
  const program='globalThis.'+name+' = true; return {n:1};';
  assert.deepEqual(normalize('function solve(rows){'+program+'}'),{body:program,format:'function'});
  assert.equal(Object.hasOwn(globalThis,name),false);
});
