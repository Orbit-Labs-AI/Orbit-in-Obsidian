import test from "node:test";
import assert from "node:assert/strict";
import { createDevice, RECORDS } from "./helpers/files-device.mjs";

const NOTIFY = "orbit-notify";
const page = property => `---\n${property}\n---\nText.\n`;
const NOTES = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Notes/${i}.md`, page("captured: 2026-12-01")]));

async function device(t, files) {
  const d = await createDevice(t, { files, plugins: [RECORDS, NOTIFY] });
  await d.settle(10_000);
  return d;
}
async function changesOf(d) {
  await d.settle(5000);
  const { changeLog } = d.app.plugins.plugins[NOTIFY], counts = {};
  for (const { source, changes } of (await d.on(changeLog.read())).entries) for (const [kind] of changes) counts[`${source} ${kind}`] = (counts[`${source} ${kind}`] || 0) + 1;
  return counts;
}

test("a review step taken with the keyboard in Notify is your change", async t => {
  const d = await device(t, { "Notes/Draft.md": page("status: review"), "Notes/Open.md": "Text.\n" });
  const view = await d.on(d.app.plugins.plugins[NOTIFY].openInbox("todo"));
  await d.settle(10_000);
  [...view.contentEl.querySelectorAll("button")].find(button => button.textContent.includes("Approve")).focus();
  d.dom.press("Enter");
  assert.deepEqual(await changesOf(d), { "local M": 1, "local V": 1 });
});

test("all notes that you put in order are your changes, however long the disk takes, and those of an agent are not", async t => {
  const d = await device(t, NOTES);
  d.faults.delay("writes", { path: /^Notes\//, times: Infinity, ms: 200 });
  d.app.commands.executeCommandById("orbit-personal:normalize-all-document-properties");
  await d.settle(3000);
  d.dom.click([...d.dom.document.querySelectorAll(".modal-container button")].find(button => button.textContent === "Apply"));
  await d.settle(60_000);
  assert.deepEqual(await changesOf(d), { "local M": 30 });
  await d.request({ operation: "document.undoNormalize" });
  assert.deepEqual(await changesOf(d), { "local M": 30, "outside M": 30 });
});
