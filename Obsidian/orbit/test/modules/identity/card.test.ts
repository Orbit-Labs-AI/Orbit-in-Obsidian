import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Card, CardOf, Member } from "../../../src/contracts/identity.ts";
import { hueFor, oldHues } from "../../../src/modules/identity/card/hue.ts";
import { why, type Around } from "../../../src/modules/identity/card/why.ts";
import { W } from "../../../src/modules/identity/card/words.ts";
import { blank, oldName, type Row } from "../../../src/modules/identity/rules.ts";
import { fill, type Words } from "../../../src/ui/index.ts";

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

test("an agent is named with the one it works for, and its model when the record has it", { tags: ["identity.explain"] }, () => {
  assert.deepEqual(said({ person: "p-me", device: "d-me", agent: "alphaino" }, around()), [W.here, W.agent]);
  assert.deepEqual(said({ person: "p-me", device: "d-me", agent: "alphaino", model: "Astra" }, around()), [W.here, fill(W.agentModel, { model: "Astra" })]);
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
