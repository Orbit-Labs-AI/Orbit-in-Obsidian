import test from "node:test";
import assert from "node:assert/strict";
import { createDevice, RECORDS, SPLIT_VIEW } from "./helpers/files-device.mjs";

const WAITING = "---\nstatus: review\n---\nText\n";
const STEP = '[data-step="approved"]';
const open = (t, options) => createDevice(t, { plugins: [RECORDS, SPLIT_VIEW], ...options });
const listOf = d => {
  d.splitView.suite.setReview(d.view("upper"), true);
  return () => [...d.view("upper").containerEl.querySelectorAll(".split-explorer-review-row")];
};
const pathsOf = rows => rows.map(row => row.dataset.path);

test("the review list shows every page that Board shows, also one in a folder that only the Agent section lists", async t => {
  const d = await open(t, { files: { "Work/a.md": WAITING, "Logs/AGENTS.md": WAITING, "top.md": WAITING } });
  const rows = listOf(d);
  assert.deepEqual(pathsOf(rows()).sort(), d.records.api.reviews.list().map(row => row.path).sort());
  assert.match(d.view("upper").containerEl.querySelector(".split-explorer-review-button").getAttribute("aria-label"), /3/);
});

test("a double click on Approve approves the page under the pointer and no other one", async t => {
  const d = await open(t, { files: { "Work/a.md": WAITING, "Work/b.md": WAITING, "Work/c.md": WAITING } });
  const rows = listOf(d), [first, second] = pathsOf(rows());
  const { transition } = d.records.reviewService;
  let steps = 0;
  d.records.reviewService.transition = function (...args) { steps += 1; return transition.apply(this, args); };
  d.dom.doubleClick(rows()[0].querySelector(STEP));
  await d.settle();
  assert.deepEqual([steps, d.notices()], [1, []]);
  assert.equal(d.properties(first).orbit_review, "approved");
  const next = rows()[0].querySelector(STEP);
  next.dispatchEvent(new d.dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
  await d.settle();
  assert.equal(d.text(second), WAITING);
});
