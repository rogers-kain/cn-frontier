import { isDeepStrictEqual } from 'node:util';
import { checkAdaptive, textIssues, type AdaptiveTask } from './adaptive.js';
import { workRoles } from './assist.js';
import { gateMode } from './engine.js';
import { route, validateConfig, type Config, type Goal, type Model } from './profiles.js';
import { clean, digest, redact } from './security.js';
import { fits, type RecordValue } from './work.js';

export type HostRole = 'author' | 'reviewer' | 'judge';
// The adapter owns isolation, transport and spend accounting. Each call must
// start a fresh host session with only the original task and its assigned role.
export type HostCall = (model: Model, role: HostRole) => Promise<RecordValue>;

// Only the adapter can confirm an accounted, length-limited program. Ordinary
// failures, including identical error strings, must never trigger another bill.
export class HostProgramTruncated extends Error {
  constructor(){ super('Incomplete provider response'); }
}

function checkContract(task: AdaptiveTask) {
  checkAdaptive(task);
  if (task.examples) throw Error('Host answers cannot verify program examples. Use assist for these tasks.');
}

const openText = (task:AdaptiveTask) => task.domain === 'writing' || !!task.textRules;
function hasCopy(answer:RecordValue) {
  // A nonempty title or metadata field cannot rescue an empty primary text.
  const parts = Object.hasOwn(answer,'text') ? [answer.text] : Object.values(answer);
  return parts.flat().some(value => typeof value === 'string' && /[^\s\p{Cc}\p{Cf}]/u.test(value));
}

/** The adapter supplies available deployments. No credential access or host startup here. */
export function hostPlan(config: Config, task: AdaptiveTask, goal: Goal, modelId?: string) {
  checkContract(task);
  const { models, dataLevel } = validateConfig(config);
  const eligible = models.filter(m => dataLevel !== 'confidential' || m.local);
  if (!eligible.length) throw Error('Confidential tasks need a local deployment');
  const pinned = eligible.filter(m => m.id === modelId);
  if (modelId !== undefined && pinned.length !== 1) throw Error('Expected one available author deployment');
  // Unknown local weights may duplicate any named family. If explicitly selected,
  // keep their review local and degraded, even alongside known deployments.
  const pool = pinned[0]?.family === 'local' ? pinned : eligible;
  const type = workRoles[task.domain];
  const risk = task.level === 'moderate' ? 'high' : 'low';
  const plan = route({ models:pool, dataLevel },type,risk,goal);
  const author = pinned[0] ?? plan.author;
  const other = pool.filter(m => m.family !== 'local' && m.family !== author.family);
  const specialist = (choices:Model[]) => route({ models:choices, dataLevel },type,risk,'quality').author;
  const reviewer = !pinned.length ? plan.reviewer : (other.length ? specialist(other) : author);
  const third = other.filter(m => m.family !== reviewer.family);
  const judge = third.length && !openText(task) ? specialist(third) : null;
  const reviewMode = gateMode(author,reviewer,'auto');
  return { tier:plan.tier, families:plan.families, author, reviewer, judge, reviewMode,
    reviewRequired:plan.reviewRequired };
}

/** Validate the complete answer before any comparison. Field order is incidental,
 *  array order is contractual. Return a detached snapshot of the JSON value. */
export function validateHostAnswer(task:AdaptiveTask,value:unknown):RecordValue {
  checkContract(task);
  const reject = ():never => { throw Error('Invalid or sensitive host answer'); };
  if (!fits(task,value)) return reject();
  const answer = Object.fromEntries(Object.keys(task.fields).map(k=>[k,value[k]]));
  const raw = JSON.stringify(answer);
  if (Buffer.byteLength(raw)>27000 || raw!==redact(raw) || raw!==JSON.stringify(clean(answer))) return reject();
  const snapshot:unknown = JSON.parse(raw);
  if (!fits(task,snapshot) || (task.textRules && textIssues(String(snapshot.text),task.textRules).length)) return reject();
  if (openText(task) && !hasCopy(snapshot)) return reject();
  return snapshot;
}

type Resolution = 'single' | 'agreement' | 'majority' | 'unresolved';
export type NextAction = 'add_third_family' | 'human_edit_alternatives' | 'human_tiebreak';
type RoleReceipt = { role:HostRole; model:string; family:string; hash:string };

/** Independent whole-answer agreement is a decision aid, never a code-review verdict. */
export async function runHostTeam(config:Config, task:AdaptiveTask, goal:Goal, call:HostCall, modelId?:string) {
  const contract = structuredClone(task);
  const plan = hostPlan(config,contract,goal,modelId);
  const roles:RoleReceipt[] = [];
  const disputed = new Set<string>();
  let spare = plan.reviewRequired ? plan.judge : null;
  let substitution:{role:HostRole;from:string;to:string;reason:'length'}|undefined;
  async function attempt(model:Model,role:HostRole) {
    let response:RecordValue;
    try {
      response=await call(structuredClone(model),role);
    } catch (e) {
      if (!(e instanceof HostProgramTruncated) || !spare || role==='judge' ||
        (role==='author'&&modelId!==undefined)) throw e;
      // Spend the unused third slot once. The failed family has no vote and
      // the substitute cannot later arbitrate a disagreement with itself.
      substitution={role,from:model.family,to:spare.family,reason:'length'};
      model=spare;
      spare=null;
      response=await call(structuredClone(model),role);
    }
    const answer = validateHostAnswer(contract,response);
    roles.push({role,model:model.id,family:model.family,hash:digest(answer)});
    return answer;
  }
  function result(resolution:Resolution,answer:RecordValue|null,alternatives?:[RecordValue,RecordValue]) {
    const nextAction:NextAction|undefined = resolution !== 'unresolved' ? undefined :
      openText(contract) ? 'human_edit_alternatives' :
      plan.tier < 3 ? 'add_third_family' : 'human_tiebreak';
    return {
      tier:plan.tier, families:plan.families, reviewRequired:plan.reviewRequired,
      reviewMode:plan.reviewRequired ? plan.reviewMode : null, roles, resolution, answer,
      ...(substitution && {substitution}),
      ...(alternatives && {alternatives}),
      ...(nextAction && {nextAction}),
      disputed:[...disputed],
      needsHumanReview:answer===null || openText(contract),
    };
  }

  const first = await attempt(plan.author,'author');
  if (!plan.reviewRequired) return result('single',first);
  const second = await attempt(plan.reviewer,'reviewer');
  for (const field of Object.keys(contract.fields)) {
    if (!isDeepStrictEqual(first[field],second[field])) disputed.add(field);
  }
  if (!disputed.size) return result('agreement',first);
  // Distinct prose can meet the same constraints. Retain both validated drafts
  // in receipt order for a human editor, without purchasing a literal tie-break.
  if (openText(contract)) return result('unresolved',null,[first,second]);
  if (!spare) return result('unresolved',null);

  // The third family never receives the earlier answers. A per-field vote
  // could manufacture a combination that none of the three sessions returned.
  const third = await attempt(spare,'judge');
  if (isDeepStrictEqual(third,first) || isDeepStrictEqual(third,second)) return result('majority',third);
  for (const field of Object.keys(contract.fields)) {
    if (!isDeepStrictEqual(first[field],third[field])) disputed.add(field);
  }
  return result('unresolved',null);
}
