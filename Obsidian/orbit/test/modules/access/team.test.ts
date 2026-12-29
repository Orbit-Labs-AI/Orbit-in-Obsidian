import assert from "node:assert/strict";
import { test } from "node:test";
import { askToEdit, checkAccess, deleteRule, enforceRules, listPlaces, places, protectPlace, updateRule } from "../../../src/contracts/access.ts";
import { accessBlock } from "../../../src/modules/access/block.ts";
import { readOldBlock } from "../../../src/modules/component/old.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { propertyReads } from "../../../src/contracts/property.ts";
import { pathRules, type PathRule } from "../../../src/contracts/reference.ts";
import { tasks, cancelTask } from "../../../src/contracts/task.ts";
import { maintainers, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { contract, give, implement, switchModule, undo, updateSettings, type Module, type Stamp } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Home, home } from "./home.ts";
import { named } from "../identity/named.ts";

const VAULT = { "Finance/Budget.md": "Budget.\n", "Finance/Secret/Pay.md": "Pay.\n", "Notes/Plan.md": "Plan.\n" };
/** What module `guard` will prove: who maintained when he wrote something. Without an entry nothing is known. */
type Proof = Readonly<Record<string, { readonly from?: string; readonly until?: string } | null>>;
const guardOf = (proof: Proof): Module => {
  const of = contract({ id: "keepers", points: [maintainers], gives: [give(maintainers, { id: "keepers.maintainers", feature: maintainers.feature, order: 0, data: {} })] });
  const maintained = ({ by, at = "" }: Stamp) => { const one = by && proof[by.person]; return one === undefined ? null : one ? (!one.from || at >= one.from) && (!one.until || at < one.until) : false; };
  const code: Maintainers = { administrator: () => "alice", maintains: () => { throw new Error("only the role of the kernel says who may"); }, maintained, people: () => ["alice"], watch: () => () => {} };
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "keepers.maintainers": code } })) }) };
};
async function press(people: readonly string[], { proof, roles = ["alice"], withTasks }: { proof?: Proof; roles?: readonly string[]; withTasks?: boolean } = {}) {
  const world = new World(), hub = new Hub(world), desks: Record<string, Home> = {};
  for (const person of people) {
    const one = desks[person] = await home(VAULT, { person, team: true, world, ...(withTasks && { only: ["access", "document", "docmodel", "guard", "project", "task", "editor", "detail"] }), ...(proof && { more: [guardOf(proof)] }) });
    if (roles.includes(person)) one.orbit.setRole("maintainer");
  }
  const meet = async () => { for (let round = 0; round < 2; round++) for (const one of Object.values(desks)) { await world.finish(one.orbit.store.log.settle()); await world.finish(hub.meet(one, "git")); await world.run(); } };
  await desks[roles[0]!]!.press(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  await meet();
  return { world, desks, meet, close: async () => { for (const one of Object.values(desks)) await one.close(); } };
}
const enforce = (one: Home) => one.press(updateSettings, { for: "team", set: { [enforceRules.id]: true } });
const rule = { path: "Finance", edits: "chosen", editors: { add: ["bob"] }, owners: { add: ["dan"] } } as const;
const may = async (one: Home, path = "Finance/Budget.md") => one.write(path, "me");

test("the old permissions fence and new access block list only shared rules under the requested folder and open them by path", { tags: ["access.rules-block"] }, async t => {
  const { desks, close, world } = await press(["alice"], { proof: { alice: {} } });
  t.after(close);
  const alice = desks.alice!;
  await alice.press(updateRule, { ...rule, duty: "Check totals" });
  await alice.press(updateRule, { path: "Notes", edits: "owners" });
  await world.run();
  assert.equal(readOldBlock("orbit-access", " Finance/\nignored")?.block, 'access:\nunder: "Finance/"');
  const here = { note: "Index.md", archived: false, workspace: "team" as const, me: alice.person, myAgents: [], today: "", language: "en" as const, nameOf: (key: string) => key };
  const values = { under: "Finance" };
  assert.deepEqual(accessBlock.wants(values, here).ask?.with, { under: "Finance", sharedOnly: true });
  const { out } = await alice.press(listPlaces, { under: "Finance", sharedOnly: true });
  const shown = accessBlock.shows(values, { answer: out, table: null }, here, "Access"), part = shown.parts[0];
  assert.ok(part?.part === "list");
  const rows = part.groups[0]!.rows;
  assert.deepEqual(rows.map(row => row.open?.with), [{ path: "Finance" }]);
  assert.equal(rows[0]!.facts[1]?.text, "Check totals");
  await alice.press(updateSettings, { for: "team", set: { [privateFolder.id]: "Finance" } });
  await world.run();
  assert.equal((await alice.press(listPlaces, { under: "Finance", sharedOnly: true })).out.rows.length, 0);
  assert.equal(accessBlock.shows(values, { answer: out, table: null }, { ...here, workspace: "alone" }, "").parts.length, 0);
});

test("asking to edit creates one linked task per person and place without granting a right, even after a second press", { tags: ["access.ask"] }, async t => {
  const { desks, meet, close } = await press(["alice", "bob"], { proof: { alice: {} }, withTasks: true });
  t.after(close);
  const alice = desks.alice!, bob = desks.bob!, path = "Finance/Budget.md";
  const ask = () => bob.press(askToEdit, { paths: [path], why: "Correct the total" });
  await alice.press(updateRule, rule);
  await enforce(alice);
  await meet();
  await assert.rejects(ask(), { code: "may-already" });
  await alice.press(updateRule, { path: "Finance", edits: "owners" });
  await meet();
  await assert.rejects(bob.press(askToEdit, { paths: [path, "Notes/Plan.md"] }), { code: "may-already" });
  assert.equal([...bob.orbit.me.all(tasks)].length, 0);
  const first = await ask(), [key] = first.out.tasks;
  assert.equal(first.out.tasks.length, 1);
  assert.deepEqual(first.out.open, []);
  const row = bob.orbit.me.get(tasks, key!)!;
  assert.deepEqual(row.assignees.map(one => one.person), ["dan"]);
  assert.equal(row.askedBy, "bob");
  assert.equal(row.files.length, 1);
  assert.match((await bob.world.finish(bob.orbit.me.text(tasks, key!, "description"))).text, /Correct the total/);
  assert.deepEqual((await ask()).out, { tasks: [], open: [key] });
  assert.deepEqual((await bob.press(askToEdit, { paths: [row.files[0]!] })).out, { tasks: [], open: [key] });
  assert.equal(await may(bob), "in-charge");
  await bob.press(cancelTask, { tasks: [key!] }, { expect: row.$.revision });
  const again = await ask();
  assert.equal(again.out.tasks.length, 1);
  assert.notEqual(again.out.tasks[0], key);
  await meet();
  assert.equal([...alice.orbit.me.all(tasks)].length, 2);
  await alice.press(updateSettings, { for: "team", set: { [privateFolder.id]: "Finance" } });
  await meet();
  await assert.rejects(ask(), { code: "private" });
  assert.equal([...bob.orbit.me.all(tasks)].length, 2);
});

test("two maintainers adding people to the same sentence keep both changes after meeting", { tags: ["access.change-rule"] }, async t => {
  const { desks, meet, close } = await press(["alice", "bob"], { roles: ["alice", "bob"], proof: { alice: {}, bob: {} } });
  t.after(close);
  await desks.alice!.press(updateRule, { path: "Finance", edits: "owners" });
  await meet();
  await desks.alice!.press(updateRule, { path: "Finance", owners: { add: ["dan"] } });
  await desks.bob!.press(updateRule, { path: "Finance", owners: { add: ["eve"] } });
  await meet();
  for (const one of Object.values(desks)) {
    assert.deepEqual(one.reads.about("Finance/Budget.md")!.owners.map(entry => entry.person).sort(), ["dan", "eve"]);
  }
});

test("lifecycle asks the same rule for every archive, deletion and restore destination", { tags: ["access.lifecycle-right"] }, async t => {
  const { desks, meet, close } = await press(["alice", "bob"], { proof: { alice: {} } });
  t.after(close);
  const alice = desks.alice!, bob = desks.bob!;
  let check: PathRule | undefined;
  const stop = bob.orbit.me.items(pathRules, list => { check = list.find(item => item.module === "access")?.code; });
  t.after(stop);
  await alice.press(updateRule, { path: "Finance", edits: "owners", owners: { add: ["dan"] } });
  await meet();
  const ask = (action: Parameters<PathRule>[1], path: string) => {
    assert.ok(check, "access supplies lifecycle.path-rule");
    const answer = check(bob.orbit.me.by, action, path, bob.orbit.me);
    return answer.yes ? "allowed" : answer.code;
  };
  assert.equal(ask("delete", "Finance/Budget.md"), "allowed");
  await enforce(alice);
  await meet();
  for (const action of ["archive", "delete", "restore"] as const) {
    assert.equal(ask(action, "Finance/Budget.md"), "in-charge");
    assert.equal(ask(action, "Notes/Plan.md"), "allowed");
    assert.equal(ask(action, "Notes/../Plan.md"), "outside");
  }
  await alice.protect("Notes", { locked: true });
  await meet();
  assert.equal(ask("archive", "Notes/Plan.md"), "locked");
  assert.equal(ask("restore", "Notes/Missing.md"), "locked");
});

test("a team reminder and an enforced refusal name the person in charge in both languages", { tags: ["access.check", "access.enforce"] }, async t => {
  let starts = 0;
  const directory = named(new Map([["dan", "Daniel Chen"]]), "alice", async () => { starts++; });
  const one = await home(VAULT, { person: "alice", team: true, more: [directory] });
  t.after(() => one.close());
  one.orbit.setRole("maintainer");
  await one.press(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  const check = () => one.finish(one.orbit.me.call(checkAccess, { path: "Finance/Budget.md", person: "bob" }));
  assert.equal((await check()).may, true);
  assert.equal(starts, 1, "the guard has opened the identity resolver for maintainer proofs");
  await one.press(updateRule, { path: "Finance", edits: "owners", owners: { add: ["dan"] } });
  for (const enforced of [false, true]) {
    if (enforced) await enforce(one);
    const { may, code, ask, says } = await check();
    assert.deepEqual([may, code, ask], [!enforced, "in-charge", ["dan"]]);
    assert.equal(says?.en, "Daniel Chen is in charge of “Finance”. Ask for the right to edit it.");
    assert.equal(says?.zh, "由Daniel Chen负责“Finance”，请先申请修改权限。");
  }
});

test("a name that a maintainer entered opens on every device, and one from anybody else closes only", { tags: ["access.rules", "access.maintainers"] }, async () => {
  for (const [who, proof, bob] of [["alice", { alice: {} }, null], ["carol", { alice: {}, carol: null }, "nobody"], ["carol", { alice: {} }, "nobody"], ["alice", undefined, "nobody"]] as const) {
    const { desks, meet, close } = await press([who, "bob", "eve"], { roles: [who], ...(proof && { proof }) }), writer = desks[who]!;
    await enforce(writer);
    await writer.press(updateRule, rule);
    await meet();
    const what = who + " " + JSON.stringify(proof);
    assert.deepEqual([await may(desks.bob!), await may(desks.eve!), await may(desks.bob!, "Notes/Plan.md")], [bob, bob === null ? "in-charge" : "nobody", null], what);
    assert.equal(await may(writer), null, what);
    await close();
  }
});

test("the proof of the maintainers may come and go while Orbit runs", { tags: ["access.maintainers"] }, async () => {
  const { world, desks: { alice, bob }, meet, close } = await press(["alice", "bob"], { proof: { alice: {} } }), turn = async (on: boolean) => { await bob!.press(switchModule, { module: "keepers", on, for: "device" }); await world.run(); };
  await enforce(alice!);
  await alice!.press(updateRule, rule);
  await meet();
  const seen = [await may(bob!)];
  for (const on of [false, true]) { await turn(on); seen.push(await may(bob!)); }
  assert.deepEqual(seen, [null, "nobody", null]);
  await close();
});

test("what a maintainer entered still counts after he has left, and what he enters then does not", { tags: ["access.maintainers"] }, async () => {
  const proof = { alice: { until: new Date(new World().now + 3_600_000).toISOString() } }, { world, desks: { alice, bob }, meet, close } = await press(["alice", "bob"], { proof });
  await enforce(alice!);
  await alice!.press(updateRule, rule);
  await meet();
  assert.equal(await may(bob!), null);
  world.now += 7_200_000;
  await alice!.press(updateRule, { path: "Finance/Secret", edits: "chosen", editors: { add: ["bob"] } });
  await meet();
  assert.deepEqual([await may(bob!), await may(bob!, "Finance/Secret/Pay.md")], [null, "in-charge"]);
  await close();
});

test("a rule that somebody else wrote counts as soon as a maintainer has set it anew, with the same words", { tags: ["access.change-rule"] }, async () => {
  const { desks: { alice, carol, bob }, meet, close } = await press(["alice", "carol", "bob"], { proof: { alice: {}, carol: null }, roles: ["alice", "carol"] });
  await enforce(alice!);
  await carol!.press(updateRule, rule);
  await meet();
  assert.equal(await may(bob!), "nobody");
  await alice!.press(updateRule, rule);
  await meet();
  assert.equal(await may(bob!), null);
  await close();
});

test("only a maintainer sets, takes away or undoes the rule of a folder, whichever way somebody else tries it", { tags: ["access.change-rule", "access.protect"] }, async () => {
  const { desks: { alice, bob }, meet, close } = await press(["alice", "bob"], { proof: { alice: {} } });
  await enforce(alice!);
  const { act } = await alice!.press(updateRule, rule), lock = await alice!.press(protectPlace, { path: "Notes", locked: true });
  await meet();
  await assert.rejects(bob!.press(deleteRule, { path: "Finance" }), { code: "not-ready" }, "whether it is his own private folder isn't known yet");
  await bob!.world.run();
  const tries = [bob!.press(updateRule, { path: "Finance", editors: { add: ["bob"] } }), bob!.press(deleteRule, { path: "Finance" }), bob!.press(undo, { act: act! }), bob!.press(undo, { act: lock.act! }), bob!.press(protectPlace, { path: "Notes", locked: false }), bob!.press(protectPlace, { path: "Finance", locked: true })];
  assert.deepEqual((await Promise.allSettled(tries)).map(one => one.status === "rejected" ? one.reason.code : "done"), Array(6).fill("maintainers"));
  assert.deepEqual([...bob!.orbit.me.all(places)].map(({ path, editors, locked }) => [path, editors, locked]).sort(), [["Finance", ["bob"], false], ["Notes", [], true]]);
  assert.equal(bob!.offers(protectPlace, { path: "Notes", locked: false }), false);
  await alice!.press(undo, { act: lock.act! });
  await alice!.press(deleteRule, { path: "Finance" });
  await meet();
  assert.deepEqual([await may(bob!), await may(bob!, "Notes/Plan.md")], [null, null]);
  await close();
});

test("the role that the kernel holds counts at once, when it comes and when it goes", { tags: ["access.maintainers"] }, async () => {
  const { desks: { alice }, close } = await press(["alice"], { proof: {} });
  await enforce(alice!);
  await alice!.press(updateRule, { path: "Finance", edits: "owners" });
  assert.equal(await may(alice!), null);
  alice!.orbit.setRole(null);
  assert.equal(await may(alice!), "nobody");
  await assert.rejects(alice!.press(deleteRule, { path: "Finance" }), { code: "maintainers" });
  alice!.orbit.setRole("maintainer");
  assert.equal(await may(alice!), null);
  await close();
});

test("moves and copies check the resulting file, not the name of the destination folder", { tags: ["access.lifecycle-right"] }, async t => {
  const { desks, close } = await press(["alice", "bob"]);
  t.after(close);
  const bob = desks.bob!;
  for (const does of ["move", "copy"] as const) {
    const check = (path: string, into: string) => bob.reads.may({ does, path, into }, bob.orbit.me.by);
    const root = check("Notes/README.md", "");
    assert.equal(!root.yes && root.from, "README.md");
    assert.equal(check("Notes/Plan.md", "Finance").yes, true);
    assert.equal(check("Notes/Plan.md", "guides").yes, false);
    assert.equal(check("Notes/Plan.md", "New/Inside").yes, false);
    assert.equal(desks.alice!.reads.may({ does, path: "Notes/README.md", into: "" }, bob.orbit.me.by).yes, false);
  }
});

test("only a known author may hand over a note without an Owner, never an unreadable Owner", { tags: ["access.note-policy"] }, async t => {
  const of = contract({ id: "people", gives: [give(propertyReads, { id: "people.notes", feature: propertyReads.feature, data: {} })] });
  const people: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: {
    "people.notes": { of: (path: string) => ({
      path, added: null, updated: null, agents: null, types: null, people: { owner: null, authors: ["mei"], reviewers: null },
      unclear: path === "Notes/Draft.md" ? [] : ["Owner"],
    }) },
  } })) }) };
  const one = await home({ "Notes/Draft.md": "Draft", "Notes/Other.md": "Other" }, { team: true, person: "gh-mei", more: [people] });
  t.after(() => one.close());
  await one.world.finish(one.orbit.part("people").start());
  const can = (path: string, person: string) => one.reads.may({ does: "hand-over", path }, { person }).yes;
  assert.equal(can("Notes/Draft.md", "gh-mei"), true);
  assert.equal(can("Notes/Draft.md", "gh-lin"), false);
  assert.equal(can("Notes/Other.md", "gh-mei"), false);
});

test("a member whom the rule keeps out can't open the folder for the others by renaming it", { tags: ["access.rule-rename"] }, async () => {
  const { desks: { alice, bob, eve }, meet, close } = await press(["alice", "bob", "eve"], { proof: { alice: {} } });
  await enforce(alice!);
  await alice!.press(updateRule, rule);
  await alice!.press(updateRule, { path: "Finance/Secret", edits: "owners", owners: { add: ["dan"] } });
  await meet();
  await eve!.move("Finance", "Open");
  await bob!.move("Finance", "Open");
  await meet();
  assert.deepEqual([...alice!.orbit.me.all(places)].map(({ path }) => path).sort(), ["Finance", "Finance/Secret"], "neither the one who is kept out, nor the one who may not touch what lies in it");
  await alice!.move("Finance", "Money");
  await meet();
  assert.deepEqual([...bob!.orbit.me.all(places)].map(({ path }) => path).sort(), ["Money", "Money/Secret"]);
  await close();
});

test("a rule for a private folder never reaches a team: its vault can't keep it to one person yet, so it is refused", { tags: ["access.protect"] }, async () => {
  const { desks: { alice, bob }, meet, close } = await press(["alice", "bob"], { proof: { alice: {} } });
  bob!.kit.files.seed("Private/Diary/Today.md", "Dear diary.\n");
  bob!.pages.files.set("Private/Diary/Today.md", "Dear diary.\n");
  const tries = [];
  for (let time = 0; time < 2; time++) { tries.push(await bob!.protect("Private/Diary", { agents: "never" }).then(() => "done", (error: { code?: string }) => error.code)); await bob!.world.run(); }
  await meet();
  assert.deepEqual(tries, ["not-ready", "private"]);
  for (const one of [alice!, bob!]) { assert.equal([...one.orbit.me.all(places)].length, 0); assert.ok(!one.disk.names().some(name => one.disk.peek(name)?.includes("Private/Diary"))); }
  await assert.rejects(bob!.protect("Notes", { agents: "never" }), { code: "maintainers" });
  await close();
});

test("while a team only shows its rules, they remind and stop nobody, but a lock and the limit for agents hold", { tags: ["access.enforce", "access.check"] }, async () => {
  const { desks: { alice, bob }, meet, close } = await press(["alice", "bob"], { proof: { alice: {} } });
  await alice!.press(updateRule, { path: "Finance", edits: "owners", owners: { add: ["dan"] }, duty: "Budget and invoices" });
  await alice!.press(protectPlace, { path: "Notes", agents: "never" });
  await alice!.press(protectPlace, { path: "Finance/Secret", locked: true });
  await meet();
  assert.deepEqual([await may(bob!), await bob!.write("Finance/Budget.md"), await bob!.write("Notes/Plan.md"), await may(bob!, "Finance/Secret/Pay.md")], [null, null, "agents", "locked"]);
  const { may: isAllowed, code, ask, about } = await bob!.finish(bob!.orbit.me.call(checkAccess, { path: "Finance/Budget.md" }));
  assert.deepEqual([isAllowed, code, ask, about.owners, about.duty, about.enforced], [true, "in-charge", ["dan"], [{ person: "dan", from: "Finance" }], { says: "Budget and invoices", from: "Finance" }, false]);
  const asDan = await bob!.finish(bob!.orbit.me.call(checkAccess, { path: "Finance/Budget.md", person: "dan" }));
  assert.deepEqual([asDan.may, asDan.code], [true, null]);
  const { rows } = await bob!.finish(bob!.orbit.me.call(listPlaces, { under: "Finance" }));
  assert.deepEqual(rows.map(row => [row.path, row.owners, row.locked]), [["Finance", ["dan"], false], ["Finance/Secret", [], true]]);
  await close();
});
