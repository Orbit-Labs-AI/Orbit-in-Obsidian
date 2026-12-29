import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createMember, folderMoves, identityModule, identitySeed, join, memberFolder, memberFolders, members, takeFolder, thisDevice, updateFolders, type Members, type ThisDevice } from "../../../src/contracts/identity.ts";
import { files, filesChanged, offer, Refusal, updateSettings, type FileInfo, type Files, type Module, type Setup } from "../../../src/kernel/index.ts";
import { followed, foldersFor, MARKER, renamed, standing } from "../../../src/modules/identity/team/folders/place.ts";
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
const both = (name: string) => [`${ROOT}/${name}`, `${WEEKLY}/${name}`];

test("a child alone preserves the full decomposed spelling of the member folder when joining", { tags: ["identity.member-folders"] }, async t => {
  const parent = `${ROOT}/Cafe\u0301 (@alice)`, child = `${parent}/子文件夹`;
  const home = new Home();
  home.vault.all = function* () { yield { path: child, bytes: 0, changed: 1, folder: true }; };
  await home.start();
  t.after(() => home.close());
  await home.named("Caf\u00e9");
  assert.equal(standing(home.vault.all(), parent.normalize("NFC"))?.path, parent);
  assert.equal(home.orbit.me.get(memberFolders, "gh-alice")?.own, parent);
});

test("the paths are those of dev.23; who has no username gets a folder under his name", { tags: ["identity.member-folders"] }, () => {
  assert.deepEqual(foldersFor("gh-alice", "Alice Chen", ROOT, `${WEEKLY}/{name}`), { own: `${ROOT}/Alice Chen (@alice)`, weekly: `${WEEKLY}/Alice Chen (@alice)` });
  assert.deepEqual(foldersFor("p-1", "陈东", "Team", "{member}/Weekly"), { own: "Team/陈东", weekly: "Team/陈东/Weekly" });
  assert.equal(renamed("Moved/Alice Chen (@alice)", "gh-alice", "阿青 同学", []), "Moved/阿青 同学 (@alice)", "beside where it stands now");
  for (const name of ["alice chen", "Ａｌｉｃｅ Chen"]) assert.equal(renamed("T/Alice Chen (@alice)", "gh-alice", name, []), "T/Alice Chen (@alice)", "the spelling of the folder stays");
  assert.equal(renamed("T/My own corner", "gh-alice", "Ada", ["Alice"]), "T/My own corner", "a name that he gave it himself stays");
  assert.deepEqual([renamed("T/Lin", "p-1", "Wei", ["Lin"]), renamed("T/Lin", "p-1", "Wei", [])], ["T/Wei", "T/Lin"]);
});

test("pages that were moved outside of Orbit tell where their folder went only if they all agree", { tags: ["identity.member-folders"] }, () => {
  const went = (...all: [string, string][]) => followed("T/Ada", all.map(([from, to]) => ({ from, to })));
  assert.equal(went(["T/Ada/a.md", "People/Ada/a.md"], ["T/Ada/x/b.md", "People/Ada/x/b.md"], ["T/Bob/c.md", "Q/c.md"]), "People/Ada");
  assert.equal(went(["T/Ada/a.md", "People/Ada/a.md"], ["T/Ada/b.md", "Else/b.md"]), null);
  assert.equal(went(["T/Ada/a.md", "T/Ada old/renamed.md"]), null);
});

test("joining gives me my two places at once, and no empty folder is made; a restart changes nothing", { tags: ["identity.member-folders"] }, async () => {
  const one = await new Home().start();
  assert.deepEqual([...one.orbit.me.all(memberFolders)], [], "nobody has a folder before he has joined");
  await one.named("Alice Chen");
  assert.deepEqual(one.folders, both("Alice Chen (@alice)"));
  assert.deepEqual([one.vault.texts.size, one.vault.empty.size], [0, 0]);
  await one.world.finish(one.orbit.close());
  await one.again();
  assert.deepEqual([one.folders, one.vault.moves], [both("Alice Chen (@alice)"), []]);
});

test("a folder that holds pages is never taken, whatever its spelling, until its person says that it is his; an empty one is", { tags: ["identity.member-folders"] }, async () => {
  const [own, weekly] = both("Alice Chen (@alice)");
  for (const there of [own!, own!.toLowerCase()]) {
    const one = await new Home().start({ [`${there}/Handwritten.md`]: "Keep me", [`${weekly}/`]: "" });
    await one.named("Alice Chen");
    assert.deepEqual([one.folders, one.vault.moves, one.vault.texts.get(`${there}/Handwritten.md`)], [[null, null], [], "Keep me"]);
    await one.world.finish(one.orbit.me.call(takeFolder, { which: "own", path: there }, { press: one.orbit.press() }));
    await one.world.run();
    assert.deepEqual(one.folders, [there, weekly]);
  }
});

test("folders of dev.23 stay his by the file that names him, wherever he has moved them; somebody else’s are not", { tags: ["identity.member-folders"] }, async () => {
  const mark = (login: string, kind: string) => JSON.stringify({ schema: 1, login, token: "0", kind });
  const one = await new Home().start({ [`Moved/Me/${MARKER}`]: mark("alice", "member"), "Moved/Me/任务与待办.md": "Mine", [`${both("Alice Chen (@alice)")[1]}/${MARKER}`]: mark("bob", "weekly") });
  await one.named("Alice Chen");
  assert.deepEqual(one.folders, ["Moved/Me", null]);
  assert.equal(one.vault.texts.size, 3);
  const priv = await new Home().start({ [`private/Me/${MARKER}`]: mark("alice", "member"), [`Orbit/Me/${MARKER}`]: mark("alice", "member") });
  let readPriv = 0;
  const origRead = priv.vault.read.bind(priv.vault);
  priv.vault.read = async p => { readPriv += 1; return origRead(p); };
  await priv.named("Alice Chen");
  assert.equal(readPriv, 0, "markers in private or Orbit folders are never read");
  assert.deepEqual(priv.folders, both("Alice Chen (@alice)"));
  const two = await new Home().start({ [`A/${MARKER}`]: mark("alice", "member"), [`B/${MARKER}`]: mark("alice", "member") });
  await two.named("Alice Chen");
  assert.deepEqual(two.folders, both("Alice Chen (@alice)"), "where two folders say so, neither is chosen by chance");
});

test("two people of one name never share a folder", { tags: ["identity.member-folders"] }, async () => {
  const one = await new Home().start();
  await one.world.finish(one.orbit.me.call(updateFolders, { folders: [{ person: "p-other", own: `${ROOT}/Ada`, weekly: `${WEEKLY}/Ada` }] }));
  await one.call("Ada");
  assert.deepEqual(one.folders, both("Ada 2"));
  await assert.rejects(one.world.finish(one.orbit.me.call(takeFolder, { which: "own", path: `${ROOT}/ada` }, { press: one.orbit.press() })), { code: "theirs" });
  assert.equal(one.list.folder("p-other", "own"), `${ROOT}/Ada`);
});

const records = async (one: Home, person: string, places: { own?: string; weekly?: string }) => {
  await one.world.finish(one.orbit.me.call(updateFolders, { folders: [{ person, ...places }] }));
  await one.world.run();
};

test("a folder in somebody else’s, or with his inside, is his as well, in every spelling: it can’t be taken", { tags: ["identity.member-folders"] }, async () => {
  const one = await new Home().start({ "Other/Café/plan.md": "his" });
  await one.named("Alice");
  await records(one, "gh-ben", { own: "Other/Café", weekly: "Reports/Ben" });
  for (const path of ["Other", "other/cafe\u0301/deeper", "OTHER/CAFÉ", "Reports", "reports/ben/2026"])
    await assert.rejects(one.world.finish(one.orbit.me.call(takeFolder, { which: "own", path }, { press: one.orbit.press() })), { code: "theirs" }, path);
  await one.world.finish(one.orbit.me.call(takeFolder, { which: "own", path: "Other/Café 2" }, { press: one.orbit.press() }));
});

test("where my place lies in somebody else’s folder I get none, and nothing is searched for ever", { tags: ["identity.member-folders"] }, async () => {
  const one = await new Home().start();
  await records(one, "gh-ben", { own: "团队" });
  await one.named("Alice");
  assert.deepEqual([one.folders, one.vault.moves], [[null, null], []]);
});

test("a new name moves nothing of somebody else’s: neither a folder in his nor one with his inside", { tags: ["identity.member-folders"] }, async () => {
  const [own, weekly] = both("Alice (@alice)");
  for (const his of [`${own}/Ben`, "团队", `${weekly}/BEN`, `${both("Alicia (@alice)")[0]}/Ben`]) {
    const one = await new Home().start();
    await one.named("Alice");
    one.vault.texts.set(`${own}/plan.md`, "own");
    one.vault.texts.set(`${weekly}/week.md`, "weekly");
    await records(one, "gh-ben", { own: his });
    await one.call("Alicia");
    assert.deepEqual([one.vault.moves, one.folders, one.pending], [[], [own, weekly], 0], his);
  }
});

test("a move that was cut off is not taken up again where somebody else’s folder stands meanwhile", { tags: ["identity.member-folders"] }, async () => {
  const [own] = both("Alice (@alice)"), [next] = both("Alicia (@alice)");
  const one = await new Home().start();
  await one.named("Alice");
  one.vault.texts.set(`${own}/plan.md`, "own");
  one.vault.before = () => { throw new Error("cut"); };
  await one.call("Alicia");
  assert.equal(one.pending, 1);
  await records(one, "gh-ben", { own: `${next}/Ben` });
  one.vault.texts.delete(`${own}/plan.md`);
  one.vault.texts.set(`${next}/Ben/his.md`, "his");
  await one.crashed();
  assert.deepEqual([one.vault.moves, one.folders[0]], [[], own]);
});

test("a new name moves both folders with all that is in them, beside where they stand", { tags: ["identity.member-folders"] }, async () => {
  const one = await (await new Home().start()).named("Alice Chen"), [own, weekly] = both("Alice Chen (@alice)"), next = both("阿青 同学 (@alice)");
  one.vault.texts.set(`${own}/任务与待办.md`, "Hand-edited").set(`${weekly}/W1.md`, "Week");
  await one.call("阿青 同学");
  assert.deepEqual([one.vault.moves, one.folders, one.pending], [[[own, next[0]], [weekly, next[1]]], next, 0]);
  assert.deepEqual([...one.vault.texts], [[`${next[0]}/任务与待办.md`, "Hand-edited"], [`${next[1]}/W1.md`, "Week"]]);
  await one.call("Ａ青 同学".replace("Ａ", "阿"));
  assert.equal(one.vault.moves.length, 2);
});

test("a weekly folder inside his own one goes with it", { tags: ["identity.member-folders"] }, async () => {
  const one = await new Home().start();
  await one.world.finish(one.orbit.me.call(updateSettings, { for: "team", set: { "identity.weekly-folder": "{member}/周报" } }));
  await one.named("Alice");
  one.vault.texts.set(`${ROOT}/Alice (@alice)/周报/W1.md`, "Week");
  await one.call("Ada");
  assert.deepEqual([one.folders, one.vault.moves.length], [[`${ROOT}/Ada (@alice)`, `${ROOT}/Ada (@alice)/周报`], 1]);
});

test("one taken place stops both moves before anything has changed, and the next try goes through", { tags: ["identity.member-folders"] }, async () => {
  const one = await (await new Home().start()).named("Alice"), now = both("Alice (@alice)"), next = both("Next (@alice)");
  for (const path of now) one.vault.texts.set(`${path}/a.md`, "a");
  one.vault.empty.add(next[1]!);
  await one.call("Next");
  assert.deepEqual([one.vault.moves, one.folders, one.pending], [[], now, 0]);
  one.vault.empty.clear();
  await one.told([[next[1]!, "Elsewhere"]]);
  assert.deepEqual([one.vault.moves.length, one.folders], [2, next], "as soon as the place is free, without a restart");
});

test("a move that was cut off before, or right after it had happened, is finished at the next start, without a copy", { tags: ["identity.member-folders"] }, async () => {
  for (const moment of ["before", "after"] as const) for (const which of [0, 1]) {
    const one = await (await new Home().start()).named("Alice"), now = both("Alice (@alice)"), next = both("Next (@alice)");
    for (const path of now) one.vault.texts.set(`${path}/a.md`, path);
    one.vault[moment] = from => { if (from === now[which]) { one.fuse.dead = true; throw new Error("Orbit ended here"); } };
    await one.world.finish(Promise.resolve(one.orbit.me.call(join, { name: "Next" }, { press: one.orbit.press() })));
    await one.world.run();
    await one.crashed();
    assert.deepEqual([one.folders, one.pending], [next, 0], `${moment} ${which}`);
    assert.deepEqual([...one.vault.texts], next.map((path, at) => [`${path}/a.md`, now[at]]));
    assert.equal(one.vault.moves.length, 2);
  }
});

test("a move that the vault refuses leaves everything in its place and says why", { tags: ["identity.member-folders"] }, async () => {
  const one = await (await new Home().start()).named("Alice"), now = both("Alice (@alice)");
  one.vault.texts.set(`${now[0]}/a.md`, "a");
  one.vault.before = () => { throw new Refusal("private", { zh: "那里是私有文件夹。", en: "That folder is private." }); };
  await one.call("Next");
  assert.deepEqual([one.folders[0], one.vault.moves], [now[0], []]);
});

test("a folder that somebody moves by hand is found again, his own and a colleague’s, also by its pages alone", { tags: ["identity.member-folders"] }, async () => {
  const one = await (await new Home().start()).named("Alice"), [own, weekly] = both("Alice (@alice)");
  one.vault.texts.set(`${own}/a.md`, "a");
  one.vault.put(own!, "People/Alice (@alice)");
  await one.told([[own!, "People/Alice (@alice)"]]);
  assert.deepEqual(one.folders, ["People/Alice (@alice)", weekly]);
  one.vault.put("People", "Leute");
  await one.told([["People", "Leute"]]);
  assert.equal(one.folders[0], "Leute/Alice (@alice)", "a folder above it counts too");
  await one.call("Ada");
  assert.equal(one.folders[0], "Leute/Ada (@alice)");
});

test("alone there is no folder of a member, and nothing is looked at", { tags: ["identity.member-folders"] }, async () => {
  const one = new Home("solo");
  let looked = 0;
  const all = one.vault.all.bind(one.vault);
  one.vault.all = () => { looked += 1; return all(); };
  await one.start({ [`${ROOT}/me/${MARKER}`]: "{}" });
  const [before] = [looked];
  await one.world.finish(Promise.resolve(one.orbit.me.call(updateSettings, { for: "team", set: { [memberFolder.id]: "Else" } })).catch(() => null));
  await one.world.run();
  assert.deepEqual([looked, one.vault.moves], [before, []]);
  assert.throws(() => [...one.orbit.me.all(memberFolders)], /not open here/, "the records of folders aren't even opened");
});
