import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdaptiveTask } from '../packages/core/src/adaptive.js';
import { HostProgramTruncated, hostPlan, runHostTeam, validateHostAnswer, type HostCall } from '../packages/core/src/hostTeam.js';
import type { Config, Model } from '../packages/core/src/profiles.js';
import { digest } from '../packages/core/src/security.js';

const gateway = 'https://gateway.example/v1';
const qwen: Model = { id:'qwen-max', family:'tongyi', baseUrl:gateway, apiKeyEnv:'SYNTHETIC_API_KEY' };
const kimi: Model = { ...qwen, id:'moonshot/kimi-k2', family:'moonshotai' };
const glm: Model = { ...qwen, id:'glm-5.4', family:'zhipu' };
const config = (...models:Model[]):Config => ({dataLevel:'public',models});
const task:AdaptiveTask = { id:'tickets',domain:'service',level:'moderate',
  question:'依据最新工单筛选需跟进项，保留顺序并汇总退款金额。', fields:{ids:'string[]',total:'integer'} };
const a = {ids:['a','b'],total:10};
const b = {ids:['b','a'],total:20};
const c = {ids:['b','a'],total:10};
const replies = (...list:Record<string,unknown>[]):HostCall => async (...args)=>{
  assert.equal(args.length,2);
  assert.ok(list.length,'unexpected extra host session');
  return list.shift()!;
};

test('one gateway with different underlying families enables actual blind host roles',async()=>{
  const calls:string[]=[];
  const result=await runHostTeam(config(qwen,kimi,glm),task,'efficiency',async (...args)=>{
    assert.equal(args.length,2);
    const [model,role]=args;
    calls.push(role+'/'+model.family);
    assert.deepEqual(Object.keys(model).sort(),['apiKeyEnv','baseUrl','family','id']);
    return role==='author'?a:b;
  },qwen.id);
  assert.equal(result.tier,3);
  assert.equal(result.reviewMode,'cross_family');
  assert.deepEqual(calls,['author/qwen','reviewer/kimi','judge/glm']);
  assert.deepEqual(result.answer,b);
  assert.equal(result.resolution,'majority');
  assert.deepEqual(result.disputed,['ids','total']);
  assert.equal(result.roles[1].hash,result.roles[2].hash);
  assert.doesNotMatch(JSON.stringify(result),/gateway[.]example|SYNTHETIC_API_KEY|apiKeyEnv|baseUrl/);
});

test('one confirmed program limit can consume the third slot without granting a third vote',async()=>{
  const cfg=config(qwen,kimi,glm);
  const item:AdaptiveTask={...task,domain:'tables'};
  for(const failed of ['author','reviewer']){
    const visited:string[]=[];
    const result=await runHostTeam(cfg,item,'quality',async (m,r)=>{
      const first=visited.length;
      visited.push(m.family);
      if(r===failed&&first===(r==='author'?0:1))throw new HostProgramTruncated();
      return r==='author'?a:b;
    });
    assert.equal(visited.length,3);
    assert.equal(new Set(visited).size,3);
    assert.equal(result.substitution?.role,failed);
    assert.equal(result.substitution?.reason,'length');
    assert.equal(result.resolution,'unresolved');
    assert.equal(result.answer,null);
    assert.deepEqual(result.roles.map(r=>r.role),['author','reviewer']);
    assert.ok(result.roles.every(role=>role.family!==result.substitution?.from));
  }
  let count=0;
  const agreed=await runHostTeam(cfg,item,'quality',async ()=>{
    if(!count++)throw new HostProgramTruncated();
    return a;
  });
  assert.equal(agreed.resolution,'agreement');
  assert.equal(agreed.reviewMode,'cross_family');
  assert.equal(count,3);
});

test('a pinned author, two-family plan or unrelated provider error cannot use the third slot',async()=>{
  for(const variant of ['pinned','two','ordinary','single','direct']){
    let count=0;
    const cfg=variant==='two'?config(qwen,glm):config(qwen,kimi,glm);
    const item:AdaptiveTask={...task,domain:'tables',level:variant==='single'?'routine':'moderate'};
    await assert.rejects(runHostTeam(cfg,item,variant==='single'?'efficiency':'quality',async()=>{
      count++;
      if(variant==='ordinary')throw Error('Incomplete provider response');
      if(variant==='direct')throw Error('Missing host completion');
      throw new HostProgramTruncated();
    },variant==='pinned'?qwen.id:undefined));
    assert.equal(count,1);
  }
});

test('two different keys and URLs for one family still require a separate degraded session',async()=>{
  const clone={...qwen,id:'qwq-32b',family:'qwen',baseUrl:'https://elsewhere.example',apiKeyEnv:'SECOND_API_KEY'};
  const result=await runHostTeam(config(qwen,clone),task,'quality',replies(a,{total:10,ids:['a','b']}));
  assert.equal(result.tier,1);
  assert.equal(result.reviewMode,'same_family_degraded');
  assert.equal(result.resolution,'agreement');
  assert.deepEqual(result.roles.map(r=>r.role),['author','reviewer']);
  assert.equal(result.roles[0].hash,result.roles[1].hash);
  assert.deepEqual(result.answer,a);
});

test('Tier 2 never discloses competing answers or breaks its own tie',async()=>{
  const cfg=config(kimi,qwen);
  const result=await runHostTeam(cfg,task,'quality',replies(a,b));
  assert.equal(result.tier,2);
  assert.equal(result.reviewMode,'cross_family');
  assert.deepEqual(result.roles.map(r=>r.family),['qwen','kimi']);
  assert.equal(result.resolution,'unresolved');
  assert.equal(result.nextAction,'add_third_family');
  assert.ok(!('alternatives' in result));
  assert.equal(result.answer,null);
  assert.equal(result.needsHumanReview,true);
  assert.deepEqual(result.disputed,['ids','total']);
  const same=await runHostTeam(config(glm),task,'quality',replies(a,c));
  assert.equal(same.answer,null);
  assert.equal(same.reviewMode,'same_family_degraded');
  assert.equal(same.nextAction,'add_third_family');
  assert.deepEqual(same.disputed,['ids']);
});

test('third family is conditional and votes only on full answers',async()=>{
  const cfg=config(qwen,kimi,glm);
  const agreed=await runHostTeam(cfg,task,'quality',replies(a,a));
  assert.equal(agreed.roles.length,2);
  assert.equal(agreed.resolution,'agreement');
  assert.equal('nextAction' in agreed,false);
  const split=await runHostTeam(cfg,task,'quality',replies(a,c,b));
  // c wins a vote by field but no complete answer has a majority.
  assert.equal(split.roles.length,3);
  assert.equal(split.nextAction,'human_tiebreak');
  assert.deepEqual(split.disputed,['ids','total']);
  assert.equal(split.answer,null);
  assert.ok(!('alternatives' in split));
  assert.equal(split.needsHumanReview,true);
  const kept=await runHostTeam(cfg,task,'quality',replies(a,b,a));
  assert.deepEqual(kept.answer,a);
  assert.equal('nextAction' in kept,false);
});

test('only routine efficiency cases can omit review, and pinned authors do not disable escalation',async()=>{
  const speed:Model={...glm,speedClass:'fast'};
  const strong:Model={...qwen,speedClass:'flagship'};
  const cfg=config(strong,speed,kimi);
  const easy:AdaptiveTask={...task,level:'routine'};
  const single=await runHostTeam(cfg,easy,'efficiency',replies(a));
  assert.equal(single.resolution,'single');
  assert.equal(single.reviewMode,null);
  assert.equal(single.roles[0].model,speed.id);
  assert.equal(hostPlan(cfg,easy,'quality').reviewRequired,true);
  assert.equal(hostPlan(cfg,task,'efficiency').author.id,strong.id);
  const locked=hostPlan(cfg,task,'efficiency',speed.id);
  assert.equal(locked.author.id,speed.id);
  assert.equal(locked.reviewRequired,true);
  assert.notEqual(locked.author.family,locked.reviewer.family);
  assert.notEqual(locked.judge?.family,locked.reviewer.family);
});

test('confidential tasks exclude cloud models and unidentified weights never increase tier',()=>{
  const local:Model={id:'private:8b',family:'ollama',local:true,baseUrl:'http://127.0.0.1:11434/v1'};
  const cfg=config(local,glm,qwen);
  const closed:Config={...cfg,dataLevel:'confidential'};
  assert.throws(()=>hostPlan(closed,task,'quality',glm.id));
  assert.throws(()=>hostPlan({...closed,models:[qwen]},task,'quality'));
  assert.equal(hostPlan(closed,task,'quality').tier,1);
  const named=hostPlan(cfg,task,'quality');
  assert.deepEqual(named.families,['glm','qwen']);
  assert.equal(named.judge,null);
  const unknown=hostPlan(cfg,task,'quality',local.id);
  assert.equal(unknown.tier,1);
  assert.equal(unknown.reviewer.id,local.id);
  assert.equal(unknown.reviewMode,'same_family_degraded');
});

test('family conflicts, ambiguous pins, unapproved fields and program examples fail before a host is started',async()=>{
  let started=0;
  const call=async()=>{started++;return a;};
  await assert.rejects(runHostTeam(config({...glm,family:'qwen'}),task,'quality',call));
  await assert.rejects(runHostTeam(config(qwen),task,'quality',call,kimi.id));
  await assert.rejects(runHostTeam(config(qwen,{...qwen,baseUrl:'https://second.example'}),task,'quality',call,qwen.id));
  await assert.rejects(runHostTeam(config(qwen),{...task,question:'sk-'+'x'.repeat(20)},'quality',call));
  const unexpected={...task,expected:a};
  await assert.rejects(runHostTeam(config(qwen),unexpected,'quality',call));
  await assert.rejects(runHostTeam(config(qwen),{...task,domain:'logic',examples:[{rows:[],output:a}]},'quality',call),/program/);
  assert.equal(started,0);
});

test('strict types, text constraints and secret checks apply to every role',async()=>{
  const prose:AdaptiveTask={id:'news',domain:'writing',level:'routine',question:'拟一条通知',fields:{text:'string'},
    textRules:{min:4,max:8,starts:'通知',include:['好'],exclude:['禁']}};
  for (const invalid of [{ids:['a']},{...a,total:'10'},{...a,proof:true},{...a,ids:Array(3)},
    {...a,ids:['sk-'+'a'.repeat(20)]},{...a,ids:['z'.repeat(28000)]}]) {
    assert.throws(()=>validateHostAnswer(task,invalid),/Invalid or sensitive/);
  }
  const good={text:'通知您好'};
  const cfg=config(glm,kimi,qwen);
  const invalid={text:'通知好禁'};
  await assert.rejects(runHostTeam(cfg,prose,'quality',replies(invalid)),/Invalid or sensitive/);
  await assert.rejects(runHostTeam(cfg,prose,'quality',replies(good,invalid)),/Invalid or sensitive/);
  await assert.rejects(runHostTeam(cfg,task,'quality',replies(a,b,invalid)),/Invalid or sensitive/);
  const result=await runHostTeam(cfg,prose,'quality',replies(good,good));
  assert.equal(result.needsHumanReview,true);
  assert.equal(result.resolution,'agreement');
  assert.ok(!('alternatives' in result));
});

test('independent prose drafts remain available in role order without a third-family text vote',async()=>{
  const first={text:'通知您好'};
  const second={text:'通知你好'};
  const prose:AdaptiveTask={id:'notice',domain:'writing',level:'moderate',question:'撰写简短通知。',fields:{text:'string'}};
  const constrained:AdaptiveTask={...prose,domain:'service',textRules:{min:4,max:6,include:['好'],exclude:[]}};
  for(const item of [prose,constrained]){
    for(const cfg of [config(qwen),config(qwen,glm),config(qwen,glm,kimi)]){
      assert.equal(hostPlan(cfg,item,'quality').judge,null);
      const result=await runHostTeam(cfg,item,'quality',replies(first,second));
      assert.equal(result.answer,null);
      assert.equal(result.needsHumanReview,true);
      assert.equal(result.resolution,'unresolved');
      assert.equal(result.nextAction,'human_edit_alternatives');
      assert.deepEqual(result.roles.map(r=>r.role),['author','reviewer']);
      assert.deepEqual(result.disputed,['text']);
      assert.deepEqual(result.alternatives,[first,second]);
      assert.deepEqual(result.alternatives?.map(digest),result.roles.map(r=>r.hash));
    }
  }
  const single=await runHostTeam(config(glm),{...prose,level:'routine'},'efficiency',replies(first));
  assert.deepEqual(single.answer,first);
  assert.equal(single.needsHumanReview,true);
  assert.ok(!('alternatives' in single));
});

test('blank writing is invalid even with permissive text rules or a nonempty title',async()=>{
  const prose:AdaptiveTask={id:'notice',domain:'writing',level:'routine',question:'写通知',fields:{title:'string',text:'string'}};
  for(const text of ['',' \t\r\n','　','\u200b\u2060']){
    const blank={title:'通知',text};
    assert.throws(()=>validateHostAnswer(prose,blank),/Invalid or sensitive/);
    const constrained:AdaptiveTask={...prose,domain:'service',textRules:{min:0,max:16,include:[],exclude:[]}};
    await assert.rejects(runHostTeam(config(qwen,glm,kimi),constrained,'quality',
      replies({title:'通知',text:'下午闭馆'},blank)),/Invalid or sensitive/);
  }
  assert.throws(()=>validateHostAnswer({...prose,fields:{body:'string'}},{body:' \n'}));
  assert.doesNotThrow(()=>validateHostAnswer({...prose,domain:'reading'},{title:'',text:''}));
});

test('a failed reviewer does not release the author draft and later calls cannot mutate earlier votes',async()=>{
  const cfg=config(qwen,kimi);
  await assert.rejects(runHostTeam(cfg,task,'quality',async (_,role)=>{
    if(role==='reviewer')throw Error('review unavailable');
    return a;
  }),/review unavailable/);
  const shared=structuredClone(a);
  const result=await runHostTeam(cfg,task,'quality',async (model,role)=>{
    model.family='local';
    if(role==='reviewer')shared.total++;
    return shared;
  });
  assert.equal(result.answer,null);
  assert.deepEqual(result.disputed,['total']);
  assert.deepEqual(result.roles.map(r=>r.family),['qwen','kimi']);
});
