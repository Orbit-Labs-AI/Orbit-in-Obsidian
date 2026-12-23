import assert from "node:assert/strict";
import test from "node:test";
import { createDevice, team, identityWith } from "./vault-device.mjs";

async function dropped(t) {
  const { d, identity } = await team(t, {
    identity: identityWith({ actor: "maint", enforce: true }),
    files: {
      "Old/x.md": "old", "Work/Specs/n.md": "n", "Work/2.md": "two", "Work/3.md": "three",
      ".split-explorer": "/Work/Specs\n",
    },
  });
  await d.on(d.plugin.moveToFolder(d.items("Old/x.md"), d.item("Work")));
  const batch = await d.on(d.plugin.moveToFolder(d.items("Work/Specs", "Work/2.md", "Work/3.md"), d.item("Other")));
  await d.settle();
  d.forgetNotices();
  d.faults.fail("rename", { path: "Other/2.md", code: "EPERM" });
  return { d, batch, identity };
}

async function retry(d) {
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.equal(d.text("Work/3.md"), "three");
  assert.equal(d.text("Work/2.md"), "two");
  assert.equal(d.text("Work/Specs/n.md"), "n");
  assert.equal(d.text("Work/x.md"), "old");
  assert.equal(d.text(".split-explorer"), "/Work/Specs\n");
}

test("a failed Undo puts successful steps and rules back and retries this batch, not the previous one", async t => {
  const { d, batch } = await dropped(t);
  await d.on(d.plugin.undo(batch));
  d.faults.assertUsed();
  assert.equal(d.text("Other/3.md"), "three");
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n");
  assert.equal((await d.history())[0].id, batch.id);
  assert.match(d.notices().join(" "), /try again|retry/i);
  await retry(d);
});

test("even when compensation fails the history records the completed part and the same Undo can finish", async t => {
  const { d, batch } = await dropped(t);
  d.faults.fail("rename", { path: "Work/3.md", nth: 2, code: "EBUSY" });
  await d.on(d.plugin.undo(batch));
  const [partial] = await d.history();
  assert.equal(partial.partial, true);
  d.faults.assertUsed();
  assert.equal(partial.undoes, batch.id);
  assert.ok(partial.changes.some(c => c.to === "Work/3.md"));
  assert.equal(d.text("Work/3.md"), "three");
  await d.restart();
  await retry(d);
});

test("the retry after a failed compensation also brings back the rule of a folder that had already returned", async t => {
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }),
    files: { ".split-explorer": "/Work/Specs\n", "Work/Specs/n.md": "n", "Work/2.md": "two" },
  });
  const batch = await d.on(d.plugin.moveToFolder(d.items("Work/2.md", "Work/Specs"), d.item("Other")));
  await d.settle();
  d.faults.fail("rename", { path: "Other/2.md", code: "EPERM" });
  d.faults.fail("rename", { path: "Work/Specs", nth: 2, code: "EBUSY" });
  await d.on(d.plugin.undo(batch));
  await d.settle();
  d.faults.assertUsed();
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.deepEqual([d.text("Work/2.md"), d.text("Work/Specs/n.md")], ["two", "n"]);
  assert.equal(d.text(".split-explorer"), "/Work/Specs\n");
});

test("a partial Undo keeps both rule files aligned with only the folders that actually returned", async t => {
  const rules = ["/Work/A", "/Work/B", "/Work/C", "/Lab"];
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }),
    settings: { rules },
    files: { ".split-explorer": rules.join("\n") + "\n", "Work/A/a.md": "a", "Work/B/b.md": "b", "Work/C/c.md": "c" },
  });
  const batch = await d.on(d.plugin.moveToFolder(d.items("Work/A", "Work/B", "Work/C"), d.item("Other")));
  await d.settle();
  d.faults.fail("rename", { path: "Other/A", code: "EPERM" });
  d.faults.fail("rename", { path: "Work/C", nth: 2, code: "EBUSY" });
  await d.on(d.plugin.undo(batch));
  await d.settle();
  d.faults.assertUsed();
  assert.deepEqual([d.text("Other/A/a.md"), d.text("Other/B/b.md"), d.text("Work/C/c.md")], ["a", "b", "c"]);
  const half = ["/Other/A", "/Other/B", "/Work/C", "/Lab"];
  assert.equal(d.text(".split-explorer"), half.join("\n") + "\n");
  assert.deepEqual(d.plugin.settings.rules, half);
  const [partial] = await d.history();
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.changes.filter(c => c.kind === "device").at(-1).after, half);
  await d.restart();
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.equal(d.text(".split-explorer"), rules.join("\n") + "\n");
  assert.deepEqual(d.plugin.settings.rules, rules);
});

test("compensation never moves a replacement at a just-restored path", async t => {
  const { d, batch } = await dropped(t);
  const fm = d.app.fileManager;
  const rename = fm.renameFile.bind(fm);
  fm.renameFile = async (file, to) => {
    if (to === "Work/2.md") {
      await d.app.vault.delete(d.item("Work/3.md"));
      await d.app.vault.create("Work/3.md", "replacement");
    }
    await rename(file, to);
  };
  await d.on(d.plugin.undo(batch));
  assert.equal(d.text("Work/3.md"), "replacement");
  assert.equal(d.text("Other/3.md"), null);
  assert.equal((await d.history())[0].partial, true);
});

test("a failed standalone property restore keeps the drop's rules and paths and leaves Undo available", async t => {
  const d = await createDevice({
    files: { ".split-explorer": "/Work/Specs\n", "Work/Specs/n.md": "n", "Work/p.md": "---\nworkspace: human\n---\ntext", "Other/b.md": "b" },
  });
  t.after(() => d.dispose());
  const batch = await d.on(d.plugin.moveToFolder(d.items("Work/Specs", "Work/p.md"), d.item("Other")));
  await d.settle();
  assert.ok(batch.changes.some(c => c.kind === "property"));
  d.faults.fail("writeFile", { path: "Other/p.md", code: "EPERM" });
  await d.on(d.plugin.undo(batch));
  d.faults.assertUsed();
  assert.equal(d.text("Other/Specs/n.md"), "n");
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n");
  assert.equal((await d.history())[0].id, batch.id);
});
