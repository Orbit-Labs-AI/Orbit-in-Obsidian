import assert from "node:assert/strict";
import { test } from "node:test";
import { createDevice, identityWith, syncWith, team, TEAM_FILES, TEAM_PROTECTION } from "./vault-device.mjs";

const SYNC_FILE = "Tools/obsidian/sync.json";
const PROTECTION_FILE = "Tools/obsidian/protection.json";
const member = extra => identityWith({ actor: "bob", enforce: true, ...extra });
const create = (d, name, parent = "Work") => d.on(d.app.fileManager.createNewFile(parent && d.item(parent), name, "md", "text")).then(made => made.path, error => "refused: " + error.message);
const move = (d, from, to) => d.on(d.plugin.moveToFolder(d.items(from), d.item(to)));
const pages = (folder, count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [folder + "/p" + index + ".md", "text " + index]));

test("a signed-in user in a vault with no team can create and move top-level folders", async t => {
  const d = await createDevice({ identity: identityWith({ actor: "solo", admins: [], managed: false }), files: { "Work/a.md": "a", "Other/b.md": "b" } });
  t.after(() => d.dispose());
  assert.ok(d.plugin.allowRootTarget());
  assert.ok(!d.plugin.createRefusal("folder", d.item("/")));
  await d.on(d.plugin.moveToFolder(d.items("Work"), d.item("Other")));
  assert.equal(d.text("Other/Work/a.md"), "a");
  const { adapter } = d.app.vault;
  const read = adapter.read.bind(adapter);
  let reads = 0;
  adapter.read = async path => { if (path.endsWith("sync.json")) reads += 1; return read(path); };
  await d.clock.advance(30_000);
  assert.equal(reads, 0, "a team file that is not there is not looked for again and again");
});

test("a team cannot change files or rules with an unknown account or a missing access provider", async t => {
  const { d, policy } = await team(t, { identity: null, enabledPlugins: ["orbit-identity", "orbit-sync"] });
  for (const enabled of [true, false]) {
    if (!enabled) d.app.plugins.enabledPlugins.clear();
    assert.ok(!policy.isMaintainer());
    assert.ok(!policy.mayWriteRules());
    assert.ok(policy.mayChange("edit", d.item("Guides/g.md")));
    assert.ok(policy.mayChange("delete", d.item("Work/a.md")));
  }
  d.app.plugins.plugins["orbit-identity"] = { api: { getActor: () => "bob" } };
  d.app.plugins.enabledPlugins.add("orbit-identity");
  assert.equal(policy.mayChange("move", d.item("Work/a.md"), "Other/a.md")?.kind, "loading");
});

test("verified maintainers even under local settings outrank the working copy, and changes are read live", async t => {
  const sync = syncWith({ managed: false, maintainers: ["ann"] });
  const { d, policy, identity } = await team(t, { sync });
  await d.pull({ "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["bob"] }) });
  assert.ok(!policy.isMaintainer());
  assert.ok(policy.mayChange("move", d.item("Work"), "Other/Work"));
  identity.state.actor = "ann";
  assert.ok(policy.isMaintainer());
  sync.state.maintainers = ["eve"];
  assert.ok(!policy.isMaintainer());
  delete d.app.plugins.plugins["orbit-sync"];
  d.app.plugins.enabledPlugins.delete("orbit-sync");
  identity.state.actor = "bob";
  assert.ok(!policy.isMaintainer());
  identity.state.admins = ["bob"];
  assert.ok(policy.isMaintainer());
});

test("while Orbit Identity still counts somebody as a maintainer whom the verified list no longer names, its answers open nothing", async t => {
  const sync = syncWith({ maintainers: ["ann"] });
  const { d, identity } = await team(t, { identity: member({ actor: "maint", admins: ["maint"] }), sync });
  for (const from of ["Guides/g.md", "Work/a.md"]) {
    await move(d, from, "Other");
    assert.ok(d.text(from), from);
  }
  identity.state.admins = ["ann"];
  await move(d, "Guides/g.md", "Other");
  await move(d, "Work/a.md", "Other");
  assert.deepEqual([d.text("Guides/g.md"), d.text("Other/a.md")], ["g", "a"], "then he goes on as a member");
});

test("while Orbit Sync is loading or has no verified list yet, a changed sync.json makes nobody a maintainer", async t => {
  const { d, policy } = await team(t, {
    identity: identityWith({ actor: "bob", admins: [], enforce: true }), enabledPlugins: ["orbit-identity", "orbit-sync"],
    files: { "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["bob"], plugins: {} }) },
  });
  const sync = syncWith({ maintainers: [], managed: false });
  for (const loaded of [false, true]) {
    if (loaded) d.app.plugins.plugins["orbit-sync"] = sync.plugin;
    assert.ok(!policy.isMaintainer());
    await d.on(d.plugin.moveToFolder(d.items("Work"), d.item("Other")));
    assert.equal(d.text("Work/a.md"), "a");
  }
  sync.state.maintainers = ["maint"];
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.text("Other/a.md"), "a");
});

test("removing Identity never reuses a maintainer's last login as a Git fallback", async t => {
  const { d, policy } = await team(t, { identity: identityWith({ actor: "maint" }) });
  await d.on(policy.refreshLogin());
  assert.ok(policy.isMaintainer());
  d.app.plugins.enabledPlugins.delete("orbit-identity");
  delete d.app.plugins.plugins["orbit-identity"];
  assert.ok(!policy.isMaintainer());
  assert.ok(policy.mayChange("edit", d.item("Work/a.md")));
});

test("an unreadable or still-loading list of maintainers never turns a team vault into a solo vault", async t => {
  const { d, policy } = await team(t, { identity: null });
  const read = policy.loadConfigs();
  assert.ok(!policy.allowRootTarget());
  assert.ok(policy.mayChange("edit", d.item("Work/a.md")));
  await d.on(read);
  await d.pull({ [SYNC_FILE]: "{" });
  assert.ok(!policy.allowRootTarget());
  assert.ok(policy.mayChange("edit", d.item("Work/a.md")));
  const fresh = await createDevice({ identity: member({ admins: [] }), files: { [SYNC_FILE]: "{", "Work/a.md": "a", "Other/b.md": "b" } });
  t.after(() => fresh.dispose());
  await move(fresh, "Work/a.md", "Other");
  assert.equal(fresh.text("Work/a.md"), "a", "nobody can say yet whose vault this is");
  await fresh.pull({ [SYNC_FILE]: TEAM_FILES[SYNC_FILE] });
  await move(fresh, "Work/a.md", "Other");
  assert.equal(fresh.text("Other/a.md"), "a", "the repaired file lets the member go on");
});

test("the verified list decides when sync.json names no maintainers or cannot be parsed, and a damaged protection.json stops nobody", async t => {
  const damaged = [
    { [SYNC_FILE]: '{"schema": 1, "plugins": {}}' },
    { [SYNC_FILE]: '<<<<<<< HEAD\n{"schema": 1}\n' },
    { [PROTECTION_FILE]: '{"schema": 1, "paths": ["Guides/",]}' },
    { [PROTECTION_FILE]: '{"schema": 2, "paths": ["Guides/"]}' },
    { [PROTECTION_FILE]: '{"schema": 1, "privateFolder": "私有"}' },
  ];
  for (const files of damaged) {
    for (const actor of ["bob", "maint"]) {
      const { d, policy } = await team(t, { identity: member({ actor, protection: TEAM_PROTECTION }), sync: syncWith(), files });
      const text = Object.values(files)[0];
      assert.equal(policy.isMaintainer(), actor === "maint", text);
      assert.equal(await create(d, "today"), "Work/today.md", actor + " with " + text);
      await move(d, "Work/a.md", "Other");
      assert.equal(d.text("Other/a.md"), "a", actor + " moves with " + text);
      await move(d, "Guides/g.md", "Other");
      assert.equal(d.text("Guides/g.md"), actor === "maint" ? null : "g", "what is protected is Orbit Identity's answer: " + actor);
    }
  }
});

test("nobody is stopped while sync.json is read again after a pull", async t => {
  const { d } = await team(t, { identity: member(), sync: syncWith() });
  await d.pull({ [SYNC_FILE]: JSON.stringify({ schema: 1, maintainers: ["maint", "ann"], plugins: {} }) }, { settle: false });
  await d.clock.advance(150);
  await move(d, "Work/a.md", "Other");
  assert.equal(d.text("Other/a.md"), "a", d.notices().join("\n"));
});

test("a sync.json that another program holds open for seconds at the start is read again without a restart", async t => {
  let locked = true;
  const d = await createDevice({
    platform: "win32", identity: member({ admins: [] }), files: { ...TEAM_FILES, "Work/a.md": "a", "Other/b.md": "b" },
    onProgram({ app: { vault: { adapter } } }) {
      const read = adapter.read.bind(adapter);
      adapter.read = async path => { if (locked && path === SYNC_FILE) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); return read(path); };
    },
  });
  t.after(() => d.dispose());
  await move(d, "Work/a.md", "Other");
  assert.equal(d.text("Work/a.md"), "a", "nobody can say yet whose vault this is");
  locked = false;
  await d.clock.advance(60_000);
  await move(d, "Work/a.md", "Other");
  assert.equal(d.text("Other/a.md"), "a");
});

test("a sync.json that stays closed is tried again once a minute, reported once, and left alone after Split View is unloaded", async t => {
  const reports = [];
  let tries = 0;
  const d = await createDevice({
    identity: member({ admins: [] }), files: { ...TEAM_FILES, "Work/a.md": "a" },
    onProgram({ app: { vault: { adapter } }, plugin, clock }) {
      const setTimer = clock.setTimeout;
      const { exists } = adapter;
      adapter.exists = async path => { if (path !== SYNC_FILE) return exists(path); tries += 1; await new Promise(resolve => { setTimer(resolve, 50); }); throw Object.assign(new Error("EIO"), { code: "EIO" }); };
      plugin.suite.report = (level, event) => { if (event === "maintainers.read") reports.push(level); };
    },
  });
  t.after(() => d.dispose());
  await d.clock.advance(60_000);
  assert.ok(tries >= 4, tries + " tries in the first minute");
  const before = tries;
  await d.clock.advance(5 * 60_000);
  assert.ok(tries - before >= 3 && tries - before <= 10, tries - before + " tries in the next five minutes");
  assert.deepEqual(reports, ["warn"]);
  for (const now = tries; tries === now;) await d.clock.advance(20);
  d.plugin.unload();
  const last = tries;
  await d.clock.advance(90_000);
  assert.equal(tries, last, "unloaded in the middle of a read");
});

test("when Orbit Sync does not load, a member goes on working and only a maintainer waits for the verified list", async t => {
  for (const [actor, moved] of [["bob", true], ["maint", false]]) {
    const { d, policy } = await team(t, { identity: member({ actor }), enabledPlugins: ["orbit-identity", "orbit-sync"] });
    await move(d, "Work/a.md", "Other");
    assert.equal(d.text("Other/a.md"), moved ? "a" : null, actor);
    assert.ok(!policy.isMaintainer());
    await move(d, "Other", "Work");
    assert.equal(d.text("Other/b.md"), "b", actor + " moves no top-level folder");
    assert.match(d.lastNotice(), actor === "bob" ? /contact maint/ : /not ready/, "nobody is told to ask himself");
  }
});

test("in a team's vault with Orbit Identity turned off, the refusal says so instead of asking to try again", async t => {
  const { d } = await team(t, { identity: null, sync: syncWith(), settings: { language: "en" } });
  await move(d, "Work/a.md", "Other");
  assert.equal(d.text("Work/a.md"), "a");
  assert.match(d.notices().join("\n"), /Orbit Identity is turned off/);
  const asked = d.clock.monotonic();
  assert.match(await create(d, "today"), /Orbit Identity is turned off/);
  assert.ok(d.clock.monotonic() - asked < 1000, "a new note does not wait for a plugin that is off");
});

test("while rules only remind, one action shows one reminder, however many files it touches and however long it takes", async t => {
  const rules = { "Work/Specs/": { owners: ["ann"], editors: [] } };
  const open = async () => (await team(t, { identity: member({ enforce: false, rules }), sync: syncWith(), files: pages("Work/Specs", 30) })).d;
  const reminders = d => d.notices().filter(text => text.includes("ann")).length;
  const moved = await open();
  await move(moved, "Work/Specs", "Other");
  assert.equal(moved.text("Other/Specs/p1.md"), "text 1");
  assert.equal(reminders(moved), 1, "a folder of 30 notes");
  const marked = await open();
  await marked.on(marked.plugin.markItems([...marked.item("Work/Specs").children], "record", true));
  assert.equal(marked.properties("Work/Specs/p1.md")?.Types?.length, 1);
  assert.equal(reminders(marked), 1, "30 notes set as log");
  const made = await open();
  await create(made, "new", "Work/Specs");
  assert.equal(reminders(made), 1, "one new note");
  const slow = await open();
  const { fileManager } = slow.app;
  const rename = fileManager.renameFile.bind(fileManager);
  fileManager.renameFile = async (file, to) => { await new Promise(resolve => { slow.clock.setTimeout(resolve, 1000); }); return rename(file, to); };
  await slow.on(slow.plugin.moveToFolder([...slow.item("Work/Specs").children].slice(0, 12), slow.item("Other")));
  assert.equal(slow.text("Other/p1.md"), "text 1");
  assert.equal(reminders(slow), 1, "12 notes that take a second each");
});

test("a person who works alone with an unknown account is not told about team permissions", async t => {
  const d = await createDevice({ identity: identityWith({ actor: null, admins: [], managed: false }), sync: syncWith({ maintainers: [], managed: false }), files: { "Work/a.md": "a", "Other/b.md": "b" } });
  t.after(() => d.dispose());
  await move(d, "Work/a.md", "Other");
  assert.equal(d.text("Other/a.md"), "a");
  assert.equal(await create(d, "today"), "Work/today.md");
  assert.deepEqual(d.notices().filter(text => text.includes("permission")), []);
});

test("moving, renaming or deleting a folder checks the actual descendants and their destinations, not similar prefixes", async t => {
  const { d, policy, identity } = await team(t, {
    identity: member({ protection: { paths: ["work/release/policy/", "Other/Finance2/Payroll/c.md"], allow: [] } }),
    files: { "Work/Release/Policy/a.md": "a", "Work/Finance/Payroll/b.md": "b", "Work/Finance2/Payroll/c.md": "c" },
  });
  identity.state.rules = { "WORK/FINANCE/PAYROLL/": { owners: ["ann"], editors: [] } };
  for (const action of ["move", "rename", "delete"]) {
    const to = action === "delete" ? null : "Other/New";
    assert.equal(policy.mayChange(action, d.item("Work/Release"), to)?.kind, "protected");
    assert.equal(policy.mayChange(action, d.item("Work/Finance"), to)?.who, "ann");
    assert.ok(!policy.mayChange(action, d.item("Work/Finance2"), to));
  }
  assert.equal(policy.mayChange("move", d.item("Work/Finance2"), "Other/Finance2")?.kind, "protected");
  identity.state.rules = { "Other/Finance2/Payroll/": { owners: ["eve"], editors: [] } };
  identity.state.protection = null;
  assert.equal(policy.mayChange("move", d.item("Work/Finance2"), "Other/Finance2")?.who, "eve");
  identity.state.actor = "eve";
  assert.ok(!policy.mayChange("move", d.item("Work/Finance2"), "Other/Finance2"));
});

test("Git settings disappear under Orbit Sync, and a stale button cannot write .gitattributes for a member", async t => {
  const { d, policy } = await team(t, { sync: syncWith(), files: { ".gitattributes": "*.md text\n" } });
  assert.equal(policy.showGitSettings?.(), false);
  await d.on(d.plugin.addUnionLine());
  assert.equal(d.text(".gitattributes"), "*.md text\n");
  assert.ok(d.notices().length > 0);
});
