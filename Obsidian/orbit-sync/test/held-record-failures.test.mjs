import assert from "node:assert/strict";
import test from "node:test";
import { APP, LIST, SYNC, build, createTeam, file, listOf, release, syncFile } from "./held-device.mjs";

const SELF = "orbit-sync", OWN = file(SELF), MAIN = file("tasks"), CSS = file("tasks", "styles.css"), RECORD = "orbit-sync/held-config.json";
const OLD = '{"font":14,"tabs":2}', NEXT = '{"font":14,"tabs":4}';
const base = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks", SELF]), [APP]: OLD, ...release({ tasks: "v1", [SELF]: "v1" }) };
const unlisted = { ...base, ...listOf({ [SELF]: "v1" }) };
const cannotStart = who => (id, version) => id === who && version === "v2" ? "broken file" : "";
const busy = () => Object.assign(new Error("file is busy"), { code: "EBUSY" });
const RECORD_FILE = `.git/${RECORD}`, TRUST = ".git/orbit-sync/trust-cache.json";
function holdRecordOpen(device) {
  const { fs } = device.engine;
  device.engine.fs = { ...fs, readFile: (name, ...rest) => (String(name).endsWith("held-config.json") ? Promise.reject(busy()) : fs.readFile(name, ...rest)) };
  return () => { device.engine.fs = fs; };
}
const timeout = cmd => Object.assign(new Error("Git timed out: git " + cmd), { code: "TIMEOUT" });

async function setup(t, { files = base, login = "maint", fails } = {}) {
  const team = createTeam(files);
  t.after(() => team.cleanup());
  const d = await team.device("second", { login, enabled: ["tasks"], fails }).start("settings first");
  await d.cycle();
  return { team, d };
}

test("a busy record file while rolling back a plugin never makes the maintainer publish the old build after restarting", async t => {
  const { team, d } = await setup(t, { files: unlisted, fails: cannotStart("tasks") });
  const write = d.engine.writeJson.bind(d.engine);
  d.engine.writeJson = async (rel, ...rest) => { if (rel === RECORD) throw busy(); return write(rel, ...rest); };
  team.push("tasks update", build("tasks", "v2").files);
  await d.cycle();
  assert.equal(team.remote(MAIN), "tasks v2\n");
  await d.restart("engine first");
  await d.cycle();
  assert.equal(team.remote(MAIN), "tasks v2\n", team.lastAuthor(MAIN));
});

test("an unreadable record at startup never makes a maintainer publish a kept setting", async t => {
  const { team, d } = await setup(t);
  await keepSetting(team, d);
  await d.quit();
  d.open();
  const readable = holdRecordOpen(d);
  await d.start("engine first");
  readable();
  await d.cycle();
  assert.equal(team.remote(APP), NEXT, team.lastAuthor(APP));
});

test("a maintainer's install during the read of an approved blob is not overwritten when the plugin list catches up", async t => {
  const { team, d } = await setup(t);
  team.push("tasks v2 before its listing", build("tasks", "v2").files);
  await d.cycle();
  assert.equal(d.read(MAIN), "tasks v1\n");
  team.push("the v2 listing follows", listOf({ tasks: "v2", [SELF]: "v1" }));
  const oid = team.s.git(d.dir, "rev-parse", "HEAD:" + MAIN).trim(), run = d.git.run;
  let installed = false;
  d.git.run = async (args, opts) => {
    if (!installed && args[0] === "cat-file" && args[1] === "blob" && args[2] === oid) {
      installed = true;
      for (const [p, bytes] of Object.entries(release({ tasks: "v3", [SELF]: "v1" }))) d.write(p, bytes);
    }
    return run(args, opts);
  };
  await d.cycle();
  await d.cycle();
  assert.ok(installed, "the installer ran before Git answered");
  assert.deepEqual([d.read(MAIN), team.remote(MAIN)], ["tasks v3\n", "tasks v3\n"]);
});

test("an unreadable tree after a pull does not mean the team deleted a member's app.json", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  const after = team.push("change a setting", { [APP]: NEXT }), run = d.git.run;
  d.git.run = async (args, opts) => {
    if (args[0] === "ls-tree" && args[1] === "-z" && args[2] === after && args.includes(APP) && d.config.currentHead() === after) throw timeout("ls-tree");
    return run(args, opts);
  };
  await d.cycle();
  assert.ok(d.read(APP) !== null, d.status().join(", "));
  d.git.run = run;
  await d.cycle();
  assert.equal(d.read(APP), NEXT);
});

test("a single failed read of the previous tree does not leave a plugin without a fallback", async t => {
  const { team, d } = await setup(t, { login: "carol", fails: cannotStart("tasks") });
  const before = team.s.git(d.dir, "rev-parse", "HEAD").trim(), run = d.git.run;
  team.push("a build that does not load here", release({ tasks: "v2", [SELF]: "v1" }));
  let failed = false;
  d.git.run = async (args, opts) => {
    if (!failed && args[0] === "ls-tree" && args[1] === "-z" && args[2] === before && args.includes(MAIN) && d.config.currentHead() !== before) {
      failed = true;
      throw timeout("ls-tree");
    }
    return run(args, opts);
  };
  await d.cycle();
  assert.ok(failed);
  assert.deepEqual([d.plugins.plugins.tasks?.version, d.read(MAIN)], ["v1", "tasks v1\n"]);
});

async function keepSetting(team, d) {
  team.push("the team changes the tab size", { [APP]: NEXT });
  const text = d.git.text;
  d.git.text = async (args, opts) => { if (args[0] === "log") throw timeout("log"); return text(args, opts); };
  await d.cycle();
  d.git.text = text;
  assert.deepEqual([d.read(APP), d.record().paths[APP].reason], [OLD, "unverified"]);
}

test("a maintainer's live edit during release of a held setting is merged rather than discarded", async t => {
  const { team, d } = await setup(t);
  await keepSetting(team, d);
  const oid = team.s.git(d.dir, "rev-parse", "HEAD:" + APP).trim(), run = d.git.run;
  let edited = false;
  d.git.run = async (args, opts) => {
    if (!edited && args[0] === "cat-file" && args[1] === "blob" && args[2] === oid) {
      edited = true;
      d.write(APP, '{"font":18,"tabs":2}');
    }
    return run(args, opts);
  };
  await d.cycle();
  await d.cycle();
  assert.ok(edited, "the local change arrived during the read");
  assert.deepEqual(JSON.parse(d.read(APP)), { font: 18, tabs: 4 });
  assert.deepEqual(JSON.parse(team.remote(APP)), { font: 18, tabs: 4 });
});

test("the first cold start recognizes an older team setting, but publishes a new edit and an unrelated note", async t => {
  const extra = ".obsidian/core-plugins.json", note = "Notes/short.md";
  const team = createTeam({ ...base, [extra]: '["graph"]' });
  t.after(() => team.cleanup());
  const d = team.device("second", { login: "maint" });
  team.push("the team's new tab size", { [APP]: NEXT });
  d.pullOnly();
  d.write(APP, OLD);
  d.write(extra, '["graph","backlink"]');
  d.write(note, "a local note");
  await d.start("engine first");
  await d.cycle();
  assert.deepEqual([team.remote(APP), d.read(APP), team.remote(extra), team.remote(note)], [NEXT, NEXT, '["graph","backlink"]', "a local note"]);
});

test("a record read failure leaves the record and the setting in place without blocking a note", async t => {
  const { team, d } = await setup(t);
  await keepSetting(team, d);
  const saved = d.record(), note = "Notes/fresh.md";
  await d.quit();
  d.open();
  const readable = holdRecordOpen(d);
  d.write(note, "an unrelated change");
  await d.start("engine first");
  await d.cycle();
  assert.deepEqual([d.record(), d.read(APP), team.remote(APP), team.remote(note)], [saved, OLD, NEXT, "an unrelated change"]);
  readable();
  await d.cycle();
  assert.deepEqual([d.read(APP), team.remote(APP)], [NEXT, NEXT]);
});

for (const cache of ["intact", "corrupt"]) test(`a pending update keeps its fallback when Obsidian restarts with the trust cache ${cache}`, async t => {
  const { team, d } = await setup(t, { login: "carol", fails: cannotStart("tasks") });
  const before = team.s.git(d.dir, "rev-parse", "HEAD").trim(), run = d.git.run;
  team.push("a broken update", release({ tasks: "v2", [SELF]: "v1" }));
  d.git.run = async (args, opts) => {
    if (args[0] === "ls-tree" && args[2] === before && args.includes(MAIN) && d.config.currentHead() !== before) throw timeout("ls-tree");
    return run(args, opts);
  };
  await d.cycle();
  assert.equal(d.plugins.plugins.tasks?.version, "v1");
  assert.equal(d.record()?.pending?.[MAIN], before);
  await d.quit();
  if (cache === "corrupt") d.write(".git/orbit-sync/trust-cache.json", "{not json");
  d.open();
  await d.start("engine first");
  await d.cycle();
  assert.deepEqual([d.plugins.plugins.tasks?.version, d.read(MAIN)], ["v1", "tasks v1\n"]);
});

test("one locked file does not leave Orbit Sync's untried script on disk when the reload is deferred", async t => {
  const { team, d } = await setup(t, { login: "carol", fails: cannotStart(SELF) });
  team.push("an update of Orbit Sync", release({ tasks: "v1", [SELF]: "v2" }));
  await d.cycle("manual", { reloads: false });
  assert.equal(d.read(OWN), SELF + " v1\n");
  await d.quit();
  d.open();
  await d.loadPlugins();
  await d.config.ensureState();
  const put = d.config.putFile.bind(d.config);
  d.config.putFile = async (p, bytes) => { if (p === file(SELF, "styles.css")) throw busy(); return put(p, bytes); };
  assert.equal(await d.config.finishOwnUpdate(), false);
  await d.plugins.disablePlugin(SELF);
  assert.ok(await d.plugins.enablePlugin(SELF), "the script left for the next start must load: " + d.read(OWN));
});

test("a good Orbit Sync update retries after a temporary lock on its manifest at startup", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  team.push("an update of Orbit Sync", release({ tasks: "v1", [SELF]: "v2" }));
  await d.cycle("manual", { reloads: false });
  await d.quit();
  d.open();
  const put = d.config.putFile.bind(d.config);
  let locked = true;
  d.config.putFile = async (p, bytes) => {
    if (locked && p === file(SELF, "manifest.json")) { locked = false; throw busy(); }
    return put(p, bytes);
  };
  await d.start("engine first", { reloads: false });
  assert.equal(locked, false);
  d.config.putFile = put;
  for (let i = 0; i < 3; i++) await d.cycle();
  assert.deepEqual([d.plugins.plugins[SELF]?.version, Object.keys(d.record().paths)], ["v2", []]);
});

for (const added of [true, false]) {
  test("a failed update that " + (added ? "adds" : "removes") + " styles.css restores the previous plugin's entire build", async t => {
    const files = { ...unlisted };
    if (added) delete files[CSS];
    const { team, d } = await setup(t, { files, login: "carol", fails: cannotStart("tasks") });
    team.push("new build", { ...build("tasks", "v2").files, ...(added ? {} : { [CSS]: null }) });
    await d.cycle();
    assert.deepEqual([d.plugins.plugins.tasks?.version, d.read(CSS)], ["v1", files[CSS] ?? null]);
  });
}

for (const broken of ["v2", "v3"]) {
  test("a pull during a reload keeps the result with the build that actually started or failed (" + broken + " fails)", async t => {
    const fails = (id, version) => id === "tasks" && version === broken ? "throws in onload" : "";
    const { team, d } = await setup(t, { login: "carol", fails });
    team.push("v2", release({ tasks: "v2", [SELF]: "v1" }));
    await d.cycle("manual", { reloads: false });
    assert.deepEqual([d.plugins.plugins.tasks?.version, d.read(MAIN)], ["v1", "tasks v2\n"]);
    const enable = d.plugins.enablePlugin.bind(d.plugins);
    let pulled = false;
    d.plugins.enablePlugin = async id => {
      const result = await enable(id);
      if (!pulled && id === "tasks") {
        pulled = true;
        team.push("v3", release({ tasks: "v3", [SELF]: "v1" }));
        await d.engine.cycle("manual");
      }
      return result;
    };
    await d.reloads();
    await d.cycle();
    assert.ok(pulled);
    await d.restart("engine first");
    const latest = broken === "v2" ? "v3" : "v2";
    assert.deepEqual([d.plugins.plugins.tasks?.version, d.plugins.plugins.tasks?.started, d.read(MAIN)], [latest, true, "tasks " + latest + "\n"]);
  });
}

test("if an Orbit Sync switch cannot release the waiting record, it restores the entire build and retries", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  team.push("Orbit Sync v2", release({ tasks: "v1", [SELF]: "v2" }));
  await d.cycle("manual", { reloads: false });
  await d.quit();
  d.open();
  const write = d.engine.writeJson.bind(d.engine);
  let blocked = true;
  d.engine.writeJson = (rel, value, ...rest) => {
    if (blocked && rel === RECORD && !Object.keys(value.paths).length) { blocked = false; throw busy(); }
    return write(rel, value, ...rest);
  };
  await d.loadPlugins();
  await d.config.ensureState();
  assert.equal(await d.config.finishOwnUpdate(), false);
  const prior = build(SELF, "v1").files;
  assert.equal(blocked, false);
  assert.deepEqual(Object.fromEntries(Object.keys(prior).map(p => [p, d.read(p)])), prior);
  assert.equal(d.record().paths[OWN].reason, "waiting");
  await d.config.start();
  await d.cycle();
  assert.equal(d.plugins.plugins[SELF]?.version, "v2");
});

test("Orbit Sync keeps its entire running build when the previous tree read needs a retry", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  const before = team.s.git(d.dir, "rev-parse", "HEAD").trim(), run = d.git.run;
  team.push("Orbit Sync v2", release({ tasks: "v1", [SELF]: "v2" }));
  let failed = false;
  d.git.run = async (args, opts) => {
    if (!failed && args[0] === "ls-tree" && args[2] === before && args.includes(OWN) && d.config.currentHead() !== before) {
      failed = true;
      throw timeout("ls-tree");
    }
    return run(args, opts);
  };
  await d.cycle("manual", { reloads: false });
  assert.ok(failed);
  assert.deepEqual([d.read(OWN), d.record().paths[OWN].reason], [SELF + " v1\n", "waiting"]);
});

test("an unreadable record at startup does not strand Orbit Sync's waiting build when it becomes readable", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  team.push("Orbit Sync v2", release({ tasks: "v1", [SELF]: "v2" }));
  await d.cycle("manual", { reloads: false });
  await d.quit();
  d.open();
  const readable = holdRecordOpen(d);
  await d.start("engine first", { reloads: false });
  readable();
  await d.cycle();
  assert.deepEqual([d.plugins.plugins[SELF]?.version, Object.keys(d.record().paths)], ["v2", []]);
});

test("a busy record while preparing a reload does not leave the plugin off", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  team.push("tasks v2", release({ tasks: "v2", [SELF]: "v1" }));
  await d.cycle("manual", { reloads: false });
  const readable = holdRecordOpen(d);
  await d.config.runReloads();
  readable();
  await d.cycle();
  assert.equal(d.plugins.plugins.tasks?.version, "v2");
});

const DAMAGED = { empty: "", "cut short": '{"schema":1,"pa', "full of zeros": "\0".repeat(64) };
async function restartWith(d, text) {
  await d.quit();
  d.write(RECORD_FILE, text);
  d.open();
  await d.start();
}

for (const [how, damaged] of Object.entries(DAMAGED)) test(`a maintainer's settings go out again after a power cut left the record of kept files ${how}`, async t => {
  const { team, d } = await setup(t);
  await restartWith(d, damaged);
  d.write(APP, NEXT);
  await d.cycle();
  await d.cycle();
  const kept = d.logged.find(([, event]) => event === "sync.record-set-aside")?.[2].kept;
  assert.deepEqual([team.remote(APP), d.config.problems.get("config-record"), d.read(kept)], [NEXT, undefined, damaged]);
});

test("a maintainer whose record was damaged still does not publish the older setting that was kept back", async t => {
  const { team, d } = await setup(t);
  await keepSetting(team, d);
  await restartWith(d, "");
  await d.cycle();
  await d.cycle();
  assert.deepEqual([team.remote(APP), d.read(APP)], [NEXT, NEXT], team.lastAuthor(APP));
});

test("a plugin whose update does not load here runs its previous build again after the record was damaged", async t => {
  const { team, d } = await setup(t, { login: "carol", fails: cannotStart("tasks") });
  team.push("a broken update", release({ tasks: "v2", [SELF]: "v1" }));
  await d.cycle();
  assert.equal(d.record().paths[MAIN].reason, "load-failed");
  await restartWith(d, "");
  await d.cycle();
  await d.cycle();
  const { tasks } = d.plugins.plugins;
  assert.deepEqual([tasks?.version, tasks?.started, d.read(MAIN), d.record().paths[MAIN]?.reason], ["v1", true, "tasks v1\n", "load-failed"]);
});

test("a forged setting that a pull could not check yet is still taken back after the record was damaged", async t => {
  const { team, d } = await setup(t, { login: "carol" });
  const before = team.s.git(d.dir, "rev-parse", "HEAD").trim(), run = d.git.run;
  const forged = team.push("a member changes the team's setting", { [APP]: '{"font":1}' }, "mallory");
  d.git.run = async (args, opts) => {
    if (args[0] === "ls-tree" && args[2] === before && args.includes(APP) && d.config.currentHead() !== before) throw timeout("ls-tree");
    return run(args, opts);
  };
  await d.cycle();
  await d.cycle();
  await d.config.saveTrustMemo();
  assert.deepEqual([d.record().pending[APP], JSON.parse(d.read(TRUST)).checked, d.read(APP)], [before, forged, '{"font":1}']);
  await restartWith(d, "");
  await d.cycle();
  assert.equal(d.read(APP), OLD);
});

test("Orbit Sync's own waiting update still arrives, with its fallback, after the record was damaged", async t => {
  for (const loads of [true, false]) {
    const { team, d } = await setup(t, { login: "carol", fails: loads ? undefined : cannotStart(SELF) });
    team.push("Orbit Sync v2", release({ tasks: "v1", [SELF]: "v2" }));
    await d.cycle("manual", { reloads: false });
    assert.equal(d.record().paths[OWN].reason, "waiting");
    await restartWith(d, "");
    await d.cycle();
    await d.cycle();
    assert.deepEqual([d.plugins.plugins[SELF]?.version, d.read(OWN)], loads ? ["v2", SELF + " v2\n"] : ["v1", SELF + " v1\n"]);
  }
});

test("a file kept back by a later build is not published, and the other settings go on", async t => {
  const extra = ".obsidian/core-plugins.json";
  const { team, d } = await setup(t, { files: { ...base, [extra]: '["graph"]' } });
  await keepSetting(team, d);
  const { paths, ...rest } = d.record();
  d.write(extra, '["graph","backlink"]');
  await restartWith(d, JSON.stringify({ ...rest, paths: { [APP]: { ...paths[APP], reason: "a reason of a later build" } } }));
  await d.cycle();
  await d.cycle();
  assert.deepEqual([team.remote(APP), d.read(APP), team.remote(extra), d.record().paths], [NEXT, NEXT, '["graph","backlink"]', {}], team.lastAuthor(APP));
});
