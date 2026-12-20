import { createRequire } from 'node:module';
import type ts from 'typescript';
import { redact } from './security.js';
import { parseAnswer } from './work.js';

const require = createRequire(import.meta.url);
type Program = {body:string;format:'body'|'fence'|'function'|'wrapped'};
function reject():never { throw Error('Invalid host program'); }

function bounded(text:string) {
  if (typeof text!=='string' || text.length>8192 || Buffer.byteLength(text)>8192 ||
      !text.trim() || text.includes('\0') || !text.isWellFormed() || redact(text)!==text) reject();
  return text.trim();
}

// Parse only. The normalized source still has to pass the isolated transform and
// the task's output contract. Keep the compiler off the CLI's startup path.
function extract(source:string):Program {
  const api:typeof ts = require('typescript');
  const file = api.createSourceFile('host.js',source,api.ScriptTarget.Latest,true,api.ScriptKind.JS);
  // createSourceFile recovers incomplete syntax. Never slice a recovered tree.
  const errors:unknown = Reflect.get(file,'parseDiagnostics');
  if (!Array.isArray(errors) || errors.length || file.isDeclarationFile || source.startsWith('#!')) reject();
  const statements = [...file.statements];
  if (statements.length===2 && api.isEmptyStatement(statements[1])) statements.pop();
  const first = statements[0];
  if (!first) return reject();
  let fn:ts.ArrowFunction|ts.FunctionDeclaration|ts.FunctionExpression|undefined;
  if (statements.length===1) {
    if (api.isFunctionDeclaration(first)) fn=first;
    if (api.isExpressionStatement(first)) {
      let value=first.expression;
      while (api.isParenthesizedExpression(value)) value=value.expression;
      if (api.isArrowFunction(value) || api.isFunctionExpression(value)) fn=value;
    }
  }
  if (fn) {
    const param=fn.parameters[0];
    if (!fn.body || fn.modifiers?.length || fn.asteriskToken || fn.type || fn.typeParameters ||
        fn.parameters.length!==1 || !api.isIdentifier(param.name) || param.getText(file)!=='rows') reject();
  }
  const inner=fn?.body;
  const block=inner && api.isBlock(inner) ? inner : undefined;
  const expression=inner && !api.isBlock(inner) ? inner : undefined;
  const top=block?.statements ?? file.statements;
  const binding=fn?.name?.text;
  let returns=!!expression;
  const unused=new Set<string>();
  for (const stmt of top) {
    if (api.isFunctionDeclaration(stmt) && stmt.name && stmt.parameters.length===1 &&
        stmt.parameters[0].getText(file)==='rows') unused.add(stmt.name.text);
  }
  function visit(node:ts.Node,local=false) {
    if (api.isFunctionLike(node)) local=true;
    if (api.isAwaitExpression(node) || api.isYieldExpression(node) || node.kind===api.SyntaxKind.AsyncKeyword ||
        api.isImportDeclaration(node) || api.isExportDeclaration(node) || api.isExportAssignment(node) ||
        api.isTypeNode(node) || api.isInterfaceDeclaration(node) || api.isTypeAliasDeclaration(node) ||
        node.kind===api.SyntaxKind.ExportKeyword || node.kind===api.SyntaxKind.ImportKeyword) reject();
    if (api.isStringLiteralLike(node) && redact(node.text)!==node.text) reject();
    if (api.isObjectLiteralExpression(node)) {
      const names=new Set<string>();
      for (const prop of node.properties) {
        const key=prop.name && api.isComputedPropertyName(prop.name) ? prop.name.expression : prop.name;
        if (!key || !(api.isStringLiteralLike(key) || api.isNumericLiteral(key) ||
            (key===prop.name && api.isIdentifier(key)))) continue;
        if (names.has(key.text)) reject();
        names.add(key.text);
      }
    }
    if (api.isIdentifier(node) && !api.isFunctionDeclaration(node.parent)) unused.delete(node.text);
    // A recursive named wrapper would lose its binding when unwrapped.
    if (binding && api.isIdentifier(node) && node.text===binding &&
        !(api.isPropertyAccessExpression(node.parent) && node.parent.name===node) &&
        !(api.isPropertyAssignment(node.parent) && node.parent.name===node)) reject();
    if (!local && api.isReturnStatement(node)) {
      if (!node.expression) reject();
      returns=true;
    }
    api.forEachChild(node,child=>visit(child,local));
  }
  if (expression) {
    visit(expression);
    return {body:bounded('return ('+expression.getText(file)+');'),format:'function'};
  }
  for (const [i,statement] of top.entries()) {
    if (api.isLabeledStatement(statement) && !api.isIterationStatement(statement.statement,false)) reject();
    if (api.isReturnStatement(statement) && top.slice(i+1).some(s=>!api.isEmptyStatement(s))) reject();
    if (api.isExpressionStatement(statement)) {
      let value=statement.expression;
      while (api.isParenthesizedExpression(value)) value=value.expression;
      if (api.isIdentifier(value) || api.isArrowFunction(value) || api.isFunctionExpression(value) ||
          (api.isStringLiteralLike(value) && value.text!=='use strict')) reject();
    }
    visit(statement);
  }
  // A complete wrapper followed by an unrelated second answer is ambiguous.
  if (!returns || unused.size) return reject();
  return block
    ? {body:bounded(source.slice(block.getStart(file)+1,block.end-1)),format:'function'}
    : {body:source,format:'body'};
}

/** Accept one complete reply. Never salvage a code fragment out of prose. */
export function normalizeHostProgram(raw:string):Program {
  try {
    let source=bounded(raw);
    let format:Program['format']|undefined;
    if (source.startsWith('```')) {
      const fence=/^```(?:js|javascript)?\s+([\s\S]*?)\s*```$/i.exec(source);
      if (!fence) return reject();
      source=bounded(fence[1]);
      format='fence';
    } else if (/^\{\s*"/.test(source)) {
      const wrapper=parseAnswer(source);
      if (Object.keys(wrapper).length!==1 || typeof wrapper.body!=='string') return reject();
      source=bounded(wrapper.body);
      format='wrapped';
    }
    if (source.includes('```')) return reject();
    // Bare anonymous function expressions fail statement parsing, so wrap them
    // in parens and accept only when extract() actually unwraps that function.
    const anonymous=/^function\s*\(/u.test(source);
    const candidate=anonymous?'('+source.replace(/;\s*$/u,'')+'\n)':source;
    const result=extract(candidate);
    if (anonymous && result.format!=='function') return reject();
    return {body:result.body,format:format??result.format};
  } catch { return reject(); }
}
