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

const syncOf = ({ engine }) => ({ hold: (...args) => engine.hold(...args), releaseHold: id => engine.releaseHold(id), status: () => engine.status() });

function lifecycleOf({ disk, time, engine = null }, sync, { deletes = path => disk.outside.remove(path), moves = null } = {}) {
  const sandbox = loader.createSandbox({ Notice: class {} }, { builtins: { fs: disk.fs }, globals: time.globals() });
  const layout = sandbox.source("orbit-core/collab/store-layout.js");
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const { LifecycleService } = sandbox.source("orbit-collab-core/lifecycle-service.js");
  const adapter = createAdapter(disk, { clock: time }), listener = () => ({});
  const fileAt = path => (disk.exists(path) ? { path, name: path.split("/").at(-1), extension: path.split(".").at(-1) } : null);
  const app = printsAs({
    vault: { adapter, configDir: ".obsidian", createFolder: path => adapter.mkdir(path), getAbstractFileByPath: fileAt, getFiles: () => disk.paths().filter(path => !path.startsWith(".git/")).map(fileAt), cachedRead: file => adapter.read(file.path), rename: (file, to) => (moves || adapter.rename)(file.path, to), on: listener, offref() {} },
    metadataCache: { resolvedLinks: {}, getFileCache: () => ({ frontmatter: {} }) },
    workspace: { on: listener, offref() {}, trigger() {} },
    fileManager: { trashFile: async file => { await deletes(file.path); engine?.touch(file.path); } },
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
  const service = lifecycleOf(bob, syncOf(bob), options);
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

test("the member's pause outlasts a deletion, and resuming during the deletion never shares its unfinished record", async t => {
  for (const resumeDuring of [false, true]) {
    const { lab, clock, bob, remove } = await vault(t, { deletes: async path => {
      bob.disk.outside.remove(path);
      if (resumeDuring) {
        await bob.engine.resume({ sync: false });
        await bob.engine.cycle("manual");
      }
    } });
    await clock.until(bob.engine.pause(0, "bob"));
    await clock.until(remove());
    assert.equal(bob.text(NOTE), null);
    assert.equal(lab.remoteText(NOTE), "one\n");
    if (!resumeDuring) {
      assert.equal((await bob.sync()).state, "paused");
      assert.equal(lab.remoteText(NOTE), "one\n");
      await clock.until(bob.engine.resume({ sync: false }));
    }
    assert.equal((await bob.sync()).state, "synced");
    assert.equal(lab.remoteText(NOTE), null);
    nothingHalfDone(lab);
  }
});

function pauseFileOf(program) {
  const { PauseFile } = program.source("orbit-sync/src/holds.js"), pauses = new PauseFile({ fs: program.fs.promises, clock: program.time, file: program.disk.at("orbit-sync.pause") });
  let holds = [];
  return {
    status: () => ({ state: holds.length ? "paused" : "synced", holds }),
    hold: async (reason, options) => { const token = await pauses.hold({ reason, ...options }); return { release: () => pauses.release(token), leave: () => pauses.leave(token) }; },
    releaseHold: id => pauses.releaseOperation(id),
    async mayRun() { holds = (await pauses.look())?.holds ?? []; return !holds.length; },
  };
}

for (const action of ["delete", "archive"]) test(`when Obsidian ends before, inside or after any write while it ${action}s a page, sync may never run on half of it, and may run again within three minutes`, async () => {
  const inside = ({ disk }) => ({ deletes: path => disk.fs.promises.unlink(disk.at(path)), moves: (from, to) => disk.fs.promises.rename(disk.at(from), disk.at(to)) });
  const { points } = await everyCrash({
    files, stages: ["before", "inside", "after"],
    run: program => lifecycleOf(program, pauseFileOf(program), inside(program)).apply({ action, paths: [NOTE] }),
    check: async program => {
      const { clock, disk } = program, sync = pauseFileOf(program);
      const whole = () => {
        const operations = disk.paths().filter(isRecord).map(path => JSON.parse(disk.text(path))), [operation] = operations;
        assert.deepEqual(operations.map(({ state }) => state), operation ? ["applied"] : []);
        assert.deepEqual([disk.text(NOTE), operation?.documents[0].to ? disk.text(operation.documents[0].to) : null], operation ? [null, action === "archive" ? "one\n" : null] : ["one\n", null]);
      };
      if (await sync.mayRun()) whole();
      const service = lifecycleOf(program, sync, inside(program));
      await service.start();
      for (let waited = 0; waited < 3 * MINUTE && !await sync.mayRun(); waited += 2000) await clock.advance(2000);
      assert.equal(disk.exists("orbit-sync.pause"), false);
      whole();
      service.dispose();
    },
  });
  assert.ok(points > 25, `only ${points} points`);
});

test("an interrupted deletion that finds sync busy is tried again a minute later", async t => {
  const { lab, clock, bob, service, records, remove } = await vault(t, { deletes: () => new Promise(() => {}) });
  void remove();
  while (!records().length) await clock.advance(10);
  service.dispose();
  bob.restart();
  await clock.until(bob.engine.releaseHold(JSON.parse(bob.text(records()[0])).id));
  lab.push("carol", { "notes/b.md": "changed\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync(), again = lifecycleOf(bob, syncOf(bob));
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
  const again = lifecycleOf(bob, syncOf(bob));
  t.after(() => again.dispose());
  await clock.until(again.start());
  await clock.advance(1000);
  assert.equal(bob.status().state, "synced");
  assert.equal(lab.remoteText("notes/c.md"), "mine\n");
  bob.stop();
});
