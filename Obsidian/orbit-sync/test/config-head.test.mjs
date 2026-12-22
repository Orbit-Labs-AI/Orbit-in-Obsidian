import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, file, build, syncFile, SYNC, APP } from "./held-device.mjs";

const SNIPPET = ".obsidian/snippets/team.css", THEME = ".obsidian/themes/Team/theme.css";
const base = { [SYNC]: syncFile(["maint"]), [SNIPPET]: ".team{}\n", [THEME]: ".theme{}\n", [APP]: "{\"vimMode\":false}" };
const changed = { [SNIPPET]: ".other{}\n", [THEME]: ".changed{}\n", [APP]: "{\"vimMode\":true}" };

function checkDevice(t) {
  const team = createTeam(base);
  t.after(() => team.cleanup());
  return team;
}

function restored(device) {
  for (const path of Object.keys(changed)) {
    assert.equal(device.read(path), base[path], path);
    assert.equal(device.record()?.paths[path]?.reason, "untrusted", path);
    assert.ok(device.config.problems.has(`untrusted-${path}`), path);
  }
}

test("a fresh clone checks tracked snippets, themes and app settings even with a clean working tree", async t => {
  const team = checkDevice(t);
  team.push("another member changes the team files", changed, "bob");
  const device = team.device("carol");
  await device.config.start();
  restored(device);
});

test("the first check includes a team theme deleted by a member, not only files that still exist", async t => {
  const team = checkDevice(t);
  team.push("a member deletes the theme", { [THEME]: null }, "bob");
  const device = team.device("carol");
  await device.config.start();
  assert.equal(device.read(THEME), base[THEME]);
});

test("a full sync checks a clean external fast-forward without waiting for another Orbit Sync pull", async t => {
  const team = checkDevice(t), device = await team.device("carol").start();
  team.push("another member changes the team files", changed, "bob");
  device.pullOnly();
  await device.cycle();
  restored(device);
  team.push("maintainer update", { [SNIPPET]: ".new{}\n" });
  await device.cycle();
  assert.equal(device.read(SNIPPET), ".new{}\n");
  assert.equal(device.record().paths[SNIPPET], undefined);
});

test("a pull overtaken before its check cannot mark a second external change as checked", async t => {
  const team = checkDevice(t), device = await team.device("carol").start();
  team.push("maintainer changes app settings", { [APP]: changed[APP] });
  const pull = device.pullOnly();
  team.push("another member changes a snippet", { [SNIPPET]: changed[SNIPPET] }, "bob");
  device.pullOnly();
  await device.engine.exclusive(() => device.config.verifyPulledObsidian(pull.changed, pull.before));
  await device.cycle();
  assert.equal(device.read(SNIPPET), base[SNIPPET]);
  assert.equal(device.read(APP), changed[APP]);
});

test("a cached HEAD read is not proof that a pull finished checking the team files before quitting", async t => {
  const team = checkDevice(t), device = await team.device("carol").start();
  team.push("another member changes the team files", changed, "bob");
  device.pullOnly();
  await device.config.readSync();
  await device.restart("engine first");
  restored(device);
});

test("a cold check of unchanged sibling files does not release a build that failed to load", async t => {
  const team = createTeam({ ...base, ...build("alpha", "v1").files });
  t.after(() => team.cleanup());
  const device = team.device("carol"), p = file("alpha");
  const blob = () => team.s.git(device.dir, "rev-parse", `HEAD:${p}`).trim(), disk = blob();
  team.push("only the main file changes", { [p]: "alpha v2\n" });
  device.pullOnly();
  await device.config.readSync();
  await device.config.held.put([[p, { head: blob(), disk, reason: "load-failed", app: device.appVersion }]]);
  device.write(p, "alpha v1\n");
  await device.config.settleConfig();
  assert.equal(device.read(p), "alpha v1\n");
  assert.equal(device.record().paths[p].reason, "load-failed");
});

test("a cold check does not move installed builds when the maintainer history is ambiguous", async t => {
  const team = createTeam({ ...base, ...build("alpha", "v1").files });
  t.after(() => team.cleanup());
  const device = team.device("carol");
  device.write(".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, maintainers: ["previous"] }));
  await device.config.start();
  assert.ok(device.config.problems.has("maintainer-history"));
  assert.equal(device.read(file("alpha")), "alpha v1\n");
  assert.equal(device.config.memo.checked, "");
});

test("checking the committed files at startup leaves uncommitted maintainer edits alone", async t => {
  const team = checkDevice(t), device = team.device("second", { login: "maint" });
  team.push("another member changes the snippet", { [SNIPPET]: changed[SNIPPET] }, "bob");
  device.pullOnly();
  device.write(SNIPPET, ".mine{}\n");
  await device.config.start();
  assert.equal(device.read(SNIPPET), ".mine{}\n");
});
