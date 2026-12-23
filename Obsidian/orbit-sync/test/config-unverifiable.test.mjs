import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import nodePath from "node:path";
import { scratch, createGit, trust, require, installWindow, configSyncFor, pluginManager, syncFile, sha256 } from "./config-fixtures.mjs";

const { t } = require("../../orbit-core/runtime/i18n");
const SYNC = "Tools/obsidian/sync.json";
const MAIN = ".obsidian/plugins/demo/main.js";
const LIST = ".obsidian/community-plugins.json";
const ADDED = [".obsidian/plugins/evilplug/main.js", ".obsidian/plugins/evilplug/manifest.json"];
const GIT_OUTPUT_LIMIT_BYTES = 4 * 1048576;
const MEMBER_VERSION_BYTES = 2 * 1048576;
const GOOD = "console.log('good');\n", EVIL = "console.log('evil');\n", WORSE = "console.log('worse');\n";
const chainOptions = { syncPaths: [SYNC, "tools/obsidian/sync.json"], configDir: ".obsidian", signersPaths: ["Tools/obsidian/allowed_signers"], manifestPaths: ["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"] };
const PUT_BACK = "Orbit Sync could not check who wrote {path}; this device keeps the version it ran before the pull until it can.";

const padded = (maintainers, mark, bytes) => `${JSON.stringify({ schema: 1, maintainers, mark, pad: "x".repeat(bytes) })}\n`;

function gitWith(dir, env, outputLimit = () => null) {
  const reads = [];
  const git = createGit({
    execFile: (binary, args, options, done) => execFile(binary, args, { ...options, maxBuffer: outputLimit(args) ?? options.maxBuffer }, (error, stdout, stderr) => {
      reads.push({ args, bytes: stdout?.length || 0 });
      done(error, stdout, stderr);
    }),
    cwd: dir,
    binary: "git",
    env,
  });
  return { git, reads };
}

const historyUnreadable = args => (args.includes("log") ? 1 : null);
const blobBytesRead = reads => reads.filter(item => item.args.includes("--batch")).map(item => item.bytes);
const head = (s, dir) => s.git(dir, "rev-parse", "HEAD").trim();
const pulled = (s, dir, before) => s.git(dir, "diff", "--name-only", "--no-renames", before, "HEAD").split("\n").filter(Boolean);
const heldSet = () => (globalThis[Symbol.for("orbit-sync.rolled-back")] ||= new Set());

function team(s) {
  s.commit(s.maint, "team", {
    [SYNC]: syncFile(["maint"]),
    [LIST]: "[\"demo\"]",
    [MAIN]: GOOD,
    "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(GOOD) } } } }),
  });
  s.git(s.maint, "push", "-q", "origin", "collab");
}

function pullFromBob(s, dir, files) {
  s.commit(s.maint, "bob changes the team's Obsidian files", files, "bob");
  s.git(s.maint, "push", "-q", "origin", "collab");
  const before = head(s, dir);
  s.git(dir, "pull", "-q", "--ff-only", "origin", "collab");
  return { before, changed: pulled(s, dir, before) };
}

const bobsPlugin = { [MAIN]: EVIL, [LIST]: "[\"demo\",\"evilplug\"]", [ADDED[0]]: EVIL, [ADDED[1]]: "{\"id\":\"evilplug\",\"name\":\"x\",\"version\":\"1.0.0\"}" };

test("a member's oversized versions of sync.json leave the maintainers readable, and the build that member replaced is put back", async () => {
  const s = scratch();
  const restore = installWindow();
  heldSet().clear();
  trust.clearTrustCaches();
  try {
    team(s);
    const carol = s.clone("carol");
    const before = head(s, carol);
    for (const mark of ["a", "b", "c"]) s.commit(s.maint, `bob pads sync.json ${mark}`, { [SYNC]: padded(["bob"], mark, MEMBER_VERSION_BYTES) }, "bob");
    s.commit(s.maint, "bob puts sync.json back", { [SYNC]: syncFile(["maint"]) }, "bob");
    s.commit(s.maint, "bob replaces a build", { [MAIN]: EVIL }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(carol, "pull", "-q", "--ff-only", "origin", "collab");
    const { git } = gitWith(carol, s.env, () => GIT_OUTPUT_LIMIT_BYTES);
    const { config, adapter } = configSyncFor(carol, { git, login: "carol", plugins: pluginManager(["demo", "orbit-sync"]) });
    const rolled = await config.verifyPulledObsidian(pulled(s, carol, before), before);
    assert.equal(s.read(carol, MAIN), GOOD);
    assert.deepEqual(rolled, [MAIN]);
    assert.ok(config.problems.has(`untrusted-${MAIN}`), [...config.problems.values()].join("; "));
    assert.equal(config.syncError, null);
    assert.deepEqual(adapter.removed, []);
  } finally { restore(); s.cleanup(); }
});

test("the maintainers' history reads a version of sync.json only when a list it has read names its author or the author of the version that replaced it", async () => {
  const s = scratch();
  trust.clearTrustCaches();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    for (let index = 0; index < 5; index++) s.commit(s.maint, `bob ${index}`, { [SYNC]: padded(["bob"], String(index), 100000) }, "bob");
    s.commit(s.maint, "carol joins", { [SYNC]: syncFile(["maint", "carol"]) });
    s.commit(s.maint, "carol adds dave", { [SYNC]: syncFile(["maint", "carol", "dave"]) }, "carol");
    const { git, reads } = gitWith(s.maint, s.env);
    const chain = await trust.maintainerAuthority(git, { ...chainOptions, context: { signatures: new Map() } });
    assert.deepEqual(chain.maintainers, ["maint", "carol", "dave"]);
    const read = blobBytesRead(reads).reduce((sum, bytes) => sum + bytes, 0);
    assert.ok(read < 200000, `${read} bytes of sync.json versions read: no more than bob's last version, which maint replaced`);
  } finally { s.cleanup(); }
});

test("a version of sync.json larger than SYNC_LIST_MAX_BYTES is never read, and the list before it stays in force", async () => {
  const s = scratch();
  trust.clearTrustCaches();
  try {
    assert.equal(trust.SYNC_LIST_MAX_BYTES, 1048576);
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "an oversized list", { [SYNC]: padded(["maint", "erin"], "x", trust.SYNC_LIST_MAX_BYTES) });
    const { git, reads } = gitWith(s.maint, s.env);
    const chain = await trust.maintainerAuthority(git, { ...chainOptions, context: { signatures: new Map() } });
    assert.equal(chain.error, null);
    assert.deepEqual(chain.maintainers, ["maint"]);
    assert.ok(blobBytesRead(reads).every(bytes => bytes < trust.SYNC_LIST_MAX_BYTES));
  } finally { s.cleanup(); }
});

test("when the versions of sync.json the maintainers' history must read exceed SYNC_LISTS_MAX_BYTES, the history is unreadable and none of them is read", async () => {
  const s = scratch();
  trust.clearTrustCaches();
  try {
    assert.equal(trust.SYNC_LISTS_MAX_BYTES, 64 * 1048576);
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    const count = Math.floor(trust.SYNC_LISTS_MAX_BYTES / trust.SYNC_LIST_MAX_BYTES) + 1;
    for (let index = 0; index < count; index++) s.commit(s.maint, `version ${index}`, { [SYNC]: padded(["maint"], String(index), trust.SYNC_LIST_MAX_BYTES - 100) });
    const { git, reads } = gitWith(s.maint, s.env);
    const chain = await trust.maintainerAuthority(git, { ...chainOptions, context: { signatures: new Map() } });
    assert.equal(chain.error, "unreadable");
    assert.ok(blobBytesRead(reads).every(bytes => bytes < 1024), blobBytesRead(reads).join(", "));
  } finally { s.cleanup(); }
});

test("versions by a member that a maintainer replaced never make the maintainers' history unreadable, however much they hold, and add nobody", async () => {
  const s = scratch();
  trust.clearTrustCaches();
  try {
    const versions = [["maint", syncFile(["maint"])]], size = trust.SYNC_LIST_MAX_BYTES - 200;
    for (let mark = 0; mark <= trust.SYNC_LISTS_MAX_BYTES / size; mark++) versions.push(["bob", padded(["maint", "bob"], mark, size)], ["maint", syncFile(["maint"], { [`n${mark}`]: { policy: "local" } })]);
    versions.push(["bob", padded(["maint", "bob"], "last", size)], ["maint", syncFile(["maint", "bob"])]);
    const data = text => `data ${Buffer.byteLength(text)}\n${text}\n`, who = (author, at) => `${author} <${author}@users.noreply.github.com> ${1700000000 + at * 60} +0000`;
    const stream = versions.map(([author, text], at) => `commit refs/heads/collab\nauthor ${who(author, at)}\ncommitter ${who(author, at)}\n${data("a version")}M 100644 inline ${SYNC}\n${data(text)}`);
    execFileSync("git", ["fast-import", "--quiet", "--force"], { cwd: s.maint, env: s.env, input: stream.join("") });
    const { git } = gitWith(s.maint, s.env), chain = await trust.maintainerAuthority(git, { ...chainOptions, context: { signatures: new Map() } });
    assert.deepEqual([chain.error, chain.maintainers], [null, ["maint"]]);
  } finally { s.cleanup(); }
});

const timedOut = what => Object.assign(new Error(`Git timed out: git ${what}`), { code: "TIMEOUT" });
const isHistory = args => args[0] === "log" && args.includes("--name-only");
const isManifest = args => args[0] === "show" && args[1]?.endsWith("collaboration-plugins.json");

async function deviceOf(s, login) {
  const dir = s.clone(login), { git } = gitWith(dir, s.env);
  return { dir, git, config: configSyncFor(dir, { git, login, plugins: pluginManager(["demo", "orbit-sync"]) }).config };
}

function failing(git, method, matches) {
  const original = git[method], state = { left: 0, tries: 0, tookMs: 0 };
  git[method] = async (args, opts) => {
    if (!matches(args)) return original(args, opts);
    state.tries += 1;
    if (state.left-- <= 0) return original(args, opts);
    if (state.tookMs) mock.timers.setTime(Date.now() + state.tookMs);
    throw timedOut(args[0]);
  };
  return state;
}

for (const [what, method, matches] of [["the maintainers' history", "text", isHistory], ["the plugin list", "run", isManifest]]) {
  test(`one failed read of ${what} costs one try: the next check reads it again`, async () => {
    const s = scratch(), restore = installWindow();
    heldSet().clear();
    trust.clearTrustCaches();
    try {
      team(s);
      const { git, config } = await deviceOf(s, "carol"), fault = failing(git, method, matches);
      fault.left = 1;
      assert.equal((await config.verifyObsidian(MAIN)).reason, method === "text" ? "unreadable" : "manifest-read-failed");
      assert.equal((await config.verifyObsidian(MAIN)).trusted, true);
      assert.equal(fault.tries, 2);
    } finally { restore(); s.cleanup(); }
  });

  test(`a read of ${what} that ran into its time limit is not repeated for every file, and is tried again after four times as long`, async () => {
    const s = scratch(), restore = installWindow();
    heldSet().clear();
    trust.clearTrustCaches();
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    try {
      team(s);
      const { git, config } = await deviceOf(s, "carol"), fault = failing(git, method, matches);
      Object.assign(fault, { left: 2, tookMs: 60000 });
      for (let file = 0; file < 5; file++) assert.equal((await config.verifyObsidian(MAIN)).trusted, false);
      assert.equal(fault.tries, 1, "one wait for the whole pass");
      mock.timers.setTime(Date.now() + 239000);
      await config.verifyObsidian(MAIN);
      assert.equal(fault.tries, 1);
      mock.timers.setTime(Date.now() + 1000);
      assert.equal((await config.verifyObsidian(MAIN)).trusted, false);
      assert.equal(fault.tries, 2);
      mock.timers.setTime(Date.now() + 240000);
      assert.equal((await config.verifyObsidian(MAIN)).trusted, true);
    } finally { mock.timers.reset(); restore(); s.cleanup(); }
  });
}

test("a version that Git could not read once is neither a deleted nor a foreign one, and nothing wrong is remembered about it", async () => {
  const s = scratch(), restore = installWindow();
  heldSet().clear();
  try {
    team(s);
    s.commit(s.maint, "the maintainer updates the build", { [MAIN]: WORSE, "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(WORSE) } } } }) });
    s.git(s.maint, "push", "-q", "origin", "collab");
    for (const [login, matches] of [["carol", args => args[0] === "cat-file" && args[1] === "blob"], ["dave", args => args[0] === "cat-file" && args[1].startsWith("--batch-check")]]) {
      trust.clearTrustCaches();
      const { git, config } = await deviceOf(s, login), run = git.run;
      await config.authorship(SYNC);
      let broken = true;
      git.run = async (args, opts) => (broken && matches(args) ? (opts?.ok?.includes(128) ? { code: 128, stdout: Buffer.alloc(0), stderr: "fatal: unable to read object" } : Promise.reject(timedOut("cat-file"))) : run(args, opts));
      const res = await config.verifyObsidian(MAIN, { checkWorktree: false });
      assert.deepEqual([res.trusted, res.reason], [false, "unreadable"], login);
      broken = false;
      assert.equal((await config.verifyObsidian(MAIN, { checkWorktree: false })).trusted, true, login);
    }
  } finally { restore(); s.cleanup(); }
});

test("a pull whose authors cannot be checked leaves the plugin build and the plugin list this device ran, held and reported, and deletes and turns off nothing", async () => {
  const s = scratch();
  const restore = installWindow();
  heldSet().clear();
  trust.clearTrustCaches();
  try {
    team(s);
    const carol = s.clone("carol");
    const { before, changed } = pullFromBob(s, carol, bobsPlugin);
    const { git } = gitWith(carol, s.env, historyUnreadable);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config, adapter } = configSyncFor(carol, { git, login: "carol", plugins });
    const rolled = await config.verifyPulledObsidian(changed, before);
    assert.equal(s.read(carol, MAIN), GOOD, "the build this device ran");
    assert.equal(s.read(carol, LIST), "[\"demo\"]", "the plugin list this device ran");
    assert.equal(s.read(carol, ADDED[0]), EVIL, "a file the pull added stays where it is");
    assert.deepEqual([...rolled].sort(), [...changed].sort(), "the engine holds every pulled file");
    for (const path of changed) assert.ok(config.rolledBack.has(path), `${path} is held`);
    assert.deepEqual(adapter.removed, []);
    assert.deepEqual(plugins.disabled, []);
    assert.equal(config.problems.get(`unverified-${MAIN}`), t(PUT_BACK, { path: MAIN }));
    assert.ok(config.problems.has(`unverified-${ADDED[0]}`));
  } finally { restore(); s.cleanup(); }
});

test("a pull that deletes a plugin's build while its authors cannot be checked puts the build back, also when Git removed its folder", async () => {
  const s = scratch();
  const restore = installWindow();
  heldSet().clear();
  trust.clearTrustCaches();
  try {
    team(s);
    const carol = s.clone("carol");
    const { before, changed } = pullFromBob(s, carol, { [MAIN]: null });
    assert.equal(fs.existsSync(nodePath.join(carol, ".obsidian/plugins/demo")), false);
    const { git } = gitWith(carol, s.env, historyUnreadable);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config, adapter } = configSyncFor(carol, { git, login: "carol", plugins });
    const full = rel => nodePath.join(carol, ...rel.split("/"));
    adapter.write = async (rel, text) => fs.promises.writeFile(full(rel), text);
    adapter.writeBinary = async (rel, buffer) => fs.promises.writeFile(full(rel), Buffer.from(buffer));
    const rolled = await config.verifyPulledObsidian(changed, before);
    assert.equal(s.read(carol, MAIN), GOOD);
    assert.deepEqual(rolled, [MAIN]);
    assert.ok(config.rolledBack.has(MAIN));
    assert.equal(config.problems.has(`restore-${MAIN}`), false);
    assert.deepEqual(plugins.disabled, []);
  } finally { restore(); s.cleanup(); }
});

test("while the authors still cannot be checked, a second pull of a held file brings back the version this device ran, not the one the first pull brought", async () => {
  const s = scratch();
  const restore = installWindow();
  heldSet().clear();
  trust.clearTrustCaches();
  try {
    team(s);
    const carol = s.clone("carol");
    const first = pullFromBob(s, carol, bobsPlugin);
    const { git } = gitWith(carol, s.env, historyUnreadable);
    const { config } = configSyncFor(carol, { git, login: "carol", plugins: pluginManager(["demo", "orbit-sync"]) });
    await config.verifyPulledObsidian(first.changed, first.before);
    assert.equal(await config.keepsLocal(MAIN), true, "the engine's set-aside before the second fast-forward");
    s.git(carol, "checkout", "HEAD", "--", MAIN);
    const second = pullFromBob(s, carol, { [MAIN]: WORSE });
    await config.verifyPulledObsidian(second.changed, second.before);
    assert.equal(s.read(carol, MAIN), GOOD);
    assert.ok(config.rolledBack.has(MAIN));
  } finally { restore(); s.cleanup(); }
});

test("after a restart, a held file whose authors cannot be checked is held again instead of being put back to the pulled version, also through the next pull", async () => {
  const s = scratch();
  const restore = installWindow();
  heldSet().clear();
  trust.clearTrustCaches();
  try {
    team(s);
    const carol = s.clone("carol");
    const first = pullFromBob(s, carol, bobsPlugin);
    const { git } = gitWith(carol, s.env, historyUnreadable);
    await configSyncFor(carol, { git, login: "carol", plugins: pluginManager(["demo", "orbit-sync"]) }).config.verifyPulledObsidian(first.changed, first.before);
    heldSet().clear();
    trust.clearTrustCaches();
    const { config } = configSyncFor(carol, { git, login: "carol", plugins: pluginManager(["demo", "orbit-sync"]) });
    const result = await config.filterCommit([{ path: MAIN, x: " ", y: "M" }, { path: LIST, x: " ", y: "M" }]);
    assert.deepEqual(result.revert, [], "nothing is put back to the version the pull brought");
    assert.deepEqual([...result.held].sort(), [LIST, MAIN]);
    assert.ok(config.problems.has(`unverified-${MAIN}`));
    assert.equal(await config.keepsLocal(MAIN), true);
    s.git(carol, "checkout", "HEAD", "--", MAIN);
    const second = pullFromBob(s, carol, { [MAIN]: WORSE });
    await config.verifyPulledObsidian(second.changed, second.before);
    assert.equal(s.read(carol, MAIN), GOOD);
    assert.equal(s.read(carol, LIST), "[\"demo\"]");
  } finally { restore(); s.cleanup(); }
});
