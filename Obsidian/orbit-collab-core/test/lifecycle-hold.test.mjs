import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const NOTE = "notes/a.md", MINUTE = 60_000;
const isRecord = path => path.startsWith("Collaboration/log/lifecycle/") && path.endsWith(".json");
const files = { "README.md": "init\n", [NOTE]: "one\n", "notes/b.md": "other\n" };

const syncOf = ({ engine }) => ({ hold: (...args) => engine.hold(...args), releaseHold: id => engine.releaseHold(id), status: () => engine.status() });

function lifecycleOf({ disk, time, engine = null }, sync, { deletes = path => disk.outside.remove(path), moves = null, listeners = new Map(), storage = new Map() } = {}) {
  const sandbox = loader.createSandbox({ Notice: class {} }, { builtins: { fs: disk.fs }, globals: time.globals() });
  const layout = sandbox.source("orbit-core/collab/store-layout.js");
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const { LifecycleService } = sandbox.source("orbit-collab-core/lifecycle-service.js");
  const adapter = createAdapter(disk, { clock: time }), listener = () => ({});
  const indexed = new Map(), fileAt = path => {
    if (!disk.exists(path)) indexed.delete(path);
    else if (!indexed.has(path)) indexed.set(path, { path, name: path.split("/").at(-1), extension: path.split(".").at(-1) });
    return indexed.get(path) || null;
  };
  const app = printsAs({
    vault: { adapter, configDir: ".obsidian", createFolder: path => adapter.mkdir(path), getAbstractFileByPath: fileAt, getFiles: () => disk.paths().filter(path => !path.startsWith(".git/")).map(fileAt), cachedRead: file => adapter.read(file.path), rename: (file, to) => (moves || adapter.rename)(file.path, to), on: listener, offref() {} },
    metadataCache: { resolvedLinks: {}, isCacheClean: () => true, getFileCache: () => ({ frontmatter: {} }) },
    workspace: { on: (name, act) => { listeners.set(name, act); return {}; }, offref() {}, trigger() {} },
    fileManager: { trashFile: async file => { await deletes(file.path); engine?.touch(file.path); } },
    plugins: { plugins: { "orbit-sync": { api: sync } } },
    loadLocalStorage: key => storage.get(key) ?? null, saveLocalStorage: (key, value) => { if (value === null) storage.delete(key); else storage.set(key, structuredClone(value)); },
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
  const landing = bob.faults.hold("rename", { path: "notes/b.md" }), cycle = bob.sync();
  await clock.until(landing.reached);
  await clock.until(assert.rejects(remove(), /has not finished its current step/));
  assert.equal(bob.text(NOTE), "one\n");
  assert.deepEqual(records(), []);
  landing.release();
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

const TWO = [NOTE, "notes/b.md"], stateOf = text => (text ? JSON.parse(text).state : null);
const teamSees = lab => TWO.map(path => lab.remoteText(path));
function receivedInOneCommit(lab, record, state = "applied") {
  assert.deepEqual([teamSees(lab), stateOf(lab.remoteText(record))], [[null, null], state]);
  const commits = path => lab.git(lab.remote, "log", "--format=%H", "collab", "--", path).trim().split("\n").length;
  assert.deepEqual([commits(record), ...TWO.map(commits)], [1, 2, 2], "the team received the deletion in one commit");
}

for (const loss of ["an unload", "a locked record"]) test(`a deletion that ${loss} stops half way keeps sync waiting, says so, and reaches the team as one change once it is finished`, async t => {
  const { lab, clock, bob, service, records } = await vault(t, { deletes: async path => {
    bob.disk.outside.remove(path);
    if (loss === "an unload") service.dispose();
  } });
  if (loss === "a locked record") bob.faults.fail("rename", { path: /log\/lifecycle\/.*\.json\.tmp$/, code: "EBUSY", nth: 2 });
  bob.start();
  await clock.until(service.start());
  const error = await clock.until(service.apply({ action: "delete", paths: TWO }).then(() => null, failure => failure));
  bob.faults.assertUsed();
  assert.match(error.message, loss === "an unload" ? /goes on at its next start\. Sync stays paused until this is finished/ : /tries again by itself: EBUSY.* Sync stays paused until this is finished/);
  const [record] = records();
  assert.equal(stateOf(bob.text(record)), "planned");
  await clock.advance(1000);
  assert.deepEqual([bob.status().state, teamSees(lab), lab.remoteText(record)], ["paused", ["one\n", "other\n"], null]);
  if (loss === "an unload") {
    await clock.advance(10 * MINUTE);
    assert.deepEqual([bob.status().state, teamSees(lab)], ["paused", ["one\n", "other\n"]]);
    const again = lifecycleOf(bob, syncOf(bob));
    t.after(() => again.dispose());
    await clock.until(again.start());
  }
  await clock.advance(1.2 * MINUTE);
  assert.equal(bob.status().state, "synced");
  receivedInOneCommit(lab, record);
  bob.stop();
});

test("a plan that cannot be finished yet is tried again every minute, not without a break, and sync waits for it all the time", async t => {
  const { lab, clock, bob, service, records } = await vault(t), listeners = new Map();
  service.dispose();
  const again = lifecycleOf(bob, syncOf(bob), { listeners });
  t.after(() => again.dispose());
  bob.start();
  await clock.until(again.start());
  let tries = 0;
  bob.faults.fail("rename", { path: /log\/lifecycle\/.*\.json\.tmp$/, code: "EPERM", nth: 2, times: Infinity });
  const { current } = again;
  again.current = async () => { tries += 1; return current.call(again); };
  await clock.until(assert.rejects(again.apply({ action: "delete", paths: TWO }), /tries again by itself/));
  tries = 0;
  for (let second = 0; second < 600; second += 1) {
    await clock.advance(1000);
    listeners.get("orbit-sync:changed")?.({ holds: bob.status().holds });
    if (second % 7 === 0) again.sched();
  }
  assert.ok(tries >= 8 && tries <= 12, `${tries} tries in ten minutes`);
  assert.deepEqual([bob.status().state, teamSees(lab)], ["paused", ["one\n", "other\n"]]);
  bob.disk.faults.clear?.();
  bob.stop();
  assert.equal(records().length, 1);
});

const RECORD = /log\/lifecycle\/.*\.json\.tmp$/;

async function unfinishedDeletion(t) {
  const found = await vault(t), { clock, bob, service } = found;
  bob.start();
  await clock.until(service.start());
  await clock.advance(1.5 * MINUTE);
  bob.faults.fail("rename", { path: RECORD, code: "EPERM", nth: 2, times: Infinity });
  await clock.until(assert.rejects(service.apply({ action: "delete", paths: TWO }), /EPERM.* Sync stays paused/));
  return found;
}

function countTries(service) {
  const { current } = service, seen = { tries: 0, stuck: false };
  service.current = async () => { seen.tries += 1; if (seen.stuck) await new Promise(() => {}); return current.call(service); };
  return seen;
}

for (const [cannot, minutes] of [["cannot be written any more", Infinity], ["is locked for two more minutes", 2]]) test(`once the member has resumed, a deletion whose record ${cannot} never stops sync again: Orbit goes on trying, and a try holds sync only while it runs`, async t => {
  const { lab, clock, bob, service, records } = await unfinishedDeletion(t), seen = countTries(service);
  await clock.advance(2.2 * MINUTE);
  assert.deepEqual([seen.tries >= 2, bob.status().state, teamSees(lab)], [true, "paused", ["one\n", "other\n"]], "until then every try leaves sync waiting");
  await clock.until(bob.engine.resume());
  seen.tries = 0;
  let paused = 0;
  for (let second = 1; second <= 240; second += 1) {
    await clock.advance(1000);
    if (bob.status().state === "paused") paused += 1;
    if (second === 90) bob.write("notes/later.md", "typed after Resume\n");
    if (second === minutes * 60) bob.faults.clear();
  }
  const [record] = records();
  assert.deepEqual([lab.remoteText("notes/later.md"), teamSees(lab)], ["typed after Resume\n", [null, null]], "what the member types reaches the team");
  assert.ok(paused <= 4, `sync was paused for ${paused} of 240 seconds after the member had resumed`);
  assert.ok(seen.tries >= (minutes === Infinity ? 3 : 2), `only ${seen.tries} tries`);
  assert.deepEqual([stateOf(bob.text(record)), stateOf(lab.remoteText(record))], minutes === Infinity ? ["planned", "planned"] : ["applied", "applied"]);
  bob.stop();
});

test("once the member has resumed, sync goes first: a push that takes longer than a minute gets through, and the next try waits for its end", async t => {
  const { lab, clock, bob, service, records } = await unfinishedDeletion(t), { engine, time } = bob, { run } = engine.git, pushes = [];
  engine.git.run = (args, options = {}) => (args[0] !== "push" ? run(args, options) : new Promise((resolve, reject) => {
    const push = { end: "" }, timer = time.setTimeout(() => { push.end = "done"; resolve(run(args, options)); }, 90_000);
    pushes.push(push);
    options.signal.addEventListener("abort", () => { time.clearTimeout(timer); push.end ||= "stopped"; reject(new Error("killed")); });
  }));
  void engine.resume();
  await clock.advance(1000);
  const seen = countTries(service);
  bob.write("notes/later.md", "typed after Resume\n");
  await clock.advance(3.5 * MINUTE);
  assert.deepEqual([lab.remoteText("notes/later.md"), teamSees(lab)], ["typed after Resume\n", [null, null]]);
  assert.deepEqual(pushes.filter(({ end }) => end === "stopped"), [], "no try stopped a push");
  assert.ok(seen.tries >= 1, "Orbit goes on trying between the pushes");
  bob.faults.clear();
  await clock.advance(1.5 * MINUTE);
  assert.equal(stateOf(bob.text(records()[0])), "applied");
  bob.stop();
});

test("a second deletion that stops half way holds sync only until it is finished itself, not for the first one, which the member has resumed", async t => {
  const { lab, clock, bob, service, records } = await unfinishedDeletion(t), [first] = records();
  await clock.until(bob.engine.resume());
  bob.write("notes/c.md", "third\n");
  await clock.advance(15_000);
  assert.equal(lab.remoteText("notes/c.md"), "third\n");
  bob.faults.clear();
  bob.faults.fail("rename", { path: `${first}.tmp`, code: "EPERM", times: Infinity });
  bob.faults.fail("rename", { path: new RegExp(`log/lifecycle/(?!.*${first.split("/").at(-1)}).*\\.json\\.tmp$`), code: "EPERM", nth: 2, times: 2 });
  await clock.until(assert.rejects(service.apply({ action: "delete", paths: ["notes/c.md"] }), /Sync stays paused/));
  await clock.advance(1000);
  assert.deepEqual([bob.status().state, lab.remoteText("notes/c.md")], ["paused", "third\n"]);
  await clock.advance(2.5 * MINUTE);
  const [second] = records().filter(path => path !== first);
  assert.deepEqual([bob.status().state, lab.remoteText("notes/c.md"), stateOf(lab.remoteText(second)), stateOf(bob.text(first))], ["synced", null, "applied", "planned"]);
  bob.stop();
});

test("when Obsidian quits in the middle of a try after the member has resumed, sync goes on by itself at the next start", async t => {
  const { lab, clock, bob, service } = await unfinishedDeletion(t), seen = countTries(service);
  await clock.until(bob.engine.resume());
  Object.assign(seen, { tries: 0, stuck: true });
  while (!seen.tries) await clock.advance(1000);
  assert.deepEqual(bob.status().holds.map(({ dead }) => dead), [false]);
  service.dispose();
  bob.write("notes/later.md", "typed after Resume\n");
  bob.restart();
  bob.start();
  await clock.advance(5000);
  assert.deepEqual([bob.status().state, bob.status().holds, lab.remoteText("notes/later.md")], ["synced", [], "typed after Resume\n"]);
  bob.stop();
});

for (const fails of [true, false]) test(`a try that ${fails ? "fails" : "finishes the deletion"} before Orbit Sync has looked at its pause file ${fails ? "leaves the hold of the earlier session alone" : "ends the hold of the earlier session at once"}`, async t => {
  const { lab, clock, bob, service, records } = await unfinishedDeletion(t), [record] = records();
  service.dispose();
  bob.restart();
  bob.faults.clear();
  bob.remove(`${record}.tmp`);
  if (fails) bob.faults.fail("rename", { path: RECORD, code: "EPERM", times: 1 });
  const again = lifecycleOf(bob, syncOf(bob)), seen = countTries(again);
  t.after(() => again.dispose());
  assert.deepEqual(bob.status().holds, [], "Orbit Sync has not looked yet");
  await clock.until(again.start());
  assert.equal(seen.tries, 1);
  bob.start();
  await clock.advance(5000);
  if (fails) {
    assert.deepEqual([bob.status().state, teamSees(lab), stateOf(bob.text(record))], ["paused", ["one\n", "other\n"], "planned"]);
    await clock.advance(1.2 * MINUTE);
  }
  assert.equal(bob.status().state, "synced");
  receivedInOneCommit(lab, record, "partial");
  bob.stop();
  const { state } = await clock.until(again.retry(JSON.parse(bob.text(record)).id));
  assert.equal(state, "applied", "a new session cannot tell who deleted the first page, so the member finishes the deletion");
});

test("the member can resume within minutes also when another program has got the process number of the session that was interrupted", async t => {
  const { lab, clock, bob, service } = await unfinishedDeletion(t), PAUSE = ".git/orbit-sync.pause";
  service.dispose();
  bob.restart();
  bob.write(PAUSE, bob.text(PAUSE).replaceAll(`"pid":${process.pid}`, `"pid":${process.ppid}`));
  bob.faults.clear();
  bob.faults.fail("rename", { path: RECORD, code: "EPERM", times: Infinity });
  const again = lifecycleOf(bob, syncOf(bob));
  t.after(() => again.dispose());
  bob.start();
  await clock.until(again.start());
  await clock.advance(1000);
  assert.deepEqual(bob.status().holds.map(({ dead }) => dead), [false]);
  await clock.advance(3.5 * MINUTE);
  assert.deepEqual([bob.status().holds.map(({ dead }) => dead), teamSees(lab)], [[true], ["one\n", "other\n"]]);
  await clock.until(bob.engine.resume());
  await clock.advance(1.5 * MINUTE);
  assert.deepEqual([bob.status().state, teamSees(lab)], ["synced", [null, null]]);
  bob.stop();
});

test("a record that cannot be read when Orbit starts is no proof that its deletion is over: sync waits until the record can be read, then the deletion goes on", async t => {
  const { lab, clock, bob, service, records } = await vault(t, { deletes: async path => { bob.disk.outside.remove(path); service.dispose(); } });
  bob.start();
  await clock.until(assert.rejects(service.apply({ action: "delete", paths: TWO }), /Sync stays paused/));
  const [record] = records(), again = lifecycleOf(bob, syncOf(bob)), month = record.slice(0, record.lastIndexOf("/"));
  t.after(() => again.dispose());
  bob.faults.fail(/^(?:readFile|readdir|stat|access)$/, { path: new RegExp(`^${month}`), code: "EBUSY", times: 12 });
  await clock.until(again.start());
  await clock.advance(1000);
  assert.deepEqual([bob.status().state, teamSees(lab), lab.remoteText(record)], ["paused", ["one\n", "other\n"], null]);
  await clock.advance(15 * MINUTE);
  bob.faults.assertUsed();
  assert.equal(bob.status().state, "synced");
  receivedInOneCommit(lab, record);
  bob.stop();
});

test("a record that cannot be read while Orbit runs keeps sync waiting too, and Orbit looks again every minute until it knows", async t => {
  const { lab, clock, bob, service, records } = await vault(t);
  bob.start();
  await clock.until(service.start());
  await clock.advance(1.5 * MINUTE);
  assert.equal(bob.status().state, "synced");
  bob.faults.fail("rename", { path: /log\/lifecycle\/.*\.json\.tmp$/, code: "EBUSY", nth: 2 });
  bob.faults.after("rename", { path: /log\/lifecycle\/.*\.json\.tmp$/ }, () => bob.faults.fail(/^(?:readFile|readdir|stat|access)$/, { path: /^Collaboration\/log\/lifecycle\/\d/, code: "EBUSY", times: 14 }));
  await clock.until(assert.rejects(service.apply({ action: "delete", paths: TWO }), /Sync stays paused/));
  await clock.advance(1.5 * MINUTE);
  assert.deepEqual([bob.status().state, teamSees(lab)], ["paused", ["one\n", "other\n"]]);
  await clock.advance(15 * MINUTE);
  bob.faults.assertUsed();
  assert.equal(bob.status().state, "synced");
  receivedInOneCommit(lab, records()[0]);
  bob.stop();
});

test("a look that fails does not cancel the next one, so an operation that is over never holds sync for good", async t => {
  const { lab, clock, bob, service, records } = await vault(t);
  bob.engine.pauses.end = async () => {};
  await clock.until(service.apply({ action: "delete", paths: TWO }));
  service.dispose();
  bob.restart();
  bob.start();
  await clock.advance(1000);
  assert.equal(bob.status().state, "paused");
  const again = lifecycleOf(bob, syncOf(bob)), { recognize } = again;
  t.after(() => again.dispose());
  let failures = 0;
  again.recognize = async () => { if (failures < 3) { failures += 1; throw new Error("The disk is busy"); } return recognize.call(again); };
  await clock.until(assert.rejects(again.start(), /The disk is busy/));
  await clock.advance(1.5 * MINUTE);
  assert.deepEqual([failures, bob.status().state], [2, "paused"]);
  await clock.advance(3 * MINUTE);
  assert.deepEqual([failures, bob.status().state], [3, "synced"]);
  receivedInOneCommit(lab, records()[0]);
  bob.stop();
});

for (const [told, waitsForLock] of [[true, false], [false, false], [false, true]]) test(`a hold whose deletion is over ends also when Orbit Sync notices it only after Orbit has started, ${told ? "at once when it says so" : waitsForLock ? "and when it first waits a minute for the lock of the vault that a crash left" : "and within a minute when nobody hears of it"}`, async t => {
  const { lab, clock, bob, service } = await vault(t);
  bob.engine.pauses.end = async () => {};
  await clock.until(service.apply({ action: "delete", paths: TWO }));
  service.dispose();
  bob.restart();
  const listeners = new Map(), again = lifecycleOf(bob, syncOf(bob), { listeners });
  t.after(() => again.dispose());
  if (waitsForLock) bob.write(".git/orbit-sync.lock", "{\"pid\":");
  await clock.until(again.start());
  bob.start();
  await clock.advance(waitsForLock ? 1.2 * MINUTE : 1000);
  assert.equal(bob.status().state, "paused");
  if (told) listeners.get("orbit-sync:changed")({ holds: bob.status().holds });
  await clock.advance(told ? 5000 : 1.1 * MINUTE);
  assert.deepEqual([bob.status().state, teamSees(lab)], ["synced", [null, null]]);
  bob.stop();
});

test("a restore that is cut off half way keeps sync waiting, goes on at the next start, and reaches the team as one change", async t => {
  let cut = false;
  const moves = async (from, to) => { bob.disk.outside.rename(from, to); if (cut) service.dispose(); };
  const { lab, clock, bob, service, records } = await vault(t, { moves: (from, to) => moves(from, to) });
  const { operation } = await clock.until(service.apply({ action: "archive", paths: TWO }));
  await bob.sync();
  assert.deepEqual(teamSees(lab), [null, null]);
  cut = true;
  bob.start();
  await clock.until(assert.rejects(service.restore({ operation: operation.id }), /Sync stays paused until this is finished/));
  assert.deepEqual(TWO.map(path => bob.text(path)), ["one\n", null]);
  await clock.advance(10 * MINUTE);
  assert.deepEqual([bob.status().state, teamSees(lab)], ["paused", [null, null]]);
  const again = lifecycleOf(bob, syncOf(bob));
  t.after(() => again.dispose());
  await clock.until(again.start());
  await clock.advance(1.2 * MINUTE);
  assert.equal(bob.status().state, "synced");
  assert.deepEqual(teamSees(lab), ["one\n", "other\n"]);
  const [restore, ...others] = records().filter(path => JSON.parse(lab.remoteText(path)).action === "restore"), last = path => lab.git(lab.remote, "log", "-1", "--format=%H", "collab", "--", path).trim();
  assert.deepEqual([JSON.parse(lab.remoteText(restore)).documents.map(({ path }) => path), others], [TWO, []]);
  assert.deepEqual(TWO.map(last), [last(restore), last(restore)], "the pages came back together with their record");
  bob.stop();
});

for (const [step, ask] of [["an archive", service => service.apply({ action: "archive", paths: TWO })], ["a deletion", service => service.apply({ action: "delete", paths: TWO })], ["a restore", (service, id) => service.restore({ operation: id })]]) {
  for (const isHeld of [false, true]) test(`${step} that was refused because its record could not be written is not carried out later by itself${isHeld ? ", also when the unfinished record cannot be removed at once" : ""}`, async t => {
    const { lab, clock, bob, service } = await vault(t, { moves: async (from, to) => bob.disk.outside.rename(from, to) }), isRestore = step === "a restore";
    bob.start();
    await clock.until(service.start());
    const id = isRestore ? (await clock.until(service.apply({ action: "archive", paths: TWO }))).operation.id : "", before = isRestore ? [null, null] : ["one\n", "other\n"];
    await clock.advance(20_000);
    bob.faults.fail("rename", { path: RECORD, code: "EBUSY" });
    if (isHeld) bob.faults.fail("unlink", { path: RECORD, code: "EBUSY" });
    await clock.until(assert.rejects(ask(service, id), /EBUSY/));
    bob.faults.assertUsed();
    assert.deepEqual([TWO.map(path => bob.text(path)), bob.status().state], [before, "synced"], "refused, and nothing was moved");
    await clock.advance(3 * MINUTE);
    assert.deepEqual([TWO.map(path => bob.text(path)), teamSees(lab)], [before, before]);
    assert.deepEqual(bob.paths().filter(path => RECORD.test(path)), []);
    bob.stop();
  });
}

function lockedAtFirst(remove) {
  const lock = { isShut: true };
  return Object.assign(async path => { if (lock.isShut) throw Object.assign(new Error("locked by another program"), { code: "EBUSY" }); await remove(path); }, { open: () => { lock.isShut = false; } });
}

for (const loss of ["an unload", "a locked record"]) test(`trying a failed deletion again keeps sync waiting when ${loss} stops it half way, and Orbit finishes it by itself`, async t => {
  const storage = new Map(), deletes = lockedAtFirst(async path => { bob.disk.outside.remove(path); if (loss === "an unload") service.dispose(); });
  const { lab, clock, bob, service, records } = await vault(t, { storage, deletes });
  bob.start();
  await clock.until(service.start());
  const { operation } = await clock.until(service.apply({ action: "delete", paths: TWO })), [record] = records();
  await clock.advance(20_000);
  assert.deepEqual([operation.state, bob.status().state, teamSees(lab), stateOf(lab.remoteText(record))], ["partial", "synced", ["one\n", "other\n"], "partial"]);
  deletes.open();
  if (loss === "a locked record") bob.faults.fail("rename", { path: RECORD, code: "EBUSY" });
  const error = await clock.until(service.retry(operation.id).then(() => null, failure => failure));
  bob.faults.assertUsed();
  await clock.advance(1000);
  assert.match(String(error?.message), /Sync stays paused until this is finished/);
  assert.deepEqual([TWO.map(path => bob.text(path)), bob.status().state, teamSees(lab)], [[null, "other\n"], "paused", ["one\n", "other\n"]]);
  if (loss === "an unload") {
    await clock.advance(10 * MINUTE);
    assert.deepEqual([bob.status().state, teamSees(lab)], ["paused", ["one\n", "other\n"]]);
    const again = lifecycleOf(bob, syncOf(bob), { storage });
    t.after(() => again.dispose());
    await clock.until(again.start());
  }
  await clock.advance(1.2 * MINUTE);
  assert.deepEqual([bob.status().state, teamSees(lab), stateOf(lab.remoteText(record)), JSON.parse(lab.remoteText(record)).errors], ["synced", [null, null], "applied", []]);
  assert.deepEqual([...storage.keys()].filter(key => key.includes("retries")), [], "nothing is left to go on with");
  bob.stop();
});

test("trying a failed archive again keeps sync waiting when an unload stops it half way, and Orbit finishes it by itself", async t => {
  const storage = new Map(), lock = { isShut: true }, moves = async (from, to) => {
    if (lock.isShut) throw Object.assign(new Error("locked by another program"), { code: "EBUSY" });
    bob.disk.outside.rename(from, to);
    service.dispose();
  };
  const { lab, clock, bob, service, records } = await vault(t, { storage, moves });
  bob.start();
  await clock.until(service.start());
  const { operation } = await clock.until(service.apply({ action: "archive", paths: TWO })), [record] = records(), copies = () => JSON.parse(lab.remoteText(record)).documents.map(({ to }) => lab.remoteText(to));
  await clock.advance(20_000);
  assert.deepEqual([operation.state, bob.status().state, teamSees(lab)], ["partial", "synced", ["one\n", "other\n"]]);
  lock.isShut = false;
  await clock.until(assert.rejects(service.retry(operation.id), /Sync stays paused until this is finished/));
  await clock.advance(2 * MINUTE);
  assert.deepEqual([bob.text(NOTE), bob.status().state, teamSees(lab)], [null, "paused", ["one\n", "other\n"]]);
  const again = lifecycleOf(bob, syncOf(bob), { storage, moves: async (from, to) => bob.disk.outside.rename(from, to) });
  t.after(() => again.dispose());
  await clock.until(again.start());
  await clock.advance(1.2 * MINUTE);
  assert.deepEqual([bob.status().state, teamSees(lab), stateOf(lab.remoteText(record)), copies()], ["synced", [null, null], "applied", ["one\n", "other\n"]]);
  bob.stop();
});

test("a retry that another account finds unfinished goes no further: its record says what was done, and sync goes on", async t => {
  const storage = new Map(), deletes = lockedAtFirst(async path => { bob.disk.outside.remove(path); service.dispose(); });
  const { lab, clock, bob, service, records } = await vault(t, { storage, deletes });
  bob.start();
  await clock.until(service.start());
  const { operation } = await clock.until(service.apply({ action: "delete", paths: TWO })), [record] = records();
  deletes.open();
  await clock.until(assert.rejects(service.retry(operation.id)));
  const again = lifecycleOf(bob, syncOf(bob), { storage });
  again.plugin.getActor = () => "carol";
  t.after(() => again.dispose());
  await clock.until(again.start());
  await clock.advance(1.2 * MINUTE);
  const { state, items } = JSON.parse(lab.remoteText(record));
  assert.deepEqual([bob.status().state, teamSees(lab), state, items.map(({ id, done }) => [id, done])], ["synced", [null, "other\n"], "partial", [[NOTE, true], ["notes/b.md", false]]]);
  bob.stop();
});

const inside = ({ disk }) => ({ deletes: path => disk.fs.promises.unlink(disk.at(path)), moves: (from, to) => disk.fs.promises.rename(disk.at(from), disk.at(to)) });

test("when Obsidian ends before, inside or after any write while it restores two pages, sync may never run on a page that came back without its record, and may run again within three minutes", async () => {
  const { points } = await everyCrash({
    files, stages: ["before", "inside", "after"],
    async run(program) {
      const service = lifecycleOf(program, pauseFileOf(program), inside(program)), { operation } = await service.apply({ action: "archive", paths: TWO });
      await service.restore({ operation: operation.id });
    },
    check: async program => {
      const { clock, disk } = program, sync = pauseFileOf(program);
      const whole = () => {
        const operations = disk.paths().filter(isRecord).map(path => JSON.parse(disk.text(path))), back = new Set(operations.filter(({ action }) => action === "restore").flatMap(({ documents }) => documents.map(({ path }) => path)));
        const archive = operations.find(({ action }) => action === "archive");
        assert.deepEqual(operations.filter(({ state }) => state !== "applied"), []);
        for (const [path, text] of [[NOTE, "one\n"], ["notes/b.md", "other\n"]]) {
          const isHere = !archive || back.has(path), copy = archive?.documents.find(document => document.path === path).to;
          assert.deepEqual([disk.text(path), copy ? disk.text(copy) : null], isHere ? [text, null] : [null, text], path);
        }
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
  assert.ok(points > 60, `only ${points} points`);
});

test("a page that was put back while a cut-off retry waited is not deleted again; the untouched rest of what was confirmed goes", async t => {
  const storage = new Map(), deletes = lockedAtFirst(async path => { bob.disk.outside.remove(path); if (path === NOTE) service.dispose(); });
  const { lab, clock, bob, service, records } = await vault(t, { storage, deletes });
  bob.start();
  await clock.until(service.start());
  const { operation } = await clock.until(service.apply({ action: "delete", paths: TWO })), [record] = records();
  deletes.open();
  bob.faults.fail("rename", { path: RECORD, code: "EBUSY" });
  await clock.until(assert.rejects(service.retry(operation.id), /EBUSY/));
  bob.disk.outside.write(NOTE, "one\n");
  const again = lifecycleOf(bob, syncOf(bob), { storage });
  t.after(() => again.dispose());
  await clock.until(again.start());
  await clock.advance(3 * MINUTE);
  const { state, errors } = JSON.parse(lab.remoteText(record));
  assert.deepEqual([bob.status().state, teamSees(lab), state, errors.map(({ target }) => target)], ["synced", ["one\n", null], "partial", [NOTE]]);
  bob.stop();
});

test("when Obsidian ends before, inside or after any write while a failed deletion is tried again, sync may never run on a page that went without its record, and may run again within three minutes", async () => {
  const start = async () => {
    const program = await createProgram({ files }), deletes = lockedAtFirst(inside(program).deletes), storage = new Map();
    const service = lifecycleOf(program, pauseFileOf(program), { deletes, storage }), { operation } = await program.clock.until(service.apply({ action: "delete", paths: TWO }));
    assert.equal(operation.state, "partial");
    deletes.open();
    return Object.assign(program, { storage, retry: () => service.retry(operation.id) });
  };
  const { points } = await everyCrash({
    start, stages: ["before", "inside", "after"], run: program => program.retry(),
    check: async program => {
      const { clock, disk, storage } = program, sync = pauseFileOf(program), [record] = disk.paths().filter(isRecord);
      const recordSaysSo = () => {
        const { state, items } = JSON.parse(disk.text(record)), done = new Map(items.map(({ id, done: isDone }) => [id, isDone]));
        assert.deepEqual(TWO.map(path => disk.text(path) === null), TWO.map(path => done.get(path)));
        return state;
      };
      if (await sync.mayRun()) recordSaysSo();
      const service = lifecycleOf(program, sync, { ...inside(program), storage });
      await service.start();
      for (let waited = 0; waited < 3 * MINUTE && !await sync.mayRun(); waited += 2000) await clock.advance(2000);
      assert.equal(disk.exists("orbit-sync.pause"), false);
      assert.deepEqual([recordSaysSo(), TWO.map(path => disk.text(path))], disk.text(NOTE) === null ? ["applied", [null, null]] : ["partial", ["one\n", "other\n"]]);
      service.dispose();
    },
  });
  assert.ok(points > 20, `only ${points} points`);
});

for (const action of ["delete", "archive"]) test(`when Obsidian ends before, inside or after any write while it ${action}s a page, sync may never run on half of it, and may run again within three minutes; only a page that went to the trash right before the end is left to the member`, async () => {
  const unproven = [], { points } = await everyCrash({
    files, stages: ["before", "inside", "after"],
    run: program => lifecycleOf(program, pauseFileOf(program), inside(program)).apply({ action, paths: [NOTE] }),
    check: async (program, { stage, operation: last }) => {
      const { clock, disk } = program, sync = pauseFileOf(program);
      const whole = () => {
        const operations = disk.paths().filter(isRecord).map(path => JSON.parse(disk.text(path))), [operation] = operations, isUnproven = action === "delete" && operation?.state === "partial";
        assert.deepEqual(operations.map(({ state }) => state), operation ? [isUnproven ? "partial" : "applied"] : []);
        assert.deepEqual([disk.text(NOTE), operation?.documents[0].to ? disk.text(operation.documents[0].to) : null], operation ? [null, action === "archive" ? "one\n" : null] : ["one\n", null]);
      };
      if (await sync.mayRun()) whole();
      const service = lifecycleOf(program, sync, inside(program));
      await service.start();
      for (let waited = 0; waited < 3 * MINUTE && !await sync.mayRun(); waited += 2000) await clock.advance(2000);
      assert.equal(disk.exists("orbit-sync.pause"), false);
      const [record] = disk.paths().filter(isRecord), left = record && JSON.parse(disk.text(record));
      if (left?.state === "partial") {
        assert.deepEqual([action, disk.text(NOTE), left.errors.map(({ target }) => target)], ["delete", null, [NOTE]]);
        unproven.push(stage + " " + last);
        await service.retry(left.id);
      }
      whole();
      service.dispose();
    },
  });
  assert.ok(points > 25, `only ${points} points`);
  assert.deepEqual([unproven[0], unproven.at(-1)?.split(" ", 2).join(" ")], action === "delete" ? ["after unlink " + NOTE, "before rename"] : [undefined, undefined], "from the trash until the receipt is written");
});

for (const [shown, waits, seconds] of [["syncing", "waits for its end", 20], ["offline", "is refused and tried again a minute later", 90]]) test(`an interrupted deletion that meets a running step of sync ${waits} when the status says ${shown}`, async t => {
  const { lab, clock, bob, service, records, remove } = await vault(t, { deletes: () => new Promise(() => {}) });
  void remove();
  while (!records().length) await clock.advance(10);
  service.dispose();
  bob.restart();
  await clock.until(bob.engine.releaseHold(JSON.parse(bob.text(records()[0])).id));
  lab.push("carol", { "notes/b.md": "changed\n" });
  const landing = bob.faults.hold("rename", { path: "notes/b.md" }), cycle = bob.sync(), told = shown === "syncing" ? {} : { state: shown };
  const again = lifecycleOf(bob, { ...syncOf(bob), status: () => ({ ...bob.engine.status(), ...told }) }), seen = countTries(again);
  t.after(() => again.dispose());
  await clock.until(landing.reached);
  assert.equal(bob.status().state, "syncing");
  await clock.until(again.start());
  assert.deepEqual([bob.text(NOTE), seen.tries], ["one\n", 0]);
  landing.release();
  assert.equal((await cycle).state, "synced");
  await clock.advance(seconds * 1000);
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
