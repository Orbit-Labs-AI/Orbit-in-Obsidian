import test from "node:test";
import assert from "node:assert/strict";
import { createDevice, RECORDS, SPLIT_VIEW } from "./helpers/files-device.mjs";
import { indexComesLate } from "./helpers/late-index.mjs";

const NOTIFY = "orbit-notify", BOARD = "orbit-board";
const page = (...properties) => ["---", ...properties, "---", "Text.", ""].join("\n");
const PAGES = { "Notes/Draft.md": page("status: review", "orbit_review: pending"), "Notes/Read.md": page("orbit_review: approved", "orbit_reviewed: 2026-11-30"), "Notes/Plain.md": "Text.\n" };
const reviewsOf = d => d.records.api.reviews.list().map(row => `${row.path} ${row.state}`).sort();
const BOTH = ["Notes/Draft.md pending", "Notes/Read.md approved"];

async function changesOf(d) {
  const { changeLog } = d.app.plugins.plugins[NOTIFY];
  return (await d.on(changeLog.read())).entries.flatMap(entry => entry.changes.map(change => change.join(" ")));
}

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

test("My activity counts a review step only when somebody took it: not for a late index, a renamed page or a copy of an approved one", async t => {
  const d = await startedBeforeTheIndex(t, [RECORDS, NOTIFY]);
  await d.settle(30_000);
  await d.on(d.app.vault.process(d.item("Notes/Read.md"), text => `${text}More.\n`));
  await d.request({ operation: "review.approve", path: "Notes/Draft.md" });
  await d.settle();
  await d.on(d.app.vault.rename(d.item("Notes/Draft.md"), "Notes/Plan.md"));
  await d.on(d.app.vault.process(d.item("Notes/Plan.md"), text => `${text}More.\n`));
  await d.on(d.app.vault.copy(d.item("Notes/Read.md"), "Notes/Read 1.md"));
  await d.on(d.app.vault.create("Notes/New.md", page("status: review")));
  await d.settle();
  assert.deepEqual((await changesOf(d)).filter(change => change.startsWith("V")), ["V Notes/Draft.md approved", "V Notes/New.md requested"]);
});

test("My activity counts no review step while Obsidian builds its index anew", async t => {
  const d = await createDevice(t, { files: PAGES, plugins: [RECORDS, NOTIFY] });
  await d.settle(30_000);
  assert.deepEqual(await changesOf(d), []);
});

test("a tag that a text uses stays in the properties also when Obsidian has not read that text yet", async t => {
  const files = { "Harness/Harness report.md": page("tags:", "  - harness", "added: 2026-12-01", "updated: 2026-12-01"), "Notes/Ideas.md": "Read more about #harness.\n" };
  const d = await startedBeforeTheIndex(t, [RECORDS], { files });
  const { tags } = await d.request({ operation: "document.normalizeAll" });
  assert.deepEqual(tags.map(({ tag, redundant }) => [tag, redundant]), [["harness", false]]);
});

test("a page that an agent has just written and sent for review stands in Notify at once, with its buttons", async t => {
  const d = await createDevice(t, { files: PAGES, plugins: [RECORDS, NOTIFY], indexDelay: 5000 });
  await d.settle(10_000);
  const view = await d.on(d.app.plugins.plugins[NOTIFY].openInbox("todo"));
  await d.on(d.app.vault.create("Notes/New.md", "Text.\n"));
  await d.request({ operation: "review.request", path: "Notes/New.md" });
  await d.settle(1500);
  assert.equal(d.app.metadataCache.getCache("Notes/New.md"), null, "Obsidian has not read the page yet");
  const cards = [...view.contentEl.querySelectorAll(".on-row")].map(card => [card.querySelector(".on-title").textContent, card.textContent.includes("Approve")]);
  assert.deepEqual(cards.sort(), [["Draft", true], ["New", true]]);
});
