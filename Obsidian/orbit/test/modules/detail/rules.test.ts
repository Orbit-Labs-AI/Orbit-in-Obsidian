import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { act, amongOf, cameOf, detailModule, itemKind, openItem, openNew, placesOf, type FieldData, type ItemData, type PartData, type Seen, type Values } from "../../../src/contracts/detail.ts";
import { decisionItem } from "../../../src/contracts/decision.ts";
import { projectItem } from "../../../src/contracts/project.ts";
import { reviewItem } from "../../../src/contracts/review.ts";
import { taskItem } from "../../../src/contracts/task.ts";
import { repeat } from "../../../src/contracts/repeat.ts";
import { day, each, flag, key, long, maybe, number, one, operation, shape, text, type Key, type Revision } from "../../../src/kernel/index.ts";
import { along, arrange, changed, commandOf, controlOf, hasValue, nameOfField, rowOf, sentenceOf, ticked } from "../../../src/modules/detail/rules.ts";
import { seeded } from "../../kit/world/world.ts";

const chance = seeded(7), pick = <T>(from: readonly T[]): T => from[Math.floor(chance() * from.length)]!;
const words = (en: string) => ({ zh: en.replace(/, /g, "，").replace(/\.$/, "。").replace(/[^{}，。a-z]|\b[a-z]+\b(?![^{]*\})/g, ""), en });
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
    text: lamp.part({ name: name("Text"), place: "centre", order: 100, as: "text", empty: name("Say more") }),
    parts: lamp.part({ name: name("Parts"), place: "folded", order: 200, as: "rows", add: { name: name("Add a part"), chosen: write } }),
    talk: lamp.part({ name: name("Talk"), place: "folded", order: 900, as: "own" }),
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
  throws(() => lamp.item({ ...spec, creates: { by: set, name: name("New lamp"), needs: ["shade"], asks: { zh: "叫什么？", en: "What is it called?" }, missing: name("Shade"), made: () => "lamp:a", act: () => act(set, { lamp: "lamp:a" }, []) } }), /a new one needs shade/);
  throws(() => lamp.item({ ...spec, sentences: [{ has: ["due"], words: { zh: "{state}，{who} {due}。", en: "{state}, {who} {due}." } }, { words: { zh: "{state}。", en: "{state}." } }] }), /more than one editable place/);
});

test("every field stands in exactly one place or is offered, whatever has a value, and only what he may change is offered", () => {
  for (let round = 0; round < 4_000; round++) {
    const workspace = pick(["solo", "team"] as const), names = Object.keys(data.fields);
    const parts: Record<string, PartData> = data.parts, values = Object.fromEntries(names.filter(() => chance() < 0.5).map(name => [name, "x"]));
    const filled = new Set(Object.keys(parts).filter(() => chance() < 0.4)), allowed = new Set([...names, ...Object.keys(parts)].filter(() => chance() < 0.7));
    const seen = arrange(data, parts, values, filled, name => allowed.has(name), workspace), said = placesOf(seen.words.en);
    for (const [name, one] of Object.entries(data.fields)) {
      if (["title", "path", "text", "rows"].includes(one.in)) continue;
      const places = [said, seen.facts, seen.advanced, seen.add].flat().filter(place => place === name).length;
      strictEqual(places, one.for && one.for !== workspace ? 0 : hasValue(values[name]) || one.shown || one.in === "advanced" || allowed.has(name) || said.includes(name) ? 1 : 0, `${workspace}: ${name}`);
    }
    for (const part of filled) strictEqual([...seen.centre, ...seen.folded].filter(name => name === part).length, 1);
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
  strictEqual(controlOf(maybe(repeat)), "repeat");
  strictEqual(controlOf(each(shape({ to: text(9) }), 9, member => member.to)), "many");
  throws(() => controlOf(shape({ a: flag() })), /no control/);
});

test("next and previous follow the list as it was when one opened the item, and end where it ends", { tags: ["detail.next"] }, () => {
  const among = ["task:a", "task:b", "task:c"] as const;
  deepStrictEqual([along({ among, anchor: "task:b" }, 1), along({ among, anchor: "task:b" }, -1), along({ among, anchor: "task:c" }, 1), along({ among, anchor: "task:a" }, -1), along({ among: [], anchor: "task:b" }, 1)], ["task:c", "task:a", null, null, null]);
});

test("a list on an empty page takes and gives back whole members, each once", () => {
  const writer = { to: "agent", agent: "writer" }, critic = { to: "agent", agent: "critic" };
  deepStrictEqual(changed([writer], { add: [{ ...writer }, critic] }), [writer, critic]);
  deepStrictEqual(changed([writer, critic], { remove: [{ ...writer }] }), [critic]);
});

test("a list of any length hands over the neighbours of its item, and that is always taken", { tags: ["detail.next"] }, () => {
  const all = Array.from({ length: 2_000 }, (_, n): Key => `task:${n}`);
  for (const at of [0, 1, 500, 1_998, 1_999]) {
    const among = amongOf(all, all[at]!);
    ok(among.includes(all[at]!) && among.length <= 401 && openItem.input.check({ item: all[at]!, among }).ok);
    if (at < 1_999) strictEqual(along({ among, anchor: all[at]! }, 1), all[at + 1]);
  }
  deepStrictEqual(amongOf(all, "task:other"), []);
  ok(openNew.input.check({ by: "task.create", with: { title: "Large", description: "字".repeat(200_000) } }).ok);
});

test("a key belongs to the input method first, then to the text, then to the row that is moved with it, then to the page", () => {
  const keys = [[{ key: "Enter", mod: true }, "step"], [{ key: "k", mod: true }, "actions"], [{ key: "ArrowDown", alt: true }, "next"], [{ key: "ArrowUp", alt: true }, "previous"], [{ key: "ArrowLeft", alt: true }, "back"], [{ key: "ArrowRight", alt: true }, "forward"], [{ key: "z", mod: true }, "undo"]] as const;
  for (const [press, command] of keys) {
    strictEqual(commandOf(press, "page"), command);
    strictEqual(commandOf(press, "row"), command === "next" ? "down" : command === "previous" ? "up" : command);
    strictEqual(commandOf(press, "text"), null);
    strictEqual(commandOf({ ...press, composing: true }, "page"), null);
  }
  strictEqual(commandOf({ key: "ArrowDown" }, "page"), null);
  strictEqual(commandOf({ key: "Enter", mod: true }, "blank"), "step");
  strictEqual(commandOf({ key: "Enter", mod: true, shift: true }, "blank"), null);
  strictEqual(commandOf({ key: "Enter", mod: true, alt: true }, "blank"), null);
  strictEqual(commandOf({ key: "Enter", mod: true, prevented: true }, "blank"), null);
  strictEqual(commandOf({ key: "Enter", mod: true, prevented: true }, "page"), null);
});

test("the contract: its examples pass its own checks, and a change can't be made without saying what was seen", () => {
  ok(openItem.input.check(openItem.example.input).ok && openNew.input.check(openNew.example.input).ok);
  const { copyLink, dropBlank, keepBlank, listChanges, openNote } = detailModule.operations;
  deepStrictEqual([copyLink.does, dropBlank.does, keepBlank.does, listChanges.does, openItem.does, openNew.does, openNote.does], ["reach", "write", "write", "read", "read", "read", "read"]);
  ok(listChanges.input.check(listChanges.example.input).ok && !listChanges.input.check({ ...listChanges.example.input, limit: 101 }).ok);
  // @ts-expect-error a field with no known value type cannot supply a lamp key
  act(set, { lamp: field("title").type.check("lamp:a", "lamp") }, []);
  // @ts-expect-error an input of another operation
  act(set, { decision: "decision:wrong" }, []);
  // @ts-expect-error the revision is missing
  act(set, { lamp: "lamp:a" });
  // @ts-expect-error a field of another kind of item
  itemKind("file").field(text(80), { name: name("x"), in: "facts", write: ({ key }) => act(set, { lamp: key }, []) });
  deepStrictEqual(act(set, { lamp: "lamp:a" }, ["r" as Revision]).expect, ["r"]);
});

test("a box in the text is ticked in the line that was shown, and in no other", () => {
  const text = "# Why\r\n- [ ] draw it\r\n  - [x] again\n1. [ ] draw it\n> - [ ] quoted\nno box [ ] here";
  strictEqual(ticked(text, { line: 1, words: "draw it", checked: true }), text.replace("- [ ] draw", "- [x] draw"));
  strictEqual(ticked(text, { line: 2, words: "again", checked: false }), text.replace("[x]", "[ ]"));
  strictEqual(ticked(text, { line: 3, words: "draw it", checked: true }), text.replace("1. [ ]", "1. [x]"));
  strictEqual(ticked(text, { line: 4, words: "quoted", checked: true }), text.replace("> - [ ]", "> - [x]"));
  deepStrictEqual([ticked(text, { line: 1, words: "other", checked: true }), ticked(text, { line: 5, words: "here", checked: true }), ticked(text, { line: 9, words: "", checked: true })], [null, null, null]);
});

test("a fact that is set and has its own words is one more clause of the sentence; what is empty isn't there", () => {
  const has = (values: Values, placed = false) => arrange(taskItem, taskItem.parts, values, new Set(), () => true, "solo", placed).words;
  deepStrictEqual(has({ due: "2027-01-01" }), { zh: "{state}，{due}截止。", en: "{state}, due {due}." });
  deepStrictEqual(has({ due: "2027-01-01", priority: "high" }, true), { zh: "{state}，{due}截止，{priority}优先级，属于{where}。", en: "{state}, due {due}, {priority} priority, in {where}." });
});

test("a text that stands there only with words waits under Add until then, and what stands open and can be changed is offered there as well", () => {
  const of = (filled: readonly string[], may = (_name: string) => true) => { const { centre, folded, add } = arrange(decisionItem, decisionItem.parts, {}, new Set(filled), may, "solo"); return { centre, folded, add: add.filter(name => ["background", "options"].includes(name)) }; };
  deepStrictEqual(of([]), { centre: ["options"], folded: [], add: ["background", "options"] });
  deepStrictEqual(of(["background", "options"]), { centre: ["background", "options"], folded: [], add: ["options"] });
  deepStrictEqual(of(["options"], name => name !== "options" && name !== "background"), { centre: ["options"], folded: [], add: [] });
});

test("rowOf splits every sentence of task, decision, project and review in both languages without losing words or places", () => {
  for (const item of [taskItem, decisionItem, projectItem, reviewItem]) {
    const editable = new Set(Object.entries(item.fields).filter(([, f]) => Boolean(f.write)).map(([k]) => k));
    for (const { words: sentence } of item.sentences) {
      for (const language of ["zh", "en"] as const) {
        const row = rowOf(sentence, language, editable);
        const raw = sentence[language].trim().replace(/[。.]$/, "");
        const expectedPlaces = placesOf(raw).toSorted();
        const actualPlaces = [...row.controls.flatMap(c => placesOf(c.text)), ...row.quiet ? placesOf(row.quiet) : []].toSorted();
        deepStrictEqual(actualPlaces, expectedPlaces, `${item.kind} ${language}: ${raw}`);
        const sep = language === "zh" ? "，" : ", ";
        const rawTail = raw.startsWith("{state}") ? raw.slice("{state}".length).replace(/^(?:[，,：:]\s*|\s+)/, "") : raw;
        const rawClauses = rawTail ? rawTail.split(sep).map(s => s.trim()).filter(Boolean) : [];
        const quietClauses = row.quiet ? row.quiet.split(sep).map(s => s.trim()) : [];
        const controlTexts = row.controls.filter(c => c.field !== "state").map(c => c.text);
        if (language === "en") {
          for (const text of [...controlTexts, ...row.quiet ? [row.quiet] : []]) {
            if (/^[a-zA-Z]/.test(text)) ok(/^[A-Z]/.test(text), `English clause must start with capital: ${text}`);
          }
        }
        const norm = (s: string) => language === "en" ? s.toLowerCase() : s;
        deepStrictEqual([...controlTexts, ...quietClauses].map(norm).toSorted(), rawClauses.map(norm).toSorted(), `${item.kind} ${language}: ${raw}`);
      }
    }
  }
  const decEditable = new Set(Object.entries(decisionItem.fields).filter(([, f]) => Boolean(f.write)).map(([k]) => k));
  const voteSentence = decisionItem.sentences.find(s => s.has?.includes("hour"))!.words;
  deepStrictEqual(rowOf(voteSentence, "en", decEditable), {
    controls: [{ field: "state", text: "{state}" }, { field: "closes", text: "Open until {hour} on {closes}" }],
    quiet: "Asked by {owner}",
  });
  deepStrictEqual(rowOf(voteSentence, "zh", decEditable), {
    controls: [{ field: "state", text: "{state}" }, { field: "closes", text: "{closes} {hour} 截止" }],
    quiet: "{owner}发起",
  });
  const tieSentence = decisionItem.sentences.find(s => s.has?.includes("choosing") && s.has?.includes("anyway"))!.words;
  deepStrictEqual(rowOf(tieSentence, "zh", decEditable), {
    controls: [{ field: "state", text: "{state}" }],
    quiet: "请你在票数相同的选项中选定一个，不必过半数",
  });
  const taskEditable = new Set(Object.entries(taskItem.fields).filter(([, f]) => Boolean(f.write)).map(([k]) => k));
  for (const item of taskItem.sentences.filter(one => one.for === "team")) {
    const row = rowOf(item.words, "en", taskEditable);
    deepStrictEqual(row.controls.find(one => one.field === "assignees")?.text, "Assigned to {assignees}");
  }
  deepStrictEqual(taskItem.fields["assignees"]?.empty?.en, "nobody assigned");
  const doneSentence = taskItem.sentences.find(s => s.for === "team" && s.has?.includes("finished"))!.words;
  deepStrictEqual(rowOf(doneSentence, "en", taskEditable), {
    controls: [{ field: "state", text: "{state}" }, { field: "assignees", text: "Assigned to {assignees}" }],
    quiet: "On {finished}",
  });
});

test("the line that says a step is done names what went along and what stayed", () => {
  const after = { zh: "已移到回收站", en: "Moved to the trash" }, along = { name: { zh: "连同 2 个子任务", en: "with 2 subtasks" }, items: [] };
  deepStrictEqual(cameOf({ after }), after);
  deepStrictEqual(cameOf({ after, along, says: [{ words: { zh: "“{name}”留下", en: "{name} stays" }, with: { name: "Cover" } }] }), { zh: "已移到回收站，连同 2 个子任务；“Cover”留下", en: "Moved to the trash, with 2 subtasks; Cover stays" });
});
