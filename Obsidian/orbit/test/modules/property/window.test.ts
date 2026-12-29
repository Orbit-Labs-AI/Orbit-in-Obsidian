import assert from "node:assert/strict";
import test from "node:test";
import { TidySession } from "../../../src/modules/property/session.ts";
import { TidyDesk } from "./tidying.ts";

const old = (body: string) => `---\ncreated: 2026-12-28\nproject: Estuary\ntags: [coast]\n---\n${body}`;
const files = { "A/Coast.md": old("A"), "B/Coast.md": old("B") };
const session = (desk: TidyDesk) => new TidySession(desk.orbit.me, error => { throw error; });

test("the window starts with the suggested tags only and tidies the precise folder and choices shown", { tags: ["property.tidy-choices", "property.normalize-all", "property.undo"] }, async t => {
  const desk = await new TidyDesk().start(files), page = session(desk);
  t.after(() => desk.close());
  await desk.world.finish(page.open(false));
  assert.deepEqual(page.preview.value!.choice.removeTags, ["coast"]);
  assert.deepEqual(page.preview.value!.choice.removeProperties, []);
  page.folder.value = "A";
  await desk.world.finish(page.scan());
  assert.equal(page.preview.value!.notes, 1);
  await desk.world.finish(page.choose("removeTags", "coast", false));
  await desk.world.finish(page.choose("removeProperties", "project", true));
  assert.deepEqual(page.preview.value!.choice.removeTags, []);
  assert.deepEqual(page.preview.value!.choice.removeProperties, ["project"]);
  await desk.world.finish(page.tidy());
  assert.equal(page.result.value!.notes, 1);
  assert.match(desk.text("A/Coast.md"), /coast/);
  assert.doesNotMatch(desk.text("A/Coast.md"), /project/);
  assert.equal(desk.text("B/Coast.md"), files["B/Coast.md"]);
  const history = session(desk);
  await desk.world.finish(history.open(true));
  assert.equal(history.result.value!.run, page.result.value!.run);
  await desk.world.finish(history.undo());
  assert.equal(history.result.value!.state, "undone");
  assert.deepEqual(Object.fromEntries(desk.pages.files), files);
});

test("Stop keeps an interrupted run at the top on reopening and Go on uses its saved choices", { tags: ["property.normalize-all", "property.undo"] }, async t => {
  const desk = await new TidyDesk().start(files), page = session(desk);
  t.after(() => desk.close());
  await desk.world.finish(page.open(false));
  desk.pages.meanwhile = when => { if (when === "replaced") page.stop(); };
  await desk.world.finish(page.tidy());
  desk.pages.meanwhile = () => {};
  assert.equal(page.result.value!.state, "writing");
  const next = session(desk);
  await desk.world.finish(next.open(false));
  assert.equal(next.result.value!.run, page.result.value!.run);
  assert.equal(next.preview.value, null);
  await desk.world.finish(next.resume());
  assert.equal(next.result.value!.state, "done");
  assert.equal(desk.all().length, 1);
  for (const path of Object.keys(files)) assert.doesNotMatch(desk.text(path), /coast/);
  await desk.world.finish(next.undo());
  assert.deepEqual(Object.fromEntries(desk.pages.files), files);
});
