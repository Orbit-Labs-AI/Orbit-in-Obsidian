import assert from "node:assert/strict";
import {test, type TestContext} from "node:test";
import {collection, contract, operation, implement, json, shape, text, writes, undo, resolveConflict, type Speaker} from "../../../src/kernel/index.ts";
import {sightRule,accessModule} from "../../../src/contracts/access.ts";
import {modules} from "../../../src/modules/index.ts";
import {Device,World} from "../../kit/world/world.ts";
import {Hub} from "../../kit/world/carriers.ts";
const name={en:"Probe",zh:"核查"}, v=text(80), feature="access.sight";
const notes=collection({id:"probe.notes",feature,key:{key:v},shownAs:"title",fields:{title:v,to:v}});
const permits=collection({id:"probe.permits",feature,key:{key:v},fields:{to:v}});
const common={feature,name,what:name,agent:"may"} as const;
const put=operation({...common,id:"probe.put",does:"write",input:shape({key:v,title:v,to:v}),writes:[writes(notes,{create:true,fields:["title","to"]})],says:()=>"save"});
const allow=operation({...common,id:"probe.allow",does:"write",input:shape({to:v}),writes:[writes(permits,{create:true,fields:["to"]})],says:()=>"permit"});
const find=operation({...common,id:"probe.find",does:"read",input:shape({key:v}),output:json(10000)});
const secret="hidden parcel";let tried=0;
const rule=sightRule(notes,(row,by)=>{
  tried++;
  if(row.before.to==="throw")throw Error(secret);
  if(row.before.to==="late")return Promise.resolve(true) as any;
  return by.person==="writer"||by.person===(row.before.to==="permit"?row.other(permits,"gate")?.before.to:row.before.to);
},[permits]);
class Clock extends World { override run(until=this.now+1000){return super.run(until)} }
async function rig(t: TestContext,mode="normal"){
  const w=new Clock(617),hub=new Hub(w);
  const of=contract({id:"probe",name,fixed:true,needs:[accessModule],collections:[notes,permits],gives:mode==="none"?[]:mode==="two"?[rule,{...rule,id:"probe.another"}]:[rule],operations:{put,allow,find}});
  const probe={of,load:async()=>({default:implement(of,()=>({operations:{
    put(tx,{key,title,to}){if(tx.get(notes,key))tx.change(notes,key,{title,to});else tx.create(notes,{title,to},{key})},
    allow(tx,{to}){if(tx.get(permits,"gate"))tx.change(permits,"gate",{to});else tx.create(permits,{to},{key:"gate"})},
    find({key},eye){const rows=[...eye.all(notes)].filter(x=>x.title.includes("parcel"));return {direct:eye.get(notes,key)?.title??null,name:eye.nameOf(key),count:rows.length,cursor:rows[0]?.key??null,source:eye.wrote(notes,key,"title")?.act??null}}
  }}))})};
  const open=async(id:string)=>{const d=new Device(w,[...modules,probe],id);const base=d.setup();d.setup=()=>({...base,workspace:{kind:mode==="solo"?"solo":"team",name:"Test"}}); await d.open(); t.after(()=>d.close());return d};
  const a=await open("writer"),b=await open("reader");
  const send=async(...ds:Device[])=>{for(const d of ds){await w.finish(hub.meet(d,"sync"));await w.finish(d.orbit.caughtUp());await w.run()}};
  const write=async(to:string,key="box",title=secret)=>w.finish(a.orbit.me.call(put,{key,to,title}));
  const grant=async(to:string)=>w.finish(a.orbit.me.call(allow,{to}));
  const read=async(at: Speaker,key="box")=>(await w.finish(at.call(find,{key}))).out as {
    direct: string | null; name: string; count: number; cursor: string | null; source: string | null;
  };
  return {a,b,w,send,write,grant,read,open};
}
test("sight: hidden by key, query and name; no count, cursor or actor leak",async t=>{
 const {a,b,send,write,read}=await rig(t);await write("Bob");await send(a,b);
 const hidden=await read(b.orbit.me);assert.equal((await read(a.orbit.me)).direct,secret);assert.equal(hidden.direct,null);assert.equal(hidden.count,0);assert.equal(hidden.cursor,null);assert.equal(hidden.source,null);assert.notEqual(hidden.name,secret);
 assert.deepEqual(await read(b.orbit.as({person:"reader",agent:{id:"bot"}},"agent")),hidden);
});
test("sight: a late or throwing rule denies without disclosing the exception",async t=>{
 const {a,b,send,write,read}=await rig(t);await write("throw","exception");await write("late");await send(a,b);
 for(const key of ["exception","box"]){const answer=await read(b.orbit.me,key);assert.equal(answer.direct,null);assert.equal(answer.count,0)}
});
test("sight: an open filtered list follows a grant and a withdrawal on another collection",async t=>{
 const {a,b,send,write,grant,w}=await rig(t);await grant("else");await write("permit");await send(a,b);
 const seen:string[][]=[];const stop=b.orbit.me.live(notes,{where:row=>row.title.includes("parcel"),limit:1},rows=>seen.push(rows.map(r=>r.key)));t.after(stop);await w.run();assert.deepEqual(seen.at(-1),[]);
 await grant("reader");await send(a,b);assert.deepEqual(seen.at(-1),["box"]);await grant("else");await send(a,b);assert.deepEqual(seen.at(-1),[]);
});
test("sight: no rule leaves the collection visible",async t=>{const {a,b,send,write,read}=await rig(t,"none");await write("else");await send(a,b);assert.equal((await read(b.orbit.me)).direct,secret)});
test("sight: two rules on one collection disclose nothing even where both answer yes",async t=>{const {a,b,send,write,read}=await rig(t,"two");await write("reader");await send(a,b);assert.equal((await read(b.orbit.me)).direct,null)});
test("sight: alone does not ask the team rule",async t=>{const {a,write,read}=await rig(t,"solo");tried=0;await write("throw");const answer=await read(a.orbit.me);assert.deepEqual({direct:answer.direct,count:answer.count,tried},{direct:secret,count:1,tried:0})});
test("sight: hidden history and a choice made by key neither disclose nor change the record",async t=>{
 const {a,b,w,send,write,read}=await rig(t);const {act}=await write("else");await send(a,b);
 assert.equal(await w.finish(b.orbit.me.asOf(notes,"box",act!)),undefined);
 for(const [op,input] of [[undo,{act}],[resolveConflict,{of:notes.id,key:"box",field:"title",take:act}]] as const) {
   const error=await w.finish(b.orbit.me.call(op as any,input as any,{press:b.orbit.press()})).then(()=>null,error=>error);
   assert.ok(error);assert.ok(!String(error).includes(secret));assert.ok(!JSON.stringify(error).includes(secret));
 }
 assert.equal((await read(a.orbit.me)).direct,secret);
});
test("sight: the first carrier delivery is filtered before a newly opened list is notified",async t=>{
 const {a,b,send,write,w}=await rig(t);const seen:string[][]=[];const stop=b.orbit.me.live(notes,{},rows=>seen.push(rows.map(r=>r.key)));t.after(stop);await w.run();
 await write("else","private");await write("reader","public","parcel");await send(a,b);assert.deepEqual(seen.at(-1),["public"]);assert.ok(!seen.some(rows=>rows.includes("private")));
});