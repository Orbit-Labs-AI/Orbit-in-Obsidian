import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createTeam, eachOrder, build, release, listOf, file, never, notices, syncFile, SYNC, MANIFEST, LIST, APP } from "./held-device.mjs";
import { countingGit, require } from "./config-fixtures.mjs";

const { t } = require("../../orbit-core/runtime/i18n"), { committedHere } = require("../src/git");

const MAIN = file("tasks"), STYLES = file("tasks", "styles.css"), SNIPPET = ".obsidian/snippets/team.css", THEME = ".obsidian/themes/Team/theme.css";
const V1 = build("tasks", "v1").files, V2 = build("tasks", "v2").files, V3 = build("tasks", "v3").files;
const base = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks"]), ...release({ tasks: "v1" }), [APP]: "{\"a\":1}", [SNIPPET]: ".team{}\n", [THEME]: ".theme{}\n" };
const timedOut = what => Object.assign(new Error(`Git timed out: git ${what}`), { code: "TIMEOUT" });

async function withTeam(files, work) {
  const team = createTeam(files);
  try { await work(team); } finally { team.cleanup(); }
}
function unreadable(device) {
  const text = device.git.text, state = { on: true };
  device.git.text = async (args, opts) => { if (state.on && args[0] === "log") throw timedOut("log"); return text(args, opts); };
  return state;
}
const filesOf = device => fs.readdirSync(path.join(device.dir, ".obsidian/plugins/tasks")).sort();
const skipped = device => device.engine.status().skipped.map(item => item.path).sort();

for (const order of eachOrder) {
  test(`a maintainer's second device never publishes the build it kept back, also after a restart, and takes the update once the plugin list names it (${order})`, () => withTeam(base, async team => {
    const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start(order);
    team.push("the update, before its entry in the plugin list", V2);
    await second.cycle();
    assert.equal(second.read(MAIN), V1[MAIN]);
    await second.restart(order);
    await second.cycle();
    assert.equal(team.remote(MAIN), V2[MAIN], "the team keeps its update");
    assert.equal(second.read(MAIN), V1[MAIN], "the device keeps what it ran");
    assert.deepEqual(skipped(second), Object.keys(V2).sort(), "and the status names the files");
    team.push("the plugin list follows", listOf({ tasks: "v2" }));
    await second.cycle("timer");
    assert.equal(second.read(MAIN), V2[MAIN]);
    await second.cycle("timer");
    assert.deepEqual([second.plugins.plugins.tasks.version, second.record().paths, skipped(second), second.status()], ["v2", {}, [], []]);
    assert.equal([...second.config.problems.keys()].some(key => key.includes("plugins/tasks")), false);
  }));

  test(`a forged build, snippet and theme never reach a member's disk again after a restart (${order})`, () => withTeam(base, async team => {
    const carol = await team.device("carol", { enabled: ["tasks"] }).start(order);
    team.push("bob replaces them", { [MAIN]: "EVIL\n", [SNIPPET]: "/* EVIL */\n", [THEME]: "/* EVIL */\n" }, "bob");
    await carol.cycle();
    await carol.quit();
    carol.open();
    const written = [], put = carol.config.putFile.bind(carol.config), undo = carol.engine.undoEdits.bind(carol.engine);
    carol.config.putFile = async (p, bytes) => { await put(p, bytes); written.push(carol.read(p)); };
    carol.engine.undoEdits = async (paths, tree) => { const done = await undo(paths, tree); written.push(...paths.map(carol.read)); return done; };
    await carol.start(order);
    await carol.cycle();
    assert.deepEqual([MAIN, SNIPPET, THEME].map(carol.read), [V1[MAIN], base[SNIPPET], base[THEME]]);
    assert.equal(written.some(text => /EVIL/.test(text || "")), false, "not even for a moment");
  }));
}

for (const order of ["settings first", "engine first"]) {
  test(`a setting held after one unreadable history is taken over after the restart, and never published in its old version (${order})`, () => withTeam(base, async team => {
    const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start(order);
    team.push("a setting changes", { [APP]: "{\"a\":2}" });
    unreadable(second);
    await second.cycle();
    assert.equal(second.read(APP), "{\"a\":1}");
    await second.restart(order);
    await second.cycle();
    assert.deepEqual([second.read(APP), team.remote(APP)], ["{\"a\":2}", "{\"a\":2}"]);
  }));
}

test("files held because the history could not be read are taken in the first cycle that can read it, without another pull", () => withTeam(base, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  team.push("a setting and an update", { [APP]: "{\"a\":2}", ...release({ tasks: "v2" }) });
  const fault = unreadable(bob);
  await bob.cycle();
  assert.deepEqual([bob.read(APP), bob.read(MAIN), bob.plugins.plugins.tasks.version], ["{\"a\":1}", V1[MAIN], "v1"]);
  assert.ok(bob.config.problems.has(`unverified-${APP}`));
  fault.on = false;
  await bob.cycle();
  assert.deepEqual([bob.read(APP), bob.read(MAIN), bob.plugins.plugins.tasks.version], ["{\"a\":2}", V2[MAIN], "v2"]);
  assert.deepEqual([...bob.config.problems.keys()].filter(key => key.startsWith("unverified-")), [], "nothing solved stays in the panel");
}));

test("a device that lost its record judges HEAD's version before it undoes a file, and keeps the maintainers' version", () => withTeam(base, async team => {
  const carol = await team.device("carol", { enabled: ["tasks"] }).start();
  team.push("bob replaces the snippet", { [SNIPPET]: "/* EVIL */\n" }, "bob");
  await carol.cycle();
  await carol.quit();
  fs.rmSync(path.join(carol.dir, ".git/orbit-sync/held-config.json"));
  carol.open();
  await carol.start("engine first");
  assert.equal(carol.read(SNIPPET), base[SNIPPET]);
  carol.write(SNIPPET, ".mine{}\n");
  await carol.cycle();
  assert.equal(carol.read(SNIPPET), ".mine{}\n", "a member's own edit stays on this device meanwhile");
  assert.match(team.remote(SNIPPET), /EVIL/, "and a member's device publishes nothing");
}));

test("a snippet or theme that only looks like the shared types.json is checked like every other one", () => withTeam({ ...base, ".obsidian/snippets/types.json.css": ".a{}\n", ".obsidian/themes/types.json/theme.css": ".b{}\n" }, async team => {
  const carol = await team.device("carol").start();
  team.push("bob replaces them", { ".obsidian/snippets/types.json.css": "/* EVIL */\n", ".obsidian/themes/types.json/theme.css": "/* EVIL */\n" }, "bob");
  await carol.cycle();
  assert.deepEqual([carol.read(".obsidian/snippets/types.json.css"), carol.read(".obsidian/themes/types.json/theme.css")], [".a{}\n", ".b{}\n"]);
}));

test("a HEAD that Git could not list changes neither a kept file nor the record", () => withTeam(base, async team => {
  const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start();
  team.push("the update, before its entry in the plugin list", V2);
  await second.cycle();
  const run = second.git.run, record = second.record();
  second.git.run = async (args, opts) => (args[0] === "ls-tree" && args[1] === "-z" ? { code: 128, stdout: Buffer.alloc(0), stderr: "fatal: not a tree object" } : run(args, opts));
  second.config.heldFiles.headBlobMemo = null;
  await second.config.settleConfig();
  second.git.run = run;
  assert.deepEqual([second.read(MAIN), second.record()], [V1[MAIN], record]);
}));

test("a maintainer's own install over a kept build goes out", () => withTeam(base, async team => {
  const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start();
  team.push("the update, before its entry in the plugin list", V2);
  await second.cycle();
  for (const [p, text] of Object.entries(release({ tasks: "v3" }))) second.write(p, text);
  await second.cycle();
  assert.equal(second.read(MAIN), V3[MAIN]);
  assert.equal(team.remote(MAIN), V3[MAIN]);
  assert.deepEqual(second.record().paths, {});
}));

test("an install that is written while the record is being settled is not overwritten by the version that just became trusted", () => withTeam(base, async team => {
  const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start();
  team.push("the update, before its entry in the plugin list", V2);
  await second.cycle();
  team.push("the plugin list follows", listOf({ tasks: "v2" }));
  const save = second.config.held.save.bind(second.config.held);
  second.config.held.save = async () => { for (const [p, text] of Object.entries(V3)) second.write(p, text); second.config.held.save = save; return save(); };
  await second.cycle();
  assert.equal(second.read(MAIN), V3[MAIN]);
}));

test("a maintainer's edit of a kept setting joins the team's newer one instead of taking it back", () => withTeam({ ...base, [APP]: "{\n  \"a\": 1,\n  \"b\": 1,\n  \"c\": 1\n}\n" }, async team => {
  const second = await team.device("second", { login: "maint" }).start();
  team.push("b changes", { [APP]: "{\n  \"a\": 1,\n  \"b\": 2,\n  \"c\": 1\n}\n" });
  const fault = unreadable(second);
  await second.cycle();
  second.write(APP, "{\n  \"a\": 5,\n  \"b\": 1,\n  \"c\": 1\n}\n");
  fault.on = false;
  await second.cycle();
  assert.deepEqual(JSON.parse(team.remote(APP)), { a: 5, b: 2, c: 1 });
  assert.deepEqual(JSON.parse(second.read(APP)), { a: 5, b: 2, c: 1 });
}));

test("a maintainer's device puts the maintainers' version back for everyone, but waits while the author may be a maintainer", () => withTeam(base, async team => {
  const second = await team.device("second", { login: "maint" }).start();
  second.config.rosterKnown = () => false;
  team.push("somebody changes the snippet", { [SNIPPET]: "/* EVIL */\n" }, "bob");
  await second.cycle();
  await second.cycle();
  assert.equal(second.read(SNIPPET), base[SNIPPET]);
  assert.match(team.remote(SNIPPET), /EVIL/, "nothing is published before the members are known");
  second.config.rosterKnown = () => true;
  await second.cycle();
  assert.equal(team.remote(SNIPPET), base[SNIPPET]);
  assert.match(team.lastAuthor(SNIPPET), /^maint: /);
}));

test("an install that also changes sync.json leaves the next install of the same session free to go out whole", () => withTeam({ ...base, [LIST]: JSON.stringify(["tasks", "board"]), ...release({ tasks: "v1", board: "v1" }) }, async team => {
  const maint = await team.device("second", { login: "maint", enabled: ["tasks", "board"] }).start();
  const install = async files => { for (const [p, text] of Object.entries(files)) maint.write(p, text); await maint.cycle(); await maint.cycle(); };
  await install({ ...release({ tasks: "v2", board: "v2" }), [SYNC]: syncFile(["maint"], { tasks: { policy: "shared" } }) });
  assert.deepEqual([maint.record().paths, [...maint.config.problems.keys()].filter(key => /plugins/.test(key))], [{}, []]);
  await install(release({ tasks: "v3", board: "v3" }));
  assert.deepEqual([MAIN, STYLES, file("board"), file("board", "styles.css")].map(p => /v3/.test(team.remote(p))), [true, true, true, true]);
}));

test("however often a pull stops after a kept file made way for it, the refused version never stays on the disk", () => withTeam(base, async team => {
  const carol = await team.device("carol", { enabled: ["tasks"] }).start(), { engine } = carol, onBranch = engine.onBranch.bind(engine);
  team.push("bob replaces the build", { [MAIN]: "EVIL\n" }, "bob");
  await carol.cycle();
  team.push("bob does it again", { [MAIN]: "EVIL 2\n" }, "bob");
  let stopped = 0, stops = true;
  engine.onBranch = async repo => { if (stops && engine.lent.size) { stopped += 1; throw new Error("stopped in between"); } return onBranch(repo); };
  for (let pull = 1; pull <= 4; pull++) {
    await carol.cycle();
    assert.deepEqual([stopped, carol.read(MAIN)], [pull, V1[MAIN]]);
  }
  stops = false;
  await carol.cycle();
  assert.deepEqual([engine.status().state, carol.read(MAIN)], ["synced", V1[MAIN]]);
  assert.deepEqual(filesOf(carol), ["main.js", "manifest.json", "styles.css"], "no conflict copy");
}));

for (const [when, step] of Object.entries({ "before its files change": "checkout-index", "after a kept file made way for it": "update-ref" })) test(`however often a pull fails ${when}, the refused version never stays on the disk`, () => withTeam(base, async team => {
  const carol = await team.device("carol", { enabled: ["tasks"] }).start();
  team.push("bob replaces the build", { [MAIN]: "EVIL\n" }, "bob");
  await carol.cycle();
  team.push("bob does it again", { [MAIN]: "EVIL 2\n" }, "bob");
  const run = carol.git.run, onDisk = [];
  let broken = true;
  carol.git.run = async (args, opts) => {
    if (!broken || args[0] !== step) return run(args, opts);
    onDisk.push(carol.read(MAIN));
    const stderr = "error: disk I/O failed";
    throw Object.assign(new Error(stderr), { stderr, code: 128, args });
  };
  for (let pull = 1; pull <= 4; pull++) {
    await carol.cycle();
    assert.equal(onDisk.length, pull);
    assert.equal(onDisk.at(-1), step === "update-ref" ? "EVIL 2\n" : V1[MAIN]);
    assert.equal(carol.read(MAIN), V1[MAIN]);
  }
  broken = false;
  await carol.cycle();
  assert.deepEqual([carol.engine.status().state, carol.read(MAIN)], ["synced", V1[MAIN]]);
  assert.deepEqual(filesOf(carol), ["main.js", "manifest.json", "styles.css"], "no conflict copy");
}));

for (const [how, failure] of [["fails", { code: 128, stderr: "error: disk I/O failed" }], ["runs into its time limit", { code: "TIMEOUT", stderr: "" }]]) {
  test(`a pull whose last step ${how} is finished with the kept version in place`, () => withTeam(base, async team => {
    const carol = await team.device("carol", { enabled: ["tasks"] }).start(), run = carol.git.run;
    team.push("bob replaces the build", { [MAIN]: "EVIL\n" }, "bob");
    await carol.cycle();
    team.push("bob does it again", { [MAIN]: "EVIL 2\n" }, "bob");
    let failed = 0;
    carol.git.run = async (args, opts) => { if (args[0] === "update-ref" && !failed++) throw Object.assign(new Error("git update-ref failed"), { ...failure, args }); return run(args, opts); };
    await carol.cycle();
    assert.equal(failed, 1);
    assert.equal(carol.read(MAIN), V1[MAIN]);
    await carol.cycle();
    assert.deepEqual([carol.engine.status().state, carol.read(MAIN), team.s.git(carol.dir, "show", `HEAD:${MAIN}`)], ["synced", V1[MAIN], "EVIL 2\n"]);
    assert.deepEqual(filesOf(carol), ["main.js", "manifest.json", "styles.css"], "no conflict copy");
  }));
}

for (const inThisWindow of [true, false]) {
  test(`what a build without this record kept back on a maintainer's device is held on, after ${inThisWindow ? "a reload in the same window" : "a new start"}`, () => withTeam(base, async team => {
    const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start("settings first");
    team.push("the update, before its entry in the plugin list", V2);
    await second.cycle();
    await second.quit();
    fs.rmSync(path.join(second.dir, ".git/orbit-sync/held-config.json"));
    if (inThisWindow) for (const p of Object.keys(V2)) (globalThis[Symbol.for("orbit-sync.rolled-back")] ||= new Set()).add(p);
    second.open();
    await second.start("engine first");
    assert.equal(team.remote(MAIN), V2[MAIN]);
    assert.equal(second.read(MAIN), V1[MAIN]);
    await second.cycle();
    assert.deepEqual([team.remote(MAIN), second.record().paths[MAIN].reason], [V2[MAIN], "manifest"]);
  }));
}

test("handing the device to Obsidian Git leaves no kept version of a maintainers' file for it to commit", () => withTeam(base, async team => {
  const second = await team.device("second", { login: "maint", enabled: ["tasks"] }).start();
  team.push("the update, before its entry in the plugin list", V2);
  await second.cycle();
  assert.ok(second.status().length > 0);
  await second.plugin.releaseObsidianGit();
  assert.deepEqual(second.status(), []);
  await second.cycle();
  assert.equal(second.read(MAIN), V1[MAIN], "Orbit Sync keeps its own version again when it is back");
}));

test("a trusted version is never written through a link, neither of the file nor of its folder", () => withTeam(base, async team => {
  const carol = await team.device("carol").start(), outside = path.join(team.s.root, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "team.css"), "private\n");
  const snippets = path.join(carol.dir, ".obsidian/snippets"), target = path.join(snippets, "team.css");
  fs.rmSync(target);
  fs.symlinkSync(path.join(outside, "team.css"), target);
  await carol.config.putFile(SNIPPET, Buffer.from("new\n"));
  assert.deepEqual([fs.lstatSync(target).isSymbolicLink(), carol.read(SNIPPET)], [false, "new\n"]);
  fs.rmSync(snippets, { recursive: true });
  fs.symlinkSync(outside, snippets);
  assert.equal(await carol.config.putBlob(SNIPPET, team.s.git(carol.dir, "rev-parse", `HEAD:${SNIPPET}`).trim()), false);
  assert.ok(carol.config.problems.has(`restore-${SNIPPET}`));
  assert.equal(fs.readFileSync(path.join(outside, "team.css"), "utf8"), "private\n");
}));

test("a check of the settings that a pull overtakes judges the new files by the new history, and remembers nothing wrong", () => withTeam(base, async team => {
  const { trust } = await import("./config-fixtures.mjs");
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  bob.config.resetTrustMemo("");
  trust.clearTrustCaches();
  team.push("an update", release({ tasks: "v2" }));
  const authorship = trust.authorship;
  let goOn = null, waiting = null;
  const reached = new Promise(resolve => { waiting = resolve; });
  trust.authorship = async (git, p, ...rest) => { if (p === MAIN && !goOn) { const pulled = new Promise(resolve => { goOn = resolve; }); waiting(); await pulled; } return authorship(git, p, ...rest); };
  try {
    const check = bob.config.serial(() => bob.config.applyAll({ startup: false }));
    await reached;
    await bob.engine.cycle("manual");
    goOn();
    await check;
  } finally { trust.authorship = authorship; }
  await bob.settle();
  assert.deepEqual([bob.read(MAIN), bob.record().paths], [V2[MAIN], {}]);
  assert.equal((await bob.config.verifyPluginBuild("tasks")).ok, true);
}));

test("a check of the settings that meets a half-written pull waits for the cycle and looks again before it writes", () => withTeam(base, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start(), { s } = team;
  team.push("an update", release({ tasks: "v2" }));
  s.git(bob.dir, "fetch", "-q", "origin", "collab");
  let landed = null;
  const cycle = bob.engine.exclusive(() => new Promise(resolve => { landed = resolve; }));
  for (const [p, text] of Object.entries(release({ tasks: "v2" }))) bob.write(p, text);
  const repair = bob.config.restoreTrusted(MAIN);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(bob.read(MAIN), V2[MAIN], "nothing is written while the cycle runs");
  s.git(bob.dir, "reset", "-q", "--hard", "origin/collab");
  landed();
  await cycle;
  assert.equal(await repair, true);
  assert.equal(bob.read(MAIN), V2[MAIN]);
}));

test("a kept build is told once per plugin, without naming the maintainer as a stranger", () => withTeam(base, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  notices.length = 0;
  team.push("the update, before its entry in the plugin list", V2);
  await bob.cycle();
  const told = notices.filter(text => /tasks/.test(text));
  assert.equal(told.length, 1, told.join("\n"));
  assert.doesNotMatch(told[0], /@maint/);
  await bob.restart();
  assert.deepEqual(notices.filter(text => /tasks/.test(text)), [], "a restart does not say it again");
  assert.ok(bob.config.problems.has(`untrusted-${MAIN}`), "the panel still does");
}));

test("a local-only team file stops being a problem when it no longer needs holding", () => withTeam(base, async team => {
  const bob = await team.device("bob").start(), p = "Tools/obsidian/plugins/local.json";
  bob.write(p, "{}");
  await bob.cycle();
  assert.ok(bob.config.problems.has(`held-${p}`));
  await bob.adapter.remove(p);
  await bob.cycle();
  assert.equal(bob.config.problems.has(`held-${p}`), false);
}));

const noStyles = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks"]), [MAIN]: V1[MAIN], [file("tasks", "manifest.json")]: V1[file("tasks", "manifest.json")] };

test("a refused new stylesheet stays outside the plugin across restarts until a maintainer supplies it", () => withTeam(noStyles, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  team.push("a member adds a stylesheet", { [STYLES]: ".refused{}\n" }, "carol");
  await bob.cycle();
  assert.equal(bob.read(STYLES), null);
  const kept = ".git/orbit-sync/kept";
  const folders = fs.readdirSync(path.join(bob.dir, kept));
  assert.equal(folders.length, 1);
  assert.equal(bob.read(`${kept}/${folders[0]}/${STYLES}`), ".refused{}\n");
  assert.match(bob.config.problems.get(`untrusted-${STYLES}`), /orbit-sync\/kept/);
  await bob.restart();
  await bob.cycle();
  assert.equal(bob.read(STYLES), null);
  assert.equal(team.remote(STYLES), ".refused{}\n");
  team.push("the maintainer approves a stylesheet", { [STYLES]: ".approved{}\n" });
  await bob.cycle();
  assert.equal(bob.read(STYLES), ".approved{}\n");
  assert.equal(bob.config.problems.has(`untrusted-${STYLES}`), false);
}));

test("a refused file that its author takes back is no problem any more", () => withTeam(noStyles, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  team.push("a member adds two files", { [STYLES]: ".refused{}\n", [SNIPPET]: ".refused{}\n" }, "carol");
  await bob.cycle();
  assert.deepEqual(Object.keys(bob.record().paths).sort(), [STYLES, SNIPPET].sort());
  team.push("and takes them back", { [STYLES]: null, [SNIPPET]: null }, "carol");
  await bob.cycle();
  assert.deepEqual([bob.record().paths, [...bob.config.problems.keys()].filter(key => key.startsWith("untrusted-"))], [{}, []]);
}));

test("a refused plugin file that could not be moved stays blocked and the next cycle retries", () => withTeam(noStyles, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  team.push("a member adds a stylesheet", { [STYLES]: ".new{}\n" }, "carol");
  const kept = ".git/orbit-sync/kept";
  bob.write(kept, "not a directory");
  await bob.cycle();
  assert.equal(bob.read(STYLES), ".new{}\n");
  assert.equal((await bob.config.verifyPluginBuild("tasks")).ok, false);
  assert.ok(bob.config.problems.has(`restore-${STYLES}`));
  fs.unlinkSync(path.join(bob.dir, kept));
  await bob.cycle();
  assert.equal(bob.read(STYLES), null);
  assert.equal(bob.config.problems.has(`restore-${STYLES}`), false);
}));

test("a refused plugin file is kept once however many pulls follow, and no device removes it for the team", () => withTeam(noStyles, async team => {
  const devices = [team.device("bob", { enabled: ["tasks"] }), team.device("second", { login: "maint", enabled: ["tasks"] })];
  for (const device of devices) await device.start();
  team.push("a member adds a stylesheet", { [STYLES]: ".refused{}\n" }, "carol");
  for (const device of devices) await device.cycle();
  for (const n of [1, 2]) {
    team.push(`a setting and a note, ${n}`, { [APP]: JSON.stringify({ n }), [`Notes/${n}.md`]: "text\n" });
    for (const device of devices) await device.cycle();
  }
  for (const device of devices) {
    await device.restart();
    device.write(`Notes/${device.login}.md`, "own\n");
    await device.cycle();
    assert.deepEqual([device.read(STYLES), fs.readdirSync(path.join(device.dir, ".git/orbit-sync/kept")).length], [null, 1], device.login);
  }
  assert.equal(team.remote(STYLES), ".refused{}\n");
}));

test("a quit between the record of a refused plugin file and its move is made good at the next start", () => withTeam(noStyles, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start(), { rename } = fs.promises, reached = Promise.withResolvers();
  team.push("a member adds a stylesheet", { [STYLES]: ".refused{}\n" }, "carol");
  fs.promises.rename = (from, to) => {
    if (!String(to).includes(path.join("orbit-sync", "kept"))) return rename(from, to);
    reached.resolve();
    return new Promise(() => {});
  };
  try { void bob.cycle(); await reached.promise; } finally { fs.promises.rename = rename; }
  assert.deepEqual([bob.read(STYLES), bob.record().paths[STYLES].disk], [".refused{}\n", ""]);
  await bob.restart(undefined, { clean: false });
  assert.equal(bob.read(STYLES), null);
}));

const GALLERY = file("gallery"), KEPT = ".git/orbit-sync/kept", STATE = ".obsidian/plugins/orbit-sync/config-state.json";
const IN_PLACE = "{path} was changed by @{login} and has no version from the maintainers; this device keeps it as it is and neither applies nor shares it.";
const AS_BEFORE = "{path} was changed by @{login}, who does not maintain the team settings; this device keeps the version it had.";
const keptAside = device => { try { return fs.readdirSync(path.join(device.dir, KEPT), { recursive: true }).filter(name => /\.(?:js|json|css)$/.test(name)); } catch { return []; } };

test("a plugin that only a member ever built stays where it runs, and a member's next build does not replace it until a maintainer's does", () => withTeam({ ...noStyles, [LIST]: JSON.stringify(["tasks", "gallery"]) }, async team => {
  team.push("a member adds a plugin", build("gallery", "v1").files, "carol");
  const bob = team.device("bob", { enabled: ["tasks", "gallery"] });
  bob.write(STATE, JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: ["maint"], appearance: null }));
  await bob.start();
  for (let start = 0; start < 2; start++) {
    await bob.cycle();
    assert.deepEqual([bob.read(GALLERY), bob.plugins.plugins.gallery?.version, keptAside(bob)], ["gallery v1\n", "v1", []], "the first check of a device that ran it already");
    assert.equal(bob.config.problems.get(`untrusted-${GALLERY}`), t(IN_PLACE, { path: GALLERY, login: "carol" }));
    await bob.restart();
  }
  team.push("the member's next build", build("gallery", "v2").files, "carol");
  await bob.cycle();
  await bob.restart();
  await bob.cycle();
  assert.deepEqual([bob.read(GALLERY), bob.read(file("gallery", "styles.css")), bob.plugins.plugins.gallery?.version], ["gallery v1\n", build("gallery", "v1").files[file("gallery", "styles.css")], "v1"]);
  assert.equal(bob.config.problems.get(`untrusted-${GALLERY}`), t(AS_BEFORE, { path: GALLERY, login: "carol" }));
  assert.equal(team.remote(GALLERY), "gallery v2\n", "nothing is undone for the team");
  team.push("a maintainer builds it", build("gallery", "v3").files);
  await bob.cycle();
  assert.deepEqual([bob.read(GALLERY), bob.plugins.plugins.gallery?.version, bob.config.problems.has(`untrusted-${GALLERY}`)], ["gallery v3\n", "v3", false]);
}));

const byHand = { ...base, [LIST]: JSON.stringify(["tasks", "gallery"]) }, galleryIn = device => fs.readdirSync(path.join(device.dir, ".obsidian/plugins/gallery")).sort();
const written = (device, version) => { for (const [p, text] of Object.entries(build("gallery", version).files)) device.write(p, text); };

test("a plugin that a member builds on her own device stays where it runs when she commits it, and so does her next build", () => withTeam(byHand, async team => {
  const carol = team.device("carol", { enabled: ["tasks", "gallery"] });
  written(carol, "v1");
  await carol.start();
  for (const version of ["v1", "v2"]) {
    written(carol, version);
    team.s.git(carol.dir, "add", "-f", ".obsidian/plugins/gallery");
    team.s.git(carol.dir, "commit", "-qm", `the member's plugin, ${version}`);
    await carol.cycle();
    await carol.restart();
    await carol.cycle();
    assert.deepEqual([carol.read(GALLERY), carol.plugins.plugins.gallery?.version, keptAside(carol)], [`gallery ${version}\n`, version, []]);
    assert.equal(carol.config.problems.get(`untrusted-${GALLERY}`), t(IN_PLACE, { path: GALLERY, login: "carol" }));
  }
}));

test("a plugin that a member committed on her own device stays where it runs when a pull --rebase makes her commit again on top of newer ones", () => withTeam(byHand, async team => {
  const carol = team.device("carol", { enabled: ["tasks", "gallery"] });
  written(carol, "v1");
  await carol.start();
  team.push("somebody else is faster", { "note.md": "note\n" }, "bob");
  team.s.git(carol.dir, "add", "-f", ".obsidian/plugins/gallery");
  team.s.git(carol.dir, "commit", "-qm", "the member's plugin");
  team.s.git(carol.dir, "pull", "-q", "--rebase", "origin", "collab");
  await carol.cycle();
  await carol.restart();
  assert.deepEqual([carol.read(GALLERY), carol.plugins.plugins.gallery?.version, keptAside(carol)], ["gallery v1\n", "v1", []]);
}));

test("a build counts as committed on this device when a Git command made its commit here, not when one took a teammate's", () => withTeam(byHand, async ({ s }) => {
  s.git(s.maint, "checkout", "-q", "-b", "news");
  const theirs = s.commit(s.maint, "a teammate's build", build("gallery", "v1").files, "bob");
  s.git(s.maint, "checkout", "-q", "collab");
  s.commit(s.maint, "somebody else is faster", { "note.md": "note\n" });
  s.git(s.maint, "push", "-q", "origin", "collab", "news");
  const note = git => git("commit", "-q", "--allow-empty", "-m", "a note"), rebase = (git, branch) => git("pull", "-q", "--rebase", "origin", branch), ways = {
    "a commit": [true, (git, own) => own()],
    "a commit that a pull --rebase made again": [true, (git, own) => { own(); rebase(git, "collab"); }],
    "a commit that a cherry-pick made": [true, git => { note(git); git("cherry-pick", theirs); }],
    "a commit that a cherry-pick took as it is": [false, git => git("cherry-pick", "--ff", theirs)],
    "a commit that a pull brought": [false, git => git("pull", "-q", "--ff-only", "origin", "news")],
    "a commit that a pull --rebase put below a note": [false, git => { note(git); rebase(git, "news"); }],
    "a teammate's commit that a pull --rebase made again": [false, git => { git("merge", "-q", "--no-ff", "--no-edit", "origin/news"); rebase(git, "collab"); }],
  };
  for (const [what, [expected, act]] of Object.entries(ways)) {
    const dir = s.clone(what.replaceAll(" ", "-")), git = (...args) => s.git(dir, ...args);
    git("reset", "-q", "--hard", "HEAD~1");
    act(git, () => {
      for (const [p, text] of Object.entries(build("gallery", "v1").files)) s.write(dir, p, text);
      git("add", ".obsidian/plugins/gallery");
      git("commit", "-qm", "the member's plugin");
    });
    assert.equal(await committedHere(countingGit(dir, s.env).git, "HEAD", GALLERY), expected, what);
  }
}));

for (const [what, own] of [["the same build", "v1"], ["another build", "v0"]]) {
  test(`a plugin that was installed by hand stays as it is when a member commits ${what} of it, until a maintainer's arrives`, () => withTeam(byHand, async team => {
    const bob = team.device("bob", { enabled: ["tasks", "gallery"] });
    written(bob, own);
    await bob.start();
    const before = galleryIn(bob);
    team.push("a member shares her plugin", build("gallery", "v1").files, "carol");
    for (let start = 0; start < 2; start++) {
      await bob.cycle();
      assert.deepEqual([bob.read(GALLERY), bob.plugins.plugins.gallery?.version, keptAside(bob), galleryIn(bob)], [`gallery ${own}\n`, own, [], before]);
      assert.equal(bob.config.problems.get(`untrusted-${GALLERY}`), t(own === "v1" ? IN_PLACE : AS_BEFORE, { path: GALLERY, login: "carol" }));
      await bob.restart();
    }
    team.push("the member's next build", build("gallery", "v2").files, "carol");
    await bob.cycle();
    assert.deepEqual([bob.read(GALLERY), galleryIn(bob)], [`gallery ${own}\n`, before]);
    team.push("a maintainer builds it", build("gallery", "v3").files);
    await bob.cycle();
    assert.deepEqual([bob.read(GALLERY), bob.plugins.plugins.gallery?.version, bob.config.problems.has(`untrusted-${GALLERY}`)], ["gallery v3\n", "v3", false]);
  }));
}

for (const own of ["v1", "v0"]) test(`a plugin that was installed by hand (${own}) stays as it is when a member's build v1 of it arrives while Obsidian is closed`, () => withTeam(byHand, async team => {
  const bob = team.device("bob", { enabled: ["tasks", "gallery"] });
  written(bob, own);
  await bob.start();
  const before = galleryIn(bob);
  await bob.quit();
  team.push("a member shares her plugin", build("gallery", "v1").files, "carol");
  await bob.open().start();
  await bob.restart();
  assert.deepEqual([bob.read(GALLERY), bob.plugins.plugins.gallery?.version, keptAside(bob), galleryIn(bob)], [`gallery ${own}\n`, own, [], before]);
}));

const QUITS = {
  "after his own files made way": (device, quit) => { const { engine } = device, aside = engine.setAside.bind(engine); engine.setAside = async paths => { await aside(paths); return quit(); }; },
  "after the files of the pull are here": (device, quit) => { const run = device.git.run; device.git.run = (args, ...rest) => (args[0] === "update-ref" ? quit() : run(args, ...rest)); },
  "before it checks who wrote them": (device, quit) => { device.config.verifyPulledObsidian = quit; },
  "before it puts the plugin back": (device, quit) => { device.config.putFile = quit; },
};
for (const [own, moment] of [["v1", Object.keys(QUITS)[1]], ...Object.keys(QUITS).map(name => ["v0", name])]) {
  test(`a plugin that was installed by hand (${own}) stays as it is when Obsidian quits in the pull that brings a member's build v1 of it, ${moment}`, () => withTeam(byHand, async team => {
    const bob = team.device("bob", { enabled: ["tasks", "gallery"] });
    written(bob, own);
    await bob.start();
    const before = galleryIn(bob);
    team.push("a member shares her plugin", build("gallery", "v1").files, "carol");
    await new Promise(resolve => { QUITS[moment](bob, () => { resolve(); return never(); }); void bob.engine.cycle("manual"); });
    await bob.restart(undefined, { clean: false });
    await bob.cycle();
    assert.deepEqual([bob.read(GALLERY), bob.plugins.plugins.gallery?.version, keptAside(bob)], [`gallery ${own}\n`, own, []]);
    assert.deepEqual(galleryIn(bob).filter(name => !/conflict/.test(name)), before);
  }));
}

test("a plugin file that comes with a member's build and was not here before is kept out, also beside files that were", () => withTeam(byHand, async team => {
  const bob = team.device("bob", { enabled: ["tasks", "gallery"] }), { [file("gallery", "styles.css")]: styles, ...own } = build("gallery", "v1").files;
  for (const [p, text] of Object.entries(own)) bob.write(p, text);
  await bob.start();
  team.push("a member shares her plugin", { ...own, [file("gallery", "styles.css")]: styles }, "carol");
  await bob.cycle();
  assert.deepEqual([bob.read(GALLERY), bob.read(file("gallery", "styles.css")), keptAside(bob).length], ["gallery v1\n", null, 1]);
}));

test("a new plugin file that arrived while its author could not be checked leaves the plugin folder once it is refused", () => withTeam(noStyles, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start(), git = unreadable(bob);
  team.push("a member adds a stylesheet", { [STYLES]: ".refused{}\n" }, "carol");
  await bob.cycle();
  assert.deepEqual([bob.read(STYLES), bob.record().paths[STYLES].reason], [".refused{}\n", "unverified"]);
  git.on = false;
  await bob.restart();
  await bob.cycle();
  assert.deepEqual([bob.read(STYLES), bob.record().paths[STYLES].reason, keptAside(bob).length], [null, "untrusted", 1]);
}));

const roster = [{ id: "maint", label: "Maint Er" }, { id: "carol", label: "Carol" }];
function fromOrdinaryAddress({ s }, message, files, name = "Maint Er") {
  s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
  for (const [p, text] of Object.entries(files)) s.write(s.maint, p, text);
  s.git(s.maint, "add", "-A");
  s.git(s.maint, "-c", `user.name=${name}`, "-c", "user.email=somebody@example.com", "commit", "-q", "-m", message);
  s.git(s.maint, "push", "-q", "origin", "collab");
}
const both = version => release({ tasks: version, "orbit-identity": version, "orbit-sync": version });
const ordinary = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks", "orbit-identity", "orbit-sync"]), ...both("v1") };
const builds = device => ["tasks", "orbit-identity", "orbit-sync"].map(id => device.read(file(id))?.trim().split(" ").at(-1) || "gone");

test("a release by an ordinary Git address that arrives before Identity knows the members waits beside the running builds and is taken once it does", () => withTeam({}, async team => {
  fromOrdinaryAddress(team, "the team", ordinary);
  const bob = team.device("bob", { enabled: ["tasks"], members: [] });
  bob.write(STATE, JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: ["maint"], appearance: null }));
  await bob.start("engine first");
  assert.deepEqual([builds(bob), keptAside(bob)], [["v1", "v1", "v1"], []]);
  assert.equal(bob.config.problems.has("maintainer-history"), false, "names that are still missing are no doubt about the history");
  fromOrdinaryAddress(team, "a release", both("v2"));
  await bob.cycle();
  assert.deepEqual([builds(bob), keptAside(bob)], [["v1", "v1", "v1"], []], "never run before somebody can say who built it");
  bob.members.push(...roster);
  await bob.cycle();
  assert.deepEqual([builds(bob), bob.record().paths], [["v2", "v2", "v2"], {}]);
}));

test("a device whose Identity does not run takes the release that repairs it, and still no build of a stranger", () => withTeam({}, async team => {
  fromOrdinaryAddress(team, "the team", ordinary);
  const bob = await team.device("bob", { enabled: ["tasks"], members: [...roster] }).start();
  await bob.cycle();
  await bob.quit();
  bob.members = [];
  bob.open();
  await bob.start();
  fromOrdinaryAddress(team, "a stranger's build", { [MAIN]: "EVIL\n" }, "Mallory");
  await bob.cycle();
  assert.equal(bob.read(MAIN), V1[MAIN]);
  fromOrdinaryAddress(team, "the release that repairs Identity", both("v2"));
  await bob.cycle();
  await bob.restart();
  await bob.cycle();
  assert.deepEqual([builds(bob), keptAside(bob)], [["v2", "v2", "v2"], []]);
}));

for (const [when, step] of [["between its unload and its load", "loadManifests"], ["while its files are being checked", "attempt"]]) {
  test(`a plugin whose reload has begun runs again when Orbit Sync and its engine stop ${when}`, () => withTeam(noStyles, async team => {
    const bob = await team.device("bob", { enabled: ["tasks"] }).start(), reached = Promise.withResolvers(), go = Promise.withResolvers();
    const target = step === "attempt" ? bob.config.heldFiles : bob.plugins, run = target[step].bind(target);
    bob.plugin.unloading = new AbortController();
    target[step] = async (...args) => { reached.resolve(); await go.promise; return run(...args); };
    bob.config.reloads.set("tasks", { settings: false });
    const work = bob.config.runReloads();
    await reached.promise;
    bob.plugin.unloading.abort();
    bob.close();
    go.resolve();
    await work;
    assert.equal(bob.plugins.plugins.tasks?.started, true);
  }));
}
