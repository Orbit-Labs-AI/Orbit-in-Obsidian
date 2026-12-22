import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { startDevice } from "./helpers/lifecycle-devices.mjs";

const require = createRequire(import.meta.url);
const { installIntercept } = require("../lifecycle-intercept.js");

test("a cancelled or failed native prompt leaves no pass for another delete of the page", async t => {
  for (const answer of [false, new Error("closed")]) {
    const file = { path: "Notes/a.md" }, app = { fileManager: { async promptForDeletion() {
      if (answer instanceof Error) throw answer;
      return answer;
    } } };
    let calls = 0;
    t.after(installIntercept(app, { intercept: async () => ++calls === 1 ? "native" : "cancelled" }));
    const ask = () => app.fileManager.promptForDeletion(file);
    if (answer instanceof Error) await assert.rejects(ask(), /closed/);
    else assert.equal(await ask(), false);
    assert.equal(await ask(), false);
    assert.equal(calls, 2);
  }
});

function host({ focus }) {
  const body = { ownerDocument: null, closest: () => null }, doc = { body, activeElement: null };
  body.ownerDocument = doc;
  const inside = new Set(), menu = { ownerDocument: doc, closest: selector => (selector === ".menu" ? menu : null) };
  const editor = { ownerDocument: doc, closest: () => null };
  const files = ["Notes/a.md", "Notes/b.md"].map(path => ({ path }));
  const container = { contains: node => inside.has(node) };
  const explorer = { view: { tree: { selectedDoms: new Set(files.map(file => ({ file }))) }, containerEl: container } };
  const asked = [], prompted = [];
  const app = {
    workspace: { activeLeaf: { view: {} }, iterateAllLeaves: visit => visit(explorer) },
    fileManager: { promptForDeletion: async file => { prompted.push(file.path); return true; } },
  };
  doc.activeElement = { body, menu, editor }[focus];
  const previous = globalThis.document;
  globalThis.document = doc;
  const remove = installIntercept(app, { intercept: async (action, list) => { asked.push([action, list.map(file => file.path)]); return "cancelled"; } });
  return { app, files, asked, prompted, done: () => { remove(); globalThis.document = previous; } };
}

test("a delete of two pages selected in an explorer asks once for both when it comes from the explorer's menu or from no focused control", async () => {
  for (const focus of ["menu", "body"]) {
    const h = host({ focus });
    try {
      for (const file of h.files) await h.app.fileManager.promptForDeletion(file);
      assert.deepEqual(h.asked, [["delete", ["Notes/a.md", "Notes/b.md"]]], focus);
      assert.deepEqual(h.prompted, [], focus);
    } finally { h.done(); }
  }
});

test("a delete of one page from a note's editor asks about that page only, though an explorer still holds a selection with it", async () => {
  const h = host({ focus: "editor" });
  try {
    await h.app.fileManager.promptForDeletion(h.files[0]);
    assert.deepEqual(h.asked, [["delete", ["Notes/a.md"]]]);
  } finally { h.done(); }
});

test("Note Composer can redirect links after either Orbit or Obsidian deletes the merged note, but not after cancellation", async () => {
  for (const [outcome, nativeResult, expected] of [["applied", false, true], ["cancelled", true, false], ["native", true, true], ["native", false, false]]) {
    let calls = 0;
    const app = { workspace: {}, fileManager: { trashFile: async () => { calls++; return nativeResult; } } };
    const remove = installIntercept(app, { intercept: async () => outcome });
    try {
      assert.equal(await app.fileManager.trashFile({ path: "Notes/Source.md" }), expected, outcome);
      assert.equal(calls, outcome === "native" ? 1 : 0);
    } finally { remove(); }
  }
});

test("a deletion from code that Orbit refuses or cannot finish rejects, and Obsidian does not delete the file instead", async () => {
  const deleted = [], app = { workspace: {}, fileManager: { trashFile: async file => { deleted.push(file.path); } } };
  const remove = installIntercept(app, { intercept: async () => ({ failed: new Error("You may not delete Notes/a.md") }) });
  try { await assert.rejects(app.fileManager.trashFile({ path: "Notes/a.md" }), /You may not delete/); } finally { remove(); }
  assert.deepEqual(deleted, []);
});

async function selectAndDelete(t, paths) {
  const device = await startDevice(t, { "Notes/plan.md": "plan\n", "Notes/other.md": "other\n", "Loose.md": "loose\n", "Archive/old.md": "old\n" }, { admins: ["alice"] }), { fileManager, workspace } = device.app, asked = [];
  await device.documents.taskStoreOf(device.app).saveDocument("Notes/plan.md", { priority: "high" });
  const { installIntercept } = device.load("orbit-collab-core/lifecycle-intercept.js");
  fileManager.promptForDeletion = async function (file) { asked.push(file.path); await this.trashFile(file); return true; };
  t.after(device.plugin.lifecycleIntercept = installIntercept(device.app, { intercept: (...args) => device.service.intercept(...args) }));
  const files = paths.map(path => device.file(path)), leaf = { view: { tree: { selectedDoms: new Set(files.map(file => ({ file }))) }, containerEl: null } };
  workspace.activeLeaf = leaf;
  device.leaves.push(leaf);
  for (const file of files) if (device.file(file.path) === file) await fileManager.promptForDeletion(file);
  return { device, asked };
}

for (const paths of [["Notes/plan.md", "Notes"], ["Notes", "Notes/plan.md"], ["Notes/plan.md", "Notes", "Notes/other.md"]]) test("a selection of " + paths.join(", then ") + " is deleted as a whole, and the page's settings close with it", async t => {
  const { device } = await selectAndDelete(t, paths);
  assert.deepEqual([device.paths("Notes"), device.notices, new Set(device.operations())], [[], [], new Set(["delete:applied"])]);
  assert.equal(device.documents.readDocument(device.app, "Notes/plan.md").priority, "none");
  device.put("Notes/plan.md", "plan\n");
  await device.settle();
  await device.settle();
  assert.equal(device.documents.readDocument(device.app, "Notes/plan.md").priority, "high");
});

for (const paths of [["Loose.md", "Archive/old.md"], ["Archive/old.md", "Loose.md"], ["Archive/old.md", "Notes/plan.md", "Loose.md"]]) test("a selection of " + paths.join(", then ") + " goes, the archived page Obsidian's own way", async t => {
  const { device, asked } = await selectAndDelete(t, paths);
  assert.deepEqual([paths.filter(path => device.has(path)), device.notices, asked], [[], [], paths]);
});
