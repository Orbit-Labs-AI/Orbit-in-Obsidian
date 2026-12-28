import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { act, amongOf, detailModule, itemKind, openItem, openNew, placesOf, type FieldData, type ItemData, type PartData, type Seen } from "../../../src/contracts/detail.ts";
import { day, each, flag, key, long, maybe, number, one, operation, shape, text, type Key, type Revision } from "../../../src/kernel/index.ts";
import { along, arrange, back, commandOf, controlOf, forward, go, hasValue, here, leads, nameOfField, opened, sentenceOf, type Trail } from "../../../src/modules/detail/rules.ts";
import { seeded } from "../../kit/world/world.ts";

const chance = seeded(7), pick = <T>(from: readonly T[]): T => from[Math.floor(chance() * from.length)]!;
const words = (en: string) => ({ zh: "中" + en.replace(/[^{}a-z]|\b[a-z]+\b(?![^{]*\})/g, ""), en });
const name = (en: string) => ({ zh: "名", en });
const lamp = itemKind("lamp");
const set = operation({ id: "lamp.update", feature: "lamp.edit", does: "read", agent: "may", name: name("Change"), what: name("Change"), input: shape({ lamp: key("lamp"), title: maybe(text(80)) }) });
const write = ({ key, revision }: Seen<Key<"lamp">>) => act(set, { lamp: key }, [revision]);
const field = (where: FieldData["in"], more: Partial<FieldData> = {}): FieldData => lamp.field(text(80), { name: name(where), in: where, write, ...more } as never);
const spec: Omit<ItemData, "kind"> = {
  name: name("Lamp"), icon: "lamp",
  fields: {
    title: field("title"), room: field("path"), due: field("sentence"), who: field("sentence", { name: name("Keeper"), alone: name("Agent") }), color: field("facts"), size: field("facts", { shown: "always" }),
    asked: field("facts", { for: "team" }), text: field("text"), parts: field("rows"), rule: field("advanced", { for: "team" }),
  },
  sentences: [{ for: "team", has: ["due"], words: words("{state}, kept by {who}, due {due}.") }, { has: ["due"], words: words("{state}, due {due}.") }, { words: words("{state}.") }],
  parts: {
    text: lamp.part({ name: name("Text"), place: "main", order: 100, as: "text", empty: name("Say more") }),
    parts: lamp.part({ name: name("Parts"), place: "main", order: 200, as: "rows", add: { name: name("Add a part"), chosen: write } }),
    talk: lamp.part({ name: name("Talk"), place: "beside", order: 900, as: "own" }),
  },
};
const data = lamp.item(spec);

test("a page that could not be drawn is refused where it is declared", () => {
  const without = (fields: Record<string, FieldData>) => () => lamp.item({ ...spec, fields });
  const { title: _title, text: _text, ...rest } = spec.fields;
  throws(without(rest), /one title/);
  throws(without({ ...rest, title: spec.fields["title"]! }), /the part text is no text/);
  throws(without({ ...spec.fields, more: field("rows") }), /the field more has no part/);
  throws(() => lamp.item({ ...spec, sentences: [{ words: { zh: "{state}", en: "{state}, {due}" } }] }), /other places in Chinese/);
  throws(() => lamp.item({ ...spec, sentences: [{ words: { zh: "{color}", en: "{color}" } }] }), /no word of a sentence/);
  throws(() => lamp.item({ ...spec, sentences: [{ has: ["due"], words: { zh: "{due}", en: "{due}" } }] }), /no sentence without values/);
  throws(() => lamp.item({ ...spec, creates: { by: set, name: name("New lamp"), needs: ["shade"], missing: name("Shade"), act: () => act(set, { lamp: "lamp:a" }, []) } }), /a new one needs shade/);
});

test("every field stands in exactly one place or is offered, whatever has a value, and only what he may change is offered", () => {
  for (let round = 0; round < 4_000; round++) {
    const workspace = pick(["solo", "team"] as const), names = Object.keys(data.fields);
    const parts: Record<string, PartData> = data.parts, values = Object.fromEntries(names.filter(() => chance() < 0.5).map(name => [name, "x"]));
    const filled = new Set(Object.keys(parts).filter(() => chance() < 0.4)), allowed = new Set([...names, ...Object.keys(parts)].filter(() => chance() < 0.7));
    const seen = arrange(data, parts, values, filled, name => allowed.has(name), workspace), said = placesOf(seen.sentence.words.en);
    for (const [name, one] of Object.entries(data.fields)) {
      if (["title", "path", "text", "rows"].includes(one.in)) continue;
      const places = [said, seen.facts, seen.advanced, seen.add].flat().filter(place => place === name).length;
      strictEqual(places, one.for && one.for !== workspace ? 0 : hasValue(values[name]) || one.shown || one.in === "advanced" || allowed.has(name) || said.includes(name) ? 1 : 0, `${workspace}: ${name}`);
    }
    for (const part of filled) strictEqual([...seen.main, ...seen.beside].filter(name => name === part).length, 1);
    for (const offered of seen.add) ok(allowed.has(offered), `${offered} is offered, and he may not`);
  }
});

test("a person alone reads his own words for a field, and the sentence for one person", () => {
  strictEqual(nameOfField(data.fields["who"]!, "solo").en, "Agent");
  strictEqual(nameOfField(data.fields["who"]!, "team").en, "Keeper");
  strictEqual(sentenceOf(data, { due: "2027-01-01" }, "solo").words.en, "{state}, due {due}.");
  strictEqual(sentenceOf(data, { due: "2027-01-01" }, "team").words.en, "{state}, kept by {who}, due {due}.");
});

test("the control follows from the type, also of a value that may be missing", () => {
  const all = { line: text(9), long: long(9), choice: one({ a: name("A"), b: name("B") }), switch: flag(), number: number(0, 9), day: maybe(day()), one: maybe(key("task")), many: each(key("task"), 9), words: each(text(9), 9) };
  deepStrictEqual(Object.values(all).map(controlOf), Object.keys(all));
  strictEqual(controlOf(maybe(one({ a: name("A") }))), "choice");
  strictEqual(controlOf(each(shape({ to: text(9) }), 9, member => member.to)), "many");
  throws(() => controlOf(shape({ a: flag() })), /no control/);
});

test("back and forward lead where one was, in any order of steps, and the list one came from stays the same", () => {
  const item = (n: number) => `task:t${n}` as Key, among = [item(0), item(1), item(2)];
  for (let round = 0; round < 1_000; round++) {
    let trail: Trail = opened({ item: item(0) }, among);
    const past: Key[] = [];
    let ahead: Key[] = [];
    for (let step = 0; step < 40; step++) {
      const from = here(trail).item, way = chance();
      if (way < 0.6) {
        const to = item(Math.floor(chance() * 9));
        trail = go(trail, { item: to });
        if (to !== from) { past.push(from); ahead = []; }
      } else if (way < 0.8) { trail = back(trail); const was = past.pop(); if (was) ahead.push(from); strictEqual(here(trail).item, was ?? from); }
      else { trail = forward(trail); const next = ahead.pop(); if (next) past.push(from); strictEqual(here(trail).item, next ?? from); }
    }
    strictEqual(here(along(trail, 1)!).item, item(1));
  }
});

test("next goes on from the item of the list, also after a hundred links, and passes over what is gone", () => {
  const among = ["task:a", "task:b", "task:c", "task:d"] as const, from = opened({ item: "task:b" }, among);
  let astray = from;
  for (let n = 0; n < 100; n++) astray = go(astray, { item: `task:far${n}` });
  strictEqual(astray.stops.length, 50);
  strictEqual(here(along(astray, 1)!).item, "task:c");
  strictEqual(here(along(from, 1, item => item === "task:c")!).item, "task:d");
  strictEqual(along(opened({ item: "task:d" }, among), 1), null);
  strictEqual(along(opened({ item: "task:x" }), 1), null);
});

test("a list of any length hands over the neighbours of its item, and that is always taken", () => {
  const all = Array.from({ length: 2_000 }, (_, n): Key => `task:${n}`);
  for (const at of [0, 1, 500, 1_998, 1_999]) {
    const among = amongOf(all, all[at]!);
    ok(among.includes(all[at]!) && among.length <= 401 && openItem.input.check({ item: all[at]!, among }).ok);
    if (at < 1_999) strictEqual(here(along(opened({ item: all[at]! }, among), 1)!).item, all[at + 1]);
  }
  deepStrictEqual(amongOf(all, "task:other"), []);
  ok(openNew.input.check({ by: "task.create", with: { title: "Large", description: "字".repeat(200_000) } }).ok);
});

test("a key belongs to the input method first, then to the text, then to the row that is moved with it, then to the page", () => {
  const keys = [[{ key: "Enter", mod: true }, "step"], [{ key: "k", mod: true }, "actions"], [{ key: "ArrowDown", alt: true }, "next"], [{ key: "ArrowUp", alt: true }, "previous"], [{ key: "ArrowLeft", alt: true }, "back"], [{ key: "ArrowRight", alt: true }, "forward"]] as const;
  for (const [press, command] of keys) {
    strictEqual(commandOf(press, "page"), command);
    strictEqual(commandOf(press, "row"), command === "next" || command === "previous" ? null : command);
    strictEqual(commandOf(press, "text"), null);
    strictEqual(commandOf({ ...press, composing: true }, "page"), null);
  }
  strictEqual(commandOf({ key: "ArrowDown" }, "page"), null);
});

test("an agent never takes the place of what a person has before him", () => {
  deepStrictEqual([leads({ open: true, byAgent: true }), leads({ open: false, byAgent: true }), leads({ open: true, byAgent: false })], ["offered", "dialog", "dialog"]);
});

test("the contract: its examples pass its own checks, and a change can't be made without saying what was seen", () => {
  ok(openItem.input.check(openItem.example.input).ok && openNew.input.check(openNew.example.input).ok);
  deepStrictEqual(Object.values(detailModule.operations).map(one => one.does), ["write", "write", "read", "read"]);
  // @ts-expect-error an input of another operation
  act(set, { decision: "decision:wrong" }, []);
  // @ts-expect-error the revision is missing
  act(set, { lamp: "lamp:a" });
  // @ts-expect-error a field of another kind of item
  itemKind("file").field(text(80), { name: name("x"), in: "facts", write: ({ key }) => act(set, { lamp: key }, []) });
  deepStrictEqual(act(set, { lamp: "lamp:a" }, ["r" as Revision]).expect, ["r"]);
});
