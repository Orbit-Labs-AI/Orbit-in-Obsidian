import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conclude, getDecision, propose, proposals, reopenDecision, correctWording } from '../../../src/contracts/decision.ts';
import { createTask, tasks, updateTask, finishTask, type TaskKey } from '../../../src/contracts/task.ts';
import { undo, agentEntry, type Context, type Caller, type Of, type Operation, type ActId } from '../../../src/kernel/index.ts';
import { desk, hands } from './fixture.ts';

async function fixture() {
  const agents: {open: (from: Caller) => ReturnType<ReturnType<typeof hands>["open"]>}[] = [];
  const {of} = hands().module;
  const both = { of, load: async () => ({ default: (context: Context) => {
    agents.push({open: from=>context.use(agentEntry).open({from, answer:{at:'own-chat'}, agent:{id:'alphaino'}, signal:new AbortController().signal,bounds:()=>({yes:true})})});
    return {};
  } }) };
  const team = await desk({quorum:2},[both]);
  const {a,b,decision,world,start,meet} = team;
  await start(); await a.cast(0); await b.cast(1); await meet();
  const advance = world.run.bind(world);
  world.run = (until=world.now+300) => advance(until);
  const row = await a.get();
  const draft = {decision, wording:row.wording, review:row.revision, outcome:[row.options[0]!.id],reason:'unpublished reason', apply:{create:['private follow up']}};
  const finish = async () => {await a.end();await world.run(world.now+120000);await meet();assert.equal((await a.get()).state,'tie')};
  const run = (side=a,i=0) => {const agent = agents[i]!.open(side.me);return <I,O>(op:Operation<I,O>,value:NoInfer<I>) => world.finish(agent.call(op,value))};
  const task = async (title:string) => (await a.call(createTask,{title,related:[decision]})).out.tasks[0]!;
  const act = async (row: Awaited<ReturnType<typeof a.get>>, data: Of<typeof conclude.input>=draft) => a.call(conclude,{...data,review:row.revision,preparedBy:{agent:'alphaino'}},{expect:[row.revision]});
  return {...team, draft, finish, run, task, act};
}

test('private agent draft is isolated on disk, across sync, and after account switch; owner can undo revisions',async()=>{
  const {a,b,run,meet,decision,open,draft,finish}=await fixture();
  const before = await b.get();
  const {act} = await run()(propose,draft); assert.ok(act);
  const own = [...a.me.all(proposals)][0]!; assert.ok(own.$.private);
  assert.equal((await a.get()).proposal,undefined);
  await meet(); assert.deepEqual(await b.get(),before);
  const log = (name:string) => a.device.disk.names(name).map(p=>a.device.disk.peek(p)).join('');
  assert.ok(a.device.local.names().some(p=>a.device.local.peek(p)!.includes('unpublished reason')));
  assert.match(log('log'),/Which press/);
  assert.doesNotMatch(log('log'),/unpublished reason|private follow up|decision\.proposals|decision\.propose/);
  const check = async (side:typeof a,i:number) => {
    assert.equal([...side.me.all(proposals)].length,0);
    assert.ok(!side.me.get(proposals,own.key));
    assert.equal((await side.get()).proposal,undefined);
    assert.equal((await run(side,i)(getDecision,{decision})).out.proposal,undefined);
    const refuse = async (call: typeof side.call | ReturnType<typeof run>, key: string) => call(undo,{act:key as ActId}).then(()=>null,e=>e.code);
    for (const call of [side.call,run(side,i)]){
      const denied = await refuse(call,act);
      assert.ok(denied); assert.deepEqual(denied,await refuse(call,'x'.repeat(act.length)));
    }
  };
  await check(b,1);
  const edit = await a.call(propose,{...draft,reason:'new unpublished reason'});
  await a.call(undo,{act:edit.act!});
  assert.equal([...a.me.all(proposals)][0]!.answer.reason,draft.reason);
  await finish(); assert.equal((await a.get()).proposal?.reason,draft.reason);
  assert.equal((await run()(getDecision,{decision})).out.proposal,undefined);
  await a.device.close();
  const orig=a.device.setup.bind(a.device);
  a.device.setup=()=>({...orig(),person:'bob'});
  const switched = await open('bob',a.device);
  await check(switched,2);await switched.device.close();
  a.device.setup=orig;
  const back=await open('ann',a.device);
  assert.equal((await back.get()).proposal?.reason,draft.reason);
});

test('two independent agent drafts on one decision do not collide or confer decision rights',async()=>{
  const {a,b,run,meet,decision,draft,finish,act}=await fixture();
  await run()(propose,draft);
  const bob=run(b,1);await bob(propose,{...draft,reason:'bob only'});
  await meet();await finish();
  const shown=await a.get();
  assert.equal(shown.proposal?.reason,draft.reason); assert.equal((await b.get()).proposal,undefined);
  assert.deepEqual([...b.me.all(proposals)].map(p=>p.answer.reason),['bob only']);
  await assert.rejects(b.call(conclude,{...draft,review:shown.revision}),{code:'tied'});
  await assert.rejects(run()(conclude,{...draft,review:shown.revision}),{code:'person-only'});
  const {apply: _apply, ...manual} = draft;
  const done=await act(shown,{...manual,reason:'human version'});
  await meet();const row=await b.get();
  assert.equal(row.outcome!.by.person,'ann');assert.equal(row.outcome!.by.agent,null);assert.equal(row.outcome!.preparedBy!.agent,'alphaino');
  await assert.rejects(run()(reopenDecision,{decision}),{code:'person-only'});
  await assert.rejects(run()(undo,{act:done.act!}));
  assert.ok((await a.get()).outcome);
});

test('old wording cannot be used; original private draft does not follow the correction',async()=>{
  const {a,b,run,meet,decision,draft}=await fixture();
  await run()(propose,draft);
  await a.call(correctWording,{decision,wording:draft.wording,question:'Which printing press?'});
  await meet();
  await assert.rejects(a.call(conclude,draft),{code:'reworded'});
  await assert.rejects(b.call(propose,draft),{code:'reworded'});
  assert.equal([...a.me.all(proposals)][0]!.answer.reason,draft.reason);
});

test('deciding cannot silently cancel a task that was retitled and started on a second device',async()=>{
  const {a,run,open,task,meet,draft,finish,act}=await fixture();
  const key=await task('Compare quotes');
  const plan={...draft,apply:{cancel:[key]}};
  await run()(propose,plan);await finish();
  const shown=await a.get(); assert.deepEqual(shown.proposal!.apply,plan.apply);
  const other=await open('ann');await meet(a,other);
  await other.call(updateTask,{tasks:[key],set:{title:'Order the chosen press'},status:'in-progress'});
  await meet(a,other);assert.equal(a.me.get(tasks,key)!.status,'in-progress');
  assert.equal((await a.get()).revision,shown.revision);
  const accepted=await act(shown,plan).then(()=>true,e=>{assert.match(e.code,/changed|stale|unrelated/);return false});
  assert.deepEqual([accepted,(await a.get()).state,a.me.get(tasks,key)!.title,a.me.get(tasks,key)!.status],[false,'tie','Order the chosen press','in-progress']);
});

test('a now finished follow-up aborts a decide without leaving other effects',async()=>{
  const {a,task,draft,run,finish,act}=await fixture();
  const first=await task('Paper'),second=await task('Ink');
  const plan={...draft,apply:{start:[first],cancel:[second]}};
  await run()(propose,plan);await finish();
  const shown=await a.get();
  await a.call(finishTask,{tasks:[second]},{expect:a.me.get(tasks,second)!.$.revision});
  await assert.rejects(act(shown,plan));
  assert.deepEqual([(await a.get()).state,a.me.get(tasks,first)!.status,a.me.get(tasks,second)!.status],['tie','todo','done']);
});

test('Undo after restart retains an unrelated task and new title while reversing the decision and follow-ups',async()=>{
  const {a,b,task,draft,run,finish,act,open,meet}=await fixture();
  const first=await task('Paper'), second=await task('Ink'),other=await task('Letters');
  const plan={...draft,apply:{start:[first],cancel:[second],create:['Ship it']}};
  await run()(propose,plan);await finish(); const shown=await a.get();
  const done=await act(shown,plan);await meet();
  assert.equal((await b.get()).state,'applied');
  const again=await open('ann');await meet(a,again);
  await again.call(updateTask,{tasks:[first],set:{title:'Colored paper'}});
  await again.call(updateTask,{tasks:[other],status:'in-progress'});await meet(a,again);
  await a.device.close(); const back=await open('ann',a.device);
  await back.call(undo,{act:done.act!});await meet(back,b);
  for (const x of [back,b]){
    const get=(k:TaskKey)=>x.me.get(tasks,k)!;
    assert.deepEqual([(await x.get()).state,get(first).title,get(first).status,get(second).status,get(other).status,[...x.me.all(tasks)].length],['tie','Colored paper','todo','todo','in-progress',3]);
  }
});

test('unprepared manual decide must not name an agent who did not prepare it',async()=>{
  const {a,draft,finish}=await fixture();await finish();
  const row=await a.get();assert.equal(row.proposal,undefined);
  await a.call(conclude,{...draft,review:row.revision,preparedBy:{agent:'other-helper'}});
  assert.equal((await a.get()).outcome?.preparedBy,undefined);
});

test('Undo of a human edit restores agent attribution with agent words',async()=>{
  const {a,draft,run,finish}=await fixture();
  await run()(propose,draft);
  const before=await a.get();
  const edit=await a.call(propose,{...draft,reason:'human edit',review:before.revision});
  await a.call(undo,{act:edit.act!});
  await finish();
  const row=await a.get();
  assert.equal(row.proposal!.reason,draft.reason);
  assert.equal(row.proposal!.by.agent,'alphaino');
});
