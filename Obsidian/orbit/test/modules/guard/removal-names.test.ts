import { deepStrictEqual, equal, notEqual } from "node:assert/strict";
import { test } from "node:test";
import { seenActs, type Card } from "../../../src/contracts/identity.ts";
import { Seen } from "../../../src/kernel/index.ts";
import { Judge } from "../../../src/modules/access/judge.ts";
import * as rules from "../../../src/modules/identity/rules.ts";
import { createHarness, orbit, type Seat } from "./exam-harness.ts";

const { access: { localRights, places }, comment: { comments }, guardTeam: { approvedBuilds }, identity: { devices, known, removeDevice, unlinkRecords } } = orbit;
const built = (seat: Seat, id: string) => seat.orbit.me.get(approvedBuilds, "plugin:" + id) !== undefined;
const admin = (seat: Seat) => seat.maint().administrator();
const press = (seat: Seat) => ({ press: seat.orbit.press() });
const say = (seat: Seat, of: any, id: string, fields: object) => seat.store.commit({ by: { person: seat.person }, op: "test.say", via: "window", do: [seat.store.table(of).change(id, fields, true)] });
const rule = (seat: Seat, path: string) => say(seat, places, "place:" + path, { path, edits: "everyone" });
const ruleOf = (seat: Seat, path: string) => {
  const wrote = seat.orbit.me.get(places, "place:" + path) && seat.orbit.me.wrote(places, "place:" + path, "edits");
  return wrote ? seat.maint().maintained(wrote) : undefined;
};
const settle = async (...seats: Seat[]) => { for (const seat of seats) await seat.rest(); };

for (const answered of [false, true]) test(`removing a stranger's device ${answered ? "that was called not mine" : "that nobody had answered for"} vouches for none of its acts`, { tags: ["identity.devices"] }, async t => {
  const { openSeat, trustMesh } = createHarness(t, "dev23-team");
  const mine = await openSeat("admin", "Admin-2"), carol = await openSeat("carol", "Carol-1");
  await trustMesh(mine, carol);
  const evil = await openSeat("admin", "Stranger");
  await evil.approveBuild("malware");
  await evil.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  for (const seat of [mine, carol]) await seat.receive(evil.files());
  if (answered) await mine.orbit.me.call(unlinkRecords, { source: evil.host.key }, press(mine));
  await settle(mine);
  await mine.remove(evil.host.key);
  await carol.receive(mine.files());
  for (const seat of [mine, carol]) deepStrictEqual([admin(seat), built(seat, "malware")], ["admin", false], seat.name);
});

test("who removes her old device on a new one that never confirmed it takes nothing from those who had, and gives it nothing more", { tags: ["identity.devices"] }, async t => {
  const { openSeat, trustMesh } = createHarness(t, "dev23-team");
  const old = await openSeat("admin", "Old-Mac"), carol = await openSeat("carol", "Carol-1"), dave = await openSeat("dave", "Dave-1"), fresh = await openSeat("admin", "New-Mac");
  await trustMesh(old, carol);
  await old.handOver({ add: ["bob"] });
  await old.approveBuild("before");
  for (const seat of [carol, dave, fresh]) await seat.receive(old.files());
  for (const seat of [carol, dave]) { await seat.receive(fresh.files()); await seat.trust(fresh); }
  await fresh.remove(old.host.key);
  await old.approveBuild("after");
  for (const seat of [carol, dave]) { await seat.receive(fresh.files()); await seat.receive(old.files()); }
  deepStrictEqual([carol.maint().maintains("bob"), built(carol, "before"), built(carol, "after")], [true, true, false], "Carol had confirmed the old one");
  deepStrictEqual([dave.maint().maintains("bob"), built(dave, "before"), built(dave, "after")], [false, false, false], "Dave never had, and the removal is no confirmation");
});

test("a removal by an older Orbit names nothing, and no update fills it in; its person can confirm what had been written before", { tags: ["identity.devices"] }, async t => {
  const { openSeat, trustMesh } = createHarness(t, "dev23-team");
  const old = await openSeat("admin", "Admin-1"), mine = await openSeat("admin", "Admin-2"), carol = await openSeat("carol", "Carol-1");
  await trustMesh(old, mine, carol);
  await old.approveBuild("before");
  await say(old, comments, "comment:before", { said: { text: "before", names: [] } });
  const wrote = old.orbit.me.wrote(comments, "comment:before", "said")!;
  for (const seat of [mine, carol]) await seat.receive(old.files());
  await mine.remove(old.host.key);
  const forget = async (of: any, id: string, fields: object) => { await mine.store.commit({ by: { person: "admin" }, op: "identity.remove-device", via: "window", do: [mine.store.table(of).change(id, fields)] }); };
  await forget(known, old.host.key, { until: null });
  const { until: _, knew: __, ...card } = JSON.parse(mine.orbit.me.get(devices, mine.host.key).line), signed = await mine.host.sign("identity", JSON.stringify({ ...card, n: card.n + 1 }));
  await forget(devices, mine.host.key, { line: signed.line, signature: signed.signature });
  await old.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  for (const seat of [mine, carol]) await seat.receive([...mine.files(), ...old.files()]);
  await mine.orbit.me.call(orbit.identity.updateKnown, {});
  await settle(mine);
  await carol.receive(mine.files());
  for (const seat of [mine, carol]) deepStrictEqual([admin(seat), built(seat, "before"), seat.identity().author(wrote)], ["admin", false, null], seat.name);
  const again = await openSeat("admin", "Admin-3");
  await again.approveBuild("other");
  await mine.orbit.me.call(removeDevice, { key: old.host.key, late: true }, press(mine));
  await settle(mine);
  await carol.receive(mine.files());
  for (const seat of [mine, carol]) deepStrictEqual([built(seat, "before"), built(seat, "other"), seat.identity().author(wrote)], [true, false, "admin"], seat.name + " after she confirmed it");
});

test("neither an unsigned file nor a leap in the numbers makes an act count that a dismissed person or a removed device wrote afterwards", { tags: ["guard.maintainer-chain", "identity.devices"] }, async t => {
  const { openSeat, syncAll, trustMesh } = createHarness(t, "dev23-team");
  const boss = await openSeat("admin", "Admin-1"), bob = await openSeat("bob", "Bob-1"), other = await openSeat("bob", "Bob-2"), carol = await openSeat("carol", "Carol-1"), here = [boss, other, carol];
  await trustMesh(boss, bob, other, carol);
  await rule(bob, "Early");
  await syncAll(boss, bob, other, carol);
  await boss.handOver({ add: ["bob"] });
  await syncAll(boss, bob, other, carol);
  const during = await rule(bob, "While"), run = during.act.split(".")[0]!, number = Number(during.act.split(".")[1]);
  await syncAll(boss, bob, other, carol);
  const leap = (n: number, unsigned: boolean) => bob.rawAct({ v: 1, act: run + "." + n, n, at: during.at, device: bob.host.id, by: { person: unsigned ? "nobody" : "bob" }, via: "window", op: "comment.create", do: [] }, { unsigned });
  const files = [await leap(999_999, true), await leap(50_000, false)];
  for (const seat of here) await seat.receive(files);
  await boss.handOver({ remove: ["bob"] });
  await other.remove(bob.host.key);
  await syncAll(boss, other, carol);
  await rule(bob, "After");
  await say(bob, comments, "comment:after", { said: { text: "after", names: [] } });
  const remark = bob.orbit.me.wrote(comments, "comment:after", "said")!, after = bob.orbit.me.wrote(places, "place:After", "edits")!;
  const forged = (id: string, act: string, unsigned: boolean) => bob.rawAct({ v: 1, act, n: number, at: during.at, device: bob.host.id, by: { person: "bob" }, via: "window", op: "access.set", do: [{ in: places.id, id: "place:" + id, made: true, seen: [], set: { path: id, edits: "everyone" } }] }, { unsigned });
  const late = [...bob.files(), await forged("Unsigned", during.act, true), await forged("Again", during.act, false), await forged("Nobody", run + ".7777", true)];
  for (const seat of here) await seat.receive(late);
  const cold = await openSeat("dave", "Dave-1");
  await cold.receive([...late].reverse());
  for (const seat of here) await cold.receive(seat.files());
  for (const seat of [boss, other, carol]) await cold.trust(seat);
  await cold.trust(bob).catch(() => undefined);
  await cold.receive(boss.files());
  for (const seat of here) {
    deepStrictEqual(["Early", "While", "After", "Unsigned", "Again", "Nobody"].map(path => ruleOf(seat, path)), [false, true, undefined, undefined, undefined, undefined], seat.name);
    equal(seat.identity().author(remark), null, seat.name + " knows no author for what the removed device says");
    notEqual(seat.maint().maintained(remark), true, seat.name);
    notEqual(seat.maint().maintained(after), true, seat.name);
  }
  deepStrictEqual(["After", "Unsigned", "Again", "Nobody"].map(path => ruleOf(cold, path)), [undefined, undefined, undefined, undefined], "a device that hears all of it at the end and in reverse");
});

test("a flood of acts neither keeps a stolen device from being removed nor pushes out what the team rests on", { tags: ["identity.devices"] }, async t => {
  const { openSeat, trustMesh } = createHarness(t, "dev23-team");
  const stolen = await openSeat("admin", "Admin-1"), mine = await openSeat("admin", "Admin-2");
  await trustMesh(stolen, mine);
  for (const path of ["Junk", "More", "Most"]) await rule(stolen, path);
  await mine.receive(stolen.files());
  const junk = new Set((await mine.store.teamActs()).map((act: any) => act.sum));
  await stolen.handOver({ add: ["bob"] });
  await mine.receive(stolen.files());
  const acts = await mine.store.teamActs();
  equal(junk.has(acts[0].sum), false, "the roster stands before the rules that were there first");

  const me = { key: "k".repeat(43), device: "here", person: "ann" }, key = "s".repeat(43), card: Card = { n: 1, key, device: "gone", person: "ann", name: "Old", form: "computer", called: "", agents: [], knows: [], gone: [] };
  const list = rules.begin(me, { name: "New", form: "computer", called: "Ann" }).set(key, { ...rules.blank(key, card), answer: "yes", whose: "ann" });
  const gaps = Seen.from("run:" + Array.from({ length: 30_000 }, (_, i) => `${2 * i + 1}-${2 * i + 1}`).join(",")), sum = (i: number) => String(i).padStart(32, "0");
  const named = rules.arrived(list, me, new Map(), key, gaps, Array.from({ length: 6_000 }, (_, i) => ({ key, device: "gone", person: "ann", sum: sum(i) })));
  equal(seenActs.check(named).ok, true, "it can be written down");
  deepStrictEqual([named.sums[0], named.sums.length, Seen.from(named.acts).has("run.1"), Seen.from(named.acts).has("run.2")], [sum(0), 5_000, true, false]);
});

test("malformed until.acts in a stranger's concurrent signed cards neither block removal nor trust", { tags: ["identity.devices"] }, async t => {
  const { openSeat, trustMesh } = createHarness(t, "dev23-team");
  const mine = await openSeat("admin", "Admin-1"), stolen = await openSeat("admin", "Stolen-Laptop"), carol = await openSeat("carol", "Carol-1");
  await trustMesh(mine, stolen);
  const evil = await openSeat("mallory", "Evil-Stranger"), baseCard = JSON.parse(evil.orbit.me.get(devices, evil.host.key).line);
  const signCard = (n: number, acts: string) => evil.host.sign("identity", JSON.stringify({
    ...baseCard, n: baseCard.n + n, gone: [stolen.host.key], until: { [stolen.host.key]: { acts, sums: [] } },
  }));
  const sigA = await signCard(1, "malformed-a"), sigB = await signCard(2, "malformed-b");
  const drop = (writer: string, sig: { line: string; signature: string }) => evil.rawAct({
    v: 1, act: writer + ".1", n: 100, at: "2026-01-01T00:00:00.000Z", device: evil.host.id, by: { person: evil.person }, via: "window", op: "identity.set-device",
    do: [{ in: devices.id, id: evil.host.key, made: true, seen: [], set: { line: sig.line, signature: sig.signature } }],
  }, { unsigned: true });
  await mine.receive([await drop("aaaaaaaaaaaa", sigA), await drop("bbbbbbbbbbbb", sigB), ...carol.files()]);
  await mine.remove(stolen.host.key);
  equal(mine.identity().owner(stolen.host.key)?.standing, "gone", "honest admin still removes the stolen laptop");
  await mine.trust(carol);
  equal(mine.identity().owner(carol.host.key)?.standing, "alive", "honest admin still trusts a colleague");
});

test("a peer card with malformed until.acts is refused by Proven.read and never crashes author()", { tags: ["identity.devices"] }, async t => {
  const { openSeat, trustMesh, syncAll } = createHarness(t, "dev23-team");
  const bob1 = await openSeat("bob", "Bob-1"), bob2 = await openSeat("bob", "Bob-2"), carol = await openSeat("carol", "Carol-1");
  await trustMesh(bob1, bob2, carol);
  const act = await bob1.store.commit({ by: { person: "bob" }, op: "comment.create", via: "window", do: [bob1.store.table(comments).change("c:1", { said: { text: "hi", names: [] } }, true)] });
  const stamp = { act: act.act, n: act.n, at: act.at, device: bob1.host.id, by: { person: "bob" } };
  await syncAll(bob1, bob2, carol);

  const baseCard = JSON.parse(bob2.orbit.me.get(devices, bob2.host.key).line);
  for (const bad of ["not-valid", "writer", ":1-2", "w:0-1", "w:3-2", "w:1.5-2", "w:1-2-3"]) {
    const badCard = { ...baseCard, n: baseCard.n + 1, gone: [bob1.host.key], until: { [bob1.host.key]: { acts: bad, sums: [] } } };
    equal(await rules.Proven.read(await bob2.host.sign("identity", JSON.stringify(badCard))), null, "Proven.read refuses " + bad);
  }
  const badCard = { ...baseCard, n: baseCard.n + 1, gone: [bob1.host.key], until: { [bob1.host.key]: { acts: "not-valid", sums: [] } } };
  const sig = await bob2.host.sign("identity", JSON.stringify(badCard));
  await bob2.store.commit({ by: { person: "bob" }, op: "identity.set-device", via: "window", do: [bob2.store.table(devices).change(bob2.host.key, { line: sig.line, signature: sig.signature })] });
  await carol.receive(bob2.files());
  carol.identity().author(stamp);

  deepStrictEqual([...Seen.from("good:1-3;missingcolon;w:4;:5-6;x:0-2;y:5-4;z:1.5-2;bad:1-2-3;good:5-6").runs()], [["good", 1, 3], ["good", 5, 6]]);
  equal(Seen.valid(""), true);
  equal(Seen.valid("run:1-3,5-5;other:2-4"), true);
  equal(Seen.valid("run:3-2"), false);
});

test("an agent has none of its maintainer's rights over folders, notes and what the team does with them", { tags: ["access.check"] }, () => {
  const here = { workspace: { kind: "team", name: "Studio" }, me: "admin", role: () => "maintainer" }, by = { person: "admin", agent: { id: "alphaino" } }, rights = localRights(here, by);
  const judge = new Judge([{
    path: "Notes/bob.md", folder: false, locked: false, agents: null, duty: "", priority: null, waits: false,
    owners: [{ person: "bob", by: { person: "bob", maintained: false } }], editors: [], edits: { is: "owners", by: { person: "bob", maintained: false }, old: false },
  }] as never, { enforced: true, people: () => ({ owner: "bob", unclear: false, authors: ["bob"] }), maintainers: () => ["admin"], nameOf: (person: string) => ({ zh: person, en: person }) } as never);
  const asked = { ...by, ...rights } as never;
  deepStrictEqual([rights.maintains, judge.may({ does: "edit", path: "Notes/bob.md" }, asked).yes, judge.sets("Projects", true, asked).yes, judge.may({ does: "look-after" }, asked).yes], [false, false, false, false]);
  equal(localRights({ ...here, workspace: { kind: "solo", name: "Mine" } }, by).maintains, true, "alone there is no maintainer to ask");
});
