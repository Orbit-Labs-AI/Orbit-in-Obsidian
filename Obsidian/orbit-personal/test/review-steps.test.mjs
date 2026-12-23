import test from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { createDevice } from "./helpers/files-device.mjs";

const PAGE = "Notes/Plan.md";
const pageWith = properties => `---\n${properties}\n---\n# Plan\n\nFirst line.\n`;
const WAITING = pageWith("status: review\ntags:\n  - work");

async function openNote(d, path) {
  const leaf = d.app.workspace.getLeaf("tab");
  await d.on(leaf.openFile(d.item(path), { state: { mode: "source", source: true } }));
  return leaf.view;
}

test("a review step on an open note keeps the properties that were typed and not saved yet", async t => {
  const d = await createDevice(t, { files: { [PAGE]: WAITING } });
  const view = await openNote(d, PAGE);
  view.editor.setValue(WAITING.replace("status: review", "status: review\ncover: sea.png").replace("First line.", "First line, and more."));
  const approved = await d.request({ operation: "review.approve", path: PAGE });
  assert.equal(approved.state, "approved");
  await d.settle(5000);
  const { cover, status, orbit_review, tags } = d.properties(PAGE);
  assert.deepEqual({ cover, status, orbit_review, tags }, { cover: "sea.png", status: undefined, orbit_review: "approved", tags: ["work"] });
  assert.match(d.text(PAGE), /First line, and more\./);
  assert.equal(view.getViewData(), d.text(PAGE));
});

test("a review step on a page that begins with a byte order mark changes its own properties", async t => {
  const d = await createDevice(t, { files: { [PAGE]: "\uFEFF" + WAITING } });
  await d.request({ operation: "review.changes", path: PAGE });
  assert.equal(d.text(PAGE), "\uFEFF" + WAITING.replace("  - work\n", "  - work\norbit_review: changes-requested\n"));
});

test("a revision reported right after the request for changes counts, although Obsidian has not read the page again", async t => {
  const d = await createDevice(t, { files: { [PAGE]: WAITING }, indexDelay: 2000 });
  await d.request({ operation: "review.changes", path: PAGE });
  const revised = await d.request({ operation: "review.revised", path: PAGE });
  assert.equal(revised.state, "revised");
  assert.equal(d.properties(PAGE).orbit_review, "revised");
});

test("a page that has just arrived can be approved before Obsidian has read it, and asking for its state says that it is not read yet", async t => {
  const d = await createDevice(t, { indexDelay: 2000 });
  await d.on(d.app.vault.createFolder("Notes"));
  await d.on(d.app.vault.create(PAGE, WAITING));
  await assert.rejects(d.request({ operation: "review.get", path: PAGE }), /still reading/);
  assert.equal((await d.request({ operation: "review.approve", path: PAGE })).state, "approved");
  await d.settle(5000);
  assert.equal((await d.request({ operation: "review.get", path: PAGE })).state, "approved");
});

test("the reviews follow the pages when another plugin asked for them before the window was ready", async t => {
  const host = createObsidian({ files: { [PAGE]: pageWith("tags: []") } }), { app, clock } = host;
  t.after(() => clock.until(host.dispose()));
  await clock.until(host.start(["orbit-personal/plugins/orbit-personal", "orbit-personal/plugins/orbit-board"]));
  await clock.advance(5000);
  const { reviews } = app.plugins.plugins["orbit-personal"].api;
  await clock.until(app.vault.modify(app.vault.getFileByPath(PAGE), WAITING));
  await clock.advance(1000);
  assert.deepEqual(reviews.list().map(row => [row.path, row.state]), [[PAGE, "pending"]]);
});

test("a step that changes nothing leaves the page as it was written", async t => {
  const odd = pageWith("status: review\ntags: [a, b]");
  const d = await createDevice(t, { files: { [PAGE]: odd } });
  assert.equal((await d.request({ operation: "review.request", path: PAGE })).state, "pending");
  assert.equal(d.text(PAGE), odd);
});

test("a page whose properties cannot be read says so in a plain sentence and stays as it is", async t => {
  const broken = pageWith("status: review\ntitle: [unclosed");
  const d = await createDevice(t, { files: { [PAGE]: broken }, language: "zh-CN" });
  await assert.rejects(d.request({ operation: "review.request", path: PAGE }), { message: "无法读取这个页面的属性，所以没有做任何更改。请先改好属性再重试。" });
  assert.equal(d.text(PAGE), broken);
});

test("a renamed page keeps its review and the steps taken, and the next page of the old name starts without them", async t => {
  const d = await createDevice(t, { files: { [PAGE]: WAITING } });
  const { reviews } = d.records.api;
  await d.request({ operation: "review.changes", path: PAGE });
  await d.on(d.app.vault.rename(d.item("Notes"), "Work"));
  await d.settle();
  assert.deepEqual(reviews.list().map(row => [row.path, row.state]), [["Work/Plan.md", "changes-requested"]]);
  assert.deepEqual((await d.on(reviews.timeline("Work/Plan.md"))).map(step => step.to), ["changes-requested"]);
  await d.on(d.app.vault.createFolder("Notes"));
  await d.on(d.app.vault.create(PAGE, WAITING));
  await d.settle();
  assert.deepEqual(await d.on(reviews.timeline(PAGE)), []);
});

test("an archived page waits for no review and waits again when it comes back", async t => {
  const d = await createDevice(t, { files: { [PAGE]: WAITING } });
  const { reviews } = d.records.api;
  const { operationId } = await d.request({ operation: "lifecycle.archive", paths: [PAGE] });
  await d.settle();
  assert.deepEqual(reviews.list(), []);
  await d.request({ operation: "lifecycle.restore", operationId });
  await d.settle();
  assert.deepEqual(reviews.list().map(row => [row.path, row.state]), [[PAGE, "pending"]]);
});

test("a copy of an approved page has a review of its own", async t => {
  const d = await createDevice(t, { files: { [PAGE]: WAITING } });
  await d.request({ operation: "review.approve", path: PAGE });
  await d.settle();
  await d.on(d.app.vault.copy(d.item(PAGE), "Notes/Plan 1.md"));
  await d.settle();
  await d.request({ operation: "review.request", path: "Notes/Plan 1.md" });
  await d.settle();
  assert.deepEqual(d.records.api.reviews.list().map(row => [row.path, row.state]).sort(), [["Notes/Plan 1.md", "pending"], [PAGE, "approved"]]);
});

test("a page that was approved waits again when somebody writes status: review into it, and the approval of that round counts", async t => {
  const d = await createDevice(t, { files: { [PAGE]: pageWith("orbit_review: approved\norbit_reviewed: 2026-11-02") } }), states = () => d.records.api.reviews.list().map(row => row.state);
  await d.on(d.app.vault.process(d.item(PAGE), text => text.replace("orbit_review", "status: review\norbit_review")));
  await d.settle();
  assert.deepEqual(states(), ["pending"]);
  assert.deepEqual((await d.request({ operation: "reminders.list" })).map(row => row.targetId), [PAGE]);
  await d.request({ operation: "review.approve", path: PAGE });
  await d.settle();
  assert.deepEqual(states(), ["approved"]);
  assert.equal(d.properties(PAGE).status, undefined);
});

test("a page keeps its place in the review list while its properties are half typed, and is not announced a second time", async t => {
  const d = await createDevice(t, { files: { [PAGE]: WAITING }, plugins: ["orbit-personal", "orbit-notify"] }), { reviews } = d.records.api;
  const write = async (from, to) => { await d.on(d.app.vault.process(d.item(PAGE), text => text.replace(from, to))); await d.settle(5000); };
  const reminder = async () => (await d.request({ operation: "reminders.list" })).map(row => row.id);
  const before = await reminder();
  await write("tags:", "title: [half\ntags:");
  assert.deepEqual([reviews.list().map(row => row.state), await reminder()], [["pending"], before]);
  await write("[half", "[half]");
  assert.deepEqual([reviews.list().map(row => row.state), await reminder()], [["pending"], before]);
  const { entries } = await d.on(d.app.plugins.plugins["orbit-notify"].changeLog.read());
  assert.deepEqual(entries.flatMap(entry => entry.changes).filter(([kind]) => kind === "V"), []);
  await write(/^---[^]*?---\n/, "---\n---\nAbove a line.\n\n---\n");
  assert.deepEqual(reviews.list(), []);
});
