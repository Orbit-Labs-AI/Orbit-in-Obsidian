import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { patchNote } from "../../../src/contracts/docmodel.ts";
import { getProperties, handOver, handovers, updatePeople, type PropertyHost } from "../../../src/contracts/property.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { people } from "../../../src/modules/property/people.ts";
import { rules } from "../../../src/modules/property/rules.ts";
import { editYaml } from "../../../src/shared/markdown/yaml.ts";
import { DELTA } from "../docmodel/desk.ts";
import { PropertyDesk } from "./desk.ts";

const note = (head: string) => `---\n${head}\n---\nAn untouched paragraph.\n`;

async function team(t: TestContext, head: string, path = DELTA) {
  const members = [
    { key: "ada", name: "Ada", left: false },
    { key: "bo", name: "Rin", left: false },
    { key: "lee", name: "Rin", left: false },
  ];
  const host: PropertyHost = {
    values(file) {
      const result = editYaml(desk.text(file), []);
      return result.ok ? result.values : null;
    },
    changed() {}, kinds() {}, draw() {}, drawTitle() {}, isEditing: () => false, templates: () => [],
  };
  const desk = new PropertyDesk((context, notes) => {
    const { reads, ...operations } = people({
      context, notes, rules, host, members: () => members, schemeOf: () => "seven", isLeftAlone: () => false,
    });
    return operations;
  }, "team");
  await desk.start({ [path]: note(head) });
  t.after(() => desk.close());
  const me = desk.orbit.me;
  const history = () => [...me.all(handovers)].map(({ from, to, done }) => ({ from, to, done }));
  const hand = (from: string | null, to: string) => desk.finish(me.call(handOver, { path, from, to }));
  const read = () => desk.finish(me.call(getProperties, { path }));
  return { desk, me, members, history, hand, read, path };
}

const refused = (error: unknown) => error instanceof Refusal;

test("once one of two namesakes has taken ownership, editor undo cannot give the previous owner a second handover", { tags: ["property.transfer-owner"] }, async t => {
  const { desk, path, hand, history, read } = await team(t, "Owner: ada");
  const pane = desk.pages.open(path);
  await assert.rejects(hand("ada", "Rin"), refused);
  await assert.rejects(hand("ada", "agent"), refused);
  await hand("ada", "lee");
  assert.equal((await read()).people?.owner, "lee");
  assert.deepEqual(history(), [{ from: "ada", to: "lee", done: true }]);
  pane.undo();
  desk.pages.save(path);
  await assert.rejects(hand("ada", "bo"), refused);
  assert.equal((await read()).people?.owner, "lee");
});

test("an unreadable current owner is not an empty field or a licence to use an old owner", { tags: ["property.transfer-owner"] }, async t => {
  const head = "Owner: [bo, lee]\norbit_owner: ada\nAuthor: [ada]";
  const { desk, path, hand, read, history } = await team(t, head);
  assert.ok((await read()).unclear.includes("Owner"));
  await assert.rejects(hand(null, "ada"), { code: "unclear" });
  assert.equal(desk.text(path), note(head));
  assert.deepEqual(history(), []);
});

test("adding an author cannot displace the only owner in a legacy note", { tags: ["property.change-authors", "property.transfer-owner"] }, async t => {
  const { desk, path, me, hand, read, history } = await team(t, "orbit_author: bo");
  assert.equal((await read()).people?.owner, "bo");
  await desk.finish(me.call(updatePeople, { path, authors: { add: ["ada"] } })).catch(error => {
    assert.ok(error instanceof Refusal && ["managed", "unclear", "not-yours"].includes(error.code), String(error));
  });
  const after = await read();
  await assert.rejects(hand(after.people!.owner, "lee"), refused);
  assert.equal(after.people?.owner, "bo");
  assert.deepEqual(history(), []);
});

test("a member editing the authors of an unowned note through the note editor cannot thereby hand it over", { tags: ["property.change-authors", "property.transfer-owner"] }, async t => {
  const { desk, path, hand, history } = await team(t, "Author:\n  - bo");
  const { version, blocks } = await desk.read({ file: path });
  const at = blocks.find(block => block.kind === "properties")!.at;
  await desk.finish(desk.agent.call(patchNote, {
    file: path, since: version, edits: [{ do: "words", at, find: "- bo", text: "- bo\n  - ada" }],
  })).catch(error => {
    assert.ok(error instanceof Refusal && error.code === "managed", String(error));
  });
  await assert.rejects(hand(null, "lee"), refused);
  assert.deepEqual(history(), []);
});

test("a reviewer replaced on a second device cancels the entire conditional people change", { tags: ["property.change-reviewers", "property.change-authors"] }, async t => {
  const head = "Owner: ada\nAuthor: [ada]\nReviewer: [bo]";
  const { desk, path, me } = await team(t, head);
  const newer = note(head.replace("[bo]", "[lee]"));
  let changed = false;
  desk.pages.meanwhile = (when, file) => {
    if (when !== "decided" || file !== path || changed) return;
    changed = true;
    desk.pages.outside(path, newer);
  };
  await assert.rejects(desk.finish(me.call(updatePeople, {
    path, authors: { add: ["bo"] }, reviewers: { was: ["bo"], set: ["ada"] },
  })), refused);
  assert.ok(changed);
  assert.equal(desk.text(path), newer);
});

test("a competing owner written just before replacement wins over a prepared handover", { tags: ["property.transfer-owner"] }, async t => {
  const { desk, path, hand, history } = await team(t, "Owner: ada");
  const newer = note("Owner: bo");
  let changed = false;
  desk.pages.meanwhile = (when, file) => {
    if (when !== "decided" || file !== path || changed) return;
    changed = true;
    desk.pages.outside(path, newer);
  };
  await assert.rejects(hand("ada", "lee"), refused);
  assert.ok(changed);
  assert.equal(desk.text(path), newer);
  assert.ok(!history().some(record => record.done));
});

test("a note in a private subfolder leaves no shared handover, even an unfinished one", { tags: ["property.transfer-owner"] }, async t => {
  const { desk, path, hand, history } = await team(t, "Owner: ada", "Projects/私人/Diary.md");
  await assert.rejects(hand("ada", "lee"), refused);
  assert.deepEqual(history(), []);
  assert.equal(desk.text(path), note("Owner: ada"));
});

test("membership lost between recording an intent and writing the note stops a handover", { tags: ["property.transfer-owner"] }, async t => {
  const { desk, path, hand, history, members } = await team(t, "Owner: ada");
  const recipient = members.find(member => member.key === "lee")!;
  desk.pages.meanwhile = (when, file) => {
    if (when === "read" && file === path && history().some(record => !record.done)) recipient.left = true;
  };
  await assert.rejects(hand("ada", "lee"), refused);
  assert.ok(recipient.left);
  assert.equal(desk.text(path), note("Owner: ada"));
  assert.ok(!history().some(record => record.done));
});

test("editor undo cannot restore a removed author's right to hand over an unowned note", { tags: ["property.change-authors", "property.transfer-owner"] }, async t => {
  const { desk, path, me, read, hand } = await team(t, "Author: [ada, lee]");
  const pane = desk.pages.open(path);
  await desk.finish(me.call(updatePeople, { path, authors: { remove: ["ada"] } }));
  assert.deepEqual((await read()).people?.authors, ["lee"]);
  pane.undo();
  desk.pages.save(path);
  await assert.rejects(hand(null, "bo"), refused);
  assert.deepEqual((await read()).people?.authors, ["lee"]);
});

test("author edits on an owned note and ordinary text keep their undo steps", { tags: ["property.change-authors", "property.transfer-owner"] }, async t => {
  const { desk, path, me, hand, read } = await team(t, "Owner: ada\nAuthor: [ada]");
  const pane = desk.pages.open(path);
  await desk.finish(me.call(updatePeople, { path, authors: { add: ["lee"] } }));
  assert.equal(pane.steps, 1);
  pane.undo();
  desk.pages.save(path);
  assert.deepEqual((await read()).people?.authors, ["ada"]);
  const end = pane.text.length;
  pane.type({ from: end, to: end, insert: "More text.\n" });
  await hand("ada", "lee");
  assert.equal(pane.steps, 1);
  pane.undo();
  desk.pages.save(path);
  assert.ok(!desk.text(path).includes("More text."));
  assert.equal((await read()).people?.owner, "lee");
});

test("only a fresh authorized handover can return the note", { tags: ["property.transfer-owner"] }, async t => {
  const { desk, path, hand, history } = await team(t, "Owner: ada");
  const pane = desk.pages.open(path);
  await hand("ada", "lee");
  await assert.rejects(hand("lee", "ada"), { code: "not-yours" });
  desk.orbit.setRole("maintainer");
  await hand("lee", "ada");
  assert.equal(pane.steps, 0);
  assert.deepEqual(history(), [
    { from: "ada", to: "lee", done: true },
    { from: "lee", to: "ada", done: true },
  ]);
});

test("if ownership disappears during an ordinary author edit, the write cannot leave an undoable grant", { tags: ["property.change-authors", "property.transfer-owner"] }, async t => {
  const { desk, path, me } = await team(t, "Owner: ada\nAuthor: [ada, lee]");
  const unowned = note("Author: [ada, lee]");
  let moved = false;
  desk.pages.meanwhile = when => {
    if (when !== "decided" || moved) return;
    moved = true;
    desk.pages.outside(path, unowned);
  };
  await assert.rejects(desk.finish(me.call(updatePeople, { path, authors: { remove: ["ada"] } })), { code: "changed" });
  assert.ok(moved);
  assert.equal(desk.text(path), unowned);
});
