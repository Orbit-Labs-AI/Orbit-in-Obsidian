"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { FOLDER, VERSIONS, createConflicts, notices } = require("./conflict-vault.cjs");
const { t: say } = require("../../orbit-core/runtime/i18n");

const PASSAGE = "notes/passage.md", PROPERTY = "notes/property.md", DELETED = "notes/deleted.md", SETTING = "data/plan.json", PICTURE = "img/plan.png";
const refused = message => ({ message: say(message) });
const CHANGED = refused("This file changed after the conflict, so nothing was replaced or deleted. Open it and decide by hand, then keep this version to close the conflict.");

for (const [name, pane] of [["Reading view", { mode: "preview" }], ["an editor that drops the change", { refuses: true }]]) {
  test(`a choice reaches a note that is open in ${name} before its conflict is closed`, async t => {
    const c = await createConflicts(t);
    for (const [note, choice, expected] of [[PASSAGE, "both", /^We meet on Monday\.\n\nWe meet on Friday\.$/m], [PROPERTY, "theirs", /^status: approved$/m]]) {
      const view = c.open(note, pane);
      await c.choose(note, choice);
      assert.match(c.text(note), expected);
      assert.match(view.getViewData(), expected, "the open pane shows it too");
      assert.ok(c.closed(note));
    }
  });
}

test("settling a batch of cards removes only the chosen records for the team", async t => {
  const c = await createConflicts(t), chosen = [], missing = [];
  for (const batch of [chosen, missing]) for (let n = 0; n < 21; n++) {
    const id = require("node:crypto").randomUUID();
    c.put(`${FOLDER}/${id}.json`, JSON.stringify({ ...c.record(PASSAGE), id }));
    batch.push(id);
  }
  await c.engine.git.run(["add", FOLDER]);
  await c.engine.git.run(["commit", "-q", "-m", "many conflicts"]);
  await c.store.load();
  for (const id of chosen) await c.store.resolve(id, "keep");
  for (const id of missing) await c.app.vault.adapter.remove(`${FOLDER}/${id}.json`);
  await c.sync();
  assert.equal(c.engine.status().heldDeletes?.records, missing.length);
  const shared = await c.engine.git.text(["ls-tree", "-r", "--name-only", "HEAD", "--", FOLDER]);
  assert.ok(chosen.every(id => !shared.includes(id)));
  assert.ok(missing.every(id => shared.includes(id)));
  assert.equal(c.shared(`${FOLDER}/${chosen[0]}.json`), null);
  assert.ok(c.shared(`${FOLDER}/${missing[0]}.json`));
});

test("a page of the store that a member's choice deletes goes to the team without a second question", async t => {
  const c = await createConflicts(t), page = "Collaboration/records/tasks/anna.md";
  c.elsewhere(page, "- [ ] A task\n");
  await c.sync();
  await c.store.trash(c.app.vault.getAbstractFileByPath(page));
  assert.equal(await c.sync(), "synced");
  assert.deepEqual([c.engine.status().heldDeletes, c.shared(page)], [null, null]);
});

test("a choice keeps what the member has typed into the open note and not saved yet", async t => {
  const c = await createConflicts(t);
  c.open(PASSAGE).type("typed just now\n");
  await c.choose(PASSAGE, "theirs");
  assert.equal(c.text(PASSAGE), `${VERSIONS[PASSAGE].theirs}typed just now\n`);
  assert.ok(c.closed(PASSAGE));
});

test("a choice is refused while an open pane holds a text older than the file, and changes neither", async t => {
  const c = await createConflicts(t), pane = c.open(PASSAGE);
  pane.type("typed\n");
  pane.lastSavedData = "an older text\n";
  await assert.rejects(c.choose(PASSAGE, "theirs"), refused("This note changed a moment ago. Try again in a moment."));
  assert.equal(c.text(PASSAGE), VERSIONS[PASSAGE].ours);
  assert.equal(c.closed(PASSAGE), false);
});

test("Delete the file moves the file to the trash while it is what the conflict left", async t => {
  const c = await createConflicts(t);
  await c.choose(DELETED, "theirs");
  assert.deepEqual(c.trashed, [DELETED]);
  assert.ok(c.closed(DELETED));
  assert.equal(await c.sync(), "synced");
  assert.equal(c.shared(DELETED), null);
});

for (const [name, rewrite] of [
  ["a colleague's edit that a pull brought", async c => { c.elsewhere(DELETED, "# Spec\n\nMine.\n\nand more\n"); await c.sync(); }],
  ["the member's own saved edit", async c => c.put(DELETED, "# Spec\n\nMine, and more.\n")],
  ["typing that is not saved yet", async c => c.open(DELETED).type("and more\n")],
]) {
  test(`Delete the file never takes away what was written after the conflict: ${name}`, async t => {
    const c = await createConflicts(t);
    await rewrite(c);
    await assert.rejects(c.choose(DELETED, "theirs"), CHANGED);
    assert.match(c.text(DELETED), /and more/);
    assert.deepEqual(c.trashed, []);
    assert.equal(c.closed(DELETED), false);
    await c.choose(DELETED, "keep");
    assert.ok(c.closed(DELETED), "keeping the file closes the conflict");
  });
}

test("a record that moved with the store's layout still knows what its conflict left", async t => {
  const c = await createConflicts(t), moved = "Collaboration/state/conflicts", name = `${c.record(DELETED).id}.json`;
  c.plugin.conflictFolders = () => [FOLDER, moved];
  c.put(DELETED, "# Spec\n\nMine, and more.\n");
  c.put(`${moved}/${name}`, c.text(`${FOLDER}/${name}`));
  await c.app.vault.adapter.remove(`${FOLDER}/${name}`);
  await c.engine.git.run(["add", "-A"]);
  await c.engine.git.run(["commit", "-q", "-m", "the new layout"]);
  await c.store.load();
  await assert.rejects(c.choose(DELETED, "theirs"), CHANGED);
  assert.match(c.text(DELETED), /and more/);
});

test("a file that is still there after its deletion was asked for leaves the conflict open", async t => {
  const c = await createConflicts(t);
  c.app.fileManager.trashFile = async () => {};
  await assert.rejects(c.choose(DELETED, "theirs"), refused("The file was not deleted, so this conflict stays open."));
  assert.equal(c.closed(DELETED), false);
});

test("Identity hears which page stays before the card of a deleted file closes, and hears of no other choice", async t => {
  const heard = [], can = () => ({ ok: true });
  let c;
  for (const references of [{ keepPage: async page => { heard.push([page, c.closed(DELETED)]); } }, {}]) {
    c = await createConflicts(t, { identity: { version: 1, access: { can }, references } });
    for (const file of [PASSAGE, PROPERTY, SETTING, PICTURE]) await c.choose(file, "keep");
    assert.deepEqual(heard.splice(0), []);
    await c.choose(DELETED, "keep");
    assert.deepEqual([heard.splice(0), c.closed(DELETED), c.text(DELETED)], [references.keepPage ? [[{ path: DELETED, was: DELETED }, false]] : [], true, VERSIONS[DELETED].ours]);
    const other = await createConflicts(t, { identity: { version: 1, access: { can }, references } });
    await other.choose(DELETED, "theirs");
    assert.deepEqual([heard, other.closed(DELETED)], [[], true]);
  }
});

test("Identity hears of both names when a member settles the card of a page that got two", async t => {
  const heard = [], c = await createConflicts(t, { identity: { version: 1, access: { can: () => ({ ok: true }) }, references: { keepPage: async page => { heard.push(page); } } } });
  await c.forge(DELETED, { kind: "special", base: "notes/before.md", ours: DELETED, theirs: PASSAGE });
  await c.store.resolve(c.record(DELETED).id, "keep");
  assert.deepEqual([heard, c.closed(DELETED)], [[{ path: DELETED, was: "notes/before.md" }, { path: PASSAGE, was: "notes/before.md" }], true]);
  await c.forge(PROPERTY, { kind: "special", base: "", ours: "", theirs: "" });
  await c.store.resolve(c.record(PROPERTY).id, "keep");
  assert.equal(heard.length, 2, "a link or submodule is no page");
});

test("a setting takes the other value only while it holds the one that the conflict kept", async t => {
  const chosen = await createConflicts(t);
  chosen.put(SETTING, chosen.text(SETTING).replace("anna", "carol"));
  await chosen.choose(SETTING, "theirs");
  assert.deepEqual(JSON.parse(chosen.text(SETTING)), { budget: 200, owner: "carol" });
  assert.ok(chosen.closed(SETTING));
  const changed = await createConflicts(t);
  changed.put(SETTING, changed.text(SETTING).replace("100", "500"));
  await assert.rejects(changed.choose(SETTING, "theirs"), CHANGED);
  assert.deepEqual(JSON.parse(changed.text(SETTING)), { budget: 500, owner: "anna" });
  assert.equal(changed.closed(SETTING), false);
});

test("a file that cannot be merged gives way to the other version only while nobody has changed it since", async t => {
  const chosen = await createConflicts(t);
  await chosen.choose(PICTURE, "theirs");
  assert.equal(chosen.text(PICTURE), VERSIONS[PICTURE].theirs);
  assert.deepEqual(chosen.trashed, [chosen.record(PICTURE).copyPath]);
  assert.ok(chosen.closed(PICTURE));
  const changed = await createConflicts(t);
  changed.put(PICTURE, "\0ours, second draft");
  await assert.rejects(changed.choose(PICTURE, "theirs"), CHANGED);
  assert.equal(changed.text(PICTURE), "\0ours, second draft");
  assert.equal(changed.text(changed.record(PICTURE).copyPath), VERSIONS[PICTURE].theirs);
  assert.equal(changed.closed(PICTURE), false);
});

test("keeping one version puts the other version's copy into the trash, but a copy that somebody went on with stays", async t => {
  const plain = await createConflicts(t);
  await plain.choose(PICTURE, "keep");
  assert.deepEqual(plain.trashed, [plain.record(PICTURE).copyPath]);
  const edited = await createConflicts(t), copy = edited.record(PICTURE).copyPath;
  edited.put(copy, "\0theirs, second draft");
  notices.length = 0;
  await edited.choose(PICTURE, "keep");
  assert.equal(edited.text(copy), "\0theirs, second draft");
  assert.deepEqual(edited.trashed, []);
  assert.ok(edited.closed(PICTURE));
  assert.deepEqual(notices, [say("The other version was edited after the conflict, so it stays as a file of its own: {path}", { path: copy })]);
});

for (const [path, choice] of [[PASSAGE, "both"], [PICTURE, "theirs"], [SETTING, "theirs"]]) {
  test(`retrying ${choice} for ${path} after cleanup failed never repeats a successful write`, async t => {
    const c = await createConflicts(t), vault = c.app.vault, remove = vault.delete, trash = c.app.fileManager.trashFile;
    const locked = async () => { throw new Error("EBUSY"); };
    const local = new Map();
    c.app.saveLocalStorage = (k, v) => local.set(k, v);
    c.app.loadLocalStorage = k => local.get(k);
    if (path === PICTURE) c.app.fileManager.trashFile = locked; else vault.delete = locked;
    await assert.rejects(c.choose(path, choice), refused("Your choice was saved, but the conflict could not be closed. Choose the same option again to finish."));
    const first = c.text(path);
    assert.notEqual(first, VERSIONS[path].ours);
    assert.ok(!c.closed(path));
    vault.delete = remove;
    c.app.fileManager.trashFile = trash;
    const reopened = new c.store.constructor(c.plugin);
    await reopened.load();
    let writes = 0;
    for (const op of ["process", "modifyBinary"]) {
      const run = vault[op];
      vault[op] = (...args) => { writes++; return run(...args); };
    }
    await reopened.resolve(c.record(path).id, choice);
    assert.equal(c.text(path), first);
    assert.equal(writes, 0);
    assert.ok(c.closed(path));
    if (path === PICTURE) assert.equal(c.text(c.record(path).copyPath), null);
  });
}

test("a newer edit to the chosen text or to a locked copy stops a cleanup retry", async t => {
  const c = await createConflicts(t), copy = c.record(PICTURE).copyPath;
  const remove = c.app.vault.delete, trash = c.app.fileManager.trashFile;
  c.app.vault.delete = c.app.fileManager.trashFile = async () => { throw new Error("EBUSY"); };
  await assert.rejects(c.choose(PASSAGE, "both"));
  await assert.rejects(c.choose(PICTURE, "theirs"));
  c.app.vault.delete = remove;
  c.app.fileManager.trashFile = trash;
  const next = c.text(PASSAGE) + "Later edit\n";
  c.put(PASSAGE, next);
  c.put(copy, "\0later");
  await assert.rejects(c.choose(PASSAGE, "both"), CHANGED);
  await assert.rejects(c.choose(PICTURE, "theirs"), CHANGED);
  assert.equal(c.text(PASSAGE), next);
  assert.equal(c.text(copy), "\0later");
  assert.ok(!c.closed(PASSAGE) && !c.closed(PICTURE));
});

test("a missing history check leaves even a conflict copy and its card untouched", async t => {
  const c = await createConflicts(t), binary = c.record(PICTURE).copyPath, json = "data/plan (conflict anna 2026-11-20 1000).json";
  c.put(binary, "\0newer");
  c.put(json, VERSIONS[SETTING].theirs);
  await c.forge(SETTING, { copyPath: json });
  c.engine.changedSince = async (_, p) => { if (p === binary) throw new Error("Git timed out"); return null; };
  for (const [path, choice, copy, contents] of [[PICTURE, "keep", binary, "\0newer"], [SETTING, "theirs", json, VERSIONS[SETTING].theirs]]) {
    await assert.rejects(c.choose(path, choice), refused("Orbit Sync cannot tell yet whether this file changed after the conflict, so nothing was replaced or deleted. Try again in a moment."));
    assert.equal(c.text(copy), contents);
    assert.equal(c.text(path), VERSIONS[path].ours);
    assert.equal(c.closed(path), false);
  }
  assert.deepEqual(c.trashed, []);
});

test("nothing is replaced or deleted while Git cannot say what the conflict left", async t => {
  const c = await createConflicts(t), run = c.engine.git.run;
  c.engine.git.run = (args, options) => (args[0] === "log" ? Promise.reject(new Error("no Git")) : run(args, options));
  c.engine.git.text = async (args, options) => (await c.engine.git.run(args, options)).stdout.toString("utf8");
  for (const file of [DELETED, PICTURE]) {
    await assert.rejects(c.choose(file, "theirs"), refused("Orbit Sync cannot tell yet whether this file changed after the conflict, so nothing was replaced or deleted. Try again in a moment."));
    assert.equal(c.text(file), VERSIONS[file].ours);
    assert.equal(c.closed(file), false);
  }
});
