"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { sharedVault, device, disposeDevices } = require("./comment-service-fixture.cjs");

const AGENT = { harness: "Test harness", model: "Packing model" };
const PATH = "Notes/many.md";
const THREADS = 300;
const BATCH = 30;

async function postBatch(note, first) {
  const vault = sharedVault(note), alice = device(vault);
  await alice.workspace.scan();
  const roots = [];
  for (let line = first; line < first + BATCH; line++) {
    roots.push(await alice.comments.post({ path: PATH, selector: { lines: { from: line, to: line } }, text: `about ${line}`, agent: AGENT }));
  }
  for (const thread of roots) await alice.comments.setState({ id: thread.id, resolved: true, expectedHeads: thread.heads, agent: AGENT });
  return { vault, roots };
}

test("three hundred agent threads pack like any comments: one file per event becomes a few packs, and every record keeps its authors, origin and changes", async t => {
  t.after(disposeDevices);
  const lines = Array.from({ length: THREADS }, (_, index) => `Line ${index + 1} to comment on.`).join("\n");
  const note = { [PATH]: `# Many\n${lines}\n` };
  const vault = sharedVault(note), remaining = new Set();
  for (let first = 2; first < THREADS + 2; first += BATCH) {
    const batch = await postBatch(note, first);
    for (const root of batch.roots) remaining.add(root.id);
    for (const folder of batch.vault.folders) await vault.adapter.mkdir(folder);
    for (const [file, raw] of batch.vault.files) {
      assert.ok(!file.includes("provenance"));
      if (file === PATH || file.startsWith(".obsidian/")) continue;
      assert.ok(!vault.files.has(file), "each writer contributes distinct files: " + file);
      vault.put(file, raw);
    }
  }
  assert.equal(remaining.size, THREADS);
  const alice = device(vault);
  await alice.workspace.scan();
  await alice.journal.refresh();
  assert.equal(alice.journal.list("comment").length, THREADS);
  const count = () => {
    const files = [...vault.files.keys()];
    return { events: files.filter(file => /\/events\//.test(file) && !file.includes("/packs/")).length, packs: files.filter(file => /\/packs\//.test(file)).length, other: files.filter(file => file.includes("provenance")).length };
  };
  const before = count();
  const summary = await alice.journal.compact({ force: true, now: Date.now() + 400 * 864e5 });
  const after = count();
  assert.deepEqual([before.events, before.other], [600, 0]);
  assert.ok(summary.events > 0, JSON.stringify(summary));
  assert.deepEqual([after.events, after.other], [0, 0], JSON.stringify({ before, after, summary }));
  assert.ok(after.packs > 0 && after.packs <= 2 * summary.packs.length, JSON.stringify({ after, summary }));
  const fresh = device(vault);
  await fresh.workspace.scan(); await fresh.journal.refresh();
  let cursor = null;
  do {
    const seen = await fresh.comments.threads({ path: PATH, state: "all", limit: 100, cursor });
    assert.equal(seen.total, THREADS);
    assert.ok(seen.threads.length);
    for (const thread of seen.threads) {
      assert.ok(remaining.delete(thread.id), "each packed thread is read exactly once");
      const comment = thread.comments[0];
      assert.deepEqual(comment.authors, ["agent", "alice"]);
      assert.ok(comment.origin.recorded);
      assert.ok(comment.changes.some(change => change.to === "resolved" && change.agent?.model === AGENT.model));
    }
    cursor = seen.next;
  } while (cursor);
  assert.equal(remaining.size, 0, "all three pages of threads must be checked");
});
