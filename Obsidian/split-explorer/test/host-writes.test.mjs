import assert from "node:assert/strict";
import { test } from "node:test";
import { createDevice, identityWith, syncWith, team } from "./vault-device.mjs";

test("the folder in a new note's name wins over the pane and fallback, without creating restricted or top-level folders", async t => {
  const { d } = await team(t, { files: { "团队/Bob (@bob)/me.md": "me" } });
  const create = (path, parent = null) => d.on(d.app.fileManager.createNewFile(parent, path, "md", "body"));
  assert.equal((await create("Work/Meetings/retro")).path, "Work/Meetings/retro.md");
  assert.equal((await create("Meetings/plan", d.item("Work"))).path, "Work/Meetings/plan.md");
  assert.equal((await create("quick")).path, "团队/Bob (@bob)/quick.md");
  for (const path of ["Guides/no", "NewTop/new", "Work/../Guides/no"]) await assert.rejects(create(path));
  assert.equal(d.text("Guides/no.md"), null);
});

test("a creation checks the final name and current rights after Obsidian resolves the folder", async t => {
  const { d, identity } = await team(t, { files: { "Work/old.md": "old" } });
  const fm = d.app.fileManager;
  const get = fm.getOrCreateFolder.bind(fm);
  identity.state.rules = { "Work/old 1.md": { owners: ["ann"], editors: [] } };
  await assert.rejects(d.on(fm.createNewFile(null, "Work/old", "md", "denied")));
  assert.equal(d.text("Work/old 1.md"), null);
  fm.getOrCreateFolder = async path => {
    const folder = await get(path);
    identity.state.rules = { "Work/": { owners: ["ann"], editors: [] } };
    return folder;
  };
  await assert.rejects(d.on(fm.createNewFile(null, "Work/new", "md", "denied")));
  assert.equal(d.text("Work/new.md"), null);
  assert.ok(d.notices().some(message => message.includes("ann")));
});

test("an explicit leaf is checked under its real extension, not as a same-named restricted folder", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "bob", protection: { paths: ["Work/Rules/"], allow: [] } }), files: { "Work/Rules/r.md": "r" } });
  const made = await d.on(d.app.fileManager.createNewFile(null, "Work/Rules", "md", "text"));
  assert.equal(made.path, "Work/Rules.md");
});

test("Obsidian's own Move file to…, which can create the folder, and its duplicate item serve a maintainer, and close when the account changes", async t => {
  const { d, identity } = await team(t);
  const click = async (icon, path, actor = "maint") => {
    identity.state.actor = "maint";
    d.dom.rightClick(await d.reveal(path));
    const item = d.menuItem(icon);
    identity.state.actor = actor;
    d.dom.click(item);
    await d.settle();
  };
  const folders = () => d.dialog.getItems().map(folder => folder.path);
  for (const path of ["Guides/g.md", "Work/a.md"]) {
    await click("folder-tree", path);
    assert.ok(folders().includes("/") && folders().includes("Guides"), "Obsidian's own picker for a maintainer: " + path);
    d.dialog.close();
  }
  await click("files", "Guides/g.md");
  assert.equal(d.text("Guides/g 1.md"), "g");
  await click("files", "Guides/g.md", "bob");
  assert.equal(d.text("Guides/g 2.md"), null, "no copy after the account changed");
  await click("folder-tree", "Guides/g.md", "bob");
  assert.equal(d.dialog, null, "no picker after the account changed");
  await click("folder-tree", "Work/a.md", "bob");
  assert.ok(folders().length > 0 && folders().every(path => path !== "/" && !path.startsWith("Guides")), "Split View's own picker takes over, without the root and the protected folders");
});

test("a new note waits while Orbit Identity still reads the account or the rules after the start, from a link and from a pane", async t => {
  for (const [wait, ready] of [[{ actor: null }, { actor: "bob" }], [{ loading: true }, { loading: false }]]) {
    for (const pane of [false, true]) {
      const identity = identityWith({ actor: "bob", enforce: true, ...wait });
      const { d } = await team(t, { identity, sync: syncWith() });
      d.clock.setTimeout(() => {
        Object.assign(identity.state, ready);
        for (const event of ["orbit-identity:changed", "orbit-access:changed"]) d.app.workspace.trigger(event);
      }, 400);
      if (pane) await d.on(d.view("upper").createAbstractFile("file", d.item("Work")));
      else await d.on(d.app.fileManager.createNewFile(d.item("Work"), "quick", "md", "text"));
      assert.ok(d.item(pane ? "Work/Untitled.md" : "Work/quick.md"), JSON.stringify(wait));
      assert.deepEqual(d.notices(), []);
    }
  }
});

test("a new note waits a few seconds at most, and not at all for an account that Orbit Identity has looked for in vain", async t => {
  for (const [membersReady, waits] of [[() => false, true], [() => true, false]]) {
    const { d } = await team(t, { identity: identityWith({ actor: null, enforce: true, membersReady }), sync: syncWith() });
    const asked = d.clock.monotonic();
    await assert.rejects(d.on(d.app.fileManager.createNewFile(d.item("Work"), "quick", "md", "text")), /account/);
    const waited = d.clock.monotonic() - asked;
    assert.ok(waits ? waited >= 2000 && waited <= 10_000 : waited < 1000, "waited " + waited + " ms");
    assert.equal(d.text("Work/quick.md"), null);
    assert.equal(d.notices().length, 1);
  }
});

test("a new note asks for the rights again at its real place when its folder was typed in another case", async t => {
  const { d, identity } = await team(t);
  const fm = d.app.fileManager;
  const get = fm.getOrCreateFolder.bind(fm);
  fm.getOrCreateFolder = async path => {
    const folder = await get(path);
    identity.state.rules = { "Work/": { owners: ["ann"], editors: [] } };
    return folder;
  };
  await assert.rejects(d.on(fm.createNewFile(null, "work/new", "md", "denied")));
  assert.equal(d.text("Work/new.md"), null);
});

function countNative(calls) {
  return ({ host }) => {
    const { prototype } = host.explorer.View;
    const { handlePaste } = prototype;
    prototype.handlePaste = function (event) { calls.native += 1; return handlePaste.call(this, event); };
  };
}

function pasteInto(d) {
  const view = d.view("upper");
  const board = () => ({ preventDefault() {}, stopPropagation() {}, clipboardData: new d.dom.DataTransfer() });
  return {
    view,
    async cut(path) {
      const event = board();
      await d.reveal(path);
      view.tree.selectItem(view.fileItems[path]);
      view.handleCut(event);
      return event;
    },
    async paste(operation, paths, target, event = board()) {
      if (target) await d.reveal(target);
      view.tree.setFocusedItem(target ? view.fileItems[target] : null);
      if (paths) event.clipboardData.setData("obsidian/files", JSON.stringify({ operation, paths }));
      return d.on(view.handlePaste(event));
    },
  };
}

async function clipboard(t, options) {
  const calls = { native: 0 };
  const made = await team(t, { onProgram: countNative(calls), ...options });
  return { ...made, ...pasteInto(made.d), native: () => calls.native };
}

test("cut and copy cannot use native paste to cross root or protected paths; cuts follow the pane and remain undoable", async t => {
  const { d, view, paste, native } = await clipboard(t);
  await paste("cut", ["Work"], "Other");
  await paste("cut", ["Guides/g.md"], "Work");
  await paste("copy", ["Work/a.md"], "Guides");
  await paste("copy", ["Guides/g.md"], "Work");
  d.plugin.setScope(view, "");
  await paste("cut", ["Work/a.md"], null);
  assert.equal(native(), 0);
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(d.text("Work/g.md"), null, "nothing is copied out of a protected folder");
  d.plugin.setScope(view, "Other");
  await paste("cut", ["Work/a.md"], null);
  assert.equal(d.text("Other/a.md"), "a");
  const [drop] = await d.history();
  assert.equal(drop.type, "drop");
  await d.on(d.plugin.undo(drop));
  await paste("copy", ["Work/a.md"], "Other/b.md");
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["a", "a"]);
});

test("a cut from this view cannot move a different file that replaced the selected one", async t => {
  const { d, cut, paste, native } = await clipboard(t);
  const event = await cut("Work/a.md");
  await d.on(d.app.vault.delete(d.item("Work/a.md")));
  await d.on(d.app.vault.create("Work/a.md", "replacement"));
  await paste("cut", null, "Other", event);
  assert.equal(native(), 0);
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["replacement", null]);
});

test("a paste of several copies writes none of them when one is not allowed", async t => {
  const { d, identity, paste, native } = await clipboard(t, { files: { "Work/z.md": "z" } });
  identity.state.rules = { "Other/z.md": { owners: ["ann"], editors: [] } };
  await paste("copy", ["Work/a.md", "Work/z.md"], "Other");
  assert.equal(native(), 0);
  assert.deepEqual([d.text("Other/a.md"), d.text("Other/z.md")], [null, null]);
});

test("a copy checks the available name and every descendant before writing", async t => {
  const { d, identity, paste, native } = await clipboard(t, { files: { "Work/Tree/inner.md": "untouched", "Other/a.md": "existing" } });
  identity.state.rules = {
    "Other/a 1.md": { owners: ["ann"], editors: [] },
    "Other/Tree/inner.md": { owners: ["ann"], editors: [] },
  };
  await paste("copy", ["Work/a.md"], "Other");
  await paste("copy", ["Work/Tree"], "Other");
  assert.equal(native(), 0);
  assert.equal(d.text("Other/a 1.md"), null);
  assert.ok(!d.item("Other/Tree"));
  assert.ok(d.notices().some(message => message.includes("ann")));
});

test("a queued copy rechecks the destination when it runs and never falls through to the host", async t => {
  const { d, identity, view, paste, native } = await clipboard(t);
  view.workQueue.queue = fn => {
    identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
    return fn();
  };
  await paste("copy", ["Work/a.md"], "Other");
  assert.equal(native(), 0);
  assert.equal(d.text("Other/a.md"), null);
});

const pictures = (name, data = async () => Buffer.from("body")) => [{ name, type: "image/png", arrayBuffer: data }];

test("a system import waits for the data but checks rights again at the actual destination before creating it", async t => {
  const { d, identity } = await team(t);
  const folder = await d.reveal("Work");
  assert.ok(d.dom.dropFiles(folder, pictures("before.png")));
  await d.settle();
  assert.equal(d.text("Work/before.png"), "body");
  const data = Promise.withResolvers();
  assert.ok(d.dom.dropFiles(folder, pictures("after.png", () => data.promise)));
  identity.state.rules = { "Work/after.png": { owners: ["ann"], editors: [] } };
  data.resolve(Buffer.from("body"));
  await d.settle();
  assert.equal(d.text("Work/after.png"), null);
  assert.ok(d.notices().some(message => message.includes("ann")));
});

test("a file dragged from the system checks the actual row and carries the refusal to the drop handler", async t => {
  const { d, identity } = await team(t);
  const drop = async (target, name = "new.md") => {
    d.forgetNotices();
    d.dom.dropFiles(target, pictures(name));
    await d.settle();
    return d.notices().join(" ");
  };
  assert.match(await drop(await d.reveal("Guides/g.md")), /maint/, "the row of a note stands for its folder");
  assert.equal(d.text("Guides/new.md"), null);
  const folder = await d.reveal("Work");
  identity.state.protection = { paths: ["Work/new.md"], allow: [] };
  assert.match(await drop(folder), /maint/);
  assert.equal(d.text("Work/new.md"), null);
  assert.equal(await drop(folder, "free.md"), "");
  assert.equal(d.text("Work/free.md"), "body");
  assert.match(await drop(d.view("upper").navFileContainerEl, "loose.md"), /folder/, "the empty area names no folder");
  assert.deepEqual(d.paths().filter(path => path.includes("loose")), []);
});

test("without a team's rules, as in Orbit in Obsidian Personal, a pasted cut can be undone and nothing is refused or asked", async t => {
  const calls = { native: 0 };
  const d = await createDevice({
    coreOnly: true, settings: { history: true, archive: "Archive" }, files: { "Work/a.md": "a", "Work/Sub/s.md": "s", "Other/b.md": "b" }, onProgram: countNative(calls),
  });
  t.after(() => d.dispose());
  const { paste } = pasteInto(d);
  await paste("cut", ["Work/a.md"], "Other");
  await paste("copy", ["Work/Sub/s.md"], "Other");
  assert.deepEqual([calls.native, d.text("Other/a.md"), d.text("Other/s.md")], [0, "a", "s"]);
  await d.settle();
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/a.md"), "a");
  d.app.workspace.setActiveLeaf(d.app.workspace.getLeaf("tab"));
  await d.on(d.app.fileManager.createNewFile(null, "New/Deep/note", "md", "text"));
  await d.on(d.app.fileManager.createNewFolder(null));
  await d.on(d.app.importAttachments([{ name: "photo", extension: "png", data: Buffer.from("png") }], d.item("/")));
  await d.on(d.plugin.archiveItems(d.items("Work/Sub")));
  assert.ok(["New/Deep/note.md", "Untitled", "photo.png", "Archive/Work/Sub/s.md"].every(path => d.item(path)), d.paths().join(", "));
  assert.deepEqual(d.notices().filter(text => /permission|maintainers/i.test(text)), []);
});
