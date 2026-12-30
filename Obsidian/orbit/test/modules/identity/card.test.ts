import { strict as assert } from "node:assert";
import { test } from "node:test";
import { boardModule, listBoard } from "../../../src/contracts/board.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { cardFor, cardLines, getCard, identityModule, openIdentity, type Card, type CardOf, type Member } from "../../../src/contracts/identity.ts";
import { maintainers, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { createTask, finishTask, tasks, type Assignee, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Module, type Of } from "../../../src/kernel/index.ts";
import { hueFor, oldHues } from "../../../src/modules/identity/card/hue.ts";
import { why, type Around } from "../../../src/modules/identity/card/why.ts";
import { W } from "../../../src/modules/identity/card/words.ts";
import { blank, oldName, type Row } from "../../../src/modules/identity/rules.ts";
import { fill, type Words } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as TeamDevice, module as taskPart, project } from "../task/fixture.ts";

const me = { key: "k-me", device: "d-me", person: "p-me" };
const cardOf = (device: string, person: string, name: string): Card =>
  ({ n: 1, key: `k-${device}`, device, person, name, form: "tablet", called: "", agents: [], knows: [], gone: [] });
const row = (device: string, person: string, name: string, more: Partial<Row>): Row => ({ ...blank(`k-${device}`, cardOf(device, person, name)), ...more });
const member = (key: string, name: string, stands: Member["stands"]): Member => ({ key, name, also: [], ids: [key], hue: 28, me: false, left: false, stands });
const around = (rows: readonly Row[] = [], more: Partial<Around> = {}): Around =>
  ({ list: new Map(rows.map(one => [one.source, one])), me, team: false, claimOf: () => undefined, member: () => null, ...more });
const said = (of: CardOf, there: Around) => [...why(of, there)];
const on = (words: Words, device: string, who = "") => fill(words, { device, who });

test("alone, a name says which device wrote it and what I answered about that device", { tags: ["identity.explain"] }, () => {
  const ipad = { person: "p-ipad", device: "d-ipad" };
  assert.deepEqual(said({ person: "p-me", device: "d-me" }, around()), [W.here]);
  assert.deepEqual(said({ person: "p-before", device: "d-me" }, around()), [W.hereBefore]);
  for (const [more, words] of [
    [{ answer: "yes", whose: "p-me" }, W.mine],
    [{ answer: "yes", whose: "p-me", gone: true }, W.mineRemoved],
    [{ answer: "words", whose: "p-me" }, W.mineByWord],
    [{ answer: "no" }, W.notMine],
  ] as const) assert.deepEqual(said(ipad, around([row("d-ipad", "p-ipad", "iPad", more)])), [on(words, "iPad")]);
  assert.deepEqual(said(ipad, around([], { claimOf: () => cardOf("d-ipad", "p-ipad", "iPad") })), [on(W.open, "iPad")]);
  assert.deepEqual(said(ipad, around()), [W.silent]);
});

test("an old record gives its own words, and that it is mine only after I said so", { tags: ["identity.explain"] }, () => {
  const old = { person: "gh-bob", old: "team/comments" }, mine = { ...blank(oldName("team", "gh-bob"), null), answer: "words", whose: "p-me" } as const;
  assert.deepEqual(said(old, around()), [fill(W.oldNamed, { name: "bob" })]);
  assert.deepEqual(said(old, around([mine])), [fill(W.oldNamed, { name: "bob" }), W.oldMine]);
  assert.deepEqual(said({ person: "me", old: "personal/comments" }, around()), [W.oldPersonal]);
});

test("in a team a confirmed device is told apart from somebody’s own word", { tags: ["identity.explain"] }, () => {
  const bob = member("gh-bob", "Bob", "confirmed"), wrote = { person: "p-bob", device: "d-bob" };
  const confirmed = row("d-bob", "p-bob", "ThinkPad", { answer: "yes", whose: "gh-bob" });
  assert.deepEqual(said(wrote, around([confirmed], { team: true, member: () => bob })), [on(W.his, "ThinkPad", "Bob")]);
  assert.deepEqual(said(wrote, around([{ ...confirmed, gone: true }], { team: true, member: () => bob })), [on(W.hisRemoved, "ThinkPad", "Bob")]);
  const claimOf = () => cardOf("d-bob", "p-bob", "ThinkPad");
  for (const [stands, words] of [["says-so", W.saysSo], ["disputed", W.disputed]] as const) {
    assert.deepEqual(said(wrote, around([], { team: true, claimOf, member: () => ({ ...bob, stands }) })), [on(W.openInTeam, "ThinkPad"), fill(words, { who: "Bob" })]);
  }
  for (const [stands, words] of [["nobody", W.listed], ["in-a-note", W.inNote]] as const) {
    assert.deepEqual(said({ person: "gh-bob" }, around([], { team: true, member: () => ({ ...bob, stands }) })), [fill(words, { who: "Bob" })]);
  }
});

test("alone, no sentence speaks of a member, whatever the records say", { tags: ["identity.explain"] }, () => {
  const ofTeam = [W.his, W.hisRemoved, W.openInTeam, W.saysSo, W.disputed, W.listed, W.inNote]
    .map(([, en]) => new RegExp(`^${en.split(/\{\w+\}/).map(part => part.replace(/[.?]/g, "\\$&")).join(".*")}$`));
  const strange = around([row("d-bob", "p-bob", "ThinkPad", { answer: "yes", whose: "gh-bob" })], { member: () => member("gh-bob", "Bob", "says-so") });
  assert.ok(ofTeam[0]!.test(on(W.his, "ThinkPad", "Bob")[1]));
  for (const record of [{ person: "p-bob", device: "d-bob" }, { person: "gh-bob" }, { person: "gh-bob", old: "team/comments" }, { person: "p-x", device: "d-x" }]) {
    for (const [, en] of said(record, strange)) assert.ok(!en.includes("Bob") && !ofTeam.some(words => words.test(en)), en);
  }
});

test("a colour is given once: nobody else’s arrival moves it, and old names keep theirs", { tags: ["identity.avatar"] }, () => {
  const taken = new Set<number>(), hues = Array.from({ length: 10 }, (_, n) => { const hue = hueFor(`p-${n}`, taken); taken.add(hue); return hue; });
  assert.equal(new Set(hues).size, 10);
  assert.equal(hueFor("p-10", taken), hueFor("p-10", new Set(taken)));
  assert.ok(taken.has(hueFor("p-10", taken)));
  assert.deepEqual([...oldHues(["Mei", "bob", "mei", ""])], [["bob", 212], ["mei", 28]]);
});

const broken = contract({
  id: "broken", name: { zh: "坏了", en: "Broken" }, what: { zh: "它的一行读不出来。", en: "Its line can’t be read." },
  gives: [give(cardLines, { id: "broken.card", feature: "identity.member-card", data: { opens: openIdentity } })],
});
const parts: readonly Module[] = [
  project, taskPart,
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: broken, load: async () => ({ default: implement(broken, () => ({ gives: { "broken.card": { line: () => Promise.reject(new Error("no line")) } } })) }) },
];

test("alone, the card of my agent counts what the board shows, and names a line that can’t be read", { tags: ["identity.member-card"] }, async () => {
  const world = new World(11), orbit = await new Device(world, parts, "ada").open(), { me } = orbit, device = orbit.store.device;
  const given: Assignee = { to: "agent", person: "ada", agent: "alphaino" }, mine = { person: "ada", device, agent: "alphaino", model: "Astra" };
  const make = async (title: string, assignees: readonly Assignee[]) => (await world.finish(me.call(createTask, { title, assignees }))).out.tasks[0] as TaskKey;
  const card = async (of: CardOf) => (await world.finish(me.call(getCard, of))).out;
  const plain = { name: "AlphainO", kind: "agent", says: "你的 Agent，模型是 Astra。", lines: [], missing: [{ source: "broken.card", why: "Error: no line" }], because: [W.here[0]], source: null };
  assert.deepEqual(await card(mine), plain);
  const first = await make("Paint the lighthouse", [given]);
  await make("Order the paint", [given]);
  await make("Call the harbour", []);
  const [line, ...more] = (await card(mine)).lines;
  assert.deepEqual([line?.id, line?.says, line?.opens, more], ["board.card", "2 项未完成的任务", "board.open", []]);
  const shown = (await world.finish(me.call(listBoard, line!.input as Of<typeof listBoard.input>))).out;
  assert.equal(shown.count, 2);
  await world.finish(me.call(finishTask, { tasks: [first] }, { press: orbit.press(), expect: me.get(tasks, first)!.$.revision }));
  assert.equal((await card(mine)).lines[0]?.says, "1 项未完成的任务");
  const { lines, ...owner } = await card({ person: "ada", device });
  assert.deepEqual({ ...owner, lines: [] }, { ...plain, name: "我", kind: "me", says: null });
  assert.deepEqual(lines.map(line => line.says), ["2 项未完成的任务"]);
  assert.equal((await world.finish(me.call(listBoard, lines[0]!.input as Of<typeof listBoard.input>))).out.count, 2);
  assert.deepEqual(orbit.problems, []);
  await world.finish(orbit.close());
});

test("a teammate’s card offers the board and a note for that person, even with no open tasks", { tags: ["identity.member-card", "board.visit-view"] }, async () => {
  const world = new World(13), orbit = await new TeamDevice(world, parts, "ada").open();
  const card = async (of: CardOf) => (await world.finish(orbit.me.call(getCard, of))).out;
  for (const person of ["gh-bob", "gh-dong"]) {
    const { lines, name } = await card({ person });
    assert.deepEqual(lines.map(line => line.opens), ["board.open", "board.create-member-note"]);
    assert.deepEqual(lines[1]?.input, { person, name });
    assert.equal(lines[1]?.says, "新建看板笔记");
    assert.ok(!(await card({ person, agent: "alphaino" })).lines.some(line => line.opens === "board.create-member-note"));
  }
  await world.finish(orbit.close());
});

test("a record says whose card it opens, and one without an author opens none", { tags: ["identity.member-card"] }, () => {
  assert.deepEqual(cardFor({ device: "d-me", at: "2026-12-29T09:00:00Z", by: { person: "p-me", agent: { id: "alphaino", model: "Astra", session: "s" } } }),
    { person: "p-me", agent: "alphaino", model: "Astra", device: "d-me", at: "2026-12-29T09:00:00Z" });
  assert.deepEqual(cardFor({ device: null, by: { person: "gh-bob" }, old: { from: "team/comments", place: "x" } }), { person: "gh-bob", old: "team/comments" });
  assert.equal(cardFor({ device: "d-me" }), null);
});

test("in a team, a person card surfaces verified super administrator and maintainer roles from guard.maintainers only", { tags: ["identity.member-card", "identity.overview"] }, async () => {
  let admin: string | null = "ada";
  const list = new Set<string>(["ada", "bob"]);
  const listeners = new Set<() => void>();
  const guardStub = contract({
    id: "guard-stub", fixed: true, name: { zh: "维护者", en: "Guard" }, what: { zh: "测试维护者角色。", en: "Test maintainer roles." },
    points: [maintainers],
    gives: [give(maintainers, { id: "guard.maintainers", feature: "guard.maintainer-chain", data: {} })],
  });
  const api: Maintainers = {
    maintains: person => list.has(person),
    maintained: () => null,
    people: () => [...list],
    administrator: () => admin,
    watch: changed => { listeners.add(changed); return () => { listeners.delete(changed); }; },
  };
  const teamParts: readonly Module[] = [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: guardStub, load: async () => ({ default: implement(guardStub, () => ({ gives: { "guard.maintainers": api } })) }) },
  ];
  const world = new World(12);
  const host = new Device(world, teamParts, "ada");
  const baseSetup = host.setup.bind(host);
  host.setup = () => ({ ...baseSetup(), workspace: { kind: "team", name: "Team" } });
  const orbit = await host.open();
  await world.finish(orbit.part("guard-stub").start());
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.still());
  const card = async (of: CardOf) => (await world.finish(orbit.me.call(getCard, of))).out;
  assert.equal((await card({ person: "ada", device: orbit.store.device })).says, "超级管理员");
  assert.equal((await card({ person: "bob" })).says, null, "unconfirmed person without trusted device never displays a role");
  admin = "bob";
  for (const fn of listeners) fn();
  assert.equal((await card({ person: "ada", device: orbit.store.device })).says, "维护者");
  list.delete("ada");
  assert.equal((await card({ person: "ada", device: orbit.store.device })).says, null);
  await world.finish(orbit.close());
});
