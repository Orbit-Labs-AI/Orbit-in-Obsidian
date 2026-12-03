import test from "node:test";
import assert from "node:assert/strict";
import { scratch, countingGit, trust, notices, installWindow, configSyncFor, pluginManager, syncFile, sha256 } from "./config-fixtures.mjs";

const SYNC = "Tools/obsidian/sync.json";
const chainOptions = { syncPaths: [SYNC, "tools/obsidian/sync.json"], configDir: ".obsidian", signersPaths: ["Tools/obsidian/allowed_signers"], manifestPaths: ["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"] };

async function authority(s, dir, extra = {}) {
  const { git } = countingGit(dir, s.env);
  return trust.maintainerAuthority(git, { ...chainOptions, context: { signatures: new Map() }, ...extra });
}

test("a hand-over keeps every file the former maintainer wrote trusted, and judges later commits by the new list", async () => {
  const s = scratch();
  try {
    const app = s.commit(s.maint, "maint sets up the team", { [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
    const handover = s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
    const late = s.commit(s.maint, "the former maintainer edits after the hand-over", { ".obsidian/app.json": "{\"a\":2}" });
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["newmaint"]);
    assert.deepEqual(chain.versions.map(version => version.maintainers), [["maint"], ["newmaint"]]);
    assert.equal(chain.allows({ sha: app, login: "maint" }), true, "made while maint maintained the team");
    assert.equal(chain.allows({ sha: handover, login: "maint" }), true, "the hand-over itself is maint's");
    assert.equal(chain.allows({ sha: late, login: "maint" }), false, "after the hand-over maint is a member");
    const { git } = countingGit(s.maint, s.env);
    const who = await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions);
    assert.equal(who.trusted, false);
    assert.equal(who.sha, app, "the last trusted version is the one maint wrote while maintaining");
  } finally { s.cleanup(); }
});

test("a member's commit of sync.json never becomes the list, whatever it names", async () => {
  const s = scratch();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "mallory names herself", { [SYNC]: syncFile(["mallory"]) }, "mallory");
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["maint"]);
    assert.equal(chain.headTrusted, false, "HEAD holds mallory's version, which is not the team's");
    assert.equal(chain.versions.length, 1);
  } finally { s.cleanup(); }
});

test("a merge that brings back a superseded sync.json is a change the merge's author must be allowed to make", async () => {
  const s = scratch();
  try {
    const v1 = s.commit(s.maint, "team", { [SYNC]: syncFile(["maint", "carol"]) });
    s.commit(s.maint, "carol leaves", { [SYNC]: syncFile(["maint"]) });
    s.git(s.maint, "checkout", "-q", "-b", "old", v1);
    s.commit(s.maint, "carol works on an old branch", { "notes/x.md": "x\n" }, "carol");
    s.git(s.maint, "-c", "user.name=carol", "-c", "user.email=carol@users.noreply.github.com", "merge", "-q", "-s", "ours", "--no-edit", "collab", "-m", "carol merges back her list");
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["maint"], "the rollback does not restore carol");
    assert.equal(chain.headTrusted, false);
    s.git(s.maint, "reset", "-q", "--hard", "HEAD^");
    s.git(s.maint, "merge", "-q", "-s", "ours", "--no-edit", "collab", "-m", "maint restores the old list on purpose");
    const restored = await authority(s, s.maint);
    assert.deepEqual(restored.maintainers, ["maint", "carol"], "a maintainer may bring an old list back");
  } finally { s.cleanup(); }
});

test("configuration committed before the team had a sync.json is judged by the first sync.json's list", async () => {
  const s = scratch();
  try {
    const before = s.commit(s.maint, "early settings", { ".obsidian/core-plugins.json": "{\"graph\":true}" });
    const early = s.commit(s.maint, "a member's early settings", { ".obsidian/app.json": "{}" }, "bob");
    s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]) });
    const chain = await authority(s, s.maint);
    assert.equal(chain.allows({ sha: before, login: "maint" }), true);
    assert.equal(chain.allows({ sha: early, login: "bob" }), false);
  } finally { s.cleanup(); }
});

test("two unrelated first versions of sync.json give no maintainers unless this device knew one of their authors", async () => {
  const s = scratch();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.git(s.maint, "checkout", "-q", "--orphan", "other");
    s.git(s.maint, "rm", "-q", "-r", "--cached", ".");
    s.commit(s.maint, "a second team", { [SYNC]: syncFile(["mallory"]) }, "mallory");
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--allow-unrelated-histories", "-s", "ours", "--no-edit", "other");
    const blind = await authority(s, s.maint);
    assert.equal(blind.ambiguous, true);
    assert.deepEqual(blind.maintainers, []);
    const anchored = await authority(s, s.maint, { anchor: ["maint"] });
    assert.deepEqual(anchored.maintainers, ["maint"]);
  } finally { s.cleanup(); }
});

test("B-sync-b-01: a maintainer hand-over leaves app.json and community-plugins.json on every device and disables nothing", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const main = "console.log('demo');\n";
    s.commit(s.maint, "team", {
      [SYNC]: syncFile(["maint"]),
      ".obsidian/app.json": "{\"vimMode\":false}",
      ".obsidian/community-plugins.json": "[\"demo\"]",
      ".obsidian/plugins/demo/main.js": main,
      ".obsidian/plugins/demo/manifest.json": "{\"id\":\"demo\",\"version\":\"1.0.0\"}",
      "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(main) } } } }),
    });
    s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { git } = countingGit(bob, s.env);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config, adapter } = configSyncFor(bob, { git, login: "bob", plugins });
    await config.readSync();
    config.resolveRole();
    await config.applyAll({ startup: false });
    assert.deepEqual(adapter.removed, [], "nothing is deleted");
    assert.equal(s.read(bob, ".obsidian/app.json"), "{\"vimMode\":false}");
    assert.equal(s.read(bob, ".obsidian/community-plugins.json"), "[\"demo\"]");
    assert.deepEqual(plugins.disabled, [], "no plugin is turned off");
    assert.deepEqual(config.trustedMaintainers(), ["newmaint"]);
    assert.equal(config.role, "member");
  } finally { restore(); s.cleanup(); }
});

test("B-sync-b-02: deleting a plugin manifest file disables no plugin and reports nothing as broken", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const demo = "console.log('demo');\n", other = "console.log('other');\n";
    s.commit(s.maint, "team", {
      [SYNC]: syncFile(["maint"]),
      ".obsidian/community-plugins.json": "[\"demo\",\"other\"]",
      ".obsidian/plugins/demo/main.js": demo,
      ".obsidian/plugins/other/main.js": other,
      "Tools/obsidian/team-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(demo) } } } }),
      "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ plugins: { other: { assets: { "main.js": sha256(other) } } } }),
    });
    s.commit(s.maint, "team-plugins.json moves away", { "Tools/obsidian/team-plugins.json": null });
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { git } = countingGit(bob, s.env);
    const plugins = pluginManager(["demo", "other", "orbit-sync"]);
    const { config } = configSyncFor(bob, { git, login: "bob", plugins });
    await config.readSync();
    config.resolveRole();
    await config.applyCommunity();
    assert.deepEqual(plugins.disabled, []);
    assert.deepEqual([...plugins.enabledPlugins].sort(), ["demo", "orbit-sync", "other"]);
    assert.equal([...config.problems.keys()].some(key => key.startsWith("plugins-")), false, [...config.problems.values()].join("; "));
  } finally { restore(); s.cleanup(); }
});

test("B-sync-b-02: a manifest that no maintainer ever wrote is ignored and reported, and disables no plugin", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const demo = "console.log('demo');\n";
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/community-plugins.json": "[\"demo\"]", ".obsidian/plugins/demo/main.js": demo });
    s.commit(s.maint, "a member writes a manifest", { "Tools/obsidian/team-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": "0".repeat(64) } } } }) }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const carol = s.clone("carol");
    const { git } = countingGit(carol, s.env);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config } = configSyncFor(carol, { git, login: "carol", plugins });
    await config.readSync();
    config.resolveRole();
    await config.applyCommunity();
    assert.deepEqual(plugins.disabled, []);
    assert.ok(config.problems.has("manifest-Tools/obsidian/team-plugins.json"));
  } finally { restore(); s.cleanup(); }
});

test("a team plugin whose build cannot be verified keeps running and is not turned on where it is off", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/community-plugins.json": "[\"demo\",\"fresh\"]", ".obsidian/plugins/demo/main.js": "1\n", ".obsidian/plugins/fresh/main.js": "2\n" });
    s.commit(s.maint, "a member replaces both builds", { ".obsidian/plugins/demo/main.js": "evil\n", ".obsidian/plugins/fresh/main.js": "evil\n" }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const carol = s.clone("carol");
    const { git } = countingGit(carol, s.env);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config } = configSyncFor(carol, { git, login: "carol", plugins });
    await config.readSync();
    config.resolveRole();
    config.verifyPluginBuild = async () => ({ ok: false, reason: "unreadable", unverifiable: true });
    await config.applyCommunity();
    assert.deepEqual(plugins.disabled, [], "the running plugin keeps running");
    assert.deepEqual(plugins.enabled, [], "the plugin that is off stays off");
    assert.ok([...plugins.enabledPlugins].includes("fresh"), "the team's list stays Obsidian's list, so a save rewrites nothing");
    assert.match(config.problems.get("plugins-unverified"), /fresh/);
  } finally { restore(); s.cleanup(); }
});

test("a pulled configuration file that no maintainer ever wrote stays on disk, held and reported, never deleted", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "bob shares his app settings", { ".obsidian/app.json": "{\"bob\":true}" }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const carol = s.clone("carol");
    const { git } = countingGit(carol, s.env);
    const { config, adapter } = configSyncFor(carol, { git, login: "carol" });
    notices.length = 0;
    const rolled = await config.verifyPulledObsidian([".obsidian/app.json"], "");
    assert.deepEqual(rolled, [".obsidian/app.json"], "held from this device's commits");
    assert.deepEqual(adapter.removed, []);
    assert.equal(s.read(carol, ".obsidian/app.json"), "{\"bob\":true}");
    assert.ok(config.rolledBack.has(".obsidian/app.json"));
    assert.match(config.problems.get("untrusted-.obsidian/app.json"), /bob/);
  } finally { restore(); s.cleanup(); }
});

test("B-sync-b-03: a hook that runs before the device state is read never makes an unverified sync.json the trusted list", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "mallory names herself", { [SYNC]: syncFile(["mallory"]) }, "mallory");
    s.git(s.maint, "push", "-q", "origin", "collab");
    for (const known of [["maint"], null]) {
      const bob = s.clone(known ? "bob" : "dave");
      if (known) s.write(bob, ".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: known, appearance: null }));
      const { git } = countingGit(bob, s.env);
      const { config } = configSyncFor(bob, { git, login: known ? "bob" : "dave" });
      config.running = false;
      await config.filterCommit([".obsidian/app.json"]);
      await config.readSync();
      assert.deepEqual(config.trustedMaintainers(), ["maint"], known ? "a device that knew the list" : "a fresh device follows the chain from the first sync.json");
      assert.deepEqual(config.state.maintainers, ["maint"]);
    }
  } finally { restore(); s.cleanup(); }
});

test("a signature counts only for the commit's own author, so a member whose key is listed cannot sign a change as a maintainer", async () => {
  const s = scratch();
  try {
    const { execFileSync } = await import("node:child_process");
    const fs = await import("node:fs");
    const keyOf = name => { const key = `${s.root}/${name}_key`; execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" }); return key; };
    const maintKey = keyOf("maint"), carolKey = keyOf("carol");
    const line = (principal, key) => `${principal} namespaces="git" ${fs.readFileSync(`${key}.pub`, "utf8").trim()}\n`;
    const signedBy = key => ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`];
    const commitSigned = (key, message, files, author = null) => {
      for (const [rel, content] of Object.entries(files)) s.write(s.maint, rel, content);
      s.git(s.maint, "add", "-A");
      s.git(s.maint, ...signedBy(key), "commit", "-q", "-S", "-m", message, ...(author ? ["--author", author] : []));
      return s.git(s.maint, "rev-parse", "HEAD").trim();
    };
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
    commitSigned(maintKey, "signatures from now on", { "Tools/obsidian/allowed_signers": line("maint@users.noreply.github.com", maintKey) + line("123+carol@users.noreply.github.com", carolKey) });
    const forgedList = commitSigned(carolKey, "carol signs as maint", { [SYNC]: syncFile(["maint", "carol"]) }, "maint <maint@users.noreply.github.com>");
    const forgedApp = commitSigned(carolKey, "carol signs a setting as maint", { ".obsidian/app.json": "{\"a\":2}" }, "maint <maint@users.noreply.github.com>");
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["maint"], "the list carol signed in maint's name is no version");
    assert.equal(chain.allows({ sha: forgedList, login: "maint" }), true, "maint was in force at that commit; the signature decides, not the list");
    const { git } = countingGit(s.maint, s.env);
    const who = await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions);
    assert.equal(who.trusted, false, "a setting carol signed in maint's name is not trusted");
    assert.notEqual(who.sha, forgedApp);
    commitSigned(maintKey, "dave joins, signed by maint", { [SYNC]: syncFile(["maint", "dave"]) });
    const genuine = await authority(s, s.maint);
    assert.deepEqual(genuine.maintainers, ["maint", "dave"], "maint's own signature still counts");
  } finally { s.cleanup(); }
});

function signingScratch() {
  const s = scratch();
  const keys = {};
  const keyOf = async name => {
    const { execFileSync } = await import("node:child_process");
    const key = `${s.root}/${name}_key`;
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" });
    return (keys[name] = key);
  };
  const line = async (principal, key) => `${principal} ${(await import("node:fs")).readFileSync(`${key}.pub`, "utf8").trim()}\n`;
  const commitAs = async (files, { key = null, author = null, message = "change", date = null } = {}) => {
    for (const [rel, content] of Object.entries(files)) {
      if (content === null) s.git(s.maint, "rm", "-q", "--", rel); else s.write(s.maint, rel, content);
    }
    s.git(s.maint, "add", "-A");
    const { execFileSync } = await import("node:child_process");
    const env = date ? { ...s.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : s.env;
    execFileSync("git", [...(key ? ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`] : []), "commit", "-q", ...(key ? ["-S"] : ["--no-gpg-sign"]), "-m", message,
      ...(author ? ["--author", author] : [])], { cwd: s.maint, env, stdio: "pipe" });
    return s.git(s.maint, "rev-parse", "HEAD").trim();
  };
  const signers = async () => {
    const { git } = countingGit(s.maint, s.env);
    const first = await trust.maintainerChain(git, { ...chainOptions, context: { signatures: new Map() }, signers: null });
    return trust.loadSigners(git, first, [], { ...chainOptions, context: { signatures: new Map() } });
  };
  return { s, keyOf, line, commitAs, signers };
}

test("once signing is active, a forged unsigned commit that deletes, empties, replaces or extends allowed_signers changes nothing", async () => {
  const forged = "maint <maint@users.noreply.github.com>";
  for (const change of ["delete", "empty", "replace", "extend"]) {
    const { s, keyOf, line, commitAs, signers } = signingScratch();
    try {
      const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
      const listed = await line("maint@users.noreply.github.com", maintKey);
      await commitAs({ [SYNC]: syncFile(["maint"]) });
      await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "signatures from now on" });
      const bobLine = await line("maint@users.noreply.github.com", bobKey);
      const next = { delete: null, empty: "", replace: bobLine, extend: listed + bobLine }[change];
      const forgedSha = await commitAs({ "Tools/obsidian/allowed_signers": next }, { author: forged, message: `forged ${change}` });
      const state = await signers();
      assert.equal(state.active, true, change);
      assert.equal(state.compromised, false, change);
      assert.equal(state.text, listed, `${change}: the maintainer's signed version stays in force`);
      assert.ok(state.ignored.includes(forgedSha), `${change}: the forged version is reported`);
      await commitAs({ ".obsidian/app.json": "{\"a\":1}" }, { key: maintKey, message: "maintainer setting, signed" });
      const chain = await authority(s, s.maint);
      const { git } = countingGit(s.maint, s.env);
      assert.equal((await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions)).trusted, true, `${change}: maintainer commits still count`);
      if (change === "replace" || change === "extend") {
        await commitAs({ ".obsidian/app.json": "{\"a\":2}" }, { key: bobKey, author: forged, message: "bob signs as maint" });
        const after = await authority(s, s.maint);
        assert.equal((await trust.authorship(git, ".obsidian/app.json", after, [], null, chainOptions)).trusted, false, `${change}: bob's key signs nothing`);
      }
    } finally { s.cleanup(); }
  }
});

test("a change of the signers file counts only when a key of the version before it signs it, so a rotated-out key signs nothing more", async () => {
  const { s, keyOf, line, commitAs, signers } = signingScratch();
  try {
    const oldKey = await keyOf("old"), newKey = await keyOf("new");
    const oldLine = await line("maint@users.noreply.github.com", oldKey), newLine = await line("maint@users.noreply.github.com", newKey);
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    await commitAs({ "Tools/obsidian/allowed_signers": oldLine }, { key: oldKey, message: "activate" });
    const unsignedRotation = await commitAs({ "Tools/obsidian/allowed_signers": newLine }, { key: newKey, message: "rotation signed only by the new key" });
    assert.equal((await signers()).text, oldLine, "the new key is not yet listed, so it cannot sign its own admission");
    assert.ok((await signers()).ignored.includes(unsignedRotation));
    await commitAs({ "Tools/obsidian/allowed_signers": oldLine + newLine }, { key: oldKey, message: "admit the new key" });
    await commitAs({ "Tools/obsidian/allowed_signers": newLine }, { key: newKey, message: "retire the old key" });
    assert.equal((await signers()).text, newLine);
    await commitAs({ ".obsidian/app.json": "{\"a\":3}" }, { key: oldKey, message: "signed with the retired key" });
    const chain = await authority(s, s.maint);
    const { git } = countingGit(s.maint, s.env);
    assert.equal((await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions)).trusted, false);
  } finally { s.cleanup(); }
});

test("after the activation, a file the maintainer wrote before it stays trusted, so a forged change of it falls back to that version", async () => {
  const { s, keyOf, line, commitAs } = signingScratch();
  try {
    const key = await keyOf("maint");
    const before = await commitAs({ [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
    await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", key) }, { key, message: "activate" });
    const { git } = countingGit(s.maint, s.env);
    let who = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint), [], null, chainOptions);
    assert.equal(who.trusted, true, "written before the activation and still trusted");
    await commitAs({ ".obsidian/app.json": "{\"a\":2}" }, { author: "maint <maint@users.noreply.github.com>", message: "forged after the activation" });
    who = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint), [], null, chainOptions);
    assert.equal(who.trusted, false);
    assert.equal(who.sha, before, "the version to restore is the maintainer's from before the activation");
  } finally { s.cleanup(); }
});

test("a forged signers version dated before the activation is still judged after it, by the order of the history, not by its date", async () => {
  const { s, keyOf, line, commitAs, signers } = signingScratch();
  try {
    const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
    const listed = await line("maint@users.noreply.github.com", maintKey);
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "activate" });
    const backdated = await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", bobKey) },
      { key: bobKey, author: "maint <maint@users.noreply.github.com>", message: "backdated", date: "2001-01-01T00:00:00Z" });
    const state = await signers();
    assert.equal(state.text, listed);
    assert.ok(state.ignored.includes(backdated));
  } finally { s.cleanup(); }
});

test("a signer's principal binds to a commit through the author's address, the login or a noreply address of that login", () => {
  const author = { email: "maint@users.noreply.github.com", login: "maint" };
  assert.equal(trust.principalBinds("maint@users.noreply.github.com", author), true);
  assert.equal(trust.principalBinds("42+Maint@users.noreply.github.com", author), true, "the numbered noreply form and any letter case");
  assert.equal(trust.principalBinds("maint", author), true, "the bare login");
  assert.equal(trust.principalBinds("carol@users.noreply.github.com,maint", author), true, "one of several principals of a key");
  assert.equal(trust.principalBinds("work@example.com", { email: "work@example.com", login: "maint" }), true, "the commit's own address");
  assert.equal(trust.principalBinds("carol@users.noreply.github.com", author), false);
  assert.equal(trust.principalBinds("maint@example.com", author), false, "another domain is another person");
  assert.equal(trust.principalBinds("", author), false);
  assert.equal(trust.principalBinds(null, author), false, "no good signature");
  assert.equal(trust.principalBinds("maint", null), false, "no known author");
  assert.deepEqual(trust.signaturePrincipals('Good "git" signature for a b@x with ED25519 key SHA256:abc\nGood "git" signature with ED25519 key SHA256:def\nNo principal matched.'), ["a b@x"], "a key without a principal yields none");
});

test("once allowed_signers is active, an unsigned sync.json change is no version, and the unsigned ones made before stay valid", async () => {
  const s = scratch();
  try {
    const { execFileSync } = await import("node:child_process");
    const fs = await import("node:fs");
    const key = `${s.root}/maint_key`;
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "maint", "-f", key], { stdio: "pipe" });
    const signed = ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`];
    s.commit(s.maint, "team before signatures", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "carol joins, unsigned", { [SYNC]: syncFile(["maint", "carol"]) });
    s.write(s.maint, "Tools/obsidian/allowed_signers", `maint@users.noreply.github.com namespaces="git" ${fs.readFileSync(`${key}.pub`, "utf8").trim()}\n`);
    s.git(s.maint, "add", "-A");
    s.git(s.maint, ...signed, "commit", "-q", "-S", "-m", "signatures from now on");
    s.write(s.maint, SYNC, syncFile(["maint", "carol", "dave"]));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "dave joins, unsigned");
    const unsignedLater = await authority(s, s.maint);
    assert.deepEqual(unsignedLater.maintainers, ["maint", "carol"], "the unsigned change after the activation is ignored");
    s.write(s.maint, SYNC, syncFile(["maint", "dave"]));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, ...signed, "commit", "-q", "-S", "-m", "carol leaves, dave joins, signed");
    const signedLater = await authority(s, s.maint);
    assert.deepEqual(signedLater.maintainers, ["maint", "dave"]);
  } finally { s.cleanup(); }
});
