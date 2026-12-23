import assert from "node:assert/strict";
import test from "node:test";
import { createDevice, identityWith, syncWith, TEAM_FILES, watchConfirm } from "./vault-device.mjs";

const rules = ".split-explorer";
const base = "/Tools\n/Other/log.md\n";

async function open(t, actor, files = {}, options = {}) {
  const device = await createDevice({
    deviceId: actor === "bob" ? "bbbbbbbb" : actor === "ann" ? "cccccccc" : "aaaaaaaa",
    files: { ...TEAM_FILES, [rules]: base, "Work/a.md": "a", "Work/spec.md": "the spec", "Work/Specs/s.md": "s", "Other/log.md": "l", ...files },
    identity: identityWith({ actor, admins: ["maint", "ann"] }),
    sync: syncWith({ maintainers: ["maint", "ann"] }),
    ...options,
  });
  t.after(() => device.dispose());
  return device;
}

for (const [what, from, suffix] of [["page", "Work/spec.md", ""], ["folder", "Work/Specs", "/s.md"]]) {
  for (const action of ["renames", "drags"]) test(`a ${what} keeps its section when a member ${action} it`, async t => {
    const maint = await open(t, "maint");
    const bob = await open(t, "bob");
    await maint.on(maint.plugin.moveItems(maint.items(from), "agent"));
    await maint.settle();
    await bob.pullFrom(maint);
    const to = action === "renames" ? "Work/Renamed" + (suffix ? "" : ".md") : from.replace("Work/", "Other/");
    const text = bob.text(from + suffix);
    if (action === "renames") await bob.on(bob.app.fileManager.renameFile(bob.item(from), to));
    else await bob.on(bob.plugin.dropItems(bob.items(from), "Other", { section: "agent" }));
    await bob.settle();
    assert.equal(bob.text(rules), base + "/" + from + "\n");
    assert.equal(bob.text(to + suffix), text);
    const entries = (await bob.history()).length;
    await maint.pullFrom(bob);
    assert.equal((await maint.history()).length, entries);
    await bob.pullFrom(maint);
    for (const d of [maint, bob]) {
      assert.equal(d.text(rules), base + "/" + to + "\n");
      assert.equal(d.plugin.api.sectionOf(to + suffix), "agent");
      assert.equal(d.text(to + suffix), text);
      assert.deepEqual(d.notices(), []);
    }
  });
}

for (const action of ["Undo", "Restore"]) test(action + " takes a section back after the rule has followed a member's rename", async t => {
  const maint = await open(t, "maint");
  const bob = await open(t, "bob");
  await maint.on(maint.plugin.moveItems(maint.items("Work/spec.md"), "agent"));
  await maint.settle();
  await bob.pullFrom(maint);
  await bob.on(bob.app.fileManager.renameFile(bob.item("Work/spec.md"), "Work/Renamed.md"));
  await bob.settle();
  await maint.pullFrom(bob);
  assert.equal(maint.text(rules), base + "/Work/Renamed.md\n");
  if (action === "Undo") await maint.on(maint.plugin.undoLast());
  else {
    const confirm = watchConfirm(maint);
    await maint.on(maint.plugin.restore((await maint.history()).find(entry => entry.type === "move")));
    await maint.on(confirm()());
  }
  await maint.settle();
  assert.equal(maint.text(rules), base);
  assert.equal(maint.plugin.api.sectionOf("Work/Renamed.md"), "human");
});

test("two maintainers follow the same external renames once, in rule order, without a vault rename event", async t => {
  const files = {
    [rules]: "# Keep\r\n/Work/Specs/\r\n!/Work/Specs/h.md\r\nrecord: /Work/spec.md\r\n/Work/*\r\n",
    "Work/Specs/h.md": "h",
  };
  const changes = {
    "Work/spec.md": null, "Work/Specs/s.md": null, "Work/Specs/h.md": null, "Work/a.md": null,
    "Other/Design/h.md": "h", "Other/Plan.md": "the spec", "Other/Design/s.md": "s", "Other/b.md": "unrelated",
  };
  const left = await open(t, "maint", files);
  const right = await open(t, "ann", files);
  await Promise.all([left.pull(changes), right.pull(Object.fromEntries(Object.entries(changes).reverse()))]);
  const expected = "# Keep\r\n/Other/Design/\r\n!/Other/Design/h.md\r\nrecord: /Other/Plan.md\r\n/Work/*\r\n";
  assert.equal(left.text(rules), expected);
  assert.equal(right.text(rules), expected);
  await left.pullFrom(right);
  assert.equal(left.text(rules), expected);
  assert.deepEqual([...left.notices(), ...right.notices()], []);
});

test("a pull that changes the rule file is authoritative even if the old name is still there", async t => {
  const d = await open(t, "maint", { [rules]: "/Work/spec.md\n" });
  const incoming = "/Work/spec.md\n!/Other/Plan.md\n";
  await d.pull({ "Work/spec.md": null, "Other/Plan.md": "the spec", [rules]: incoming });
  assert.equal(d.text(rules), incoming);
  assert.equal(d.plugin.api.sectionOf("Other/Plan.md"), "human");
});

test("deletion plus an unrelated addition, a partial folder move or a reused path cannot move a rule", async t => {
  const initial = "/Work/spec.md\n/Work/Specs\n/Work/a.md\n";
  const d = await open(t, "maint", { [rules]: initial, "Work/Specs/remaining.md": "still here" });
  await d.pull({
    "Work/spec.md": null, "Work/Specs/s.md": null, "Work/a.md": null,
    "Other/Plan.md": "not the spec", "Other/Design/s.md": "s", "Other/a.md": "a",
  }, { settle: false });
  d.disk.outside.write("Work/a.md", "reused");
  await d.settle();
  assert.equal(d.text(rules), initial);
});

test("a late rename event cannot move a rule delivered by a newer pull", async t => {
  const d = await open(t, "maint");
  const delta = { deleted: ["Work/spec.md"], added: ["Work/New.md"], modified: [] };
  d.app.workspace.trigger("orbit-sync:pulling", delta);
  d.app.workspace.trigger("orbit-sync:pulled", delta);
  const incoming = "/Work/spec.md\n";
  await d.pull({ [rules]: incoming });
  await d.on(d.app.vault.rename(d.item("Work/spec.md"), "Work/New.md"));
  await d.settle();
  assert.equal(d.text(rules), incoming);
});

test("a rename in the first pull waits for the account and the move index to load", async t => {
  let ready = false;
  const identity = identityWith({
    moves: {
      ready: () => ready,
      current: async () => ready,
      history: path => path === "Work/New.md" ? [{ from: "Work/spec.md" }] : [],
    },
  });
  const d = await open(t, "maint", { [rules]: "/Work/spec.md\n" }, { identity });
  d.clock.setTimeout(() => { identity.state.actor = "maint"; }, 100);
  d.clock.setTimeout(() => { ready = true; d.app.workspace.trigger("orbit-moves:changed"); }, 300);
  await d.pull({ "Work/spec.md": null, "Work/New.md": "the spec" });
  assert.equal(d.text(rules), "/Work/New.md\n");
  assert.deepEqual(d.notices(), []);
});

test("a move lookup that breaks leaves the rule alone and tells the maintainer why", async t => {
  const identity = identityWith({ actor: "maint", moves: { current: async () => true, history: () => { throw new Error("The index is damaged."); } } });
  const d = await open(t, "maint", { [rules]: "/Work/spec.md\n" }, { identity });
  await d.pull({ "Work/spec.md": null, "Work/New.md": "the spec" });
  assert.equal(d.text(rules), "/Work/spec.md\n");
  assert.match(d.notices().join(" "), /rename.*unchanged/);
});

test("the maintainer check still holds when the write reaches disk, even where members may edit rules", async t => {
  const initial = "/Work/spec.md\n";
  const identity = identityWith({ actor: "maint", protection: { paths: [], allow: [] } });
  const sync = syncWith({ policy: "keys", keys: ["hidden"] });
  const d = await open(t, "maint", { [rules]: initial }, { identity, sync });
  const hold = d.faults.hold("readFile", { path: rules });
  await d.pull({ "Work/spec.md": null, "Work/New.md": "the spec" }, { settle: false });
  await d.on(hold.reached);
  identity.state.actor = "bob";
  assert.ok(d.plugin.mayWriteRules());
  hold.release();
  await d.settle();
  assert.equal(d.text(rules), initial);
  assert.equal(d.plugin.vaultText, initial);
});

test("a page recreated under its old name before the write starts keeps the original rule", async t => {
  const initial = "/Work/spec.md\n";
  const d = await open(t, "maint", { [rules]: initial });
  const queue = Promise.withResolvers();
  d.plugin.rules.vaultWrite = queue.promise;
  await d.pull({ "Work/spec.md": null, "Work/New.md": "the spec" }, { settle: false });
  await d.clock.advance(250);
  await d.on(d.app.vault.create("Work/spec.md", "a different page"));
  queue.resolve(true);
  await d.settle();
  assert.equal(d.text(rules), initial);
});

test("a maintainer follows a rename seen before the pull lands without writing history or hidden settings", async t => {
  const d = await open(t, "maint", { [rules]: "/Work/Specs\n" }, { settings: { hidden: ["/Work/Specs/.git"] } });
  const delta = { deleted: ["Work/Specs/s.md"], added: ["Work/Moved/s.md"], modified: [] };
  d.app.workspace.trigger("orbit-sync:pulling", delta);
  await d.on(d.app.vault.rename(d.item("Work/Specs"), "Work/Moved"));
  assert.equal(d.text(rules), "/Work/Specs\n");
  d.app.workspace.trigger("orbit-sync:pulled", delta);
  await d.settle();
  assert.equal(d.text(rules), "/Work/Moved\n");
  assert.deepEqual(d.plugin.settings.hidden, ["/Work/Specs/.git"]);
  assert.equal((await d.history()).length, 0);
});
