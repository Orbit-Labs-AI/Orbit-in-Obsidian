import { strict as assert } from "node:assert";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import {
  createMember, deleteMember, join, members, people, trustDevice, updateMember, type Member, type Members, type PersonId,
} from "../../../src/contracts/identity.ts";
import { resolveConflict, undo, type Operation, type Stamp } from "../../../src/kernel/index.ts";
import { colleague } from "../../../src/modules/identity/team/devices/devices.ts";
import { names } from "../../../src/modules/identity/team/members/names.ts";
import { nameAuthor } from "../../../src/shared/author.ts";
import { meet, Seat } from "./seats.ts";

const me = { key: "mac", device: "mac", person: "p" };
const stamp: Stamp = { act: "a.1", n: 1, device: "mac", by: { person: "p" } };

test("only self-attributed claims identify a member; unknown devices, other writers and agents do not identify me", { tags: ["identity.members"] }, () => {
  const row = { person: "gh-mei", name: "Mei", was: ["May"], ids: ["p"], hue: 45, left: null };
  const read = (proof: Stamp | null) => names([row], () => proof, new Map(), me);
  for (const invalid of [null, { ...stamp, by: { person: "q" } }, { ...stamp, by: { person: "p", agent: { id: "helper" } } }]) {
    assert.equal(read(invalid).of("p"), null);
  }
  assert.equal(read({ ...stamp, device: "unknown" }).of("p")?.me, false);
  const mine = read(stamp).of("p");
  assert.deepEqual([mine?.key, mine?.me, mine?.also], ["gh-mei", true, ["May", "mei"]]);
});

async function listOf(seat: Seat): Promise<Members> {
  return new Promise(done => { seat.orbit.me.items(members, items => { const [item] = items; if (item?.code) done(item.code); }); });
}
async function team(t: { after(run: () => unknown): void }, ...called: string[]): Promise<{ readonly seat: Seat; readonly list: Members }[]> {
  return Promise.all(called.map(async name => {
    const seat = await Seat.at(name, { team: true, unsignedLog: true });
    t.after(() => seat.orbit.close());
    return { seat, list: await listOf(seat) };
  }));
}
const add = (seat: Seat, ...all: { name: string; username?: string; was?: string[] }[]) => seat.press(createMember, { members: all });
const refused = (code: string) => (error: { readonly code?: string }) => { assert.equal(error.code, code); return true; };
const no = <I>(seat: Seat, operation: Operation<I, any, never>, input: I, code: string, as = seat.orbit.me) =>
  assert.rejects(Promise.resolve(as.call(operation, input, { press: seat.orbit.press() })), refused(code));
const shown = (list: Members) => list.list().map(({ key, name, stands }) => [key, name, stands]);
const issues = (seat: Seat, key: PersonId) => seat.orbit.me.get(people, key)?.$.open;

test("only a team offers a member list, and it cannot give a right or invent a member", { tags: ["identity.members"] }, async t => {
  for (const team of [true, false]) {
    const seat = await Seat.at("Mac", { team });
    t.after(() => seat.orbit.close());
    const named: Members[] = [];
    const stop = seat.orbit.me.items(members, items => {
      named.splice(0, named.length, ...items.flatMap(item => item.code ? [item.code] : []));
    });
    await seat.rest();
    assert.equal(named.length, team ? 1 : 0);
    assert.deepEqual(named[0]?.list() ?? [], []);
    assert.equal(named[0]?.of("gh-ada") ?? null, null);
    assert.deepEqual(seat.identity.mine(), [seat.person]);
    if (!team) await no(seat, createMember, { members: [{ name: "Bob" }] }, "off");
    stop();
  }
});

test("names are added once, for showing only; who is in the list already stays as he is", { tags: ["identity.members", "identity.avatar"] }, async t => {
  const [ada] = await team(t, "Mac");
  const { seat, list } = ada!;
  assert.deepEqual(await add(seat, { name: "Bob Miller", username: "@Bob", was: ["Bobby"] }, { name: "陈东" }, { name: "Bob Miller", username: "bob" }), { added: ["gh-bob", "name:陈东"] });
  assert.deepEqual(shown(list), [["gh-bob", "Bob Miller", "nobody"], ["name:陈东", "陈东", "nobody"]]);
  assert.deepEqual(list.of("gh-bob")?.also, ["Bobby", "bob"]);
  assert.equal(new Set(list.list().map(one => one.hue)).size, 2);
  assert.deepEqual(await add(seat, { name: "Robert", username: "bob" }, { name: "bob miller" }, { name: "Lin" }), { added: ["name:lin"] });
  assert.equal(list.of("gh-bob")?.name, "Bob Miller");
  assert.deepEqual(seat.identity.mine(), [seat.person]);
});

test("a name is refused in words when it has no fitting shape, means everyone or is somebody else’s, now or before", { tags: ["identity.members"] }, async t => {
  const [ada] = await team(t, "Mac");
  const { seat, list } = ada!;
  await add(seat, { name: "Bob Miller", username: "bob", was: ["Bobby"] });
  for (const [name, code] of [["-Mei", "shape"], ["Mei.", "shape"], ["Mei/Lin", "shape"], ["Everyone", "everyone"], ["所有人", "everyone"], ["ＢＯＢＢＹ", "taken"], ["Bob", "taken"]] as const) {
    await no(seat, createMember, { members: [{ name: "Cem" }, { name }] }, code);
  }
  await no(seat, createMember, { members: [{ name: "Cem", username: "cem--d" }] }, "username");
  assert.deepEqual(shown(list), [["gh-bob", "Bob Miller", "nobody"]]);
});

test("a name nobody has joined under can be changed, marked as left and deleted, by my agent too, and each act can be undone", { tags: ["identity.members"] }, async t => {
  const [ada] = await team(t, "Mac");
  const { seat, list } = ada!, agent = seat.orbit.as({ person: seat.person, agent: { id: "bot" } }, "agent");
  await agent.call(createMember, { members: [{ name: "Bbo", username: "bob" }] });
  const { act: renamed } = await agent.call(updateMember, { person: "gh-bob", name: "Bob" });
  assert.deepEqual([list.of("gh-bob")?.name, list.of("gh-bob")?.also], ["Bob", ["Bbo", "bob"]]);
  const { act: left } = await agent.call(updateMember, { person: "gh-bob", left: true });
  await add(seat, { name: "Zoe" });
  assert.deepEqual(list.list().map(one => [one.name, one.left]), [["Zoe", false], ["Bob", true]]);
  await agent.call(undo, { act: left! });
  assert.equal(list.of("gh-bob")?.left, false);
  await agent.call(undo, { act: renamed! });
  assert.equal(list.of("gh-bob")?.name, "Bbo");
  const { act: deleted } = await seat.orbit.me.call(deleteMember, { person: "gh-bob" }, { press: seat.orbit.press(), expect: seat.orbit.me.get(people, "gh-bob")!.$.revision });
  assert.equal(list.of("gh-bob"), null);
  await seat.orbit.me.call(undo, { act: deleted! });
  assert.equal(list.of("gh-bob")?.name, "Bbo");
  const { act: added } = await agent.call(createMember, { members: [{ name: "Cem" }] });
  await agent.call(undo, { act: added! });
  assert.equal(list.of("name:cem"), null);
  await no(seat, updateMember, { person: "gh-nobody", name: "Nobody" }, "not-there");
});

test("who was deleted, or joined and took it back, can come back; what was given to him before still finds him", { tags: ["identity.members", "identity.join"] }, async t => {
  const [ada, bob] = await team(t, "Mac", "iPad");
  const { seat, list } = ada!, revision = () => seat.orbit.me.get(people, "gh-bob")!.$.revision;
  await add(seat, { name: "Bbo", username: "bob" });
  await seat.press(updateMember, { person: "gh-bob", left: true });
  const hue = list.of("gh-bob")?.hue;
  await seat.orbit.me.call(deleteMember, { person: "gh-bob" }, { press: seat.orbit.press(), expect: revision() });
  assert.deepEqual(await add(seat, { name: "Bob", username: "bob" }), { added: ["gh-bob~2"] });
  assert.deepEqual(await add(seat, { name: "Bob", username: "bob" }), { added: [] });
  const { key, name, also, left, hue: again } = list.of("gh-bob")!;
  assert.deepEqual([key, name, also, left, again], ["gh-bob~2", "Bob", ["bob"], false, hue]);
  for (const called of ["Ada", "艾达"]) {
    const { act } = await seat.orbit.me.call(join, { name: called }, { press: seat.orbit.press() });
    await seat.rest();
    assert.deepEqual([list.of(seat.person)?.name, list.of(seat.person)?.me, seat.identity.here().called, seat.identity.mine().includes(list.of(seat.person)!.key)], [called, true, called, true]);
    if (called === "Ada") await seat.press(undo, { act: act! });
  }
  await meet(seat, bob!.seat);
  assert.deepEqual(shown(bob!.list), shown(list).map(([key, who, stands]) => [key, who, who === "艾达" ? "says-so" : stands]));
  await bob!.seat.press(join, { name: "Bob", as: "gh-bob~2" });
  assert.deepEqual(["gh-bob", "gh-bob~2"].map(one => bob!.seat.identity.mine().includes(one)), [true, true]);
});

test("somebody who joins under a name while a colleague deletes it stays, and nobody is asked", { tags: ["identity.members", "identity.join"] }, async t => {
  const [ada, bob] = await team(t, "Mac", "iPad");
  await add(ada!.seat, { name: "Bob", username: "bob" });
  await meet(ada!.seat, bob!.seat);
  const { orbit } = ada!.seat;
  await orbit.me.call(deleteMember, { person: "gh-bob" }, { press: orbit.press(), expect: orbit.me.get(people, "gh-bob")!.$.revision });
  await bob!.seat.press(join, { name: "Bob", as: "gh-bob" });
  await meet(ada!.seat, bob!.seat);
  assert.deepEqual([ada!, bob!].map(({ list }) => [list.of("gh-bob")?.name, list.list().length]), [["Bob", 1], ["Bob", 1]]);
  assert.equal(bob!.seat.identity.mine().includes("gh-bob"), true);
});

test("the yes that the page gives for a colleague’s device makes the entry he joined under confirmed", { tags: ["identity.members", "identity.known-devices"] }, async t => {
  const [ada, bob] = await team(t, "Mac", "iPad"), { seat, list } = ada!;
  await add(seat, { name: "Bob Miller", username: "bob" });
  await meet(seat, bob!.seat);
  await bob!.seat.press(join, { name: "Bob Miller", as: "gh-bob" });
  await meet(seat, bob!.seat);
  const owner = colleague(list, bob!.seat.person, seat.person)!;
  assert.equal(owner.name, "Bob Miller");
  await seat.press(trustDevice, { key: bob!.seat.host.key!, person: owner.person });
  assert.equal(list.of("gh-bob")?.stands, "confirmed");
  assert.equal(seat.identity.byline({ by: { person: bob!.seat.person }, device: bob!.seat.host.id }).person, "gh-bob");
});

test("who joins under a name that a colleague had added carries it himself, and nobody else can change it for him", { tags: ["identity.members", "identity.join"] }, async t => {
  const [ada, bob] = await team(t, "Mac", "iPad");
  await add(ada!.seat, { name: "Bob Miller", username: "bob" });
  await meet(ada!.seat, bob!.seat);
  await bob!.seat.press(join, { name: "Bob Miller", as: "gh-bob" });
  assert.deepEqual([bob!.list.of("gh-bob")?.name, bob!.seat.identity.here().called], ["Bob Miller", "Bob Miller"]);
  await ada!.seat.press(updateMember, { person: "gh-bob", name: "Robert" });
  await meet(ada!.seat, bob!.seat);
  assert.deepEqual([bob!.list.of("gh-bob")?.name, bob!.seat.identity.here().called], ["Bob Miller", "Bob Miller"]);
});

test("who has joined himself is renamed by nobody else, leaves by his own word or a maintainer’s and is never deleted", { tags: ["identity.members"] }, async t => {
  const [ada, bob] = await team(t, "Mac", "iPad");
  await bob!.seat.press(join, { name: "Bob" });
  await ada!.seat.press(join, { name: "Ada" });
  await meet(ada!.seat, bob!.seat);
  const key = bob!.seat.person;
  assert.deepEqual(shown(ada!.list), [[ada!.seat.person, "Ada", "confirmed"], [key, "Bob", "says-so"]]);
  await no(ada!.seat, updateMember, { person: key, name: "Robert" }, "his-own");
  await no(ada!.seat, updateMember, { person: key, left: true }, "maintainer");
  const at = ada!.seat.orbit.me.get(people, key)!.$.revision;
  await assert.rejects(Promise.resolve(ada!.seat.orbit.me.call(deleteMember, { person: key }, { press: ada!.seat.orbit.press(), expect: at })), refused("joined"));
  await bob!.seat.press(updateMember, { person: key, left: true });
  await meet(ada!.seat, bob!.seat);
  assert.deepEqual(ada!.list.list().map(one => [one.name, one.left]), [["Ada", false], ["Bob", true]]);
  await bob!.seat.press(join, { name: "Bob" });
  await meet(ada!.seat, bob!.seat);
  assert.equal(ada!.list.of(key)?.left, false);
});

test("two devices that add the same name while apart have one entry in one colour, and nobody is asked", { tags: ["identity.members", "identity.avatar"] }, async t => {
  const [mac, pad] = await team(t, "Mac", "iPad");
  await add(mac!.seat, { name: "Cem" }, { name: "Bob" });
  await add(pad!.seat, { name: "Bob" }, { name: "Dana" });
  assert.notEqual(mac!.list.of("name:bob")?.hue, pad!.list.of("name:bob")?.hue);
  await meet(mac!.seat, pad!.seat);
  assert.deepEqual(shown(mac!.list), [["name:bob", "Bob", "nobody"], ["name:cem", "Cem", "nobody"], ["name:dana", "Dana", "nobody"]]);
  assert.deepEqual(mac!.list.list(), pad!.list.list());
  for (const { seat } of [mac!, pad!]) assert.deepEqual(issues(seat, "name:bob"), []);
});

test("two that rename one entry while apart both stay findable, and one press settles which name is shown", { tags: ["identity.members"] }, async t => {
  const [mac, pad] = await team(t, "Mac", "iPad");
  await add(mac!.seat, { name: "Bob", username: "bob" });
  await meet(mac!.seat, pad!.seat);
  await mac!.seat.press(updateMember, { person: "gh-bob", name: "Robert" });
  await pad!.seat.press(updateMember, { person: "gh-bob", name: "Bobby" });
  await meet(mac!.seat, pad!.seat);
  assert.equal(mac!.list.of("gh-bob")?.name, pad!.list.of("gh-bob")?.name);
  const [clash, ...more] = issues(mac!.seat, "gh-bob")!;
  assert.ok(clash?.is === "other-value" && clash.field === "name" && !more.length);
  const now = mac!.list.of("gh-bob")!;
  assert.deepEqual(new Set([now.name, ...now.also]), new Set(["Robert", "Bobby", "Bob", "bob"]));
  await mac!.seat.orbit.me.call(resolveConflict, { of: people.id, key: "gh-bob", field: "name", take: clash.wrote.act },
    { press: mac!.seat.orbit.press(), expect: mac!.seat.orbit.me.get(people, "gh-bob")!.$.revision });
  await meet(mac!.seat, pad!.seat);
  for (const { seat, list } of [mac!, pad!]) assert.deepEqual([list.of("gh-bob")?.name, issues(seat, "gh-bob")], [clash.value, []]);
});

test("a view names whoever is behind an ID: a confirmed device, then his own word, then the words of the ID", { tags: ["identity.members", "identity.writer"] }, async t => {
  const [ada, bob, eve] = await team(t, "Mac", "iPad", "Phone");
  const { seat } = ada!, called = (person: PersonId, device?: string) => nameAuthor({ person, ...device !== undefined && { device } },
    { me: seat.person, workspace: "team", device: seat.host.id, identity: seat.identity }).name[1];
  assert.equal(called("gh-bob"), "bob");
  assert.equal(called("name:陈东"), "陈东");
  assert.equal(called(bob!.seat.person, bob!.seat.host.id), "Somebody not known yet");
  await add(seat, { name: "Bob Miller", username: "bob" });
  assert.equal(called("gh-bob"), "Bob Miller");
  await meet(seat, bob!.seat, eve!.seat);
  await bob!.seat.press(join, { name: "Bob Miller", as: "gh-bob" });
  await meet(seat, bob!.seat, eve!.seat);
  const written = [bob!.seat.person, bob!.seat.host.id] as const;
  assert.equal(called(...written), "Bob Miller");
  assert.equal(seat.identity.byline({ by: { person: written[0] }, device: written[1] }).person, null);
  await seat.press(trustDevice, { key: bob!.seat.host.key!, person: "gh-bob" });
  await meet(seat, bob!.seat, eve!.seat);
  assert.equal(called(...written), "Bob Miller");
  assert.equal(seat.identity.byline({ by: { person: written[0] }, device: written[1] }).person, "gh-bob");
  assert.equal(called(written[0], eve!.seat.host.id), "Somebody who says he is Bob Miller");
  assert.equal(called(seat.person, eve!.seat.host.id), "Somebody not known yet");
  await seat.press(join, { name: "Ada" });
  assert.equal(called(seat.person, eve!.seat.host.id), "Somebody who says he is Ada");
  assert.deepEqual(["gh-bob", written[0]].map(one => seat.identity.byline({ by: { person: one }, device: null }).hue), Array(2).fill(ada!.list.of("gh-bob")!.hue));
});

test("1,000 people are listed in under 5 ms", { tags: ["identity.members"] }, () => {
  const entries = Array.from({ length: 1_000 }, (_, n) => ({ person: `gh-p${n}`, name: `${["Mei", "Ömer", "陈东", "Bob"][n % 4]} ${(n * 7919) % 1_000}`, was: [`Earlier ${n}`], ids: [`p-${n}`], hue: null, left: n % 50 ? null : "2026-12-01T00:00:00Z" }));
  const wrote = (key: PersonId, id?: PersonId): Stamp => ({ ...stamp, device: `d-${key}`, by: { person: id ?? "p" } });
  let rows: readonly Member[] = [];
  for (let warm = 0; warm < 100; warm++) rows = names(entries, wrote, new Map(), me).rows;
  const times = Array.from({ length: 15 }, () => { const from = performance.now(); rows = names(entries, wrote, new Map(), me).rows; return performance.now() - from; }).sort((a, b) => a - b);
  assert.equal(rows.length, 1_000);
  assert.ok(rows.slice(-20).every(one => one.left) && !rows[0]!.left);
  assert.ok(times[7]! < 5, `the middle of 15 runs took ${times[7]!.toFixed(2)} ms`);
});

test("members keep the collator's order, those who left last and equal names by key", { tags: ["identity.members"] }, () => {
  const entries = ["a", "A", "Ömer", "Omer", "陈东", "Bob", "Bob", " Bob"].map((name, n) => ({
    person: `gh-m${n}`, name, was: [], ids: [], hue: 0, left: n === 4 ? "2026-12-01T00:00:00Z" : null,
  }));
  const collator = new Intl.Collator();
  const expected = entries.map(({ person, name, left }) => ({ key: person, name, left: !!left }))
    .sort((a, b) => Number(a.left) - Number(b.left) || collator.compare(a.name, b.name) || (a.key < b.key ? -1 : 1));
  const rows = names(entries, () => null, new Map(), me).rows;
  assert.deepEqual(rows.map(({ key, name, left }) => ({ key, name, left })), expected);
});
