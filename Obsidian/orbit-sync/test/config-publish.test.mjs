import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { scratch, countingGit, installWindow, configSyncFor, syncFile, sha256, require } from "./config-fixtures.mjs";

const { SyncEngine } = require("../src/engine");
const { configureI18n } = require("../../orbit-core/runtime/i18n");
configureI18n(() => "en");
const LIST = ".obsidian/community-plugins.json", MANIFEST = "Tools/obsidian/collaboration-plugins.json", SECOND = "Tools/obsidian/team-plugins.json";
const DIR = ".obsidian/plugins/example/", MAIN = DIR + "main.js", NOTE = "notes/draft.md";
const files = version => ({
  [MAIN]: `plugin ${version}\n`,
  [DIR + "manifest.json"]: JSON.stringify({ id: "example", version }),
  [DIR + "styles.css"]: `.example { --version: ${version}; }\n`,
});
const paths = Object.keys(files("v1"));
const assets = version => Object.fromEntries(Object.entries(files(version)).map(([p, text]) => [p.slice(DIR.length), sha256(text)]));
const manifest = version => JSON.stringify({ plugins: { example: { assets: assets(version) } } });
const optional = version => JSON.stringify({ optional_plugins: [{ id: "example", files: assets(version) }] });

function setup(t, extra = {}) {
  const s = scratch(), restore = installWindow(), { git } = countingGit(s.maint, s.env);
  s.commit(s.maint, "approved plugin", {
    "Tools/obsidian/sync.json": syncFile(["maint"]), [LIST]: JSON.stringify(["example", "other"]),
    [MANIFEST]: manifest("v1"), ...files("v1"), ...extra,
  });
  s.git(s.maint, "push", "-q", "origin", "collab");
  const { config, plugin } = configSyncFor(s.maint, { git, login: "maint" });
  config.running = false;
  const engine = new SyncEngine({ git, root: s.maint, fs, hooks: {
    filterCommit: (entries, opts) => config.filterCommit(entries, opts),
    signedOnly: p => config.signedOnly(p),
    afterRevert: reverted => config.afterRevert(reverted),
  } });
  plugin.engine = engine;
  engine.stopped = false;
  t.after(() => { engine.stop(); config.stop(); restore(); s.cleanup(); });
  const write = changes => { for (const [path, text] of Object.entries(changes)) s.write(s.maint, path, text); };
  const cycle = async () => {
    await engine.cycle("manual");
    assert.equal(engine.state.state, "synced", engine.state.detail);
  };
  const remote = p => s.git(s.remote, "show", "collab:" + p);
  return { s, config, engine, git, write, cycle, remote };
}

test("an updater's whole build stays local until the team manifest approves it, without holding notes or unlisted plugins", async t => {
  const { s, config, engine, write, cycle, remote } = setup(t);
  const other = ".obsidian/plugins/other/main.js";
  write({ ...files("v2"), [NOTE]: "draft", [other]: "unlisted" });
  await cycle();
  assert.equal(remote(NOTE), "draft");
  assert.equal(remote(other), "unlisted");
  for (const p of paths) {
    assert.equal(remote(p), files("v1")[p]);
    assert.equal(s.read(s.maint, p), files("v2")[p]);
  }
  assert.ok(config.status().problems.some(text => /example.*manifest/i.test(text)));
  assert.ok(engine.status().skipped.some(entry => entry.path === MAIN));
  write({ [MANIFEST]: manifest("v2") });
  await cycle();
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
  assert.equal(remote(MANIFEST), manifest("v2"));
  assert.ok(!config.status().problems.some(text => /example.*manifest/i.test(text)));
});

test("a maintainer's pending update survives plugin verification before the first commit", async t => {
  const { s, config, write } = setup(t);
  write(files("v2"));
  await config.readSync();
  config.resolveRole();
  await config.verifyPluginBuild("example");
  for (const p of paths) assert.equal(s.read(s.maint, p), files("v2")[p]);
});

test("an older build on a maintainer's device goes back to the approved commit instead of publishing a downgrade", async t => {
  const { s, write, cycle, remote } = setup(t);
  s.commit(s.maint, "approved update", { [MANIFEST]: manifest("v2"), ...files("v2") });
  write(files("v1"));
  await cycle();
  for (const p of paths) {
    assert.equal(s.read(s.maint, p), files("v2")[p]);
    assert.equal(remote(p), files("v2")[p]);
  }
});

test("a build waits for every listing, including optional plugins, and a failed check is retried", async t => {
  const { config, write } = setup(t, { [SECOND]: optional("v1") });
  write({ ...files("v2"), [MANIFEST]: manifest("v2") });
  const proposed = [...paths, MANIFEST, SECOND];
  const check = () => config.filterCommit(proposed);
  assert.deepEqual((await check()).stage, []);
  write({ [SECOND]: "{" });
  assert.deepEqual((await check()).stage, []);
  write({ [SECOND]: optional("v2") });
  const read = config.adapter.readBinary;
  config.adapter.readBinary = async p => { if (p === MAIN) throw new Error("busy"); return read(p); };
  assert.deepEqual((await check()).stage, []);
  config.adapter.readBinary = read;
  assert.deepEqual((await check()).stage, proposed);
});

test("an approved file cannot go out with a missing companion or with a manifest outside this commit", async t => {
  const { config, write } = setup(t);
  write({ [MAIN]: files("v2")[MAIN], [MANIFEST]: manifest("v2") });
  const partial = await config.filterCommit([MAIN, MANIFEST]);
  assert.deepEqual(partial.stage, []);
  assert.deepEqual(new Set(partial.held), new Set([MAIN, MANIFEST]));
  write(files("v2"));
  assert.deepEqual((await config.filterCommit(paths)).stage, []);
  assert.deepEqual((await config.filterCommit([...paths, MANIFEST])).stage, [...paths, MANIFEST]);
});

test("the manifest checks Git's committed line endings rather than the checkout's line endings", async t => {
  const { s, write, cycle, remote } = setup(t);
  s.git(s.maint, "config", "core.autocrlf", "true");
  write(Object.fromEntries(Object.entries(files("v2")).map(([p, text]) => [p, text.replace(/\n/g, "\r\n")])));
  write({ [MANIFEST]: manifest("v2") });
  await cycle();
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
});

test("an update that replaces an older build after the check is never undone as that older build", async t => {
  const { s, config, write, cycle, remote } = setup(t);
  s.commit(s.maint, "approved update", { [MANIFEST]: manifest("v2"), ...files("v2") });
  write(files("v1"));
  const filter = config.filterCommit.bind(config);
  let swapped = false;
  config.filterCommit = async (...args) => {
    const plan = await filter(...args);
    if (!swapped) { swapped = true; write(files("v3")); }
    return plan;
  };
  await cycle();
  assert.ok(swapped);
  for (const p of paths) {
    assert.equal(s.read(s.maint, p), files("v3")[p]);
    assert.equal(remote(p), files("v2")[p]);
  }
});

for (const raced of [MAIN, MANIFEST]) {
  test(`replacing ${raced} after the check cannot publish part of a plugin or its manifest`, async t => {
    const { s, git, write, cycle, remote } = setup(t);
    write({ ...files("v2"), [MANIFEST]: manifest("v2"), [NOTE]: "draft" });
    const trimmed = git.trimmed;
    let swapped = false;
    git.trimmed = async (args, opts) => {
      if (!swapped && args[0] === "write-tree") {
        swapped = true;
        write({ [raced]: raced === MAIN ? "different" : manifest("v3") });
        s.git(s.maint, "add", "--", raced);
      }
      return trimmed(args, opts);
    };
    await cycle();
    assert.ok(swapped);
    assert.equal(remote(NOTE), "draft");
    for (const p of paths) assert.equal(remote(p), files("v1")[p]);
    assert.equal(remote(MANIFEST), manifest("v1"));
  });
}
