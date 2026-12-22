import assert from "node:assert/strict";
import { test } from "node:test";
import { identityWith, syncWith, team } from "./vault-device.mjs";

test("Undo cannot return a folder to the root or remove a note from a protected folder", async t => {
  const { d, identity } = await team(t, { identity: identityWith({ actor: "maint" }) });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Guides")));
  await d.on(d.plugin.moveToFolder(d.items("Other"), d.item("Work")));
  const drops = (await d.history()).filter(entry => entry.type === "drop");
  assert.equal(drops.length, 2);
  identity.state.actor = "bob";
  for (const entry of drops) await d.on(d.plugin.undo(entry));
  assert.deepEqual([d.text("Guides/a.md"), d.text("Work/Other/b.md")], ["a", "b"]);
  assert.equal((await d.history()).filter(entry => entry.type === "undo").length, 0);
});

test("a denied path or property stops the entire plan before even the allowed writes", async t => {
  const { d } = await team(t);
  const move = { kind: "path", from: "Work/a.md", to: "Other/a.md", folder: false };
  for (const denied of [
    { kind: "mkdir", path: "Root" },
    { kind: "rmdir", path: "Guides" },
    { kind: "path", from: "Other/b.md", to: "b.md", folder: false },
    { kind: "property", path: "Guides/g.md", before: null, after: { key: "workspace", value: "agent" } },
  ]) {
    const prop = denied.kind === "property";
    const ok = await d.on(d.plugin.applyPlan({ changes: prop ? [denied] : [], ops: prop ? [move] : [move, denied] }, { type: "restore" }));
    assert.equal(ok, false, denied.kind);
    assert.equal(d.text("Work/a.md"), "a", denied.kind);
    assert.equal(d.text("Guides/g.md"), "g", denied.kind);
  }
});

test("a section change, a log tag and a same-folder drop need edit rights, including inside the editor callback", async t => {
  const { d, identity } = await team(t);
  const api = identity.plugin.api.access;
  const can = api.can;
  let deny = true;
  api.can = (action, path, opts) => deny && action === "edit" && path === "Work/a.md"
    ? { ok: false, enforced: true, reason: "document", owners: ["ann"] }
    : can(action, path, opts);
  await d.on(d.plugin.moveItems(d.items("Other/b.md", "Work/a.md"), "agent"));
  await d.on(d.plugin.markItems(d.items("Work/a.md", "Guides/g.md"), "record", true));
  await d.on(d.plugin.dropItems(d.items("Work/a.md"), "Work", { section: "agent" }));
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/b.md"), d.text("Guides/g.md")], ["a", "b", "g"]);
  assert.ok(d.notices().some(message => message.includes("ann")));
  const fm = d.app.fileManager;
  const process = fm.processFrontMatter;
  fm.processFrontMatter = (file, fn) => process(file, props => { deny = true; fn(props); });
  deny = false;
  await d.on(d.plugin.moveItems(d.items("Work/a.md"), "agent"));
  deny = false;
  await d.on(d.plugin.markItems(d.items("Work/a.md"), "record", true));
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal((await d.history()).filter(entry => entry.type === "move").length, 0);
});

test("a move checks the actual collision name and checks permission again after an asynchronous disk probe", async t => {
  const { d, identity } = await team(t, { files: { "Other/a.md": "original" } });
  identity.state.rules = { "Other/a 1.md": { owners: ["ann"], editors: [] } };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.text("Work/a.md"), "a");
  identity.state.rules = {};
  const { adapter } = d.app.vault;
  const exists = adapter.exists.bind(adapter);
  adapter.exists = async path => {
    const found = await exists(path);
    if (path === "Other/a 1.md") identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
    return found;
  };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(d.text("Other/a 1.md"), null);
});

test("a drop of several notes moves none of them when one may not take its final name", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "z", "Other/z.md": "original" } });
  identity.state.rules = { "Other/z 1.md": { owners: ["ann"], editors: [] } };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md", "Work/z.md"), d.item("Other")));
  assert.deepEqual([d.text("Work/a.md"), d.text("Work/z.md")], ["a", "z"]);
});

test("rights lost while an Undo waits behind another change stop the whole Undo, not only the refused part", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "z" } });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md", "Work/z.md"), d.item("Other")));
  const [drop] = await d.history();
  const ready = Promise.withResolvers();
  d.plugin.moveQueue = ready.promise;
  const undo = d.plugin.undo(drop);
  await d.clock.advance(50);
  identity.state.rules = { "Work/a.md": { owners: ["ann"], editors: [] } };
  ready.resolve();
  await d.on(undo);
  assert.deepEqual([d.text("Other/a.md"), d.text("Other/z.md")], ["a", "z"]);
});

test("Restore says who is in charge instead of opening a dialog for a change that would be refused", async t => {
  const { d, identity } = await team(t);
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  const [drop] = await d.history();
  identity.state.rules = { "Work/": { owners: ["ann"], editors: [] } };
  await d.on(d.plugin.restore(drop));
  assert.ok(!d.modal);
  assert.ok(d.lastNotice().message.includes("ann"));
});

test("an Undo that cannot save the rules leaves the files where they are", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }), files: { ".split-explorer": "/Work/Specs\n", "Work/Specs/s.md": "s" } });
  await d.on(d.plugin.moveToFolder(d.items("Work/Specs"), d.item("Other")));
  const [drop] = await d.history();
  d.faults.fail("writeFile", { path: /\.split-explorer$/ });
  await d.on(d.plugin.undo(drop));
  await d.settle();
  d.faults.assertUsed();
  assert.deepEqual([d.text("Other/Specs/s.md"), d.text(".split-explorer")], ["s", "/Other/Specs\n"]);
});

test("a queued host link update rechecks the move when it finally calls the vault", async t => {
  const { d, identity } = await team(t);
  const fm = d.app.fileManager;
  const queue = fm.runAsyncLinkUpdate;
  fm.runAsyncLinkUpdate = work => queue(async refs => {
    identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
    return work(refs);
  });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["a", null]);
  assert.equal((await d.history()).filter(entry => entry.type === "drop").length, 0);
});

test("a queued drop never moves a replacement or writes a section to it", async t => {
  const { d } = await team(t);
  const ready = Promise.withResolvers();
  d.plugin.moveQueue = ready.promise;
  const queued = d.plugin.dropItems(d.items("Work/a.md"), "Other", { section: "agent" });
  await d.on(d.app.vault.delete(d.item("Work/a.md")));
  await d.on(d.app.vault.create("Work/a.md", "replacement"));
  ready.resolve();
  await d.on(queued);
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["replacement", null]);
});

test("a rules write in the queue must still be allowed when it reaches disk", async t => {
  for (const scope of ["vault", "device"]) {
    const { d, identity } = await team(t, { identity: identityWith({ actor: "maint" }) });
    const key = scope === "vault" ? "vaultWrite" : "settingsWrite";
    const wait = Promise.withResolvers();
    d.plugin[key] = wait.promise;
    const save = d.plugin.saveRulesEdit(scope, "/Other", d.plugin.rulesOf(scope));
    identity.state.actor = "bob";
    wait.resolve(true);
    assert.equal(await d.on(save), false, scope);
    assert.equal(d.text(".split-explorer"), null);
    assert.ok(!d.plugin.settings.rules.includes("/Other"));
  }
});

test("a rules save checks rights after the disk probe and again inside the adapter queue", async t => {
  const path = ".split-explorer";
  const initial = "/Work\n";
  for (const phase of ["probe", "queue"]) {
    const { d, identity } = await team(t, { identity: identityWith({ actor: "maint" }), files: { [path]: initial } });
    const { adapter } = d.app.vault;
    const { exists, process } = adapter;
    let queued = 0;
    adapter.exists = async name => {
      const found = await exists(name);
      if (name === path && phase === "probe") identity.state.loading = true;
      return found;
    };
    adapter.process = (name, change) => {
      if (name !== path) return process(name, change);
      queued++;
      return process(name, current => {
        identity.state.loading = true;
        return change(current);
      });
    };
    assert.equal(await d.on(d.plugin.saveRulesEdit("vault", "/Other", initial)), false, phase);
    assert.equal(d.text(path), initial, phase);
    assert.equal(queued, phase === "probe" ? 0 : 1, phase);
    assert.match(d.notices().join(" "), /permissions are not ready/);
  }
});

test("permission lost between two moves stops the next one, leaving the allowed move recorded", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "last" } });
  const fm = d.app.fileManager;
  const rename = fm.renameFile;
  fm.renameFile = async (file, to) => {
    await rename(file, to);
    identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
  };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md", "Work/z.md"), d.item("Other")));
  assert.deepEqual([d.text("Other/a.md"), d.text("Work/z.md")], ["a", "last"]);
  assert.deepEqual((await d.history())[0].changes.map(c => c.from), ["Work/a.md"]);
});

test("compound plans follow the same note through intermediate paths", async t => {
  const { d } = await team(t);
  const ops = [
    { kind: "path", from: "Work/a.md", to: "Other/tmp.md", folder: false },
    { kind: "path", from: "Other/tmp.md", to: "Work/new.md", folder: false },
  ];
  await d.on(d.plugin.applyPlan({ changes: [], ops }, { type: "restore" }));
  assert.equal(d.text("Work/new.md"), "a");
});

test("a member archives a folder, an attachment and a note when the archive is an Agent folder, also into places that do not exist yet", async t => {
  const guarded = { protection: { paths: [".split-explorer", "Guides/"], allow: [] } };
  const open = async files => (await team(t, { identity: identityWith({ actor: "bob", enforce: true, ...guarded }), sync: syncWith(), files })).d;
  const d = await open({ ".split-explorer": "/Archive\n/Guides\n/Tools\n", "Archive/log/old.md": "old", "Work/Old/a.md": "a", "Work/pic.png": "png", "Work/n.md": "n" });
  for (const path of ["Work/Old", "Work/n.md", "Other/b.md"]) await d.on(d.plugin.archiveItems(d.items(path)));
  await d.on(d.plugin.moveToFolder(d.items("Work/pic.png"), d.item("Archive")));
  assert.deepEqual(["Archive/Work/Old/a.md", "Archive/Work/n.md", "Archive/Other/b.md", "Archive/Work/pic.png"].map(path => d.text(path)), ["a", "n", "b", "png"]);
  assert.equal(d.text(".split-explorer"), "/Archive\n/Guides\n/Tools\n", "a member's device writes no rule line");
  const ruled = await open({ ".split-explorer": "/Archive\n!/Archive/Work\n", "Archive/log/old.md": "old", "Work/Old/a.md": "a" });
  await ruled.on(ruled.plugin.archiveItems(ruled.items("Work/Old")));
  assert.equal(ruled.text("Archive/Work/Old/a.md"), "a", "a rule inside the archive does not stop the archive");
});

test("an archive that Orbit Identity takes over, or that the person cancels there, moves nothing here; nothing moves while Identity cannot be asked", async t => {
  for (const older of [false, true]) {
    const asked = [];
    let answer = null;
    const references = { version: 1, async intercept(action, files) { asked.push(action + " " + files.map(file => file.path)); if (answer instanceof Error) throw answer; return answer; } };
    const identity = identityWith({ actor: "bob", enforce: true, ...(older ? {} : { references }) });
    if (older) identity.plugin.referencesService = () => references;
    const { d } = await team(t, { identity, files: { "Archive/old.md": "old" } });
    for (answer of ["cancelled", "applied", new Error("not ready")]) {
      await d.on(d.plugin.archiveItems(d.items("Work/a.md")));
      assert.equal(d.text("Work/a.md"), "a", String(answer) + (older ? " from a build before dev.23" : ""));
    }
    assert.match(d.lastNotice().message, /Work\/a\.md/);
    answer = "native";
    await d.on(d.plugin.archiveItems(d.items("Work/a.md")));
    assert.equal(d.text("Archive/Work/a.md"), "a");
    assert.deepEqual(asked, Array(4).fill("archive Work/a.md"));
  }
});

test("an Undo brings every note back and keeps a folder that Windows does not release", async t => {
  for (const code of ["EBUSY", "EPERM", "EACCES"]) {
    const { d } = await team(t, { platform: "win32", files: { "Archive/log/old.md": "old", "Work/p/x.md": "x", "Other/q/y.md": "y" } });
    await d.on(d.plugin.archiveItems(d.items("Work/p/x.md", "Other/q/y.md")));
    await d.settle();
    d.faults.fail(/^(?:rm|rmdir)$/, { path: /Archive[\\/]Other[\\/]q$/, code });
    await d.on(d.plugin.undoLast());
    await d.settle();
    d.faults.assertUsed();
    assert.deepEqual([d.text("Work/p/x.md"), d.text("Other/q/y.md")], ["x", "y"], code);
    assert.ok(d.notices().some(message => message.includes("Archive/Other/q")), "the folder that stays is named");
    assert.equal((await d.history())[0].partial, undefined);
  }
});

test("a note that arrives in an emptied folder before its removal keeps the folder, and the Undo goes on", async t => {
  const { d } = await team(t, { files: { "Archive/log/old.md": "old", "Work/p/x.md": "x", "Other/q/y.md": "y" } });
  await d.on(d.plugin.archiveItems(d.items("Work/p/x.md", "Other/q/y.md")));
  await d.settle();
  const { adapter } = d.app.vault;
  const list = adapter.list.bind(adapter);
  adapter.list = async path => {
    const found = await list(path);
    if (path === "Archive/Other/q" && !d.item("Archive/Other/q/new.md")) await d.app.vault.create("Archive/Other/q/new.md", "new");
    return found;
  };
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.deepEqual([d.text("Work/p/x.md"), d.text("Other/q/y.md"), d.text("Archive/Other/q/new.md")], ["x", "y", "new"]);
  assert.ok(d.notices().some(message => message.includes("Archive/Other/q")), d.notices().join("\n"));
});

test("rights lost just before an emptied folder is removed still stop the Undo there", async t => {
  const { d, identity } = await team(t, { files: { "Archive/log/old.md": "old", "Work/p/x.md": "x" } });
  await d.on(d.plugin.archiveItems(d.items("Work/p/x.md")));
  await d.settle();
  const { adapter } = d.app.vault;
  const list = adapter.list.bind(adapter);
  adapter.list = async path => {
    const found = await list(path);
    if (path === "Archive/Work/p") identity.state.rules = { "Archive/": { owners: ["ann"], editors: [] } };
    return found;
  };
  await d.on(d.plugin.undoLast());
  assert.ok(d.item("Archive/Work/p"), "the folder stays");
  assert.ok(d.notices().some(message => message.includes("ann")));
});

test("a drop whose note is already gone from its place names it, says what stayed, and does not send the person to Restore", async t => {
  const { d } = await team(t, { files: { "Third/c.md": "c", "Work/z.md": "z" } });
  const [note] = d.items("Work/a.md");
  await d.on(Promise.all([d.plugin.moveToFolder([note], d.item("Other")), d.plugin.moveToFolder([note], d.item("Third"))]));
  assert.equal(d.text("Other/a.md"), "a");
  assert.match(d.lastNotice().message, /^Work\/a\.md /);
  const more = d.items("Other/a.md", "Work/z.md");
  d.forgetNotices();
  await d.on(Promise.all([d.plugin.moveToFolder([more[0]], d.item("Third")), d.plugin.moveToFolder(more, d.item("Third"))]));
  assert.equal(d.text("Work/z.md"), "z");
  assert.ok(d.notices().some(message => message.includes("Work/z.md")), "the note that stayed is named too");
  assert.ok(!d.notices().some(message => message.includes("Restore")), d.notices().join("\n"));
});
