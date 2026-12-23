import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { scratch, countingGit, installWindow, configSyncFor, pluginManager, deviceEngine, syncFile, sha256, memoStore, trust } from "./config-fixtures.mjs";
import { createTeam } from "./held-device.mjs";

const SYNC = "Tools/obsidian/sync.json";
const PLUGINS = ["alpha", "beta", "gamma"];

function buildOf(id, version) {
  const main = `console.log('${id} ${version}');\n`, manifest = JSON.stringify({ id, name: id, version: "1.0.0" }), styles = `.${id} { --v: ${version}; }\n`;
  return { main, manifest, styles, assets: { "main.js": sha256(main), "manifest.json": sha256(manifest), "styles.css": sha256(styles) } };
}

function teamFiles(versions) {
  const files = {
    [SYNC]: syncFile(["maint"], { alpha: { policy: "shared" }, beta: { policy: "shared", local: ["mine"] } }),
    ".obsidian/community-plugins.json": JSON.stringify(PLUGINS),
    ".obsidian/core-plugins.json": JSON.stringify({ graph: true }),
    ".obsidian/app.json": "{\"vimMode\":false}",
    "Tools/obsidian/plugins/alpha.json": JSON.stringify({ shared: 1 }),
    "Tools/obsidian/plugins/beta.json": JSON.stringify({ shared: 2 }),
  };
  const assets = {};
  for (const id of PLUGINS) {
    const build = buildOf(id, versions[id] || "v1");
    files[`.obsidian/plugins/${id}/main.js`] = build.main;
    files[`.obsidian/plugins/${id}/manifest.json`] = build.manifest;
    files[`.obsidian/plugins/${id}/styles.css`] = build.styles;
    assets[id] = { assets: build.assets };
  }
  files["Tools/obsidian/collaboration-plugins.json"] = JSON.stringify({ plugins: assets });
  return files;
}

async function session(s, dir) {
  trust.clearTrustCaches();
  const { git, calls } = countingGit(dir, s.env);
  const engine = deviceEngine(dir, git);
  const plugins = pluginManager([...PLUGINS, "orbit-sync"]);
  for (const id of PLUGINS) plugins.plugins[id].onExternalSettingsChange = async () => {};
  const { config } = configSyncFor(dir, { git, login: "bob", plugins, engine });
  await config.readSync();
  config.resolveRole();
  await config.applyAll({ startup: false });
  await config.checkBuilds();
  await config.saveTrustMemo();
  return { calls, config, plugins, engine };
}

function pull(s, dir) { s.git(dir, "pull", "-q", "--ff-only", "origin", "collab"); }

test("a start on an unchanged HEAD verifies the team settings from the device's memory, with no Git process", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    s.write(bob, ".obsidian/plugins/alpha/data.json", JSON.stringify({ shared: 1 }));
    const cold = await session(s, bob);
    cold.config.stop();
    assert.ok(cold.calls.length >= 10, `the first start reads Git (${cold.calls.length} processes)`);
    assert.ok(fs.existsSync(path.join(bob, ".git", ...memoStore.TRUST_MEMO_FILE.split("/"))), "the verified state is kept in the Git folder");
    const warm = await session(s, bob);
    warm.config.stop();
    assert.deepEqual(warm.calls, [], "a start that changed nothing spawns no Git process");
    assert.deepEqual(warm.plugins.disabled, []);
  } finally { restore(); s.cleanup(); }
});

test("a start after a pull of notes only costs one Git process for what changed, and one for HEAD's top-level names", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    (await session(s, bob)).config.stop();
    s.commit(s.maint, "notes", { "notes/a.md": "a\n", "notes/b.md": "b\n" });
    s.git(s.maint, "push", "-q", "origin", "collab");
    pull(s, bob);
    const after = await session(s, bob);
    after.config.stop();
    assert.ok(after.calls.length <= 2, after.calls.join("\n"));
    assert.ok(after.calls.some(call => call.includes("--left-right")), "the one query names what changed since the verified HEAD");
  } finally { restore(); s.cleanup(); }
});

test("a pulled plugin update re-verifies that plugin and the manifests, not every team file", async () => {
  const s = scratch();
  const restore = installWindow();
  const judged = [];
  const authorship = trust.authorship;
  trust.authorship = (git, file, ...rest) => { judged.push(file); return authorship(git, file, ...rest); };
  try {
    for (const version of ["v1", "v2", "v3"]) s.commit(s.maint, `team ${version}`, teamFiles({ alpha: version, beta: version, gamma: version }));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    (await session(s, bob)).config.stop();
    const update = s.commit(s.maint, "alpha v4", teamFiles({ alpha: "v4", beta: "v3", gamma: "v3" }));
    s.git(s.maint, "push", "-q", "origin", "collab");
    pull(s, bob);
    judged.length = 0;
    const incremental = await session(s, bob);
    const manifestsAt = incremental.config.memo.manifests?.loaded?.[0]?.sha;
    incremental.config.stop();
    const fresh = [...new Set(judged)].sort();
    fs.rmSync(path.join(bob, ".git", "orbit-sync"), { recursive: true, force: true });
    judged.length = 0;
    const cold = await session(s, bob);
    cold.config.stop();
    assert.deepEqual(fresh, [".obsidian/plugins/alpha/main.js", ".obsidian/plugins/alpha/styles.css"], "the files the pull changed; alpha's manifest.json kept its bytes");
    assert.equal(manifestsAt, update, "the manifests were read again at the update");
    assert.ok(new Set(judged).size > 12, `a cold start judges every team file (${new Set(judged).size})`);
    assert.ok(incremental.calls.length < cold.calls.length, `incremental ${incremental.calls.length} against cold ${cold.calls.length}`);
    assert.deepEqual(incremental.plugins.disabled, []);
    assert.equal(s.read(bob, ".obsidian/plugins/alpha/main.js"), buildOf("alpha", "v4").main, "the verified update stays");
  } finally { trust.authorship = authorship; restore(); s.cleanup(); }
});

test("on a maintainer's device, a pulled change of one team setting judges that file again and no other", async t => {
  const pluginSetting = id => `Tools/obsidian/plugins/${id}.json`, { authorship } = trust, judged = new Set();
  const team = createTeam({ [SYNC]: syncFile(["maint", "carol"]), ".obsidian/app.json": "{}", [pluginSetting("alpha")]: '{"width":1}', [pluginSetting("beta")]: '{"width":1}' });
  t.after(() => { trust.authorship = authorship; team.cleanup(); });
  trust.authorship = (git, file, ...rest) => { judged.add(file); return authorship(git, file, ...rest); };
  const maint = await team.device("maintainer", { login: "maint" }).start();
  await maint.cycle();
  const before = new Set(judged);
  for (const file of [SYNC, ".obsidian/app.json", pluginSetting("beta")]) assert.ok(before.has(file), file);
  judged.clear();
  team.push("alpha is wider", { [pluginSetting("alpha")]: '{"width":2}' }, "carol");
  await maint.cycle();
  assert.equal(maint.read(pluginSetting("alpha")), '{"width":2}');
  assert.deepEqual([...judged].filter(file => before.has(file)), [pluginSetting("alpha")]);
});

test("a pull that brings a change of sync.json together with new builds takes the builds, and so does every later start", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const first = await session(s, bob);
    const before = s.git(bob, "rev-parse", "HEAD").trim();
    s.commit(s.maint, "the team settings change", { [SYNC]: syncFile(["maint"], { alpha: { policy: "shared" } }) });
    s.commit(s.maint, "install v2", { ...teamFiles({ alpha: "v2", beta: "v2", gamma: "v2" }), [SYNC]: syncFile(["maint"], { alpha: { policy: "shared" } }) });
    s.git(s.maint, "push", "-q", "origin", "collab");
    pull(s, bob);
    const changed = s.git(bob, "diff", "--name-only", "--no-renames", before, "HEAD").split("\n").filter(Boolean);
    assert.deepEqual(await first.config.verifyPulledObsidian(changed, before), []);
    await first.config.saveTrustMemo();
    first.config.stop();
    const next = await session(s, bob);
    next.config.stop();
    for (const id of PLUGINS) assert.equal(s.read(bob, `.obsidian/plugins/${id}/main.js`), buildOf(id, "v2").main);
    assert.deepEqual([...next.config.problems.keys()].filter(key => key.startsWith("untrusted-")), []);
  } finally { restore(); s.cleanup(); }
});

test("a start does not believe the hashes that an earlier build remembered for the version before the update", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob"), file = path.join(bob, ".git", ...memoStore.TRUST_MEMO_FILE.split("/"));
    (await session(s, bob)).config.stop();
    const stale = JSON.parse(fs.readFileSync(file, "utf8")).facts;
    s.commit(s.maint, "install v2", teamFiles({ alpha: "v2", beta: "v2", gamma: "v2" }));
    s.git(s.maint, "push", "-q", "origin", "collab");
    pull(s, bob);
    (await session(s, bob)).config.stop();
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...saved, facts: stale, rules: 1, scope: "1:.obsidian" }));
    const next = await session(s, bob);
    next.config.stop();
    assert.deepEqual([...next.config.problems.keys()].filter(key => key.startsWith("untrusted-")), []);
    assert.equal(s.read(bob, ".obsidian/plugins/alpha/main.js"), buildOf("alpha", "v2").main);
  } finally { restore(); s.cleanup(); }
});

test("a plugin reload after an update spawns no Git process when its files are already verified", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { config, calls, plugins } = await session(s, bob);
    calls.length = 0;
    delete plugins.plugins.alpha.onExternalSettingsChange;
    config.idle = () => true;
    config.reloads.set("alpha", { settings: true });
    await config.runReloads();
    await config.checkBuilds();
    config.stop();
    assert.deepEqual(plugins.enabled, ["alpha"], "reloaded");
    assert.deepEqual(calls, []);
  } finally { restore(); s.cleanup(); }
});

test("the pulled configuration is verified once per pull: the engine's check, then no second pass in afterIntegrate", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { config } = await session(s, bob);
    const before = s.git(bob, "rev-parse", "HEAD").trim();
    s.commit(s.maint, "app settings", { ".obsidian/app.json": "{\"vimMode\":true}" });
    s.git(s.maint, "push", "-q", "origin", "collab");
    pull(s, bob);
    const changed = [".obsidian/app.json"];
    let checks = 0;
    const verify = config.verifyObsidian.bind(config);
    config.verifyObsidian = (...args) => { checks += 1; return verify(...args); };
    assert.deepEqual(await config.verifyPulledObsidian(changed, before), []);
    assert.equal(checks, 1);
    config.running = false;
    await config.afterIntegrate(changed, before);
    assert.equal(checks, 1, "afterIntegrate reuses the engine's verification of the same pull");
    config.stop();
  } finally { restore(); s.cleanup(); }
});

test("the device's verified state survives a corrupt file: it is read as nothing and rebuilt", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    fs.mkdirSync(path.join(bob, ".git", "orbit-sync"), { recursive: true });
    fs.writeFileSync(path.join(bob, ".git", ...memoStore.TRUST_MEMO_FILE.split("/")), "{not json");
    const first = await session(s, bob);
    first.config.stop();
    assert.deepEqual(first.plugins.disabled, []);
    const saved = JSON.parse(fs.readFileSync(path.join(bob, ".git", ...memoStore.TRUST_MEMO_FILE.split("/")), "utf8"));
    assert.equal(saved.head, s.git(bob, "rev-parse", "HEAD").trim());
    assert.deepEqual(saved.maintainers, ["maint"]);
  } finally { restore(); s.cleanup(); }
});

test("a remembered verdict without a maintainer's version is judged again at the next start, because earlier builds also kept one that was reached while no key was in force", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const file = "Tools/obsidian/protection.json", rules = JSON.stringify({ schema: 1, paths: ["Guides/"] });
    s.commit(s.maint, "team", { ...teamFiles({}), [file]: rules });
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob"), store = path.join(bob, ".git", trust.TRUST_MEMO_FILE);
    await session(s, bob);
    const memo = JSON.parse(fs.readFileSync(store, "utf8"));
    memo.who = [...memo.who.filter(([name]) => name !== file), [file, { trusted: false, login: "maint", sha: null }]];
    fs.writeFileSync(store, JSON.stringify(memo));
    const { config } = await session(s, bob);
    assert.equal(await config.trustedText(file), rules);
  } finally { restore(); s.cleanup(); }
});

test("a verification that a HEAD move overtakes is answered but not remembered for the new HEAD", async () => {
  const s = scratch();
  const restore = installWindow();
  const authorship = trust.authorship;
  try {
    s.commit(s.maint, "team", teamFiles({}));
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { git } = countingGit(bob, s.env);
    const { config } = configSyncFor(bob, { git, login: "bob", engine: deviceEngine(bob, git) });
    await config.readSync();
    trust.authorship = async (...args) => {
      const result = await authorship(...args);
      s.commit(bob, "the first cycle pulls meanwhile", { ".obsidian/app.json": "{\"vimMode\":true}" }, "maint");
      await config.syncTrustHead(null);
      return result;
    };
    const who = await config.authorship(".obsidian/app.json");
    assert.equal(who.trusted, true, "answered for the HEAD it started at");
    assert.equal(config.trustCache.has(".obsidian/app.json"), false, "not kept as the new HEAD's answer");
    trust.authorship = authorship;
    const again = await config.authorship(".obsidian/app.json");
    assert.notEqual(again.sha, who.sha, "the new HEAD is judged afresh");
    config.stop();
  } finally { trust.authorship = authorship; restore(); s.cleanup(); }
});
