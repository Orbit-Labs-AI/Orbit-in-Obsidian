import test from "node:test";
import assert from "node:assert/strict";
import { team, identityWith, DATA_FILE } from "./vault-device.mjs";

function folders(t, options = {}) {
  return team(t, {
    identity: identityWith({ actor: "maint" }),
    files: { ".split-explorer": "/Work/Specs\n/Tools\n", "Work/Specs/n.md": "n", "Work/last.md": "last", ...options.files },
    settings: options.settings,
  });
}

const drop = d => d.plugin.moveToFolder(d.items("Work/Specs", "Work/a.md", "Work/last.md"), d.item("Other"));

test("a reload waits through queued moves and their writes and is released after a failure", async t => {
  const { d } = await folders(t);
  const p = d.plugin;
  const busy = () => Boolean(p.hasUnsavedWork?.());
  assert.equal(busy(), false);
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  const moving = drop(d);
  assert.equal(busy(), true, "queued");
  await d.on(hold.reached);
  assert.equal(busy(), true, "in progress");
  const next = p.exclusive(async () => {
    assert.equal(busy(), true, "next operation");
    throw new Error("interrupted");
  });
  const failed = assert.rejects(next, /interrupted/);
  hold.release();
  await d.on(Promise.all([moving, failed]));
  assert.equal(busy(), false);
  assert.equal(d.text("Other/last.md"), "last");
});

test("standalone saves of settings, rules, tags and history keep an update waiting until each write settles", async t => {
  const { d } = await folders(t);
  const p = d.plugin;
  for (const write of [
    () => p.updateSettings({ labels: false }),
    () => p.saveRulesEdit("vault", "/Other", p.vaultText),
    () => p.writeKindTag(d.item("Work/a.md"), "record", true),
    () => p.record({ type: "snapshot", state: {} }),
  ]) {
    const saving = write();
    assert.equal(Boolean(p.hasUnsavedWork?.()), true);
    await d.on(saving);
    assert.equal(p.hasUnsavedWork(), false);
  }
});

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

test("Undo preserves rules that arrived from a pull between the first and last rename", async t => {
  const { d } = await folders(t, { settings: { rules: ["/Work/Specs"] } });
  const incoming = "/Work/Specs\n/Lab\n/Tools\n";
  const fm = d.app.fileManager;
  const rename = fm.renameFile.bind(fm);
  fm.renameFile = async (file, to) => {
    await rename(file, to);
    if (to !== "Other/Specs") return;
    await d.pull({ ".split-explorer": incoming }, { settle: false });
    await d.plugin.loadVaultRules();
    d.disk.outside.write(DATA_FILE, JSON.stringify({ rules: ["/Work/Specs", "/Lab"] }));
    await d.plugin.onExternalSettingsChange();
  };
  const entry = await d.on(drop(d));
  assert.equal(entry.changes.find(c => c.kind === "vault").before, incoming);
  assert.deepEqual(entry.changes.find(c => c.kind === "device").before, ["/Work/Specs", "/Lab"]);
  await d.on(d.plugin.undo(entry));
  await d.settle();
  assert.equal(d.text(".split-explorer"), incoming);
  assert.deepEqual(JSON.parse(d.text(DATA_FILE)).rules, ["/Work/Specs", "/Lab"]);
});

test("a rules write waits outside the adapter during a pull and Undo keeps the incoming lines", async t => {
  const { d } = await folders(t, { settings: { rules: ["/Other"] } });
  const path = ".split-explorer";
  const base = d.text(path);
  const incoming = base + "/Lab\n";
  d.app.workspace.trigger("orbit-sync:pulling", { modified: [path] });
  const save = d.plugin.shareDeviceRules();
  await d.clock.advance(100);
  assert.equal(d.text(path), base);
  await d.on(d.app.vault.adapter.write(path, incoming));
  d.app.workspace.trigger("orbit-sync:pulled", { modified: [path] });
  assert.equal(await d.on(save), true);
  assert.match(d.text(path), /\/Lab\n/);
  assert.match(d.text(path), /\/Other\n/);
  const [share] = await d.history();
  assert.equal(share.changes.find(c => c.kind === "vault").before, incoming);
  await d.on(d.plugin.undo(share));
  assert.equal(d.text(path), incoming);
});

test("a competing rules write before the adapter turn cannot disappear between comparison and save", async t => {
  const { d } = await folders(t);
  const path = ".split-explorer";
  const base = d.text(path);
  const adapter = d.app.vault.adapter;
  const { queue } = adapter;
  adapter.queue = work => queue(() => {
    d.disk.outside.write(path, base + "/Lab\n");
    return work();
  });
  const change = {};
  assert.equal(await d.on(d.plugin.writeVaultRules(base + "/Other\n", base, { allowMerge: true, change })), true);
  assert.equal(change.before, base + "/Lab\n");
  assert.match(d.text(path), /\/Lab\n/);
  assert.match(d.text(path), /\/Other\n/);
});

test("new rules on disk or lost rights during a staged save prevent publication", async t => {
  for (const event of ["edit", "rights"]) {
    const path = ".split-explorer";
    const base = "/Work\n";
    const { d, identity } = await team(t, { platform: "win32", identity: identityWith({ actor: "maint" }), files: { [path]: base } });
    const hold = d.faults.hold("writeFile", { path: /^\.split-explorer\..*\.tmp$/ });
    const save = d.plugin.saveRulesEdit("vault", "/Other", base);
    await d.on(hold.reached);
    if (event === "edit") d.disk.outside.write(path, "/Lab\n");
    else identity.state.actor = "bob";
    hold.release();
    assert.equal(await d.on(save), false, event);
    assert.equal(d.text(path), event === "edit" ? "/Lab\n" : base);
    assert.equal(d.disk.paths().filter(p => p.endsWith(".tmp")).length, 0);
  }
});

test("a pull that never ends refuses a pending draft within a minute and releases the next save", async t => {
  const { d } = await folders(t);
  const path = ".split-explorer";
  const base = d.text(path);
  d.app.workspace.trigger("orbit-sync:pulling", { modified: [path] });
  const saved = d.plugin.saveRulesEdit("vault", "/Other", base);
  await d.clock.advance(60001);
  assert.equal(await saved, false);
  assert.equal(d.text(path), base);
  assert.match(d.notices().join(" "), /sync|同步/i);
  assert.equal(await d.on(d.plugin.saveRulesEdit("vault", "/Other", base)), true);
});

test("sharing device rules cannot claim another maintainer's line from a concurrent merge", async t => {
  const { d } = await folders(t, { settings: { rules: ["/Other"] } });
  const latest = "/Lab\n/Work/Specs\n/Tools\n";
  d.disk.outside.write(".split-explorer", latest);
  assert.equal(await d.on(d.plugin.shareDeviceRules()), true);
  const [share] = await d.history();
  assert.equal(share.changes.find(c => c.kind === "vault").before, latest);
  await d.on(d.plugin.undo(share));
  assert.equal(d.text(".split-explorer"), latest);
});

async function interrupt(d, op, path) {
  const hold = d.faults.hold(op, { path });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  assert.equal(d.text("Other/Specs/n.md"), "n");
  await d.restart();
}

test("restart after the first move recovers its rules and exactly one Undo without moving the rest", async t => {
  const { d } = await folders(t, { settings: { rules: ["/Work/Specs"] } });
  await interrupt(d, "rename", "Work/a.md");
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(d.text("Work/last.md"), "last");
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.deepEqual(d.plugin.settings.rules, ["/Other/Specs"]);
  await d.restart();
  const drops = (await d.history()).filter(e => e.type === "drop");
  assert.equal(drops.length, 1);
  assert.deepEqual(drops[0].changes.filter(c => c.kind === "path").map(c => c.from), ["Work/Specs"]);
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/Specs/n.md"), "n");
  assert.equal(d.text(".split-explorer"), "/Work/Specs\n/Tools\n");
  assert.deepEqual(d.plugin.settings.rules, ["/Work/Specs"]);
});

test("restart after rules were saved but before recording keeps their original values for Undo", async t => {
  const { d } = await folders(t);
  await interrupt(d, "appendFile", /log\/explorer\/.*\.jsonl$/);
  await d.restart();
  assert.equal((await d.history()).filter(e => e.type === "drop").length, 1);
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/Specs/n.md"), "n");
  assert.equal(d.text(".split-explorer"), "/Work/Specs\n/Tools\n");
});

test("recovery never treats a reused source name as a move it can undo", async t => {
  const { d } = await folders(t);
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  d.disk.outside.write("Work/Specs/new.md", "replacement");
  await d.restart();
  assert.equal(d.text(".split-explorer"), "/Work/Specs\n/Tools\n");
  assert.equal((await d.history()).some(e => e.type === "drop"), false);
  assert.equal(d.text("Work/Specs/new.md"), "replacement");
  assert.equal(d.text("Other/Specs/n.md"), "n");
});

test("recovery respects a new refusal to write rules and never resumes pending moves", async t => {
  const { d, identity } = await folders(t);
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  identity.state.actor = "bob";
  await d.restart();
  assert.equal(d.text(".split-explorer"), "/Work/Specs\n/Tools\n");
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal((await d.history()).filter(e => e.type === "drop").length, 1);
});

test("a crash after the history append does not add a second copy of the drop", async t => {
  const { d } = await folders(t);
  await interrupt(d, "unlink", /pending-drop-/);
  const drops = (await d.history()).filter(e => e.type === "drop");
  assert.equal(drops.length, 1);
  assert.ok(!d.disk.paths().some(path => path.includes("pending-drop-")));
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/Specs/n.md"), "n");
});

const withNextBatch = t => folders(t, { files: { "Work/x.md": "x", "Work/y.md": "y" } });
const nextBatch = d => d.plugin.moveToFolder(d.items("Work/x.md", "Work/y.md"), d.item("Other"));

test("one failed removal of the recovery record does not refuse the next batch or duplicate history", async t => {
  const { d } = await withNextBatch(t);
  d.faults.fail("unlink", { path: /pending-drop-/, code: "EBUSY" });
  await d.on(drop(d));
  await d.settle();
  d.faults.assertUsed();
  await d.on(nextBatch(d));
  assert.equal(d.text("Other/x.md"), "x");
  assert.equal((await d.history()).filter(entry => entry.type === "drop").length, 2);
  assert.doesNotMatch(d.notices().join(" "), /could not save the move record/i);
});

test("recovery sets a damaged record aside without blocking later batches", async t => {
  const { d } = await withNextBatch(t);
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  const record = d.disk.paths().find(path => path.includes("pending-drop-"));
  const damaged = "\0".repeat(64) + d.text(record).slice(64);
  d.disk.outside.write(record, damaged);
  await d.restart();
  const copy = d.disk.paths().find(path => path !== record && d.text(path) === damaged);
  assert.ok(copy && d.notices().some(message => message.includes(copy)));
  assert.equal((await d.history()).some(e => e.type === "drop"), false);
  await d.restart();
  await d.on(nextBatch(d));
  assert.equal(d.text("Other/x.md"), "x");
  assert.equal(d.text(copy), damaged);
});

test("a temporary read error leaves the recovery record intact until the next batch can finish it", async t => {
  const { d } = await withNextBatch(t);
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  const record = d.disk.paths().find(path => path.includes("pending-drop-"));
  const bytes = d.text(record);
  d.faults.fail("readFile", { path: record, code: "EBUSY" });
  await d.restart();
  d.faults.assertUsed();
  assert.equal(d.text(record), bytes);
  await d.on(nextBatch(d));
  assert.equal(d.text("Other/x.md"), "x");
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.equal((await d.history()).filter(e => e.type === "drop").length, 2);
});

test("a torn recovery header stops the first move but does not lock the next batch", async t => {
  const { d } = await folders(t);
  d.faults.tear("writeFile", { path: /pending-drop-/, keep: 0.4, code: "ENOSPC" });
  assert.equal(await d.on(drop(d)), null);
  d.faults.assertUsed();
  assert.equal(d.text("Work/Specs/n.md"), "n");
  assert.equal(d.text("Other/Specs/n.md"), null);
  await d.restart();
  assert.ok(await d.on(drop(d)));
  assert.equal(d.text("Other/Specs/n.md"), "n");
});

test("an interrupted drop with history disabled only recovers the section", async t => {
  const { d } = await folders(t, { settings: { history: false } });
  await interrupt(d, "rename", "Work/a.md");
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.equal((await d.history()).filter(e => e.type === "drop").length, 0);
  assert.ok(!d.disk.paths().some(path => path.includes("pending-drop-")));
});
