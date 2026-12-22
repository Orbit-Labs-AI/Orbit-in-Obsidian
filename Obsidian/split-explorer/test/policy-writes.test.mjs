import assert from "node:assert/strict";
import { test } from "node:test";
import { createDevice, identityWith, syncWith, team } from "./vault-device.mjs";

test("a signed-in user in a vault with no team can create and move top-level folders", async t => {
  const d = await createDevice({ identity: identityWith({ actor: "solo", admins: [], managed: false }), files: { "Work/a.md": "a", "Other/b.md": "b" } });
  t.after(() => d.dispose());
  assert.ok(d.plugin.allowRootTarget());
  assert.ok(!d.plugin.createRefusal("folder", d.item("/")));
  await d.on(d.plugin.moveToFolder(d.items("Work"), d.item("Other")));
  assert.equal(d.text("Other/Work/a.md"), "a");
});

test("a team cannot change files or rules with an unknown account or a missing access provider", async t => {
  const { d, policy } = await team(t, { identity: null, enabledPlugins: ["orbit-identity", "orbit-sync"] });
  for (const enabled of [true, false]) {
    if (!enabled) d.app.plugins.enabledPlugins.clear();
    assert.ok(!policy.isMaintainer());
    assert.ok(!policy.mayWriteRules());
    assert.ok(policy.protects("Guides/g.md"));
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

test("unreadable or still-loading policy files never turn a team vault into a solo vault", async t => {
  const { d, policy } = await team(t, { identity: null });
  const read = policy.loadConfigs();
  assert.ok(!policy.allowRootTarget());
  assert.ok(policy.mayChange("edit", d.item("Work/a.md")));
  await d.on(read);
  await d.pull({ "Tools/obsidian/sync.json": "{", "Tools/obsidian/protection.json": "{" });
  assert.ok(!policy.allowRootTarget());
  assert.ok(policy.protects("Guides/g.md"));
});

test("moving, renaming or deleting a folder checks the actual descendants and their destinations, not similar prefixes", async t => {
  const { d, policy, identity } = await team(t, {
    files: {
      "Work/Release/Policy/a.md": "a", "Work/Finance/Payroll/b.md": "b", "Work/Finance2/Payroll/c.md": "c",
      "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, paths: ["work/release/policy/", "Other/Finance2/Payroll/c.md"] }),
    },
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
  policy.protection = null;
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
