import assert from "node:assert/strict";
import test from "node:test";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { auto, creditNote, type PropertyHost } from "../../../src/contracts/property.ts";
import { pageChanged, type PageChange } from "../../../src/contracts/services.ts";
import { contract, implement, updateSettings, type Module, type Origin } from "../../../src/kernel/index.ts";
import { credit } from "../../../src/modules/property/credit.ts";
import type { Scheme } from "../../../src/modules/property/parts.ts";
import { rules } from "../../../src/modules/property/rules.ts";
import { localDay } from "../../../src/shared/day.ts";
import { editYaml } from "../../../src/shared/markdown/yaml.ts";
import { World } from "../../kit/world/world.ts";
import { PropertyDesk } from "./desk.ts";

const path = "Projects/Delta.md", body = "# Delta\n\nThe coast retreats.\n", more = "More.\n";
const head = "---\nupdated: 2026-12-20\nAuthor: [bo]\nOwner: bo\ncolour: blue # keep\n---\n";
const keys = contract({ id: "keyboard", name: { en: "Keyboard", zh: "键盘" }, what: { en: "Somebody types.", zh: "有人打字。" } });

async function open(text = head + body, scheme: Scheme = "seven") {
  let tell!: (change: PageChange) => void;
  const keyboard: Module = { of: keys, load: async () => ({ default: implement(keys, context => {
    tell = change => context.emit(pageChanged, change);
    return {};
  }) }) };
  const state = { editing: false, excluded: false, scheme, left: false, joined: true };
  const host: PropertyHost = {
    values: () => null, changed() {}, kinds() {}, draw() {}, drawTitle() {}, templates: () => [],
    isEditing: () => state.editing,
  };
  const desk = new PropertyDesk((context, notes) => credit({
    context, notes, host, rules, schemeOf: () => state.scheme, isLeftAlone: () => state.excluded,
    members: () => (state.joined ? ["ada", "bo"] : ["bo"]).map(key => ({ key, name: "Alex", left: key === "ada" && state.left })),
  }), scheme === "four" ? "solo" : "team", new World(), [keyboard]);
  desk.pages.files.set(path, text);
  await desk.open();
  await desk.world.finish(desk.orbit.part(keys.id).start());
  desk.orbit.me.items(startsWithOrbit, () => {});
  await desk.world.run();
  const pane = desk.pages.open(path);
  const wait = (ms = 1600) => desk.world.run(desk.world.now + ms);
  const tellEdit = (before: string | null, origin: Origin = { is: "typed" }) => tell({ path, before, after: pane.text, origin, saved: false });
  function change(find: string, insert: string, origin?: Origin) {
    const before = pane.text, from = find ? before.indexOf(find) : before.length;
    assert.notEqual(from, -1);
    pane.type({ from, to: from + find.length, insert });
    tellEdit(before, origin);
  }
  function values() {
    const result = editYaml(pane.text, []);
    assert.ok(result.ok);
    return { ...result.values };
  }
  return { desk, pane, change, values, wait, state, tellEdit, today: localDay(desk.world.now) };
}

test("Orbit hears the first words that a person types, before anybody has opened anything of this module, and writes the date without a step in his undo or a line in the log", { tags: ["property.edit-credit"] }, async t => {
  const { desk, pane, change, values, wait, tellEdit, today } = await open();
  t.after(() => desk.close());
  const log = () => desk.disk.names("log/").map(name => desk.disk.peek(name)).join("");
  const start = log();
  change("", more);
  const steps = pane.steps;
  await wait(1499);
  assert.equal(pane.text, head + body + more);
  await wait(1);
  assert.deepEqual(values(), { updated: today, Author: ["bo", "ada"], Owner: "bo", colour: "blue" });
  assert.deepEqual([pane.steps, log()], [steps, start]);
  const before = pane.text;
  pane.undo();
  tellEdit(before, { is: "typed", history: true });
  await wait();
  assert.equal(pane.text, head + body);
  assert.equal(desk.text(path), head + body);
  assert.equal(log(), start);
});

test("a blank note gets a head only on the first lasting paste, and loses it when that text goes", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, values, wait, pane, today } = await open("");
  t.after(() => desk.close());
  await wait();
  assert.equal(pane.text, "");
  change("", more, { is: "typed", pasted: true });
  await wait();
  assert.deepEqual(values(), { added: today, updated: today, Author: ["ada"], Owner: "ada", Agent: [], Reviewer: ["ada"], Types: [] });
  change(more, "");
  await wait();
  assert.equal(pane.text, "");
});

test("a later property edit survives taking back the body; the original author's credit stays", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, values, wait, pane } = await open();
  t.after(() => desk.close());
  change("", more);
  await wait();
  assert.deepEqual(values()["Author"], ["bo", "ada"]);
  change("blue", "green");
  change(String(values()["updated"]), "2026-12-01");
  change(more, "");
  await wait();
  assert.deepEqual(values(), { updated: "2026-12-01", Author: ["bo"], Owner: "bo", colour: "green" });
  assert.match(pane.text, /green # keep/);
});

test("changes by sync, a plugin, an agent or another Orbit operation end the episode, and undo alone cannot start one", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, values, wait, pane } = await open();
  t.after(() => desk.close());
  for (const origin of [{ is: "other" }, { is: "carrier" }, { is: "orbit", module: "docmodel", by: { person: "ada", agent: { id: "ao" } } }, { is: "orbit", module: "property", by: { person: "ada" } }] as const) {
    change("", more);
    change("", "Theirs.\n", origin);
    await wait();
    assert.ok(pane.text.startsWith(head));
  }
  change("Theirs.\n", "", { is: "typed", history: true });
  change("blue", "red");
  await wait();
  assert.equal(values()["updated"], "2026-12-20");
  assert.deepEqual(desk.pages.origins, []);
});

test("back at the beginning before rest, an ambiguous owner, or an edit while automatic credit is off cannot give a name or a right", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, pane, wait, state } = await open();
  t.after(() => desk.close());
  change("", more);
  change(more, "");
  await wait();
  assert.equal(pane.text, head + body);
  state.excluded = true;
  change("", more);
  await wait();
  state.excluded = false;
  state.scheme = "none";
  change("", more);
  await wait();
  state.scheme = "seven";
  change("Owner: bo", "Owner: [bo, cy]");
  change("", more);
  await wait();
  assert.ok(pane.text.startsWith(head.replace("Owner: bo", "Owner: [bo, cy]")));
  change("Owner: [bo, cy]", "Owner: bo");
  desk.orbit.setRole("maintainer");
  await desk.finish(desk.orbit.me.call(updateSettings, { set: { [auto.id]: false }, for: "team" }));
  change("", more);
  await wait();
  assert.ok(pane.text.startsWith(head));
});

test("while a property is being edited the date waits, and a newer burst restarts the delay", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, pane, values, wait, state, today } = await open();
  t.after(() => desk.close());
  state.editing = true;
  change("", more);
  await wait(3000);
  assert.ok(pane.text.startsWith(head));
  state.editing = false;
  await wait(2000);
  assert.equal(values()["updated"], today);
  change(more, "");
  await wait(1400);
  change("", more);
  await wait(200);
  assert.equal(values()["updated"], today);
});

test("after half an hour an edit which returns to the old beginning is a new contribution", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, values, wait, today } = await open();
  t.after(() => desk.close());
  change("", more);
  await wait(30 * 60 * 1000);
  change(more, "");
  await wait();
  assert.equal(values()["updated"], today);
  assert.deepEqual(values()["Author"], ["bo", "ada"]);
});

test("alone only an existing head gets a date, which also comes back on undo", { tags: ["property.edit-credit"] }, async t => {
  for (const initial of [body, head + body]) {
    const { desk, change, pane, values, wait, today } = await open(initial, "four");
    t.after(() => desk.close());
    change("", more);
    await wait();
    assert.equal(pane.text, initial.replace("2026-12-20", today) + more);
    if (initial !== body) assert.deepEqual(values()["Author"], ["bo"]);
    change(more, "");
    await wait();
    assert.equal(pane.text, initial);
  }
});

test("a matching display name cannot stand in for an absent member or a member who left before the write", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, pane, state, wait } = await open();
  t.after(() => desk.close());
  state.joined = false;
  change("", more);
  await wait();
  assert.ok(pane.text.startsWith(head));
  state.joined = true;
  let reads = 0;
  desk.pages.meanwhile = moment => {
    if (moment === "read" && ++reads === 2) state.left = true;
  };
  change("", "Again.\n");
  await wait();
  assert.equal(state.left, true);
  assert.ok(pane.text.startsWith(head));
});

test("nothing is attributed when the note has changed underneath the delayed edit", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, pane, wait } = await open();
  t.after(() => desk.close());
  change("", more);
  let reads = 0;
  desk.pages.meanwhile = moment => {
    if (moment === "read" && ++reads === 2) desk.pages.files.set(path, head + body.replace("coast", "shore"));
  };
  await wait();
  assert.equal(pane.text, head + body.replace("coast", "shore") + more);
});

test("when another name is added by hand, undo removes only the credit Orbit added", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, values, wait } = await open();
  t.after(() => desk.close());
  change("", more);
  await wait();
  change("bo, ada", "bo, ada, cy");
  change(more, "");
  await wait();
  assert.deepEqual(values()["Author"], ["bo", "cy"]);
  assert.equal(values()["updated"], "2026-12-20");
});

test("a tool asking directly during the delay cannot claim a contribution", { tags: ["property.edit-credit"] }, async t => {
  const { desk, change, pane } = await open();
  t.after(() => desk.close());
  change("", more);
  const call = desk.agent.call(creditNote, { path });
  await desk.world.run(desk.world.now + 10);
  assert.equal((await call).out.updated, "2026-12-20");
  assert.equal(pane.text, head + body + more);
});
