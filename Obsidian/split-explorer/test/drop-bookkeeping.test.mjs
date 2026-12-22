import test from "node:test";
import assert from "node:assert/strict";
import { team, identityWith } from "./vault-device.mjs";

function folders(t, options = {}) {
  return team(t, {
    identity: identityWith({ actor: "maint" }),
    files: { ".split-explorer": "/Work/Specs\n/Tools\n", "Work/Specs/n.md": "n", "Work/last.md": "last", ...options.files },
    settings: options.settings,
  });
}

const drop = d => d.plugin.moveToFolder(d.items("Work/Specs", "Work/a.md", "Work/last.md"), d.item("Other"));

test("a host link update that fails after rename leaves a real move, its rule and the rest of the drop undoable", async t => {
  const { d } = await folders(t, { files: { "Ref/link.md": "[[Work/Specs/n]]" } });
  d.faults.fail("writeFile", { path: "Ref/link.md", code: "EBUSY" });
  const entry = await d.on(drop(d));
  await d.settle();
  d.faults.assertUsed();
  assert.equal(d.text("Other/Specs/n.md"), "n");
  assert.equal(d.text("Other/last.md"), "last");
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.equal(entry?.changes.filter(c => c.kind === "path").length, 3);
  assert.match(d.notices().join(" "), /links/i);
  assert.doesNotMatch(d.notices().join(" "), /could not move/i);
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/Specs/n.md"), "n");
});

test("a failed rename before the file moves says which other items did not move", async t => {
  const { d } = await folders(t);
  d.faults.fail("rename", { path: "Work/a.md", code: "EPERM" });
  const entry = await d.on(drop(d));
  d.faults.assertUsed();
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(entry.changes.filter(c => c.kind === "path").length, 1);
  assert.match(d.notices().join(" "), /Work\/last\.md/);
});
