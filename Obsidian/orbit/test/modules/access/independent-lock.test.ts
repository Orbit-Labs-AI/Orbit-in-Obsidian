import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { askToEdit, checkAccess, confirmPeople, enforceRules, places, protectPlace, updateRule } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { maintainers, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { pathRules, type PathRule } from "../../../src/contracts/reference.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Refusal, updateSettings, type By, type Module } from "../../../src/kernel/index.ts";
import { createNoteLock } from "../../../src/platform/services/note-lock.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { named } from "../identity/named.ts";
import { home, type Home } from "./home.ts";

const doc = "Work/Plan.md", leaf = "Work/Attachments/Restricted/a.png", free = "Work/Free.md";
const files = { [doc]: "Draft", [leaf]: "bytes", [free]: "Start" };
const acts = ["archive", "delete", "restore"] as const;
function witness(): Module {
  const of = contract({ id: "roster", points: [maintainers], gives: [give(maintainers, { id: "roster.proof", feature: maintainers.feature, data: {} })] });
  const proof: Maintainers = { administrator: () => "ana", maintains: who => who === "ana", maintained: stamp => stamp.by?.person === "ana", people: () => ["ana"], watch: () => () => {} };
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "roster.proof": proof } })) }) };
}
async function pair(t: TestContext) {
  const world = new World(413), hub = new Hub(world);
  const one = async (person: string) => {
    const h = await home(files, { team: true, world, person, only: ["access","document","docmodel","guard","project","task","editor","detail"], more: [witness(), named(new Map([["ana","Ana Hart"],["sam","Sam Wu"],["ben","Ben Lam"]]), person)] });
    t.after(() => h.close());
    await world.finish(h.orbit.part("identity").start());
    return h;
  };
  const ana = await one("ana"), ben = await one("ben");
  ana.orbit.setRole("maintainer");
  await ana.press(updateSettings, { for: "team", set: { [privateFolder.id]: "", [enforceRules.id]: true } });
  const sync = async () => {
    for (const h of [ana,ben,ana,ben]) {
      await world.finish(h.orbit.store.log.settle());
      await world.finish(hub.meet(h, "git"));
      await world.run();
    }
  };
  await sync();
  return { ana, ben, sync };
}
function rule(h: Home) {
  let check: PathRule | undefined;
  const stop = h.orbit.me.items(pathRules, items => { check = items.find(i => i.module === "access")?.code; });
  stop();
  assert.ok(check);
  return (act: typeof acts[number], path: string, by: By = h.orbit.me.by) => {
    const answer = check!(by, act, path, h.orbit.me);
    return answer.yes ? "yes" : answer.code;
  };
}
test("a file lock survives role and caller changes until explicitly cleared", {tags:["access.lock","access.lifecycle-right"]}, async t => {
  const { ana, ben, sync } = await pair(t);
  await ana.protect(doc, { locked: true });
  await sync();
  for (const h of [ana,ben]) for (const action of acts) {
    assert.equal(rule(h)(action, doc), "locked");
    assert.equal(rule(h)(action, doc, h.agent.by), "locked");
    assert.equal(rule(h)(action, free), "yes");
  }
  assert.equal(rule(ben)("delete", "Root.md"), "protected");
  await assert.rejects(ben.press(protectPlace, { path: doc, locked: false }));
  await ana.protect(doc, { locked: false });
  await sync();
  assert.equal(rule(ben)("archive", doc), "yes");
});
test("a restricted attachment inside an otherwise open folder keeps its own rule in both directions", {tags:["access.lifecycle-right"]}, async t => {
  const { ana, ben, sync } = await pair(t);
  await ana.press(updateRule, { path: "Work/Attachments/Restricted", edits: "chosen", editors: {add:["sam"]}, owners: {add:["jo"]} });
  await sync();
  const check = rule(ben);
  for (const act of acts) {
    assert.equal(check(act, leaf), "in-charge");
    assert.equal(check(act, leaf, ben.agent.by), "in-charge");
    assert.equal(check(act, leaf, {person:"sam"}), "yes");
    assert.equal(check(act, leaf, {person:"jo"}), "yes");
    assert.equal(rule(ana)(act, leaf), "yes");
    assert.equal(check(act, doc), "yes");
  }
  for (const action of ["archive", "delete"] as const) {
    assert.equal(check(action, "Work/Attachments"), "in-charge");
    assert.equal(check(action, "Work"), "protected");
  }
});
test("an agent asks the named owner once and cannot grant edit rights through a request", {tags:["access.ask"]}, async t => {
  const { ana, ben, sync } = await pair(t);
  await ana.press(updateRule, { path:"Work", edits:"owners", owners:{add:["sam"]} });
  await sync();
  const may = () => ben.reads.may({ does:"edit", path: doc }, ben.agent.by);
  const denied = may();
  assert.ok(!denied.yes && denied.ask[0] === "sam" && denied.says.en.includes("Sam Wu"));
  const input = { paths:[doc,doc], why:"Amend the totals" };
  const {out} = await ben.world.finish(ben.agent.call(askToEdit,input));
  assert.equal(out.tasks.length, 1);
  const key = out.tasks[0]!, row = ben.orbit.me.get(tasks,key)!;
  assert.deepEqual(row.assignees.map(a=>a.person),["sam"]);
  assert.equal(row.$.made.by?.agent?.id,"alphaino");
  assert.deepEqual((await ben.press(askToEdit, {paths:[doc]})).out, {tasks:[],open:[key]});
  assert.equal(may().yes, false);
  assert.equal(await ben.write(doc,"me"), "in-charge");
  assert.equal([...ben.orbit.me.all(places)].length,1);
});
test("without an owner a request goes to the maintainer and a later lock stops another request", {tags:["access.ask","access.lock"]}, async t => {
  const { ana, ben, sync } = await pair(t);
  await ana.press(updateRule, {path:"Work",edits:"owners"});
  await sync();
  const [key]=(await ben.press(askToEdit,{paths:[doc]})).out.tasks;
  assert.deepEqual(ben.orbit.me.get(tasks,key!)!.assignees.map(a=>a.person),["ana"]);
  await ana.protect("Work", {locked:true});
  await sync();
  await assert.rejects(ben.press(askToEdit,{paths:[doc]}),{code:"locked"});
  assert.equal([...ben.orbit.me.all(tasks)].length,1);
});
test("a solo lock preserves unsaved text across two editors, including a pane changing files, then restores both fields", {tags:["access.lock"]}, async t => {
  const { dom, flushFrames, dispose } = domHost();
  t.after(dispose);
  const events = new Map<string,()=>void>();
  const source = { on(name:string, fn:()=>void) { events.set(name,fn); return name; }, offref(id:string) { events.delete(id); } };
  let extension!: Extension;
  const pages: ReturnType<typeof page>[] = [];
  const app = { vault: source, workspace: { ...source, onLayoutReady(fn:()=>void) {fn();}, iterateAllLeaves(fn:(l:unknown)=>void){for(const view of pages) fn({view});} } };
  const lock = createNoteLock(app as never, one=>{extension=one});
  function page(path:string) {
    const root = dom.document.createElement("div"), contentDOM = dom.document.createElement("div"), title = dom.document.createElement("div"), fields = dom.document.createElement("div");
    root.append(contentDOM,title,fields); dom.document.body.append(root);
    title.setAttribute("contenteditable","true");
    const cm = { contentDOM, dom:root, state:EditorState.create({doc:"Not saved yet", extensions:[extension]}), dispatch(spec:TransactionSpec){this.state=this.state.update(spec).state;} };
    return { file:{path}, getViewType:()=>"markdown", contentEl:root, containerEl:root, editor:{cm}, inlineTitleEl:title, metadataEditor:{containerEl:fields}, data:"Draft" };
  }
  const a=page(doc), b=page(doc);
  pages.push(a,b);
  const h=await home(files,{lock});
  try {
    await h.protect(doc,{locked:true});
    await h.world.run();flushFrames();
    for(const p of [a,b]){
      assert.equal(p.editor.cm.state.readOnly,true);
      for(const userEvent of ["input.paste","input.drop","undo",undefined])p.editor.cm.dispatch({changes:{from:0,insert:"X"},...userEvent && {userEvent}});
      assert.equal(p.editor.cm.state.doc.toString(),"Not saved yet");
      assert.equal(p.inlineTitleEl.getAttribute("contenteditable"),"false");
      assert.ok(p.metadataEditor.containerEl.hasAttribute("inert"));
    }
    b.file.path=free;events.get("file-open")!();await h.world.run();flushFrames();
    assert.equal(b.editor.cm.state.readOnly,false);
    assert.equal(a.editor.cm.state.readOnly,true);
    assert.equal(b.inlineTitleEl.getAttribute("contenteditable"),"true");
    await h.protect(doc,{locked:false});await h.world.run();flushFrames();
    assert.equal(a.editor.cm.state.readOnly,false);
    assert.equal(a.metadataEditor.containerEl.hasAttribute("inert"),false);
  } finally { await h.close(); }
});

test("inherited owner and editor with indistinguishable names require review, not a grant", {tags:["access.previous-assignments"]}, async t => {
  const h = await home(files, { person:"ana", team:true, more:[named(new Map([["first","Tess Rose"],["second","Ｔｅｓｓ Ｒｏｓｅ"]]),"ana")] });
  t.after(()=>h.close());
  h.orbit.setRole("maintainer");
  await h.world.finish(h.orbit.part("identity").start());
  await h.press(updateSettings,{for:"team",set:{[enforceRules.id]:true,[privateFolder.id]:""}});
  const key="place:formerwork";
  await h.world.finish(h.orbit.store.commit({by:{person:"ana"},via:"test",op:"access.import",do:[{
    in:places.id,id:key,made:true,seen:[],old:{from:"team/access",place:"Work",edition:"team",sum:"a".repeat(20)},
    set:{path:"Work",edits:"chosen",locked:false,duty:"","owners/first":true,"editors/second":true}
  }]},h.orbit.me.signal));
  await h.world.run();
  const before=h.orbit.me.get(places,key)!.$.revision;
  await assert.rejects(h.press(confirmPeople,{paths:["Work"]},{expect:before}),{code:"unclear"});
  assert.equal(h.orbit.me.get(places,key)!.$.revision,before);
  for(const person of ["first","second"]) assert.equal((await h.finish(h.orbit.me.call(checkAccess,{path:doc,person}))).may,false);
});

test("a member with a direct path cannot rewrite a rule, and a demoted maintainer cannot save the open form", {tags:["access.change-rule"]}, async t => {
  const {ana,ben,sync}=await pair(t);
  await ana.press(updateRule,{path:"Work",edits:"owners",owners:{add:["sam"]}});
  await sync();
  const stale=[...ana.orbit.me.all(places)][0]!.$.revision;
  const give={path:"Work",edits:"everyone"} as const;
  await assert.rejects(ben.press(updateRule,give),(error:Refusal) => ["not-ready","maintainers"].includes(error.code));
  await ben.world.finish(ben.orbit.part("document").start());
  await ben.world.run();
  await assert.rejects(ben.press(updateRule,give),{code:"maintainers"});
  ana.orbit.setRole(null);
  await ana.world.run();
  await assert.rejects(ana.press(updateRule,give,{expect:stale}),{code:"maintainers"});
  assert.equal([...ana.orbit.me.all(places)][0]!.edits,"owners");
  assert.equal(await ben.write(doc,"me"),"in-charge");
});

test("a choice based on an out-of-date place revision cannot replace newer wording", {tags:["access.change-rule"]}, async t=>{
  const {ana}=await pair(t);
  await ana.press(updateRule,{path:"Work",edits:"owners",owners:{add:["sam"]}});
  const key=[...ana.orbit.me.all(places)][0]!.place;
  const seen=ana.orbit.me.get(places,key)!.$.revision;
  await ana.press(updateRule,{path:"Work",edits:"chosen",editors:{add:["ben"]}},{expect:seen});
  await assert.rejects(ana.press(updateRule,{path:"Work",edits:"everyone"},{expect:seen}),{code:"changed"});
  assert.equal(ana.orbit.me.get(places,key)!.edits,"chosen");
  assert.deepEqual(ana.orbit.me.get(places,key)!.editors,["ben"]);
});
