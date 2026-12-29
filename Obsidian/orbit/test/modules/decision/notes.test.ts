import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecision, decisionModule, decisions, getDecision, decisionPlaces, placeDecision, quickDecision, undoPlacement } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { desk, DELTA } from "../docmodel/desk.ts";
import { type Module } from "../../../src/kernel/index.ts";
import { locations } from "../../../src/modules/decision/placement.ts";

const modules: readonly Module[] = [
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
];
const before = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nKeep these words.\r\n";
async function setup(raw = before) {
  const one = await desk({ [DELTA]: raw }, true, modules);
  await one.world.finish(one.orbit.part("document").start());
  await one.world.finish(one.orbit.part("docmodel").start());
  await one.world.finish(one.orbit.part("decision").start());
  await one.world.run();
  const read = () => one.read({ file: DELTA });
  const make = async () => (await one.finish(one.orbit.me.call(createDecision, { question: "Which paper?" }))).decisions[0]!;
  return { one, read, make, me: one.orbit.me, text: () => one.pages.files.get(DELTA)! };
}

test("a decision placed in a note follows its file key through a rename and restoration", { tags: ["decision.place", "decision.places"] }, async () => {
  const { one, read, make, me, text } = await setup();
  const decision = await make(), since = (await read()).version;
  const result = await one.finish(me.call(placeDecision, { path: DELTA, decision, at: 4, since }));
  assert.equal(locations(text())[0]?.decision, decision);
  assert.ok(result.block.startsWith("\x60\x60\x60orbit\n"));
  const places = async () => (await one.finish(me.call(decisionPlaces, { decision }))).places;
  assert.deepEqual((await places()).map(one => one.path), [DELTA]);
  await one.move(DELTA, "New.md");
  assert.deepEqual((await places()).map(one => one.path), ["New.md"]);
  await one.move("New.md", DELTA);
  assert.equal((await one.finish(me.call(getDecision, { decision }))).archived, false);
});

test("turning a selected list into a decision and one Undo restores all original bytes", { tags: ["decision.quick"] }, async () => {
  const { one, me, text, read } = await setup(), since = (await read()).version;
  const normalized = before.replaceAll("\r\n", "\n");
  const made = await one.finish(me.call(quickDecision, { path: DELTA, at: normalized.indexOf("- Smooth"), end: normalized.indexOf("\n\n"), since }));
  assert.equal(made.shown, "placed");
  assert.equal(locations(text()).length, 1);
  const row = me.get(decisions, made.decision!)!;
  assert.equal(row.question, "Which paper?");
  assert.deepEqual(row.options.map(one => one.words), ["Smooth", "Rough"]);
  assert.equal(row.asked, null);
  await one.finish(me.call(undoPlacement, { receipt: made.receipt! }));
  assert.equal(text(), before);
  assert.equal(me.get(decisions, made.decision!), undefined);
});

test("an outdated location or a protected block never creates an orphan", { tags: ["decision.place", "decision.quick"] }, async () => {
  const { one, read, me, text } = await setup("~~~js\nconst x = 1\n~~~");
  const since = (await read()).version;
  const input = { path: DELTA, at: 10, since, question: "Is this safe?", options: ["Yes", "No"] };
  await assert.rejects(one.finish(me.call(quickDecision, input)), { code: "unsafe-place" });
  one.pages.files.set(DELTA, "New words");
  await one.fileChanged(DELTA);
  await assert.rejects(one.finish(me.call(quickDecision, input)), { code: "changed" });
  assert.equal(text(), "New words");
  assert.equal([...me.all(decisions)].length, 0);
});
