import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule, Scope } from 'quickjs-emscripten-core'
import ts from 'typescript'
import type { Check, Oracle } from './corpus.js'
import type { Verdict } from './sandbox.js'

function allowed(file: ts.SourceFile, sources: Record<string, string>, oracle: Oracle): boolean {
  if (/@ts[-\s]|^\s*\/\/\//im.test(file.text)) return false
  const imports = new Set<string>()
  const blocked = new Set(['eval', 'Function', 'Date', ...oracle.forbid ?? []])
  let safe = true
  function visit(node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.AnyKeyword || node.kind === ts.SyntaxKind.ImportKeyword ||
        ts.isImportEqualsDeclaration(node) || ts.isModuleDeclaration(node) ||
        node.kind === ts.SyntaxKind.AsyncKeyword || ts.isAwaitExpression(node) ||
        (ts.isIdentifier(node) && blocked.has(node.text))) safe = false
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const ref = node.moduleSpecifier
      if (!ts.isStringLiteral(ref) || !/^\.\/[a-z][a-z0-9-]*\.js$/.test(ref.text) ||
          !Object.hasOwn(sources, ref.text.slice(2, -3) + '.ts')) safe = false
      else imports.add(ref.text)
    }
    if (safe) ts.forEachChild(node, visit)
  }
  visit(file)
  return safe && (oracle.imports?.[file.fileName] ?? []).every(name => imports.has(name))
}

function compile(sources: Record<string, string>): Map<string, string> | undefined {
  // Closed, in-memory project. The only real reads are stock declarations from the installed TS package.
  const options: ts.CompilerOptions = {
    strict: true, noEmitOnError: true, skipLibCheck: true, types: [], target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler,
    noUnusedLocals: true, forceConsistentCasingInFileNames: true,
  }
  const lib = dirname(ts.getDefaultLibFilePath(options))
  const files = new Map(Object.entries(sources).map(([name, text]) => ['/' + name, text]))
  function read(path: string): string | undefined {
    if (/^\/lib(?:\.[a-z0-9]+)*\.d\.ts$/.test(path) && !files.has(path)) {
      try { files.set(path, readFileSync(join(lib, path.slice(1)), 'utf8')) } catch { return undefined }
    }
    return files.get(path)
  }
  const js = new Map<string, string>()
  const host: ts.CompilerHost = {
    getSourceFile(name, version) {
      const text = read(name)
      return text === undefined ? undefined : ts.createSourceFile(name, text, version)
    },
    fileExists: path => read(path) !== undefined,
    readFile: read,
    getCurrentDirectory: () => '/',
    getCanonicalFileName: name => name,
    getDefaultLibFileName: () => '/lib.es2022.d.ts',
    getNewLine: () => '\n',
    useCaseSensitiveFileNames: () => true,
    writeFile(name, content) { js.set(name.slice(1), content) },
  }
  const roots = Object.keys(sources).map(name => '/' + name)
  const program = ts.createProgram(roots, options, host)
  if (ts.getPreEmitDiagnostics(program).length || program.emit().emitSkipped) return undefined
  return js
}

const freeze = `(value => {
  function lock(x) {
    if (x && typeof x === 'object') {
      Object.freeze(x)
      for (const child of Object.values(x)) lock(child)
    }
    return x
  }
  return lock(value)
})`

function checkOne(engine: QuickJSWASMModule, files: Map<string, string>, check: Check): string {
  // Each case gets fresh intrinsics, no host functions and no knowledge of expected answers.
  const context = engine.newContext()
  const deadline = Date.now() + 250
  let interrupted = false
  try {
    context.runtime.setMemoryLimit(8 * 1024 * 1024)
    context.runtime.setMaxStackSize(256 * 1024)
    context.runtime.setInterruptHandler(() => (interrupted ||= Date.now() > deadline))
    context.runtime.setModuleLoader(name => {
      if (!files.has(name)) throw new Error('Module not in task')
      return check.replace?.[name] ?? files.get(name)!
    })
    return Scope.withScope(scope => {
      const errorType = scope.manage(context.unwrapResult(context.evalCode(
        '(ErrorClass => x => x instanceof ErrorClass)(Error)',
      )))
      scope.manage(context.unwrapResult(context.evalCode(
        "Object.defineProperty(Math, 'random', {value: undefined, configurable: false, writable: false})",
      )))
      const args = check.args.map(arg => scope.manage(context.unwrapResult(
        context.evalCode(freeze + '(' + JSON.stringify(arg) + ')'),
      )))
      const main = 'export { ' + check.name + ' as subject } from "./' + check.module + '"'
      const loaded = scope.manage(context.unwrapResult(context.evalCode(main, 'runner.js', { type: 'module' })))
      const fn = scope.manage(context.getProp(loaded, 'subject'))
      const result = context.callFunction(fn, context.undefined, args)
      if (result.error) {
        const thrown = scope.manage(result.error)
        if (interrupted) return 'timeout'
        const genuine = scope.manage(context.unwrapResult(context.callFunction(errorType, context.undefined, thrown)))
        if (context.dump(genuine) !== true) return 'assertion_failed'
        const error: unknown = context.dump(thrown)
        return check.throws !== undefined && error instanceof Object &&
          'name' in error && error.name === 'Error' && 'message' in error && error.message === check.throws
          ? 'passed' : 'assertion_failed'
      }
      const output: unknown = context.dump(scope.manage(result.value))
      if (interrupted) return 'timeout'
      return check.throws === undefined && isDeepStrictEqual(output, check.returns) ? 'passed' : 'assertion_failed'
    })
  } catch {
    return interrupted ? 'timeout' : 'runtime_error'
  } finally {
    context.dispose()
  }
}

export async function gradeCode(
  sources: Record<string, string>, editable: string[], oracle: Oracle, checks: Check[],
): Promise<Verdict> {
  for (const name of editable) {
    const file = ts.createSourceFile(name, sources[name], ts.ScriptTarget.ES2022, true)
    if (!allowed(file, sources, oracle)) return { tests: 1, failed: 1, reason: 'forbidden_syntax' }
  }
  const files = compile(sources)
  if (!files) return { tests: 1, failed: 1, reason: 'typecheck_failed' }
  // The variant shares its declaration between the ESM and CommonJS entry points.
  const engine = await newQuickJSWASMModuleFromVariant(variant.default ?? variant)
  let tests = 1
  for (const check of checks) {
    const reason = checkOne(engine, files, check)
    tests++
    if (reason !== 'passed') return { tests, failed: 1, reason }
  }
  return { tests, failed: 0, reason: 'passed' }
}
