"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

const FILES = {
  "Collaboration/store.json": "{\"schema\":1}\n",
  "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["carol"] }),
  "Notes/Plan.md": "Text\n",
};
const NO_GIT = "Cannot read this vault's Git repository. Git must be installed and the vault must be a repository.";

async function signedIn(t, options = {}) {
  const host = await createIdentityHost({ login: "alice", files: FILES, ...options });
  t.after(() => host.plugin.unload());
  host.warnings = [];
  await host.plugin.onload();
  host.plugin.logger.warn = (event, data) => host.warnings.push([event, data]);
  await host.layout();
  await host.plugin.access.ready();
  await host.clock.advance(2000);
  assert.equal(host.plugin.getActor(), options.signedOut ? null : "alice");
  return host;
}
const locked = host => host.plugin.access.editRefusal("Notes/Plan.md") !== null;

test("changes in conditional, nested, missing, system and worktree configs invalidate the login even on a plain focus", async t => {
  const { execFileSync } = require("node:child_process");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orbit-git-account-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { identityStamp } = loadLocal(path.resolve(__dirname, "../../orbit-core/node/git-config-stamp.js"), {});
  const vault = path.join(root, "work", "vault"), system = path.join(root, "system");
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_SYSTEM: system, GIT_CONFIG_GLOBAL: path.join(root, "global") };
  const git = (...args) => execFileSync("git", ["-C", vault, ...args], { env, encoding: "utf8" }).trim();
  const mail = login => `1+${login}@users.noreply.github.com`;
  const write = (file, login) => fs.writeFileSync(file, "[user]\n email = " + mail(login) + "\n");
  fs.mkdirSync(vault, { recursive: true });
  git("init", "-q");
  git("config", "extensions.worktreeConfig", "true");
  write(system, "alice");
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[includeIf "gitdir:~/work/"]\n path = "~/work/nested file" # home\n');
  fs.writeFileSync(path.join(root, "work/nested file"), "[include]\n path = target\n");
  const target = path.join(root, "work/target");
  let previous = await identityStamp(vault, { env });
  const statOnly = { stat: fs.promises.stat, readFile() { throw new Error("an unchanged config was read again"); } };
  assert.equal(await identityStamp(vault, { env, files: statOnly }), previous);
  const h = await signedIn(t, { stamp: previous });
  const verify = async login => {
    assert.equal(git("config", "--get", "user.email"), mail(login));
    const stamp = await identityStamp(vault, { env });
    assert.notEqual(stamp, previous);
    assert.equal(stamp.includes(mail(login)), false);
    previous = stamp;
    Object.assign(h.state, { stamp, login });
    const before = h.state.identityReads;
    for (let i = 0; i < 2; i++) {
      h.windowHandlers.get("focus")();
      await h.plugin.identityCheck;
      assert.equal(h.plugin.getActor(), login);
    }
    assert.equal(h.state.identityReads - before, 1);
  };
  write(target, "bob");
  await verify("bob");
  write(target, "bob-at-work");
  await verify("bob-at-work");
  fs.unlinkSync(target);
  await verify("alice");
  write(system, "alice-second");
  await verify("alice-second");
  write(path.join(vault, ".git/config.worktree"), "carol");
  await verify("carol");
});

test("Identity carries the decision's final page check through to the tie-break write", async t => {
  const { plugin } = await signedIn(t);
  plugin.journal.tiebreak = (id, choice, options) => options?.beforeWrite?.();
  await assert.rejects(plugin.api.tiebreak("vote", "b", { beforeWrite() { throw new Error("Page deleted"); } }), /Page deleted/);
});

test("a Git call that fails leaves the member signed in and the notes editable while the Git configuration is the same", async t => {
  const host = await signedIn(t);
  host.state.identityFailure = NO_GIT;
  await host.plugin.refresh({ identity: true, journal: false });
  assert.equal(host.plugin.getActor(), "alice");
  assert.equal(locked(host), false);
  assert.deepEqual(host.plugin.problems(), []);
  await host.clock.advance(3600000);
  assert.equal(host.plugin.getActor(), "alice");
  assert.deepEqual(host.warnings.filter(([event]) => event === "identity.read-failed").map(([, data]) => data.kept), [true], "an hour of failures is reported once");
});

test("a changed Git configuration that cannot be read signs the member out, and Orbit reads it again by itself until it can", async t => {
  const host = await signedIn(t), before = host.state.identityReads, reads = () => host.state.identityReads - before;
  Object.assign(host.state, { stamp: "stamp-2", login: "alice-at-work", identityFailure: NO_GIT });
  host.windowHandlers.get("focus")();
  await host.plugin.identityCheck;
  assert.equal(host.plugin.getActor(), null);
  assert.equal(locked(host), true);
  assert.match(host.plugin.problems().join(" "), /Git must be installed/);
  assert.equal(reads(), 1);
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(reads(), 2);
  host.state.identityFailure = null;
  await host.clock.advance(30000);
  await host.settle();
  assert.equal(reads(), 3);
  assert.equal(host.plugin.getActor(), "alice-at-work");
  assert.equal(locked(host), false);
  assert.deepEqual(host.plugin.problems(), []);
  await host.clock.advance(3600000);
  assert.equal(reads(), 3);
});

test("a member who switches accounts while Git is being asked creates no note under the old account", async t => {
  const host = await signedIn(t);
  host.state.identityHook = () => {
    Object.assign(host.state, { identityHook: null, stamp: "stamp-2", login: "bob" });
    throw new Error(NO_GIT);
  };
  await assert.rejects(host.plugin.createAttributedNote("Notes/New.md", "alice"), /Git must be installed/);
  assert.equal(host.vault.files.has("Notes/New.md"), false);
  assert.equal(host.plugin.getActor(), null);
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(host.plugin.getActor(), "bob");
});

test("an account that Git named just before its configuration changed is not used: Git is asked again", async t => {
  const host = await signedIn(t), before = host.state.identityReads;
  host.state.identityHook = () => { if (host.state.stamp === "stamp-1") host.state.stamp = "stamp-2"; else host.state.login = "bob"; };
  await host.plugin.refresh({ identity: true, journal: false });
  assert.equal(host.state.identityReads - before, 2);
  assert.equal(host.plugin.getActor(), "bob");
  let turn = 2;
  host.state.identityHook = () => { host.state.stamp = `stamp-${++turn}`; };
  await assert.rejects(host.plugin.refresh({ identity: true, journal: false }), /changed while Orbit was reading it/);
  assert.equal(host.plugin.getActor(), null, "a configuration that never rests names nobody");
  host.state.identityHook = null;
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(host.plugin.getActor(), "bob");
});

test("a member whose Git configuration could not be looked at for a moment is signed in again without doing anything", async t => {
  const host = await signedIn(t);
  Object.assign(host.state, { stampFailure: "EMFILE: too many open files", identityFailure: NO_GIT });
  await assert.rejects(host.plugin.refresh({ identity: true, journal: false }), /Git must be installed/);
  assert.equal(host.plugin.getActor(), null);
  Object.assign(host.state, { stampFailure: null, identityFailure: null });
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(host.plugin.getActor(), "alice");
});

test("without a configuration stamp only a repository Git answered for once is asked again after a failure", async t => {
  const absent = await signedIn(t, { stamp: "", signedOut: true, login: null }), before = absent.state.identityReads;
  absent.state.identityFailure = NO_GIT;
  await absent.plugin.refresh({ identity: true, journal: false }).catch(() => {});
  await absent.clock.advance(3600000);
  assert.equal(absent.state.identityReads - before, 1);

  const host = await signedIn(t, { stamp: "" });
  host.state.identityFailure = NO_GIT;
  await assert.rejects(host.plugin.refresh({ identity: true, journal: false }), /Git must be installed/);
  assert.equal(host.plugin.getActor(), null);
  host.state.identityFailure = null;
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(host.plugin.getActor(), "alice");
});

test("a repository that cannot be looked at is never taken for a vault without one", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-identity-read-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { identityStamp } = loadLocal(path.resolve(__dirname, "../../orbit-core/node/git-config-stamp.js"), {});
  const env = { HOME: path.join(root, "home") }, vault = path.join(root, "vault"), work = path.join(root, "work");
  const failing = (operation, wanted, code) => ({
    ...fs.promises, [operation]: async (file, ...rest) => { if (file.endsWith(wanted)) throw Object.assign(new Error(code), { code }); return fs.promises[operation](file, ...rest); },
  });
  for (const folder of [path.join(vault, ".git", "worktrees", "work"), work]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(vault, ".git", "config"), "[user]\n");
  fs.writeFileSync(path.join(vault, ".git", "worktrees", "work", "commondir"), "../..\n");
  fs.writeFileSync(path.join(work, ".git"), `gitdir: ${path.join(vault, ".git", "worktrees", "work")}\n`);
  const known = await identityStamp(vault, { env });
  assert.notEqual(known, "");
  assert.notEqual(await identityStamp(work, { env }), "");
  for (const [base, operation, wanted] of [
    [vault, "stat", ".git"], [vault, "stat", path.join(".git", "config")], [work, "readFile", ".git"], [work, "readFile", "commondir"],
  ]) {
    await assert.rejects(identityStamp(base, { env, files: failing(operation, wanted, "EMFILE") }), { code: "EMFILE" }, `${operation} ${wanted}`);
  }
  assert.equal(await identityStamp(root, { env }), "", "no repository here");
  assert.equal(await identityStamp(vault, { env, files: failing("stat", path.join(".git", "config"), "ENOENT") }), "");
  assert.equal(await identityStamp(vault, { env, files: failing("stat", ".gitconfig", "EACCES") }), known, "Git reads on without a user configuration it may not open");
});

test("a failed Git read keeps the account only until Git answers without a GitHub address", async t => {
  const host = await signedIn(t);
  host.state.identityFailure = NO_GIT;
  await host.plugin.refresh({ identity: true, journal: false });
  assert.equal(host.plugin.getActor(), "alice");
  Object.assign(host.state, { login: null, identityFailure: null });
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(host.plugin.getActor(), null);
});

test("a login that depends on the branch is read again after a switch of branches", async t => {
  const { execFileSync } = require("node:child_process");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orbit-git-branch-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { identityStamp } = loadLocal(path.resolve(__dirname, "../../orbit-core/node/git-config-stamp.js"), {});
  const vault = path.join(root, "vault"), env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => execFileSync("git", ["-C", vault, ...args], { env, encoding: "utf8" }).trim();
  fs.mkdirSync(vault);
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(root, ".gitconfig"), '[user]\n email = alice\n[includeIf "onbranch:work"]\n path = work\n');
  fs.writeFileSync(path.join(root, "work"), "[user]\n email = bob\n");
  const before = await identityStamp(vault, { env });
  assert.equal(git("config", "user.email"), "alice");
  git("symbolic-ref", "HEAD", "refs/heads/work");
  assert.equal(git("config", "user.email"), "bob");
  assert.ok(before && before !== await identityStamp(vault, { env }));
});
