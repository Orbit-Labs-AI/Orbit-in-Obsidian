import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createMember, folderMoves, identityModule, identitySeed, join, memberFolder, memberFolders, members, takeFolder, thisDevice, updateFolders, type Members, type ThisDevice } from "../../../src/contracts/identity.ts";
import { files, filesChanged, offer, Refusal, updateSettings, type FileInfo, type Files, type Module, type Setup } from "../../../src/kernel/index.ts";
import { followed, foldersFor, MARKER, renamed } from "../../../src/modules/identity/team/folders/place.ts";
import { device } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

const ROOT = "团队/成员与分工", WEEKLY = "团队/进展汇报/周报";
const identity: Module = { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") };

/** A vault with folders. `before` and `after` stand for what can happen around a move: a crash, a refusal, somebody else. */
class Vault implements Files {
  readonly texts = new Map<string, string>();
  readonly empty = new Set<string>();
  readonly moves: [string, string][] = [];
  before: (from: string, to: string) => void = () => {};
  after: (from: string, to: string) => void = () => {};
  told: (from: string, to: string) => Promise<void> = async () => {};
  #folders(): Set<string> {
    const all = new Set(this.empty);
    for (const path of [...this.texts.keys(), ...this.empty]) for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) all.add(path.slice(0, at));
    return all;
  }
  *all(): Iterable<FileInfo> {
    for (const path of this.#folders()) yield { path, bytes: 0, changed: 1, folder: true };
    for (const [path, text] of this.texts) yield { path, bytes: text.length, changed: 1, folder: false };
  }
  get(path: string) { return [...this.all()].find(one => one.path === path); }
  async read(path: string) { return this.texts.get(path)!; }
  async bytes(path: string) { return new TextEncoder().encode(this.texts.get(path)); }
  async write(path: string, seen: string | null, text: string) { if (seen === null && this.texts.has(path)) return false; this.texts.set(path, text); return true; }
  put(from: string, to: string) {
    for (const [path, text] of [...this.texts]) if (path.startsWith(`${from}/`)) { this.texts.delete(path); this.texts.set(to + path.slice(from.length), text); }
    if (this.empty.delete(from)) this.empty.add(to);
  }
  async move(from: string, to: string) {
    this.before(from, to);
    if (this.get(to)) return false;
    this.put(from, to);
    this.moves.push([from, to]);
    this.after(from, to);
    await this.told(from, to);
    return true;
  }
  async trash() {}
}

class Home extends Desk {
  readonly vault = new Vault();
  readonly #secrets = projection();
  readonly #kind: "team" | "solo";
  #host!: ThisDevice;
  list!: Members;
  constructor(kind: "team" | "solo" = "team") { super(new World(), undefined, true, [identity]); this.#kind = kind; }
  override setup(): Setup {
    const base = super.setup();
    return { ...base, workspace: { kind: this.#kind, name: "Harbour" }, services: [
      ...base.services!, offer(files, { for: () => this.vault }), offer(thisDevice, this.#host), offer(identitySeed, { name: "Mac", form: "computer", called: "" }),
    ] };
  }
  override host() { return { ...super.host(), device: { id: this.#host.id } }; }
  async start(texts: Readonly<Record<string, string>> = {}) {
    for (const [path, text] of Object.entries(texts)) if (text || !path.endsWith("/")) this.vault.texts.set(path, text); else this.vault.empty.add(path.slice(0, -1));
    return this.again();
  }
  async again() {
    this.#host ??= await device(this.#secrets);
    await this.open();
    if (this.#kind === "team") await new Promise<void>(done => { this.orbit.me.items(members, ([item]) => { if (item?.code) { this.list = item.code; done(); } }); void this.world.run(); });
    await this.world.run();
    return this;
  }
  /** Orbit ends in the middle of what it does, and is started again on the same files. */
  async crashed() { this.cut("killed"); this.vault.before = this.vault.after = () => {}; return this.again(); }
  async call(name: string, as?: string) { await this.world.finish(this.orbit.me.call(join, { name, ...as && { as } }, { press: this.orbit.press() })); await this.world.run(); return this; }
  async named(name: string, username = "alice") {
    await this.world.finish(this.orbit.me.call(createMember, { members: [{ name, username }] }));
    return this.call(name, `gh-${username}`);
  }
  /** The host tells that somebody has moved these folders. */
  async told(moved: readonly (readonly [string, string])[]) {
    await this.tell({ files: [], moved: moved.map(([from, to]) => ({ from, to, folder: true, origin: { is: "typed" } })) });
    await this.world.run();
  }
  get folders() { const key = this.list.list().find(one => one.me)?.key; return key ? [this.list.folder(key, "own"), this.list.folder(key, "weekly")] : []; }
  get pending() { return [...this.orbit.me.all(folderMoves)].filter(one => one.to).length; }
}
import { Seat } from "./seats.ts";
import type { TestContext } from "node:test";
import { comparison } from "../../../src/modules/identity/team/devices/view.ts";
async function seat(t: TestContext, name: string, team = true) {
  const at = await Seat.at(name, { team });
  t.after(async () => {
    await at.orbit.close();
    assert.deepEqual(at.orbit.problems.map(p => p.where), []);
  });
  let roster: Members | undefined;
  const off = at.orbit.me.items(members, list => { roster = list[0]?.code; });
  await at.rest();
  off();
  if (team) assert.ok(roster);
  return Object.assign(at, { roster });
}

type Control = { props: { label?: readonly string[]; checked?: { value: boolean }; blocked?: unknown; onPress?: (from: object) => Promise<void> } };

async function review(at: Awaited<ReturnType<typeof seat>>, source: string) {
  const surface = { stay: at.orbit.me, screen: { pressed: () => at.orbit.press() } };
  const ui = comparison(surface as unknown as Parameters<typeof comparison>[0], at.roster!, () => {});
  const rows = await at.devices();
  ui.prepare(rows);
  return () => {
    const page = ui.draw(rows, at.identity.here(), source);
    const children = (page.props as { children: (Control | false)[] }).children;
    return children.filter((child): child is Control => !!child);
  };
}

import { people, createGroup, updateGroup, updateMember, deleteMember, known, trustDevice, removeDevice } from "../../../src/contracts/identity.ts";
import { undo } from "../../../src/kernel/index.ts";
import { meet } from "./seats.ts";

test("review: a colleague's existing login is named and bound only by the explicit colleague press", async t => {
  const m=await seat(t,"Mac"), p=await seat(t,"Pad");
  await m.press(createMember,{members:[{name:"Bob",username:"bob"}]}); await meet(m,p);
  await p.press(join,{as:"gh-bob",name:"Bob"}); await meet(m,p);
  assert.ok(p.identity.mine().includes("gh-bob")); assert.equal(p.identity.here().called,"Bob");
  assert.equal(m.identity.owner(p.host.key!),null);
  const draw=await review(m,p.host.key!);
  const check=draw().find(c=>c.props.checked)?.props.checked;
  assert.ok(check&&!check.value); check.value=true;
  const accept=draw().find(c=>c.props.label?.[1]==="Confirm as devices of Bob")?.props.onPress;
  assert.ok(accept); await accept({event:{}}); await m.rest();
  assert.equal(m.orbit.me.get(known,p.host.key!)?.whose,"gh-bob");
  assert.ok(!m.identity.mine().includes("gh-bob"));
  await assert.rejects(m.press(updateMember,{person:"gh-bob",name:"Rob"}));
});

test("review: the second device cannot overwrite confirmed evidence or become mine by claiming someone else's entry", async t => {
  const m=await seat(t,"Mac"), b=await seat(t,"Ben"), c=await seat(t,"Other");
  await b.press(join,{name:"Ben"}); await meet(m,b,c);
  await m.press(trustDevice,{key:b.host.key!,person:b.person});
  await c.press(trustDevice,{key:b.host.key!}); await c.press(join,{as:b.person,name:"Sam"}); await meet(c,m,b);
  assert.equal(m.roster!.of(b.person)?.name,"Ben");
  assert.equal(m.roster!.of(c.person)?.stands,"disputed");
  assert.equal(m.identity.byline({by:{person:c.person},device:c.host.id}).person,null);
  assert.deepEqual(m.identity.mine(),[m.person]); assert.equal(b.identity.here().called,"Ben");
});

test("review: undo and rejoin uses a new key; reviving a distinct old member cannot grant his identity", async t => {
  const a=await seat(t,"Mac"), b=await seat(t,"Pad");
  const first=await a.orbit.me.call(join,{name:"Ren"},{press:a.orbit.press()});await a.rest();
  await a.press(undo,{act:first.act!});
  const next=await a.press(join,{name:"Ren"});
  assert.notEqual(next.person,first.out.person);
  assert.equal(a.roster!.of(next.person)?.me,true);
  await b.press(createMember,{members:[{name:"Ada",username:"ada"}]});
  await meet(a,b);
  const del=await b.orbit.me.call(deleteMember,{person:"gh-ada"},{expect:b.orbit.me.get(people,"gh-ada")!.$.revision}); await b.rest(); await meet(a,b);
  const res=await a.press(createMember,{members:[{name:"Other Ada",username:"ada"}]});
  const other=res.added[0]!; assert.notEqual(other,"gh-ada");
  const c=await seat(t,"Third");await meet(a,c);
  await c.press(join,{as:other,name:"Other Ada"});
  await b.press(undo,{act:del.act!}); await b.press(join,{as:"gh-ada",name:"Ada"});
  await meet(b,c);
  assert.ok(!c.identity.mine().includes("gh-ada"),"the revived gh-ada belongs to the other device");
});

test("review: concurrent additions to a group and past names survive; nobody can reuse a group's name", async t => {
  const a=await seat(t,"One"), b=await seat(t,"Two");
  await a.press(createMember,{members:[{name:"Ada",username:"ada"},{name:"Bob",username:"bob"},{name:"Cate",username:"cate"}]});
  const {group}=await a.press(createGroup,{name:"Tools",members:["gh-ada"]}); await meet(a,b);
  await a.press(updateGroup,{group,add:["gh-bob"]}); await b.press(updateGroup,{group,add:["gh-cate"]}); await meet(a,b);
  assert.deepEqual(a.roster!.groups().find(g=>g.key===group)?.members.slice().sort(),["gh-ada","gh-bob","gh-cate"]);
  await assert.rejects(a.press(createMember,{members:[{name:"TOOLS",username:"tools"}]}));
});

test("review: a solo workspace never reads member folders or offers team membership", async t => {
  const home=new Home("solo");
  let scans=0;const all=home.vault.all.bind(home.vault);home.vault.all=()=>{scans++;return all()};
  await home.start();t.after(()=>home.close());
  assert.equal(scans,0);assert.equal(home.vault.moves.length,0);
  assert.throws(()=>[...home.orbit.me.all(memberFolders)],/not open here/);
  await assert.rejects(home.call("Me")); assert.equal(scans,0);
});

test("review: an explicit claim cannot capture the populated subfolder of another person's recorded folder", async t => {
  const h=await new Home().start({"Other/Alice (@alice)/plan.md":"not mine"}); t.after(()=>h.close());
  await h.named("Alice");
  await h.world.finish(h.orbit.me.call(createMember,{members:[{name:"Ben",username:"ben"}]}));
  await h.world.finish(h.orbit.me.call(updateFolders,{folders:[{person:"gh-ben",own:"Other"}]})); await h.world.run();
  assert.equal(h.orbit.me.get(memberFolders,"gh-ben")?.own,"Other");
  const claim=()=>h.world.finish(h.orbit.me.call(takeFolder,{which:"own",path:"Other/Alice (@alice)"},{press:h.orbit.press()}));
  try { await claim(); } catch(error) { assert.equal((error as {code:string}).code,"theirs"); }
  await h.call("Alicia");
  assert.deepEqual([...h.vault.texts], [["Other/Alice (@alice)/plan.md","not mine"]]);
});

test("review: a blocked weekly destination leaves both source folders untouched", async t => {
  const h=await new Home().start(); t.after(()=>h.close());await h.named("Alice");
  const [home,week]=h.folders; assert.ok(home&&week);
  h.vault.texts.set(home+"/personal.md","home");h.vault.texts.set(week+"/report.md","week");
  const block=week.replace("Alice","Alicia")+"/occupied.md"; h.vault.texts.set(block,"unrelated");
  await h.call("Alicia");
  assert.equal(h.vault.texts.get(block),"unrelated");assert.equal(h.vault.texts.get(home+"/personal.md"),"home");assert.equal(h.vault.texts.get(week+"/report.md"),"week");
});

test("review: a real move acknowledged only by disk before shutdown is recovered on reopen", async t => {
  const h=await new Home().start();t.after(()=>h.close());await h.named("Alice");
  const [home,week]=h.folders; assert.ok(home&&week);
  h.vault.texts.set(home+"/personal.md","home");h.vault.texts.set(week+"/report.md","week");
  let cuts=0;h.vault.after=()=>{cuts++;throw Error("cut after disk move")};
  await h.call("Alicia");assert.ok(cuts>0);await h.crashed();
  assert.equal(h.vault.texts.get(home.replace("Alice","Alicia")+"/personal.md"),"home");
  assert.equal(h.vault.texts.get(week.replace("Alice","Alicia")+"/report.md"),"week");
  assert.equal(h.pending,0);assert.equal(h.vault.texts.size,2);
});
