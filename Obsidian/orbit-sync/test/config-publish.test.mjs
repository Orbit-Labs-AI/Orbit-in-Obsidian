import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import nodePath from "node:path";
import { require } from "./config-fixtures.mjs";
import { createTeam, build, listOf, release, file, syncFile, notices, SYNC, MANIFEST, LIST } from "./held-device.mjs";

const { configureI18n } = require("../../orbit-core/runtime/i18n");
configureI18n(() => "en");
const SECOND = "Tools/obsidian/team-plugins.json", MAIN = file("example"), NOTE = "notes/draft.md";
const files = version => build("example", version).files;
const paths = Object.keys(files("v1"));
const manifest = version => listOf({ example: version })[MANIFEST];
const optional = version => JSON.stringify({ optional_plugins: [{ id: "example", files: build("example", version).assets }] });

function setup(t, extra = {}) {
  const team = createTeam({ [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["example", "other"]), ...release({ example: "v1" }), ...extra });
  t.after(() => team.cleanup());
  const device = team.device("second", { login: "maint", enabled: ["example"] });
  const { dir, config, engine, git, read } = device;
  const write = changes => { for (const [path, text] of Object.entries(changes)) device.write(path, text); };
  const cycle = async () => {
    await device.cycle();
    assert.equal(engine.state.state, "synced", engine.state.detail);
  };
  return { s: team.s, dir, config, engine, git, read, write, cycle, remote: team.remote, push: team.push };
}

test("an updater's whole build stays local until the team manifest approves it, without holding notes or unlisted plugins", async t => {
  const { read, config, engine, write, cycle, remote } = setup(t);
  const other = ".obsidian/plugins/other/main.js";
  write({ ...files("v2"), [NOTE]: "draft", [other]: "unlisted" });
  await cycle();
  assert.equal(remote(NOTE), "draft");
  assert.equal(remote(other), "unlisted");
  for (const p of paths) {
    assert.equal(remote(p), files("v1")[p]);
    assert.equal(read(p), files("v2")[p]);
  }
  assert.ok(config.status().problems.some(text => /example.*manifest/i.test(text)));
  assert.ok(engine.status().skipped.some(entry => entry.path === MAIN));
  write({ [MANIFEST]: manifest("v2") });
  await cycle();
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
  assert.equal(remote(MANIFEST), manifest("v2"));
  assert.ok(!config.status().problems.some(text => /example.*manifest/i.test(text)));
});

test("a plugin waiting for its listing does not hold back a complete release in the same manifest", async t => {
  const { write, cycle, remote, read } = setup(t, release({ example: "v1", other: "v1" }));
  write(build("other", "v2").files);
  await cycle();
  const released = listOf({ example: "v2", other: "v1" });
  write({ ...files("v2"), ...released });
  await cycle();
  await cycle();
  assert.equal(remote(file("other")), "other v1\n");
  assert.equal(read(file("other")), "other v2\n");
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
  assert.equal(remote(MANIFEST), released[MANIFEST]);
});

test("a manifest changing a waiting plugin's listing cannot go out with just the other plugin's build", async t => {
  const original = release({ example: "v1", other: "v1" });
  const { write, cycle, remote } = setup(t, original);
  write({ ...build("other", "v2").files, ...files("v2"), ...listOf({ example: "v2", other: "v3" }) });
  await cycle();
  for (const p of Object.keys(original)) assert.equal(remote(p), original[p]);
});

test("an update listed in the second manifest file waits for its own listing and does not hold back a release of the first", async t => {
  const listed = version => ({ [SECOND]: listOf({ other: version })[MANIFEST] }), other = file("other");
  const { write, cycle, remote } = setup(t, { ...build("other", "v1").files, ...listed("v1") });
  write(build("other", "v2").files);
  await cycle();
  write({ ...files("v2"), [MANIFEST]: manifest("v2") });
  await cycle();
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
  assert.equal(remote(other), "other v1\n");
  write(listed("v2"));
  await cycle();
  assert.equal(remote(other), "other v2\n");
});

test("a maintainer's pending update survives plugin verification before the first commit", async t => {
  const { read, config, write } = setup(t);
  write(files("v2"));
  await config.readSync();
  config.resolveRole();
  await config.verifyPluginBuild("example");
  for (const p of paths) assert.equal(read(p), files("v2")[p]);
});

test("a device that keeps an update back takes the later build that another maintainer's device publishes", async t => {
  const { read, config, write, cycle, remote, push } = setup(t);
  write(files("v2"));
  await cycle();
  push("approved update", release({ example: "v3" }));
  await cycle();
  for (const p of paths) {
    assert.equal(read(p), files("v3")[p]);
    assert.equal(remote(p), files("v3")[p]);
  }
  assert.ok(!config.status().problems.some(text => /example/.test(text)));
});

test("a maintainer who removes a listed plugin removes it for the team", async t => {
  const { dir, write, cycle, remote } = setup(t);
  write({ [LIST]: JSON.stringify(["other"]) });
  for (const p of paths) fs.rmSync(nodePath.join(dir, p));
  await cycle();
  for (const p of paths) assert.equal(remote(p), null);
});

test("an older build on a maintainer's device goes back to the approved commit instead of publishing a downgrade", async t => {
  const { s, dir, read, write, cycle, remote } = setup(t);
  write({ [NOTE]: "warm" });
  await cycle();
  s.commit(dir, "approved update", release({ example: "v2" }));
  write(files("v1"));
  await cycle();
  for (const p of paths) {
    assert.equal(read(p), files("v2")[p]);
    assert.equal(remote(p), files("v2")[p]);
  }
  assert.equal(notices.filter(text => /example.*manifest/i.test(text)).length, 1);
  assert.ok(!notices.some(text => /managed by @maint/.test(text)));
});

test("only files from the same earlier revision count as an old local build", async t => {
  const { s, dir, read, write, cycle, remote } = setup(t);
  write({ [NOTE]: "warm" });
  await cycle();
  s.commit(dir, "approved update", release({ example: "v2" }));
  write({ [MAIN]: files("v1")[MAIN] });
  await cycle();
  assert.equal(read(MAIN), files("v2")[MAIN]);
  s.commit(dir, "another update", release({ example: "v3" }));
  const style = file("example", "styles.css");
  write({ [MAIN]: files("v1")[MAIN], [style]: files("v2")[style] });
  await cycle();
  assert.equal(read(MAIN), files("v1")[MAIN]);
  assert.equal(read(style), files("v2")[style]);
  for (const p of paths) assert.equal(remote(p), files("v3")[p]);
});

test("the first cycle after an upgrade does not send a previous version before checking the record", async t => {
  const { s, dir, read, write, cycle, remote } = setup(t);
  s.commit(dir, "approved update", release({ example: "v2" }));
  write(files("v1"));
  await cycle();
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
  await cycle();
  for (const p of paths) assert.equal(read(p), files("v2")[p]);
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
  const { s, dir, write, cycle, remote } = setup(t);
  s.git(dir, "config", "core.autocrlf", "true");
  write(Object.fromEntries(Object.entries(files("v2")).map(([p, text]) => [p, text.replace(/\n/g, "\r\n")])));
  write({ [MANIFEST]: manifest("v2") });
  await cycle();
  for (const p of paths) assert.equal(remote(p), files("v2")[p]);
});

test("an update that replaces an older build after the check is never undone as that older build", async t => {
  const { s, dir, read, config, write, cycle, remote } = setup(t);
  write({ [NOTE]: "warm" });
  await cycle();
  s.commit(dir, "approved update", release({ example: "v2" }));
  write(files("v1"));
  const filter = config.filterCommit.bind(config);
  let swapped = false;
  config.filterCommit = async (...args) => {
    const plan = await filter(...args);
    if (!swapped && plan.checkedReverts?.length) { swapped = true; write(files("v3")); }
    return plan;
  };
  await cycle();
  assert.ok(swapped);
  for (const p of paths) {
    assert.equal(read(p), files("v3")[p]);
    assert.equal(remote(p), files("v2")[p]);
  }
});

const later = { [MAIN]: "different", [MANIFEST]: manifest("v3") };
for (const raced of [MAIN, MANIFEST]) for (const [command, shared, outcome] of [["update-index", "v1", "keeps all of it back"], ["write-tree", "v2", "publishes what was checked, whole"]]) {
  test(`replacing ${raced} between the check and git ${command} ${outcome}`, async t => {
    const { s, dir, read, git, write, cycle, remote } = setup(t), { run, trimmed } = git;
    write({ ...files("v2"), [MANIFEST]: manifest("v2"), [NOTE]: "draft" });
    let swapped = false;
    const racing = call => async (args, opts) => {
      if (!swapped && args[0] === command) {
        swapped = true;
        write({ [raced]: later[raced] });
        s.git(dir, "add", "--", raced);
      }
      return call(args, opts);
    };
    Object.assign(git, { run: racing(run), trimmed: racing(trimmed) });
    await cycle();
    assert.ok(swapped);
    assert.equal(remote(NOTE), "draft");
    for (const p of paths) assert.equal(remote(p), files(shared)[p]);
    assert.equal(remote(MANIFEST), manifest(shared));
    assert.equal(read(raced), later[raced]);
  });
}
