import test from "node:test";
import assert from "node:assert/strict";
import { createDevice, RECORDS, SPLIT_VIEW } from "./helpers/files-device.mjs";
import { indexComesLate } from "./helpers/late-index.mjs";

const NOTIFY = "orbit-notify", BOARD = "orbit-board";
const page = (...properties) => ["---", ...properties, "---", "Text.", ""].join("\n");
const PAGES = { "Notes/Draft.md": page("status: review", "orbit_review: pending"), "Notes/Read.md": page("orbit_review: approved", "orbit_reviewed: 2026-11-30"), "Notes/Plain.md": "Text.\n" };
const reviewsOf = d => d.records.api.reviews.list().map(row => `${row.path} ${row.state}`).sort();
const BOTH = ["Notes/Draft.md pending", "Notes/Read.md approved"];

async function startedBeforeTheIndex(t, plugins, options = {}) {
  const d = await createDevice(t, { files: PAGES, plugins, open: false, ...options });
  indexComesLate(d);
  await d.open();
  return d;
}

test("pages that wait for review are listed as soon as Obsidian has loaded its index, long after the start", async t => {
  const d = await startedBeforeTheIndex(t, [RECORDS, BOARD, NOTIFY, SPLIT_VIEW]), told = [];
  assert.equal(d.records.api.ready(), true);
  assert.deepEqual(reviewsOf(d), []);
  d.app.workspace.on("orbit-reviews:changed", () => told.push(reviewsOf(d)));
  await d.settle(30_000);
  assert.deepEqual(reviewsOf(d), BOTH);
  assert.deepEqual(told, [BOTH], "the views are told once, not once for each page");
  const { todo } = await d.on(d.app.plugins.plugins[NOTIFY].api.request({ operation: "notify.list" }));
  assert.deepEqual(todo.map(row => row.targetId), ["Notes/Draft.md"]);
});

test("Split View lists the pages that wait for review after a late index, with the record service and without it", async t => {
  for (const plugins of [[RECORDS, SPLIT_VIEW], [SPLIT_VIEW]]) {
    const d = await startedBeforeTheIndex(t, plugins), { suite } = d.splitView, pane = d.splitView.paneOfPath("Notes/Draft.md");
    assert.equal(suite.reviewPages(pane).length, 0);
    await d.settle(30_000);
    assert.deepEqual(suite.reviewPages(pane).map(row => row.file.path), ["Notes/Draft.md"], plugins.join());
  }
});

test("a page keeps its review when a plugin asks for the reviews before the vault has loaded, and later changes count", async t => {
  const d = await createDevice(t, { files: PAGES, plugins: [RECORDS, BOARD] });
  await d.settle();
  assert.deepEqual(reviewsOf(d), BOTH);
  await d.on(d.app.vault.modify(d.item("Notes/Plain.md"), page("status: review")));
  await d.settle();
  assert.deepEqual(reviewsOf(d), ["Notes/Draft.md pending", "Notes/Plain.md pending", "Notes/Read.md approved"]);
});
