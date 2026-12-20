import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || ['node_modules', 'dist', '.git'].includes(entry.name)) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(file);
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) yield file;
  }
}

let failures = 0;
let files = 0;
for (const root of ['packages', 'scripts', 'tests']) {
  for (const path of sources(root)) {
    files++;
    const source = readFileSync(path, 'utf8');
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const visited = new Set();
    const report = (pos, rule) => {
      const { line, character } = ast.getLineAndCharacterOfPosition(pos);
      console.error(`${path}:${line + 1}:${character + 1} ${rule}`);
      failures++;
    };
    function comment({ pos, end }) {
      if (visited.has(pos)) return;
      visited.add(pos);
      const text = source.slice(pos, end);
      if (/@ts-(ignore|nocheck)\b/.test(text)) report(pos, 'type checking suppression');
      if (/\b(TODO|FIXME)\b/.test(text)) report(pos, 'unfinished work');
    }
    function visit(node) {
      ts.getLeadingCommentRanges(source, node.pos)?.forEach(comment);
      ts.getTrailingCommentRanges(source, node.end)?.forEach(comment);
      if (node.kind === ts.SyntaxKind.AnyKeyword) report(node.getStart(), 'explicit any');
      if (ts.isDebuggerStatement(node)) report(node.getStart(), 'debugger statement');
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const target = node.expression.getText(ast);
        if (/^(?:globalThis\.|global\.)?(?:eval|Function)$/.test(target)) {
          report(node.getStart(), 'dynamic host code execution');
        }
        if (/^(test|describe|it)\.(only|skip|todo)$/.test(target)) report(node.getStart(), 'disabled tests');
      }
      if (ts.isThrowStatement(node) && /\bnot implemented\b/i.test(node.expression.getText(ast))) {
        report(node.getStart(), 'unimplemented branch');
      }
      ts.forEachChild(node, visit);
    }
    for (const diagnostic of ast.parseDiagnostics) report(diagnostic.start ?? 0, 'syntax error TS' + diagnostic.code);
    visit(ast);
  }
}
if (!files || failures) process.exitCode = 1;
console.log(`AST lint: ${files} files, ${failures} errors`);
