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
  const get = fm.getOrCreateFolder;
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
  for (const [icon, path] of [["lucide-folder-tree", "Guides/g.md"], ["lucide-files", "Guides/g.md"], ["lucide-folder-tree", "Work/a.md"]]) {
    let clicks = 0;
    const item = {
      section: "action", iconEl: { querySelector: () => ({ classList: [icon] }) },
      callback: () => { clicks++; }, setDisabled() {},
      onClick(fn) { this.callback = fn; return this; },
    };
    identity.state.actor = "maint";
    d.plugin.suite.guardMenu({ items: [item] }, d.items(path));
    item.callback();
    assert.equal(clicks, 1, icon + " for a maintainer");
    identity.state.actor = "bob";
    item.callback();
    assert.equal(clicks, 1, icon + " after the account changed");
  }
  assert.ok(d.picker.getItems().every(folder => folder.path !== "/" && !folder.path.startsWith("Guides")), "Split View's own picker takes over, without the root and the protected folders");
});

test("a new note waits while Orbit Identity still reads the account or the rules after the start, from a link and from a pane", async t => {
  for (const [wait, ready] of [[{ actor: null }, { actor: "bob" }], [{ loading: true }, { loading: false }]]) {
    for (const pane of [false, true]) {
      const identity = identityWith({ actor: "bob", enforce: true, ...wait });
      const { d } = await team(t, { identity, sync: syncWith() });
      const view = paneView(d);
      d.clock.setTimeout(() => {
        Object.assign(identity.state, ready);
        for (const event of ["orbit-identity:changed", "orbit-access:changed"]) d.app.workspace.trigger(event);
      }, 400);
      if (pane) await d.on(view.createAbstractFile("file", d.item("Work")));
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
  const get = fm.getOrCreateFolder;
  fm.getOrCreateFolder = async path => {
    const folder = await get(path);
    identity.state.rules = { "Work/": { owners: ["ann"], editors: [] } };
    return folder;
  };
  await assert.rejects(d.on(fm.createNewFile(null, "work/new", "md", "denied")));
  assert.equal(d.text("Work/new.md"), null);
});

const EXPLORER = ["getSortedFolderItems", "onFileOpen", "revealActiveFile", "revealInFolder", "afterCreate"];

function paneView(d) {
  const proto = Object.fromEntries(EXPLORER.map(name => [name, () => {}]));
  proto.createAbstractFile = async (kind, folder) => (kind === "file" ? d.app.fileManager.createNewFile(folder, undefined, "md") : d.app.fileManager.createNewFolder(folder));
  d.plugin.patchExplorer(proto);
  return Object.create(proto);
}

function clipboard(d) {
  let native = 0;
  const proto = { handlePaste() { native++; } };
  for (const name of EXPLORER) proto[name] = () => {};
  const view = Object.assign(Object.create(proto), {
    tree: { focusedItem: null }, itemsBeingCut: [], workQueue: { queue: run => run() }, fileItems: {},
  });
  d.plugin.patchExplorer(proto);
  const paste = (operation, paths, target) => {
    view.tree.focusedItem = target ? { file: d.item(target) } : null;
    return d.on(view.handlePaste({ preventDefault() {}, clipboardData: { getData: () => JSON.stringify({ operation, paths }) } }));
  };
  return { paste, view, native: () => native };
}

test("cut and copy cannot use native paste to cross root or protected paths; cuts follow the pane and remain undoable", async t => {
  const { d } = await team(t);
  const { paste, native } = clipboard(d);
  await paste("cut", ["Work"], "Other");
  await paste("cut", ["Guides/g.md"], "Work");
  await paste("copy", ["Work/a.md"], "Guides");
  await paste("copy", ["Guides/g.md"], "Work");
  await paste("cut", ["Work/a.md"], null);
  assert.equal(native(), 0);
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(d.text("Work/g.md"), null, "nothing is copied out of a protected folder");
  d.plugin.targetFolder = () => d.item("Other");
  await paste("cut", ["Work/a.md"], null);
  assert.equal(d.text("Other/a.md"), "a");
  const [drop] = await d.history();
  assert.equal(drop.type, "drop");
  await d.on(d.plugin.undo(drop));
  await paste("copy", ["Work/a.md"], "Other/b.md");
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["a", "a"]);
});

test("a cut from this view cannot move a different file that replaced the selected one", async t => {
  const { d } = await team(t);
  const { paste, view, native } = clipboard(d);
  const selected = d.item("Work/a.md");
  view.itemsBeingCut = [{ file: selected }];
  await d.on(d.app.vault.delete(selected));
  await d.on(d.app.vault.create("Work/a.md", "replacement"));
  await paste("cut", ["Work/a.md"], "Other");
  assert.equal(native(), 0);
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["replacement", null]);
});

test("a paste of several copies writes none of them when one is not allowed", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "z" } });
  identity.state.rules = { "Other/z.md": { owners: ["ann"], editors: [] } };
  const { paste, native } = clipboard(d);
  await paste("copy", ["Work/a.md", "Work/z.md"], "Other");
  assert.equal(native(), 0);
  assert.deepEqual([d.text("Other/a.md"), d.text("Other/z.md")], [null, null]);
});

test("a copy checks the available name and every descendant before writing", async t => {
  const { d, identity } = await team(t, { files: { "Work/Tree/inner.md": "untouched", "Other/a.md": "existing" } });
  identity.state.rules = {
    "Other/a 1.md": { owners: ["ann"], editors: [] },
    "Other/Tree/inner.md": { owners: ["ann"], editors: [] },
  };
  const { paste, native } = clipboard(d);
  await paste("copy", ["Work/a.md"], "Other");
  await paste("copy", ["Work/Tree"], "Other");
  assert.equal(native(), 0);
  assert.equal(d.text("Other/a 1.md"), null);
  assert.ok(!d.item("Other/Tree"));
  assert.ok(d.notices().some(message => message.includes("ann")));
});

test("a queued copy rechecks the destination when it runs and never falls through to the host", async t => {
  const { d, identity } = await team(t);
  const { paste, view, native } = clipboard(d);
  view.workQueue.queue = fn => {
    identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
    return fn();
  };
  await paste("copy", ["Work/a.md"], "Other");
  assert.equal(native(), 0);
  assert.equal(d.text("Other/a.md"), null);
});

test("a system import waits for the data but checks rights again at the actual destination before creating it", async t => {
  const { d, identity } = await team(t, {
    onProgram(device) {
      const { app } = device;
      app.vault.createBinary = app.vault.create;
      app.importAttachments = async (entries, folder) => {
        for (const entry of entries) {
          const data = await entry.data;
          const path = app.vault.getAvailablePath(folder.getParentPrefix() + entry.name, entry.extension);
          await app.vault.createBinary(path, data);
        }
      };
    },
  });
  const folder = d.item("Work");
  d.plugin._dropPlace = () => ({ folder, area: false });
  const drop = name => {
    const result = d.plugin._dropDecision({}, null, { type: "drop", dataTransfer: { types: ["Files"], files: [{ name: name + ".png" }] } });
    assert.ok(!result);
    return d.app.importAttachments([{ name, extension: "png", data: Promise.resolve("body") }], folder);
  };
  await d.on(drop("before"));
  assert.equal(d.text("Work/before.png"), "body");
  const after = drop("after");
  identity.state.rules = { "Work/after.png": { owners: ["ann"], editors: [] } };
  await d.on(after);
  assert.equal(d.text("Work/after.png"), null);
  assert.ok(d.notices().some(message => message.includes("ann")));
});

test("a file dragged from the system checks the actual row and carries the refusal to the drop handler", async t => {
  const { d, identity } = await team(t);
  const decision = path => {
    d.plugin._dropPlace = () => ({ folder: d.item(path), area: false });
    return d.plugin._dropDecision({}, null, { type: "drop", dataTransfer: { types: ["Files"], files: [{ name: "new.md" }] } });
  };
  assert.equal(decision("Guides")?.reason?.kind, "protected");
  assert.equal(decision("/")?.reason?.kind, "top");
  assert.ok(!decision("Work"));
  identity.state.protection = { paths: ["Work/new.md"], allow: [] };
  assert.equal(decision("Work")?.reason?.kind, "protected");
  d.plugin._dropPlace = () => ({ folder: d.item("Work"), area: true });
  assert.ok(d.plugin._dropDecision({}, null, { type: "drop", dataTransfer: { types: ["Files"] } })?.refuse);
});

test("without a team's rules, as in Orbit in Obsidian Personal, a pasted cut can be undone and nothing is refused or asked", async t => {
  const d = await createDevice({
    coreOnly: true, settings: { history: true, archive: "Archive" }, files: { "Work/a.md": "a", "Work/Sub/s.md": "s", "Other/b.md": "b" },
    onProgram({ app }) {
      app.vault.createBinary = app.vault.create;
      app.importAttachments = async ([{ name }], folder) => [await app.vault.createBinary(app.vault.getAvailablePath(folder.getParentPrefix() + name, "png"), "png")];
    },
  });
  t.after(() => d.dispose());
  const { paste, native } = clipboard(d);
  await paste("cut", ["Work/a.md"], "Other");
  await paste("copy", ["Work/Sub/s.md"], "Other");
  assert.deepEqual([native(), d.text("Other/a.md"), d.text("Other/s.md")], [0, "a", "s"]);
  await d.settle();
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/a.md"), "a");
  await d.on(d.app.fileManager.createNewFile(null, "New/Deep/note", "md", "text"));
  await d.on(d.app.fileManager.createNewFolder(null));
  await d.on(d.app.importAttachments([{ name: "photo" }], d.item("/")));
  await d.on(d.plugin.archiveItems(d.items("Work/Sub")));
  assert.ok(["New/Deep/note.md", "Untitled", "photo.png", "Archive/Work/Sub/s.md"].every(path => d.item(path)), d.paths().join(", "));
  assert.deepEqual(d.notices().filter(text => /permission|maintainers/i.test(text)), []);
});
