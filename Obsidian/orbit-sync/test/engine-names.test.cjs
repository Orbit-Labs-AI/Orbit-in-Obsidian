"use strict";
const { test } = require("node:test");
const path = require("node:path");
const assert = require("node:assert/strict");
const { pathClashes } = require("../src/engine");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

test("a nested repository appears once under Not synced without exposing private paths or staging a gitlink", async t => {
  const s = scratchRepos(), nested = "notes/project", hidden = "Private/project";
  t.after(s.cleanup);
  for (const folder of [nested, hidden]) {
    s.git(s.bob, "clone", "-q", s.remote, folder);
    s.write(s.bob, folder + "/plan.md", "not for the team\n");
  }
  s.write(s.bob, "notes/b.md", "ordinary edit\n");
  const engine = engineFor(s, s.bob, { hooks: { privateFolder: () => "Private" } });
  t.after(() => engine.stop());
  await engine.cycle("manual");
  assert.equal(s.remoteText("notes/b.md"), "ordinary edit\n");
  assert.equal(s.git(s.remote, "ls-tree", "collab", "--", nested, hidden), "");
  const skipped = engine.status().skipped;
  assert.equal(skipped.length, 2);
  assert.ok(skipped.some(i => i.path === nested + "/" && i.reason.includes("Git repository")));
  assert.ok(skipped.some(i => i.path === "Private/" && i.reason === "inside the private folder"));
});

const clash = (listed, changed, configDir) => pathClashes(listed, changed, configDir).map(item => [item.path, item.with]);

test("a pulled name that differs from another only in letter case is a clash, at any depth", () => {
  assert.deepEqual(clash([".obsidian/plugins/p/main.js", ".OBSIDIAN/plugins/p/main.js"], [".OBSIDIAN/plugins/p/main.js"]), [[".OBSIDIAN/plugins/p/main.js", ".obsidian"]]);
  assert.deepEqual(clash([".obsidian/plugins/p/main.js", ".obsidian/Plugins/p/main.js"], [".obsidian/Plugins/p/main.js"]), [[".obsidian/Plugins/p/main.js", ".obsidian/plugins"]]);
  assert.deepEqual(clash(["Tools/obsidian/sync.json", "TOOLS/obsidian/sync.json"], ["TOOLS/obsidian/sync.json"]), [["TOOLS/obsidian/sync.json", "Tools/obsidian"]]);
  assert.deepEqual(clash(["Tools/obsidian/sync.json", "TOOLS/obsidian/new.json"], ["TOOLS/obsidian/new.json"]), [["TOOLS/obsidian/new.json", "Tools/obsidian"]], "a new file in a second spelling of the team settings folder");
  assert.deepEqual(clash(["Notes/Plan.md", "Notes/plan.md"], ["Notes/plan.md"]), [["Notes/plan.md", "Notes/Plan.md"]]);
});

test("a pulled name under another spelling of this device's configuration folder is a clash even when the folder is not tracked", () => {
  assert.deepEqual(clash([".Obsidian/plugins/p/main.js"], [".Obsidian/plugins/p/main.js"]), [[".Obsidian/plugins/p/main.js", ".obsidian"]]);
  assert.deepEqual(clash([".OBS/x.json"], [".OBS/x.json"], ".obs"), [[".OBS/x.json", ".obs"]]);
  assert.deepEqual(clash([".obsidian/app.json"], [".obsidian/app.json"]), []);
});

test("names that Mac or Windows store as one through Unicode form, ignored characters, trailing dots or short names are clashes", () => {
  const composed = "Caf" + String.fromCodePoint(0xe9), decomposed = "Cafe" + String.fromCodePoint(0x301);
  assert.equal(clash([`${composed}/a.md`, `${decomposed}/a.md`], [`${decomposed}/a.md`]).length, 1, "NFC and NFD spellings");
  const joiner = String.fromCodePoint(0x200c);
  assert.equal(clash([".obsidian/plugins/p/main.js", `.obsidian/plugins/p${joiner}/main.js`], [`.obsidian/plugins/p${joiner}/main.js`]).length, 1, "a zero-width joiner that HFS+ ignores");
  assert.equal(clash([".obsidian/plugins/p/main.js", ".obsidian/plugins/p./main.js"], [".obsidian/plugins/p./main.js"]).length, 1, "a trailing dot that Windows drops");
  assert.deepEqual(clash([".obsidian/app.json", "OBSIDI~1/plugins/p/main.js"], ["OBSIDI~1/plugins/p/main.js"]), [["OBSIDI~1/plugins/p/main.js", ".obsidian"]], "the Windows short name of .obsidian");
  assert.deepEqual(clash([".obsidian/plugins/orbit-identity/main.js", ".obsidian/plugins/ORBIT-~1/main.js"], [".obsidian/plugins/ORBIT-~1/main.js"]), [[".obsidian/plugins/ORBIT-~1/main.js", ".obsidian/plugins/orbit-identity"]]);
});

test("outside the configuration and team settings folders only a second spelling of the same file is a clash, so a stray folder spelling does not stop the team", () => {
  assert.deepEqual(clash(["Collaboration/state/a.json", "collaboration/old.json", "Collaboration/state/new.json"], ["Collaboration/state/new.json"]), []);
  assert.deepEqual(clash(["Collaboration/catalog.json", "collaboration/catalog.json"], ["Collaboration/catalog.json"]), [["Collaboration/catalog.json", "collaboration/catalog.json"]]);
  assert.deepEqual(clash(["Notes/PLAN~1.md", "Notes/Plan for the year.md"], ["Notes/PLAN~1.md"]), [], "short names are judged only where they reach a protected folder");
});

test("a rename that only changes letter case, a new file beside others and a deletion are no clash", () => {
  assert.deepEqual(clash(["Notes/Plan.md"], ["Notes/Plan.md"]), [], "the old spelling left the tree in the same change");
  assert.deepEqual(clash(["Tools/obsidian/sync.json", "Tools/obsidian/access.json", "notes/x.md"], ["Tools/obsidian/access.json"]), []);
  assert.deepEqual(clash(["Notes/Plan.md", "Notes/plan.md"], []), [], "only what the pull writes is judged");
  assert.deepEqual(clash(["Notes/README~1.md", "Notes/x.md"], ["Notes/README~1.md"]), [], "a short-name shape without a sibling it could stand for");
});

test("a pull that would write a second spelling of a trusted plugin build is refused before Git writes anything, and goes through once the name is removed", async () => {
  const s = scratchRepos();
  try {
    s.commitAs(s.maint, "build", { ".obsidian/plugins/p/main.js": "trusted\n" });
    const engine = engineFor(s, s.maint, { settings: { configDir: ".obsidian" } });
    await engine.cycle("manual");
    const before = s.head(s.maint);
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.write(s.root, "hostile.txt", "hostile\n");
    const blob = s.git(s.bob, "hash-object", "-w", path.join(s.root, "hostile.txt"));
    s.git(s.bob, "update-index", "--add", "--cacheinfo", `100644,${blob.trim()},.OBSIDIAN/plugins/p/main.js`);
    s.git(s.bob, "commit", "-q", "-m", "second spelling");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await engine.cycle("timer");
    assert.equal(engine.status().state, "blocked");
    assert.match(engine.status().detail || "", /\.OBSIDIAN\/plugins\/p\/main\.js ↔ \.obsidian/);
    assert.equal(s.read(s.maint, ".obsidian/plugins/p/main.js"), "trusted\n", "the build on disk is untouched");
    assert.equal(s.head(s.maint), before, "nothing was pulled");
    s.git(s.bob, "rm", "-q", "--cached", "--", ".OBSIDIAN/plugins/p/main.js");
    s.git(s.bob, "commit", "-q", "-m", "remove the second spelling");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await engine.cycle("timer");
    assert.equal(engine.status().state, "synced");
    assert.equal(s.read(s.maint, ".obsidian/plugins/p/main.js"), "trusted\n");
    assert.equal(s.head(s.maint), s.git(s.remote, "rev-parse", "collab").trim());
  } finally { s.cleanup(); }
});
