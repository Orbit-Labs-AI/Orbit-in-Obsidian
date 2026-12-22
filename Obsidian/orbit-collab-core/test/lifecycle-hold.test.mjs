import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

const NOTE = "notes/a.md", MINUTE = 60_000;
const isRecord = path => path.startsWith("Collaboration/log/lifecycle/") && path.endsWith(".json");
const files = { "README.md": "init\n", [NOTE]: "one\n", "notes/b.md": "other\n" };

function lifecycleOf(device, { deletes = path => device.disk.outside.remove(path), moves = null } = {}) {
  const sandbox = loader.createSandbox({ Notice: class {} }, { builtins: { fs: device.disk.fs }, globals: device.time.globals() });
  const layout = sandbox.source("orbit-core/collab/store-layout.js");
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const { LifecycleService } = sandbox.source("orbit-collab-core/lifecycle-service.js");
  const adapter = createAdapter(device.disk, { clock: device.time }), listener = () => ({});
  const fileAt = path => (device.disk.exists(path) ? { path, name: path.split("/").at(-1), extension: path.split(".").at(-1) } : null);
  const { engine } = device;
  const sync = { hold: (...args) => engine.hold(...args), releaseHold: id => engine.releaseHold(id), status: () => engine.status() };
  const app = printsAs({
    vault: { adapter, configDir: ".obsidian", createFolder: path => adapter.mkdir(path), getAbstractFileByPath: fileAt, getFiles: () => device.paths().map(fileAt), cachedRead: file => adapter.read(file.path), rename: (file, to) => (moves || adapter.rename)(file.path, to), on: listener, offref() {} },
    metadataCache: { resolvedLinks: {}, getFileCache: () => ({ frontmatter: {} }) },
    workspace: { on: listener, offref() {}, trigger() {} },
    fileManager: { trashFile: async file => { await deletes(file.path); engine.touch(file.path); } },
    plugins: { plugins: { "orbit-sync": { api: sync } } },
  }, describeApp);
  const service = new LifecycleService({
    app, api: {}, getActor: () => "bob", isAdmin: () => false, deviceId: () => "bob-device", setIssue() {},
    workspaceService: { assertWrite() {}, ensureFolder: folder => adapter.mkdir(folder) }, access: { can: () => ({ ok: true }) },
  });
  service.monitor = () => null;
  return service;
}

async function vault(t, options = {}) {
  const team = await createTeam(t, { devices: ["bob"], files }), [bob] = team.devices, { lab, clock } = team;
  await bob.sync();
  const service = lifecycleOf(bob, options);
  t?.after?.(() => service.dispose());
  const records = () => bob.paths().filter(isRecord);
  return { team, lab, clock, bob, service, records, remove: () => service.apply({ action: "delete", paths: [NOTE] }) };
}

function nothingHalfDone(lab, note = NOTE) {
  for (const commit of lab.git(lab.remote, "log", "--format=%H", "collab").trim().split("\n")) {
    const paths = lab.git(lab.remote, "ls-tree", "-r", "--name-only", commit).trim().split("\n");
    const states = paths.filter(isRecord).map(path => JSON.parse(lab.git(lab.remote, "show", `${commit}:${path}`)).state);
    assert.deepEqual([paths.includes(note), states], states.length ? [false, ["applied"]] : [true, []], "the team received half of the deletion");
  }
}

test("a page is deleted only after sync has stopped; when it cannot stop in time nothing is deleted and sync goes on", async t => {
  const { lab, clock, bob, records, remove } = await vault(t);
  lab.push("carol", { "notes/b.md": "changed\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync();
  await clock.until(merge.reached);
  await clock.until(assert.rejects(remove(), /has not finished its current step/));
  assert.equal(bob.text(NOTE), "one\n");
  assert.deepEqual(records(), []);
  merge.release();
  assert.equal((await cycle).state, "synced");
  await clock.advance(2 * MINUTE);
  assert.equal((await bob.sync()).state, "synced");
  await clock.until(remove());
  assert.equal((await bob.sync()).state, "synced");
  assert.equal(lab.remoteText(NOTE), null);
  nothingHalfDone(lab);
});

test("a deletion during a pause of the member is done, and the pause stays", async t => {
  const { lab, clock, bob, remove } = await vault(t);
  await clock.until(bob.engine.pause(0, "bob"));
  await clock.until(remove());
  assert.equal(bob.text(NOTE), null);
  assert.equal((await bob.sync()).state, "paused");
  assert.equal(lab.remoteText(NOTE), "one\n");
  await clock.until(bob.engine.resume({ sync: false }));
  await bob.sync();
  assert.equal(lab.remoteText(NOTE), null);
  nothingHalfDone(lab);
});

test("a deletion that is cut off after any write is finished or was never begun after the restart, and sync goes on by itself", { timeout: 180_000 }, async () => {
  await everyCrash({
    stages: ["after"],
    start: async () => {
      const { team, lab, clock, bob, remove, service } = await vault(null, { deletes: path => bob.disk.fs.promises.unlink(bob.disk.at(path)) });
      return { team, lab, clock, bob, remove, gate: bob.gate, restart: () => { service.dispose(); return bob.restart(); }, dispose: () => team.dispose() };
    },
    run: ({ remove }) => remove(),
    check: async ({ lab, clock, bob }) => {
      const service = lifecycleOf(bob);
      bob.start();
      await clock.until(service.start());
      for (let waited = 0; waited < 3 * MINUTE && bob.status().state !== "synced"; waited += 5000) await clock.advance(5000);
      assert.deepEqual([bob.status().state, bob.disk.exists(".git/orbit-sync.pause")], ["synced", false]);
      assert.equal(bob.text(NOTE), lab.remoteText(NOTE));
      nothingHalfDone(lab);
      service.dispose();
      bob.stop();
    },
  });
});

test("an interrupted deletion that finds sync busy is tried again a minute later", async t => {
  const { lab, clock, bob, service, records, remove } = await vault(t, { deletes: () => new Promise(() => {}) });
  void remove();
  while (!records().length) await clock.advance(10);
  service.dispose();
  bob.restart();
  await clock.until(bob.engine.releaseHold(JSON.parse(bob.text(records()[0])).id));
  lab.push("carol", { "notes/b.md": "changed\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync(), again = lifecycleOf(bob);
  t.after(() => again.dispose());
  await clock.until(merge.reached);
  await clock.until(again.start());
  assert.equal(bob.text(NOTE), "one\n");
  merge.release();
  await cycle;
  await clock.advance(1.5 * MINUTE);
  assert.equal(bob.text(NOTE), null);
  assert.equal(JSON.parse(bob.text(records()[0])).state, "applied");
});

test("after a restore that was cut off sync waits until Orbit has started again, and no longer, because nothing is left to resume", async t => {
  let stuck = false;
  const { lab, clock, bob, service } = await vault(t, { moves: async (from, to) => { if (stuck) await new Promise(() => {}); bob.disk.outside.rename(from, to); } });
  const { operation } = await clock.until(service.apply({ action: "archive", paths: [NOTE] }));
  assert.equal(operation.state, "applied");
  await bob.sync();
  stuck = true;
  void service.restore({ operation: operation.id });
  while (!bob.status().holds.length) await clock.advance(10);
  service.dispose();
  bob.write("notes/c.md", "mine\n");
  bob.restart();
  bob.start();
  await clock.advance(1000);
  assert.equal(bob.status().state, "paused");
  const again = lifecycleOf(bob);
  t.after(() => again.dispose());
  await clock.until(again.start());
  await clock.advance(1000);
  assert.equal(bob.status().state, "synced");
  assert.equal(lab.remoteText("notes/c.md"), "mine\n");
  bob.stop();
});
