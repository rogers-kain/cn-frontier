#!/usr/bin/env node
// Windows desktop runtimes, with a scripted model on loopback. No account,
// API key, desktop session or paid model is used. Supply trusted installations.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';

const cli = fileURLToPath(new URL('../dist/packages/adapters/src/cli.js',import.meta.url));
const model = 'deepseek-flash';
const expression = '87431.72*321';
const expected = 28065582.12;
const prompt = '只回答 ' + expression + ' 算式的精确结果，可以使用可用的算术工具。';
const tools = ['frontier_route_task','frontier_compile_profile','frontier_review_gate',
  'frontier_list_profiles','frontier_run_bench_summary','frontier_calculate','frontier_prepare_work'];
const prompts = ['compile_strict_audit','compile_cn_prose','blind_review_checklist','task_triage','daily_work'];
const usage = 'node scripts/verify-desktop-hosts.mjs [--opencode <absolute opencode-cli.exe>] ' +
  '[--workbuddy <absolute codebuddy-lite-wb.mjs>]';
const read = file => readFileSync(file,'utf8').trim();
const write = (file, data) => writeFileSync(file,JSON.stringify(data),{mode:0o600});
class Failure extends Error {}
function check(condition, reason) {
  if (!condition) throw new Failure(reason);
}

function installation(host, file) {
  const wb = host === 'workbuddy';
  const name = wb ? 'codebuddy-lite-wb.mjs' : 'opencode-cli.exe';
  check(/^[a-z]:[\\/]/i.test(file) && basename(file).toLowerCase() === name &&
    lstatSync(file).isFile() && realpathSync.native(file).toLowerCase() === resolve(file).toLowerCase(),
    'Expected a local absolute path to the installed ' + name);
  const dir = dirname(resolve(file));
  let version, desktop;
  if (wb) {
    const build = resolve(dir,'../../../..');
    check(join(build,'resources/app.asar.unpacked/cli/dist').toLowerCase() === dir.toLowerCase() &&
      lstatSync(join(build,'WorkBuddy-app.exe')).isFile(), 'Missing WorkBuddy desktop layout');
    const pkg = JSON.parse(read(join(dir,'../package.json')));
    check(pkg.name === '@genie/agent-cli','Unexpected WorkBuddy runtime');
    version = pkg.version;
    desktop = basename(build);
  } else {
    check(lstatSync(join(dir,'opencode-desktop.exe')).isFile(),'Missing OpenCode desktop installation');
    desktop = version = read(join(dir,'opencode-cli.version'));
  }
  check([version,desktop].every(v=>typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)),'Unknown version');
  return {host,wb,version,desktop,program:wb ? process.execPath : file, prefix:wb ? [file] : []};
}

function sandbox(home, cwd) {
  const windows = process.env.SystemRoot;
  const system = join(windows,'System32');
  const proxy = 'http://127.0.0.1:1';
  const config = join(home,'.workbuddy');
  const env = {
    SystemRoot:windows,WINDIR:windows,COMSPEC:join(system,'cmd.exe'),PATHEXT:'.EXE;.CMD;.BAT',
    PATH:[dirname(process.execPath),system,windows,join(process.env.ProgramFiles,'Git/cmd')].join(';'),
    HOME:home,USERPROFILE:home,TMP:home,TEMP:home,TMPDIR:home,APPDATA:join(home,'roaming'),
    LOCALAPPDATA:join(home,'local'),XDG_CONFIG_HOME:join(home,'config'),XDG_DATA_HOME:join(home,'data'),
    XDG_CACHE_HOME:join(home,'cache'),XDG_STATE_HOME:join(home,'state'),CN_FRONTIER_TRUSTED_ROOT:cwd,
    CI:'1',NO_COLOR:'1',DO_NOT_TRACK:'1',DISABLE_TELEMETRY:'1',DISABLE_ERROR_REPORTING:'1',
    NO_PROXY:'localhost,127.0.0.1,::1',HTTPS_PROXY:proxy,HTTP_PROXY:proxy,ALL_PROXY:proxy,
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0',
    NPM_CONFIG_OFFLINE:'true',NPM_CONFIG_IGNORE_SCRIPTS:'true',NPM_CONFIG_UPDATE_NOTIFIER:'false',
    COREPACK_ENABLE_NETWORK:'0',DISABLE_AUTOUPDATER:'1',
    OPENCODE_TEST_HOME:home,OPENCODE_CONFIG_DIR:join(home,'config/opencode'),OPENCODE_FILEWATCHER_DISABLE:'1',
    OPENCODE_DISABLE_AUTOUPDATE:'true',OPENCODE_DISABLE_MODELS_FETCH:'true',OPENCODE_DISABLE_CLAUDE_CODE:'true',
    OPENCODE_DISABLE_EXTERNAL_SKILLS:'true',OPENCODE_DISABLE_DEFAULT_PLUGINS:'true',
    OPENCODE_DISABLE_SHARE:'true',OPENCODE_DISABLE_LSP_DOWNLOAD:'true',
    WORKBUDDY_CONFIG_DIR:config,CODEBUDDY_CONFIG_DIR:config,CODEBUDDY_HOME:home,CODEBUDDY_DATA_ROOT:join(home,'wb-data'),
    CODEBUDDY_DISABLE_NONESSENTIAL_TRAFFIC:'1',CODEBUDDY_DISABLE_PARENT_MEMORY:'1',CODEBUDDY_DEFER_TOOL_LOADING:'0',
    CODEBUDDY_CODE_DISABLE_AUTO_MEMORY:'1',CODEBUDDY_DISABLE_AUTO_MEMORY:'1',CODEBUDDY_WAIT_FOR_MCP_SERVERS_ENABLED:'1',
    CODEBUDDY_REMOTE_CONFIG_DISABLED:'1',CODEBUDDY_DISABLE_TRACE_COLLECTOR:'1',CODEBUDDY_DISABLE_PLUGIN_INSTALLS:'1',
    CODEBUDDY_DISABLE_BUILTIN_MODELS:'1',CODEBUDDY_DISABLE_REMOTE_CONTROL:'1',CODEBUDDY_SKIP_GIT_BASH_CHECK:'1',
  };
  for (const path of [cwd,env.APPDATA,env.LOCALAPPDATA,env.OPENCODE_CONFIG_DIR,env.XDG_DATA_HOME,
    env.XDG_CACHE_HOME,env.XDG_STATE_HOME,config]) mkdirSync(path,{recursive:true});
  return {env,cwd,windowsHide:true,stdio:['ignore','pipe','ignore']};
}

// Never attach to a running desktop or kill by image name. A timeout, signal
// or oversized output terminates only this script's own active process tree.
let cancelled = false;
const active = new Set();
function interrupt() {
  cancelled = true;
  for (const stop of active) stop();
}
process.once('SIGINT',interrupt);
process.once('SIGTERM',interrupt);
async function run(program,args,options,stage) {
  check(!cancelled,'Interrupted');
  const child = spawn(program,args,options);
  let output = '',stopped = false;
  function stop() {
    if (stopped || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    stopped = true;
    const kill = spawnSync(join(options.env.SystemRoot,'System32/taskkill.exe'),
      ['/T','/F','/PID',String(child.pid)],{...options,stdio:'ignore',timeout:5000});
    if (kill.status !== 0) child.kill();
  }
  active.add(stop);
  const timer = setTimeout(stop,45000);
  child.stdout.setEncoding('utf8').on('data',s=>{
    if (!stopped) output += s;
    if (output.length > 2_000_000) stop();
  });
  try {
    const [code] = await once(child,'close');
    check(!cancelled && !stopped && code === 0,stage + ' failed or exceeded the limit');
    return output.trim();
  } finally {
    clearTimeout(timer);
    active.delete(stop);
    stop();
  }
}

function send(res, name) {
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'close'});
  const created = Math.floor(Date.now()/1000);
  function chunk(delta,finish_reason = null) {
    const part = {id:'chatcmpl-fixture',model,created,object:'chat.completion.chunk',
      choices:[{index:0,delta,finish_reason}],...(finish_reason &&
        {usage:{prompt_tokens:13,completion_tokens:5,total_tokens:18}})};
    res.write('data: ' + JSON.stringify(part) + '\n\n');
  }
  chunk({role:'assistant',content:''});
  if (name) chunk({tool_calls:[{index:0,type:'function',id:'call_1',function:{name,arguments:JSON.stringify({expression})}}]});
  else chunk({content:String(expected)});
  chunk({},name ? 'tool_calls' : 'stop');
  res.end('data: [DONE]\n\n');
}

function handler(state,nonce,tool) {
  return async (req,res)=>{
    try {
      check(req.method === 'POST' && req.url === '/v1/chat/completions' &&
        req.headers.authorization === 'Bearer ' + nonce,'Unexpected model request');
      let data = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        data += chunk;
        check(data.length < 1024*1024,'Oversized model request');
      }
      const body = JSON.parse(data);
      check(++state.calls <= 2 && body.model === model && body.stream === true,'Unexpected model turn');
      const messages = body.messages;
      check(messages.some(m=>m.role === 'system' && m.content.includes(state.rules)) &&
        messages.some(m=>m.role === 'user' && JSON.stringify(m.content).includes(prompt)),
        'Missing compiled rules or synthetic prompt');
      check(body.tools.some(t=>t.function?.name === tool),'Missing calculator schema');
      const results = messages.filter(m=>m.role === 'tool');
      if (state.calls === 1) {
        check(!results.length,'Unexpected initial tool result');
        send(res,tool);
      } else {
        const calls = messages.filter(m=>m.role === 'assistant').flatMap(m=>m.tool_calls ?? []);
        check(calls.length === 1 && calls[0].id === 'call_1' && calls[0].function.name === tool &&
          JSON.stringify(JSON.parse(calls[0].function.arguments)) === JSON.stringify({expression}),
          'Unexpected tool name, count or arguments');
        check(results.length === 1 && results[0].tool_call_id === 'call_1','Missing calculator response');
        const raw = JSON.parse(results[0].content);
        const result = Array.isArray(raw) && raw.length === 1 && raw[0].type === 'text' ? JSON.parse(raw[0].text) : raw;
        check(result.value === expected,'Incorrect calculator value');
        state.calculated = true;
        send(res);
      }
    } catch (error) {
      state.failure ??= error instanceof Failure ? error : new Failure('Malformed host request');
      res.writeHead(400).end('{}');
    }
  };
}

// Only the random, temporary loopback nonce goes into the host's API field.
function configure({cwd,env},scope,baseURL,apiKey,rules) {
  if (scope === 'standalone') {
    const file = join(cwd,'opencode.jsonc');
    // Load just this synthetic project even when TEMP has a configured ancestor.
    env.OPENCODE_CONFIG_PROJECT_DISABLE = '1';
    env.OPENCODE_CONFIG = file;
    const exported = JSON.parse(read(file));
    const server = exported.mcp.servers['cn-frontier'];
    check(server.type === 'local' && server.cwd === '.' &&
      JSON.stringify(server.command) === JSON.stringify([process.execPath,cli,'mcp']),'Unexpected OpenCode server');
    write(file,{...exported,update:'disable',instructions:[join(cwd,'AGENTS.md').replaceAll('\\','/')],
      providers:{probe:{name:'Loopback',package:'@opencode/ai/providers/openai-compatible',
      settings:{baseURL,apiKey},models:{[model]:{name:model,capabilities:{tools:true}}}}},
      permissions:[{action:'*',resource:'*',effect:'deny'},{action:'cn-frontier_frontier_calculate',resource:'*',effect:'allow'}]});
    return ['run','--standalone','--format','json','--title','synthetic','--model','probe/'+model,prompt];
  }
  const row = JSON.parse(read(join(cwd,'models.json.patch'))).models[0];
  check(row.id === model && row.url === baseURL+'/chat/completions' && row.supportsToolCall,'Invalid WorkBuddy model patch');
  write(join(env.CODEBUDDY_CONFIG_DIR,'models.json'),{version:'1.0.0',
    models:[{...row,apiKey,maxInputTokens:65536,maxOutputTokens:2048}]});
  const connector = join(cwd,'connector.'+scope+'.json');
  const name = 'cn-frontier-'+scope;
  const server = JSON.parse(read(connector)).mcpServers[name];
  check(server.type === 'stdio' && server.command === process.execPath &&
    JSON.stringify(server.args) === JSON.stringify([cli,'mcp']) && server.cwd === cwd &&
    server.env.CN_FRONTIER_TRUSTED_ROOT === cwd && server.env.CN_FRONTIER_REVIEW_MODE === 'fixture',
    'Unexpected WorkBuddy server');
  const allowed = 'mcp__'+name+'__frontier_calculate';
  return ['--print','--output-format','stream-json','--verbose','--no-session-persistence','--tools','',
    '--strict-mcp-config','--permission-mode','dontAsk','--max-turns','3','--model',model,
    '--mcp-config',connector,'--append-system-prompt',rules,'--allowedTools',allowed+','+allowed.replaceAll('-','_'),'--',prompt];
}

function verifyEvents(output,scope,tool) {
  const events = output.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const last = events.at(-1);
  check(!events.some(e=>e.type === 'error' || e.is_error),'Error event');
  if (scope === 'standalone') {
    const calls = events.filter(e=>e.type === 'tool_use');
    check(calls.length === 1 && calls[0].part.tool === tool && calls[0].part.state.status === 'completed' &&
      events.some(e=>e.type === 'text' && e.part.text === String(expected)) &&
      last?.type === 'step_finish' && last.part.reason === 'stop','Missing successful OpenCode completion');
    return {};
  }
  const name = 'cn-frontier-'+scope;
  const init = events.find(e=>e.type === 'system' && e.subtype === 'init');
  check(init?.mcp_servers.some(m=>m.name === name && m.status === 'connected'),'WorkBuddy MCP unavailable');
  const registered = init.tools.filter(t=>t.startsWith('mcp__'+name+'__'));
  const commands = init.slash_commands.filter(p=>p.startsWith(name+':'));
  check(registered.length === tools.length && tools.every(t=>registered.includes('mcp__'+name+'__'+t)) &&
    commands.length === prompts.length && prompts.every(p=>commands.includes(name+':'+p)),
    'Unexpected WorkBuddy tools or slash commands');
  check(last?.type === 'result' && last.subtype === 'success' && last.is_error === false &&
    last.result === String(expected),'Missing successful WorkBuddy completion');
  return {tools:registered.length,prompts:commands.length};
}

async function exercise(install,scope) {
  const {host,desktop,version,program,prefix,wb} = install;
  const tool = wb ? 'mcp__cn_frontier_'+scope+'__frontier_calculate' : 'cn-frontier_frontier_calculate';
  const state = {calls:0};
  const nonce = randomUUID();
  const server = createServer(handler(state,nonce,tool));
  const root = realpathSync(tmpdir());
  const home = mkdtempSync(join(root,'cnfr-desktop-'));
  const cwd = join(home,'project');
  try {
    const options = sandbox(home,cwd);
    const actual = await run(program,[...prefix,'--version'],options,'Version check');
    check(stripVTControlCharacters(actual).match(/\d+\.\d+\.\d+/)?.[0] === version,'CLI version differs from install metadata');
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const baseUrl = 'http://127.0.0.1:'+server.address().port+'/v1';
    write(join(cwd,'.cn-frontier.json'),{dataLevel:'confidential',models:[{id:model,family:'deepseek',local:true,baseUrl}]});
    await run(process.execPath,[cli,'compile','--target',host,'--out',cwd,'--task','audit_strict','--risk','low'],options,'Compile');
    state.rules = read(join(cwd,wb ? 'RULES.md' : 'AGENTS.md'));
    check(state.rules.includes('same_family_degraded') && state.rules.includes('frontier_calculate'),'Invalid rules');
    const args = configure(options,scope,baseUrl,nonce,state.rules);
    let output;
    try { output = await run(program,[...prefix,...args],options,'Host'); }
    finally { if (state.failure) throw state.failure; }
    check(state.calls === 2 && state.calculated,'Expected exactly two model turns with a calculator result');
    const inventory = verifyEvents(output,scope,tool);
    return {host,desktop,cli:version,scope,mode:'loopback_fixture',requests:state.calls,rulesVerified:true,
      ...inventory,calculator:expected,exit:0};
  } finally {
    server.close();
    server.closeAllConnections();
    check(dirname(home) === root && realpathSync(home) === home && basename(home).startsWith('cnfr-desktop-'),
      'Refusing cleanup outside the temporary directory');
    rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}

try {
  const {values} = parseArgs({options:{opencode:{type:'string'},workbuddy:{type:'string'},help:{type:'boolean'}}});
  if (values.help) console.log(usage);
  else {
    check(process.platform === 'win32','Windows desktop installations required');
    check(values.opencode || values.workbuddy,usage);
    check(lstatSync(cli,{throwIfNoEntry:false})?.isFile(),'Build cn-frontier first');
    const targets = Object.entries(values).map(([host,path])=>installation(host,path));
    for (const target of targets) {
      for (const scope of target.wb ? ['project','user'] : ['standalone']) {
        try { console.log(JSON.stringify(await exercise(target,scope))); }
        catch (error) {
          console.error(target.host,scope,error instanceof Failure ? error.message : 'Desktop smoke failed');
          process.exitCode = 1;
        }
      }
    }
  }
} catch (error) {
  console.error(error instanceof Failure ? error.message : usage);
  process.exitCode = 1;
}
