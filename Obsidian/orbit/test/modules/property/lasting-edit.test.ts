import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { pageChanged, type PageChange } from "../../../src/contracts/services.ts";
import type { PropertyHost } from "../../../src/contracts/property.ts";
import { contract, implement, type Context } from "../../../src/kernel/index.ts";
import { credit } from "../../../src/modules/property/credit.ts";
import { rules } from "../../../src/modules/property/rules.ts";
import { editYaml } from "../../../src/shared/markdown/yaml.ts";
import { DELTA } from "../docmodel/desk.ts";
import { PropertyDesk } from "./desk.ts";

const keyboard = contract({ id: "keyboard", name: { en: "Keyboard", zh: "键盘" }, what: { en: "A writer's edits.", zh: "用户的编辑。" } });
const feature = { tags: ["property.edit-credit"] };
const day = "2020-03-12";
const original = `---\nAuthor: [bo]\nOwner: bo\nupdated: ${day}\nstatus: draft\n---\nThe first paragraph.\n`;
const sentence = "A new paragraph in the writer's own words.\n";
const typed = { is: "typed" } as const;

async function writer(t: TestContext, source = original, kind: "solo" | "team" = "team") {
  const ada = { key: "ada", name: "Lin", left: false };
  const bo = { key: "bo", name: "Lin", left: false };
  let keys!: Context;
  const state = { editing: false };
  const scheme = kind === "team" ? "seven" : "four";
  const host: PropertyHost = {
    values(path) {
      const head = editYaml(desk.text(path), []);
      return head.ok ? head.values : null;
    },
    changed() {}, kinds() {}, draw() {}, drawTitle() {}, templates: () => [], isEditing: () => state.editing,
  };
  const desk = new PropertyDesk((context, notes) => credit({
    context, notes, rules, host, members: () => kind === "team" ? [bo, ada] : [],
    schemeOf: () => scheme, isLeftAlone: () => false,
  }), kind, undefined, [{
    of: keyboard, load: async () => ({ default: implement(keyboard, ctx => { keys = ctx; return {}; }) }),
  }]);
  await desk.start({ [DELTA]: source });
  t.after(() => desk.close());
  await desk.world.finish(desk.orbit.part(keyboard.id).start());
  const pane = desk.pages.open(DELTA);
  const text = () => desk.text(DELTA);
  const about = () => rules.read({ path: DELTA, scheme }, host.values(DELTA)!);
  const signal = (before: string, origin: PageChange["origin"]) => {
    desk.pages.save(DELTA);
    keys.emit(pageChanged, { path: DELTA, origin, before, after: pane.text, saved: true });
  };
  const write = (insert: string, origin: PageChange["origin"] = typed, from = pane.text.length, to = from) => {
    const before = pane.text;
    pane.type({ from, to, insert });
    signal(before, origin);
  };
  const undo = () => {
    const before = pane.text;
    pane.undo();
    signal(before, { is: "typed", history: true });
  };
  const rest = async () => {
    await desk.world.run(desk.world.now + 2500);
    assert.deepEqual(desk.orbit.problems.map(issue => String(issue.error)), []);
  };
  return { desk, pane, text, about, write, undo, rest, ada, state };
}

test("one editor undo of a trusted paste also takes back its credit, but not a namesake's earlier credit", feature, async t => {
  const { write, pane, about, undo, rest, text } = await writer(t);
  write(sentence, { is: "typed", pasted: true });
  await rest();
  assert.deepEqual(about().people?.authors, ["bo", "ada"]);
  assert.notEqual(about().updated, day);
  assert.equal(pane.steps, 1);
  undo();
  await rest();
  assert.deepEqual(about().people?.authors, ["bo"]);
  assert.equal(about().updated, day);
  assert.ok(!text().includes(sentence));
});

test("returning to the original body removes automatic credit but keeps a date the writer entered", feature, async t => {
  const { write, pane, about, rest } = await writer(t);
  write(sentence);
  await rest();
  const credited = about();
  assert.ok(credited.people?.authors?.includes("ada") && credited.updated);
  const at = pane.text.indexOf(credited.updated);
  assert.notEqual(at, -1);
  write("2021-05-13", typed, at, at + credited.updated.length);
  await rest();
  write("", typed, pane.text.indexOf(sentence), pane.text.length);
  await rest();
  assert.equal(about().updated, "2021-05-13");
  assert.deepEqual(about().people?.authors, ["bo"]);
  assert.equal(about().people?.owner, "bo");
});

test("a synced replacement that reaches the file before the credit job reads it is not credited to this writer", feature, async t => {
  const { write, rest, desk, text } = await writer(t);
  const synced = original.replace("The first paragraph.", "A replacement from the other device.");
  let arrived = false;
  write(sentence);
  desk.pages.meanwhile = (moment, path) => {
    if (arrived || moment !== "read" || path !== DELTA) return;
    arrived = true;
    desk.pages.outside(path, synced);
  };
  await rest();
  assert.ok(arrived);
  assert.equal(text(), synced);
});

test("on a new team page one undo removes the first words and their author and update date together", feature, async t => {
  const { write, rest, about, undo, pane } = await writer(t, "");
  write(sentence);
  await rest();
  assert.equal(about().people?.owner, "ada");
  assert.deepEqual(about().people?.authors, ["ada"]);
  assert.ok(about().added && about().updated);
  assert.equal(pane.steps, 1);
  undo();
  await rest();
  assert.ok(!pane.text.includes(sentence));
  assert.ok(!about().people?.authors?.includes("ada"));
  assert.equal(about().updated, null);
});

test("opening, a plugin paste, its undo, a sync and an agent's words give no credit to the person", feature, async t => {
  const { write, undo, rest, text } = await writer(t);
  await rest();
  assert.equal(text(), original);
  write(sentence, { is: "other" });
  await rest();
  assert.equal(text(), original + sentence);
  undo();
  await rest();
  assert.equal(text(), original);
  write("A synced line.\n", { is: "carrier" });
  await rest();
  write("An agent's line.\n", { is: "orbit", module: "docmodel", by: { person: "ada", agent: { id: "ao" } } });
  await rest();
  assert.equal(text(), original + "A synced line.\nAn agent's line.\n");
});

test("a departed writer awaiting credit cannot be replaced by a member with the same display name", feature, async t => {
  const { write, desk, ada, rest, text } = await writer(t);
  write(sentence);
  await desk.world.run(desk.world.now + 500);
  ada.left = true;
  await rest();
  assert.equal(text(), original + sentence);
});

test("undo while automatic credit waits for the open properties field leaves no delayed credit", feature, async t => {
  const { write, desk, state, undo, rest, text } = await writer(t);
  state.editing = true;
  write(sentence);
  await desk.world.run(desk.world.now + 2000);
  assert.equal(text(), original + sentence);
  undo();
  state.editing = false;
  await rest();
  assert.equal(text(), original);
});

test("a solo edit leaves a note without properties exactly as written", feature, async t => {
  const source = "A plain note.\n";
  const { write, rest, text } = await writer(t, source, "solo");
  write(sentence);
  await rest();
  assert.equal(text(), source + sentence);
});
