import { capabilities, isDeepSeekDirect, isFlash, listProfiles, profileFor, type Capability } from './profileCatalog.js';
import { supportsQwenBudget } from './spend.js';
import { unavailable, validateConfig, type Config, type Model } from './profileConfig.js';

export {
  inferFamily, normalizeFamily, listProfiles, validateProfile, validateProfiles, profileFor, withProfiles,
  type Pricing, type Profile, type Capability
} from './profileCatalog.js';
export {
  initConfig, liveConfig, validateConfig, loadConfig, isLoopback, withPresets, type Config, type Model, type InitOptions
} from './profileConfig.js';
export { stripThinking, compactContext, repairJson } from './profileTools.js';

const taskAliases = new Map<string, Capability>([
  ['audit', 'audit_strict'], ['finance', 'audit_strict'], ['numeric', 'audit_strict'],
  ['plan', 'plan_tool'], ['tool', 'plan_tool'], ['tools', 'plan_tool'],
  ['long', 'long_context'], ['read', 'long_context'], ['vision', 'vision_structured'],
  ['writing', 'cn_prose'], ['prose', 'cn_prose'], ['write', 'cn_prose']
]);
function capability(task: string): Capability {
  const name = task.toLowerCase().replaceAll('-', '_');
  return capabilities.find(c => c === name) ?? taskAliases.get(name) ?? 'code';
}
export type Goal = 'quality' | 'efficiency';
type Complexity = 'simple' | 'normal' | 'complex';
function complexityOf(task: string, risk: string): Complexity {
  if (risk === 'high' || /complex|refactor|audit|plan|long.context|复杂|重构|核数/i.test(task)) return 'complex';
  if (risk === 'low' || /simple|mechanical|format|extract|简单|机械/i.test(task)) return 'simple';
  return 'normal';
}
function speedClass(model: Model) {
  if (model.speedClass) return model.speedClass;
  if (/(?:^|[-_:.])(flash|turbo|lite|mini|small|[1-9]b)(?:[-_:.]|$)/i.test(model.id)) return 'fast';
  if (/(?:^|[-_:.])(pro|max|ultra|large|reasoner)(?:[-_:.]|$)/i.test(model.id)) return 'flagship';
  return 'balanced';
}
function top(models: Model[], task: Capability, priority: 'fast' | 'flagship' | 'quality'): Model {
  const score = (m: Model) => {
    const specialist = profileFor(m).capabilities.includes(task) ? 2 : 0;
    const speed = speedClass(m);
    if (priority === 'fast') return specialist + (speed === 'fast' ? 4 : 0);
    if (priority === 'flagship' && speed === 'flagship') return specialist + 4;
    return specialist + (speed === 'fast' ? 0 : 1);
  };
  return models.reduce((best, current) => score(current) > score(best) ? current : best);
}

export function route(config: Config, task: string, risk: string, goal: Goal = 'quality') {
  if (goal !== 'quality' && goal !== 'efficiency') throw new Error('Invalid routing goal');
  const { models } = validateConfig(config);
  // Unknown local weights must never provide evidence of independence.
  const known = models.filter(m => m.family !== 'local');
  const pool = known.length ? known : models;
  const families = [...new Set(pool.map(m => m.family))];
  const tier = families.length >= 3 ? 3 as const : families.length === 2 ? 2 as const : 1 as const;
  const role = capability(task);
  const complexity = complexityOf(task, risk);
  const priority = complexity === 'complex' ? 'flagship' :
    goal === 'efficiency' && complexity === 'simple' ? 'fast' : 'quality';
  const candidates = role==='vision_structured' ? pool.filter(m=>profileFor(m).supportsImageInput) : pool;
  if (!candidates.length) throw new Error('No image-capable model for vision_structured');
  const author = top(candidates, role, priority);
  const others = pool.filter(m => m.family !== author.family);
  const reviewer = others.length
    ? top(others, complexity === 'complex' ? 'audit_strict' : role, 'quality') : author;
  const reviewMode = others.length ? 'cross_family' as const : 'same_family_degraded' as const;
  const experts: Partial<Record<Capability, Model>> = {};
  if (tier === 3) for (const c of capabilities) {
    const eligible = c==='vision_structured' ? pool.filter(m=>profileFor(m).supportsImageInput) : pool;
    if (eligible.length) experts[c] = top(eligible, c, 'quality');
  }
  const reviewRequired = goal === 'quality' || complexity !== 'simple';
  return { tier, families, author, reviewer, reviewMode, experts, goal, complexity, reviewRequired };
}

function recommend(models: Model[]) {
  const current = new Set(models.map(m => m.family));
  const covered = new Set(models.flatMap(m => profileFor(m).capabilities));
  const candidates = listProfiles()
    .filter(p => p.family !== 'local' && !current.has(p.family))
    .map(p => ({
      family: p.family, exampleAlias: p.modelVersion,
      adds: p.capabilities.filter(c => !covered.has(c))
    }));
  candidates.sort((a, b) => b.adds.length - a.adds.length);
  return candidates[0] ?? null;
}

export function doctor(raw: Config) {
  const config = validateConfig(raw);
  const configured = route(config, 'code', 'high');
  const models = config.models.filter(m => !unavailable(m, config.dataLevel));
  const usable = models.length ? route({ ...config, models }, 'code', 'high') : null;
  return {
    profiles: listProfiles().map(({ family, verified, snapshotAt }) => ({ family, verified, snapshotAt })),
    dataLevel: config.dataLevel,
    configuredTier: configured.tier, configuredFamilies: configured.families,
    tier: usable?.tier ?? null, families: usable?.families ?? [],
    reviewMode: usable?.reviewMode ?? 'unavailable',
    configuredReviewMode: configured.reviewMode,
    models: config.models.map(m => ({
      id: m.id, family: m.family, version:m.version ?? null, speedClass:speedClass(m), apiKeyEnv: m.apiKeyEnv ?? null,
      source: m.local ? 'local' : 'remote',
      mappedFamilies: [...new Set(config.models.filter(n => n.baseUrl === m.baseUrl && n.apiKeyEnv === m.apiKeyEnv)
        .map(n => n.family))],
      readiness: unavailable(m, config.dataLevel) ?? 'configured_not_probed',
      pricing: m.pricing ? 'declared' : 'unknown'
    })),
    recommended: recommend(models.length ? models : config.models)
  };
}

const clients = new Map([
  ['dsh', '通过 cn-frontier 插件核对工具参数和测试证据。'],
  ['opencode', '遵循项目 AGENTS.md 的作用域，并在交付前运行仓库校验。'],
  ['workbuddy', '遵守 WorkBuddy 项目范围与连接器权限，仅使用宿主明确提供的工具。'],
  ['cline', '遵守工作区规则，调用工具须等待真实返回。'],
  ['claude-code', '遵守项目 CLAUDE.md 和本地权限边界。'],
  ['ci', '以流水线退出码和锁定测试为准，禁止掩盖失败。'],
  ['mcp', '仅使用宿主明确提供的工具，并按参数 Schema 调用。']
]);
// Provider hints for a future turn only. A prompt cannot change the request in progress.
function parameterAdvice(routing:ReturnType<typeof route>,task:string) {
  const model=routing.author;
  const taskType=capability(task);
  const evidence='direct_api_only';
  if(taskType==='vision_structured')return null;
  const complex=routing.complexity==='complex';
  if(supportsQwenBudget(model)&&routing.reviewRequired&&profileFor(model).supportsReasoning) {
    const budget=complex?2048:1024;
    return {evidence,applied:false,model:model.id,request:{enable_thinking:true,thinking_budget:budget,max_completion_tokens:8192},
      note:'千问北京直连首稿可试 '+budget+' 个思考 token，总输出上限 8192。勿同时设置 reasoning_effort。复核应另开会话。'};
  }
  if(model.family==='deepseek'&&isDeepSeekDirect(model.baseUrl)&&isFlash(model.id)&&profileFor(model).patches.temperature){
    const quick=taskType!=='code'&&routing.goal==='efficiency'&&!complex;
    return {evidence,applied:false,model:model.id,request:quick?
      {thinking:{type:'disabled'},temperature:0,max_tokens:8192}:{reasoning_effort:'low',max_tokens:8192},
      note:quick?'低风险机械任务可关闭 Flash 首稿思考。校验失败时恢复推理，复核不要一并关闭。':
        'Flash 复杂任务保留推理并验证边界。发生输出截断时不要原样重复。'};
  }
  return null;
}
export function compile(config: Config, client: string, task: string, risk: string, goal: Goal = 'quality') {
  const routing = route(config, task, risk, goal);
  const profile = profileFor(routing.author);
  const mode = capability(task) === 'cn_prose' ? 'prose' : 'strict';
  const parameters: Record<string, unknown> = { stream: false };
  if (profile.patches.temperature && profile.constraints.temperature !== null) {
    parameters.temperature = profile.constraints.temperature;
  }
  const prompt = [
    profile.patches.modePrefix && profile.prefixes[mode],
    profile.patches.systemPatch && profile.systemPatch,
    clients.get(client.toLowerCase()) ?? '遵守项目规则和宿主权限边界。',
    capability(task) === 'audit_strict' && ['opencode','workbuddy'].includes(client.toLowerCase()) &&
      '核算前核对单位、计费基数与舍入时点。获准时用名称以 frontier_calculate 结尾的离线工具。每个独立结果尽量只调用一次，expression 传完整算式，分步舍入用嵌套 round(x, 位数)。按日计费时，按起止日期分组，在算式中直接用 days(年,月,日,年,月,日) 算含首不含尾的天数。同年且不涉及闰日可用 days(月,日,月,日)。按各组天数套用阶梯费率，核对免费期与边界。算式符合原题且已返回有效 value 时直接按格式作答，勿拆分重算。若发现具体错误再纠正。',
    '保留原始需求、验收标准和禁令。不得删改测试、跳过失败分支或虚构工具结果。',
    '工具参数须符合指定 JSON Schema。不要输出思维链。不可验证的内容须标注。',
    routing.complexity === 'complex' ? '高风险或复杂任务缺少确定性证据时须停止，强制复审。' : '逐项对照验收条件。',
    routing.reviewMode === 'cross_family' ? '保留变更和证据供异源盲审。' : '同源复核须启用独立新会话。'
  ].filter(Boolean).join('\n');
  return { prompt, parameters, mode, routing, profile, tuning:parameterAdvice(routing,task) };
}
