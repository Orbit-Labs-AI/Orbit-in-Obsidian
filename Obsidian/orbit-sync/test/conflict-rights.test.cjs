"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { VERSIONS, createConflicts } = require("./conflict-vault.cjs");
const { t: say } = require("../../orbit-core/runtime/i18n");
const { rulesFor } = require("../src/protection");
const { parseProtection } = require("../../orbit-core/collab/team-rules");

const CHOICES = { "notes/passage.md": ["keep", "theirs", "both"], "notes/property.md": ["keep", "theirs"], "notes/deleted.md": ["keep", "theirs"], "data/plan.json": ["keep", "theirs"], "img/plan.png": ["keep", "theirs", "both"] };
const refused = (message, values) => ({ message: say(message, values) });
const OWNERS = refused("{owners} in charge of this file: only they can settle this conflict.", { owners: "@anna、@maint" });
const LOADING = refused("Access rules are still loading. Wait a moment and try again.");
const verdict = answer => ({ access: { can: () => answer } });

async function assertNothingSettled(c, message, name = "") {
  for (const [file, choices] of Object.entries(CHOICES)) {
    for (const choice of choices) {
      await assert.rejects(c.choose(file, choice), message, `${name} ${file} ${choice}`);
      assert.equal(c.text(file), VERSIONS[file].ours, `${name} ${file} ${choice}`);
      assert.equal(c.closed(file), false, `${name} ${file} ${choice}`);
    }
  }
  assert.equal(c.text(c.record("img/plan.png").copyPath), VERSIONS["img/plan.png"].theirs);
  assert.deepEqual(c.trashed, []);
}

test("a member who may not change a file can settle none of its conflicts, not even by keeping what is there", async t => {
  for (const reason of ["folder", "protected", "document"]) {
    const c = await createConflicts(t, { identity: verdict({ ok: false, reason, owners: ["anna", "maint"], enforced: true }) });
    await assertNothingSettled(c, OWNERS, reason);
  }
});

test("configuration, update checks and conflict cards all wait for Identity when another window reports it enabled", async () => {
  const sandbox = require("../../orbit-collab-core/test/load.cjs").createSandbox({ Modal: class {} });
  const { ConfigSync } = sandbox.source("orbit-sync/src/config-sync.js");
  const { ConflictStore } = sandbox.source("orbit-sync/src/conflicts.js");
  const enabledPlugins = require("node:vm").runInNewContext('new Set(["orbit-identity"])');
  const plugin = { app: { plugins: { plugins: {}, enabledPlugins } } };
  const config = new ConfigSync(plugin), store = new ConflictStore(plugin);
  const active = async () => [config.identityActive(), config.heldFiles.runs("orbit-identity"), (await store.refusal({ path: "notes/a.md" }))?.reason];
  assert.deepEqual(await active(), [true, true, "loading"]);
  enabledPlugins.clear();
  assert.deepEqual(await active(), [false, false, undefined]);
  plugin.app.plugins.plugins["orbit-identity"] = {};
  assert.deepEqual(await active(), [true, true, "loading"]);
});

test("no conflict is settled while the rules or the member's account are not known yet", async t => {
  await assertNothingSettled(await createConflicts(t, { identity: verdict({ ok: false, reason: "loading", owners: [], enforced: true }) }), LOADING, "loading");
  await assertNothingSettled(await createConflicts(t, { identity: verdict({ ok: false, reason: "unknown", owners: ["maint"], enforced: true }) }), refused("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "unknown");
  const starting = await createConflicts(t);
  starting.app.plugins.enabledPlugins.add("orbit-identity");
  await assertNothingSettled(starting, LOADING, "Orbit Identity has not started");
});

test("a card that opens while the rules are still loading keeps its choices, and a refused one names who is in charge", async t => {
  const answer = async verdictNow => { const c = await createConflicts(t, { identity: verdict(verdictNow) }); return c.store.whyNot(c.record("notes/passage.md")); };
  assert.equal(await answer({ ok: false, reason: "loading", owners: [], enforced: true }), "");
  assert.equal(await answer({ ok: false, reason: "folder", owners: ["anna", "maint"], enforced: true }), OWNERS.message);
});

test("Orbit Sync's own rules decide too, so a conflict is guarded without Orbit Identity", async t => {
  const guarded = rulesFor(parseProtection(JSON.stringify({ schema: 1, paths: ["notes/", "data/", "img/"], allow: [] })), "bob");
  const MAINTAINERS = refused("You may not change this file, so you cannot settle this conflict.");
  await assertNothingSettled(await createConflicts(t, { hooks: { protection: async () => ({ rules: guarded, hold: false }) } }), MAINTAINERS, "protected");
  await assertNothingSettled(await createConflicts(t, { hooks: { protection: async () => ({ rules: guarded, hold: true }) } }), LOADING, "protected, the rules are not certain");
  await assertNothingSettled(await createConflicts(t, { hooks: { protection: async () => { throw new Error("unreadable"); } } }), LOADING, "unreadable protection");
  const rules = Object.fromEntries(["notes/", "data/", "img/"].map(folder => [folder, { owners: ["anna", "maint"], editors: [] }]));
  await assertNothingSettled(await createConflicts(t, { hooks: { access: async () => ({ rules, admins: ["maint"], actor: "bob", key: "1" }) } }), OWNERS, "restricted");
  await assertNothingSettled(await createConflicts(t, { hooks: { access: async () => { throw new Error("unreadable"); } } }), LOADING, "unreadable rules");
});

test("a member with the right to change the file settles its conflict, and so does everybody while no rule is enforced", async t => {
  const rules = { "notes/": { owners: ["anna"], editors: ["bob"] } };
  for (const [name, options] of Object.entries({
    "an editor": { identity: verdict({ ok: true, reason: "", owners: [], enforced: true }), hooks: { protection: async () => null, access: async () => ({ rules, admins: ["maint"], actor: "bob", key: "1" }) } },
    "rules that are only shown": { identity: verdict({ ok: false, reason: "folder", owners: ["anna"], enforced: false }), hooks: { protection: async () => null, access: async () => null } },
  })) {
    const c = await createConflicts(t, options);
    await c.choose("notes/passage.md", "theirs");
    assert.equal(c.text("notes/passage.md"), VERSIONS["notes/passage.md"].theirs, name);
    await c.choose("notes/deleted.md", "theirs");
    assert.deepEqual(c.trashed, ["notes/deleted.md"], name);
  }
});

test("a page whose own properties make the member its owner stays theirs in a restricted folder, for its conflicts too", async t => {
  const rules = { "notes/": { owners: ["anna"], editors: [] } };
  const c = await createConflicts(t, { hooks: { access: async () => ({ rules, admins: ["maint"], actor: "bob", key: "1" }) } });
  c.put("notes/passage.md", c.text("notes/passage.md").replace("status: draft", "status: draft\nOwner: bob"));
  await assert.rejects(c.choose("notes/passage.md", "theirs"), refused("{owners} in charge of this file: only they can settle this conflict.", { owners: "@anna" }), "a property that is not shared yet grants nothing");
  await c.engine.git.run(["commit", "-q", "-a", "-m", "owner"]);
  await c.choose("notes/passage.md", "theirs");
  assert.match(c.text("notes/passage.md"), /on Friday/);
});

test("a record written by hand cannot pass off another file as the other version, to have it read or deleted", async t => {
  const mark = "(conflict maint 2026-12-22 1000)", victims = ["notes/property.md", "notes/deleted.md", `notes/property ${mark}.md`, `img/passage ${mark}.md`, `notes/passage ${mark}.txt`];
  const c = await createConflicts(t);
  for (const victim of victims) if (c.text(victim) === null) c.put(victim, "somebody's page\n");
  const before = victims.map(c.text);
  for (const victim of victims) {
    await c.forge("notes/passage.md", { copyPath: victim });
    await c.choose("notes/passage.md", "keep");
    await c.forge("img/plan.png", { copyPath: victim });
    await assert.rejects(c.choose("img/plan.png", "theirs"), refused("The other version's copy is gone."), victim);
  }
  assert.deepEqual(victims.map(c.text), before);
  assert.deepEqual(c.trashed, []);
  assert.equal(c.text("img/plan.png"), VERSIONS["img/plan.png"].ours);
});
