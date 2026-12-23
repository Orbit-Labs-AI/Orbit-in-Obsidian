import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { createDevice, identityWith, TEAM_FILES } from "./vault-device.mjs";

const FILES = { ...TEAM_FILES, "Inbox/Untitled.md": "plan", "Inbox/keep.md": "k", "Work/w.md": "w", "Archive/old.md": "o" };

async function device(t, options = {}) {
  const made = await createDevice({ files: FILES, identity: identityWith({ actor: "maint" }), ...options });
  t.after(() => made.dispose());
  return made;
}
const drop = async (on, path, folder) => { await on.on(on.plugin.moveToFolder(on.items(path), on.item(folder))); await on.settle(); };
const undoLast = async on => { on.forgetNotices(); await on.on(on.plugin.undoLast()); await on.settle(); return on.notices(); };

describe("Undo takes back its own change only", () => {
  it("a page goes back to its old folder under the name it has been given since", async t => {
    const mine = await device(t);
    await drop(mine, "Inbox/Untitled.md", "Work");
    await mine.on(mine.app.fileManager.renameFile(mine.item("Work/Untitled.md"), "Work/Launch plan.md"));
    await mine.settle();
    await undoLast(mine);
    assert.deepEqual(mine.paths().filter(path => /Untitled|Launch/.test(path)), ["Inbox/Launch plan.md"]);
  });

  it("a page that a colleague has archived since stays in the archive, and the notice names it", async t => {
    const clock = createClock();
    const bob = await device(t, { clock, deviceId: "bbbbbbbb", identity: identityWith({ actor: "bob" }) });
    const ann = await device(t, { clock, deviceId: "aaaaaaaa", identity: identityWith({ actor: "ann" }) });
    await drop(bob, "Inbox/Untitled.md", "Work");
    await ann.pullFrom(bob);
    await ann.on(ann.plugin.archiveItems(ann.items("Work/Untitled.md")));
    await ann.settle();
    await bob.pullFrom(ann);
    const notices = await undoLast(bob);
    assert.deepEqual(bob.paths().filter(path => path.includes("Untitled")), ["Archive/Work/Untitled.md"]);
    assert.match(notices.join("\n"), /Archive\/Work\/Untitled\.md/);
  });

  it("a page whose folder was renamed since is still found and goes back", async t => {
    const mine = await device(t);
    await drop(mine, "Inbox/Untitled.md", "Work");
    await mine.on(mine.app.fileManager.renameFile(mine.item("Work"), "Projects"));
    await mine.settle();
    await undoLast(mine);
    assert.deepEqual(mine.paths().filter(path => path.includes("Untitled")), ["Inbox/Untitled.md"]);
  });

  it("a change that was undone and done again is undone by the next Undo of the last change", async t => {
    const mine = await device(t);
    await drop(mine, "Inbox/Untitled.md", "Work");
    await undoLast(mine);
    await mine.on(mine.plugin.undo((await mine.history())[0]));
    await mine.settle();
    assert.equal(mine.text("Work/Untitled.md"), "plan");
    await undoLast(mine);
    assert.equal(mine.text("Inbox/Untitled.md"), "plan");
  });

  it("a native move is not a rename just because it was recorded as one", async t => {
    const mine = await device(t);
    await drop(mine, "Inbox/Untitled.md", "Work");
    await mine.on(mine.app.fileManager.renameFile(mine.item("Work/Untitled.md"), "Archive/Done.md"));
    await mine.settle();
    const notices = await undoLast(mine);
    assert.equal(mine.text("Archive/Done.md"), "plan");
    assert.match(notices.join(" "), /Archive\/Done\.md/);
  });

  it("an item renamed since the drop brings its rule back under the new name", async t => {
    const mine = await device(t, { files: { ...FILES, ".split-explorer": "/Inbox/Specs\n", "Inbox/Specs/n.md": "n" } });
    await drop(mine, "Inbox/Specs", "Work");
    await mine.on(mine.app.fileManager.renameFile(mine.item("Work/Specs"), "Work/Documents"));
    await mine.settle();
    await undoLast(mine);
    assert.equal(mine.text("Inbox/Documents/n.md"), "n");
    assert.equal(mine.text(".split-explorer"), "/Inbox/Documents\n");
    await mine.on(mine.plugin.undo((await mine.history())[0]));
    await mine.settle();
    await undoLast(mine);
    assert.equal(mine.text(".split-explorer"), "/Inbox/Documents\n");
  });

  it("Undo removes the numeric suffix it added for a collision unless somebody renamed the note", async t => {
    const mine = await device(t, { files: { ...FILES, "Work/Untitled.md": "unrelated" } });
    await drop(mine, "Inbox/Untitled.md", "Work");
    assert.equal(mine.text("Work/Untitled 1.md"), "plan");
    await undoLast(mine);
    assert.equal(mine.text("Inbox/Untitled.md"), "plan");
    assert.equal(mine.text("Work/Untitled.md"), "unrelated");
  });
});
