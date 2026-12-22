import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { configSyncFor, dropUnsavedMemos, installWindow, pluginManager, require, syncFile, trust } from "./config-fixtures.mjs";

const { scratchRepos, engineFor, gitCalls } = require("./engine-helpers.cjs");
installWindow();

const TEAM = "Tools/obsidian", SYNC = `${TEAM}/sync.json`, PROTECTION = `${TEAM}/protection.json`, ACCESS = `${TEAM}/access.json`;
const GUIDE = "Guides/a.md", MONEY = "Finance/b.md", NOTE = "notes/a.md", DIARY = "Private/diary.md";
const MEMBERS = ["maint", "bob", "alice"].map(id => ({ id, label: id }));
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const protection = (paths = ["Tools/", "Guides/"], extra = {}) => json({ schema: 1, paths, allow: [], privateFolder: "Private", ...extra });
const access = (rules = { "Finance/": { owners: ["alice"], editors: [] } }, extra = {}) => json({ schema: 1, enforce: true, rules, ...extra });
const DAMAGED = '{ "schema": 1, "paths": ["Tools/" }\n';
const HOOK = ".git/hooks/pre-commit", SIGNERS = `${TEAM}/allowed_signers`, PIN = "orbit-sync/signers-pin.json";

function team(t, files = {}) {
  const s = scratchRepos("orbit-team-rules-");
  t.after(() => { dropUnsavedMemos(); trust.clearTrustCaches(); s.cleanup(); });
  s.commitAs(s.maint, "the team's files", { [SYNC]: syncFile(["maint"]), [PROTECTION]: protection(), [ACCESS]: access(), [GUIDE]: "guide\n", [MONEY]: "numbers\n", ...files });
  return s;
}

function device(s, login, { folder = s[login], members = MEMBERS } = {}) {
  const calls = [], faults = { failing: null }, plain = gitCalls(s.env, folder, calls), notices = [];
  const run = async (args, options) => { await faults.before?.(args); if (faults.failing?.(args, options)) throw Object.assign(new Error(`Git timed out: git ${args[0]}`), { name: "GitError", code: "TIMEOUT" }); return plain.run(args, options); };
  const git = { ...plain, run, text: async (...a) => (await run(...a)).stdout.toString("utf8"), trimmed: async (...a) => (await git.text(...a)).trim(), fields: async (...a) => (await git.text(...a)).split("\0").filter(Boolean) };
  let config = null;
  const hook = (name, fallback) => (...args) => config?.[name]?.(...args) || fallback;
  const engine = engineFor(s, folder, { git, hooks: {
    protection: hook("protection", null), privateFolder: hook("privateFolder", ""), access: hook("access", null), accessFallback: hook("accessFallback", null), accessAudit: hook("accessAudit", null),
    accessContext: () => ({ memberRoot: "", members, key: "" }), filterCommit: (paths, options) => config.filterCommit(paths, options), afterRevert: paths => config.afterRevert(paths),
    afterCommit: (staged, detail) => { void config.afterCommit(staged, detail); }, afterIntegrate: info => config.afterIntegrate(info.changed, info.before), verifyObsidian: info => config.verifyPulledObsidian(info.changed, info.before),
    members: () => members, onAccessHeld: info => notices.push(info),
  } });
  const start = () => {
    engine.stop();
    ({ config } = configSyncFor(folder, { git, login, members, engine, plugins: pluginManager() }));
    for (const field of ["lastAccessGuard", "accessGuardNow"]) engine[field] = null;
  };
  start();
  return {
    engine, faults, notices, calls,
    get config() { return config; },
    restart() { trust.clearTrustCaches(); start(); },
    write: (file, text) => s.write(folder, file, text),
    async sync() { engine.dirty = true; await engine.cycle("manual"); return engine.status(); },
    pull: () => s.git(folder, "pull", "-q", "--ff-only", "origin", "collab"),
    problem: key => config.problems.get(key) || "",
    held: () => engine.status().heldAccess.map(item => item.path).sort(),
    skipped: () => Object.fromEntries(engine.status().skipped.map(item => [item.path, item.reason])),
  };
}
const joined = async (s, login = "bob") => { const box = device(s, login); box.pull(); await box.sync(); return box; };
function signs(s, folder, name) {
  const key = path.join(s.root, `${name}_key`);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" });
  for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", key], ["commit.gpgsign", "true"]]) s.git(folder, "config", option, value);
  return `maint@users.noreply.github.com ${fs.readFileSync(`${key}.pub`, "utf8").split(" ").slice(0, 2).join(" ")}\n`;
}
function twoSigners(s) {
  const desktop = s.clone("desktop"), laptopKey = signs(s, s.maint, "laptop"), desktopKey = signs(s, desktop, "desktop");
  for (const [option, value] of [["user.name", "maint"], ["user.email", "maint@users.noreply.github.com"]]) s.git(desktop, "config", option, value);
  s.write(desktop, SIGNERS, desktopKey);
  s.git(desktop, "add", "-A");
  s.git(desktop, "commit", "-q", "-m", "signers from the desktop");
  s.commitAs(s.maint, "signers from the laptop", { [SIGNERS]: laptopKey });
  s.git(desktop, "fetch", "-q", "origin");
  s.git(desktop, "merge", "-q", "-s", "ours", "-m", "both", "origin/collab");
  s.write(desktop, SIGNERS, laptopKey + desktopKey);
  s.git(desktop, "commit", "-q", "-a", "--amend", "--no-edit");
  s.git(desktop, "push", "-q", "origin", "collab");
}
function secondBeginning(s, author, files) {
  const folder = s.clone(`beginning-${author}`);
  for (const [option, value] of [["user.name", author], ["user.email", `${author}@users.noreply.github.com`]]) s.git(folder, "config", option, value);
  s.git(folder, "checkout", "-q", "--orphan", "beginning");
  s.git(folder, "rm", "-rfq", ".");
  for (const [file, text] of Object.entries(files)) s.write(folder, file, text);
  s.git(folder, "add", "-A");
  s.git(folder, "commit", "-q", "-m", "another beginning");
  return folder;
}
const until = async ok => { for (let turn = 0; turn < 200 && !ok(); turn += 1) await new Promise(resolve => setTimeout(resolve, 10)); assert.ok(ok(), `never came true: ${ok}`); };

describe("The team's rules are those of the version that is checked out, whoever brought it", () => {
  for (const how of ["Orbit Sync", "git pull in a terminal"]) {
    it(`stricter rules that ${how} brings hold a member's changes`, async t => {
      const s = team(t, { [PROTECTION]: protection(["Tools/"]), [ACCESS]: access({}, { enforce: false }) }), bob = await joined(s);
      s.commitAs(s.maint, "stricter rules", { [PROTECTION]: protection(), [ACCESS]: access() });
      if (how === "Orbit Sync") await bob.sync(); else bob.pull();
      bob.write(GUIDE, "bob rewrote the guide\n");
      bob.write(MONEY, "bob changed the numbers\n");
      await bob.sync();
      assert.deepEqual([s.remoteText(GUIDE), s.remoteText(MONEY)], ["guide\n", "numbers\n"]);
      assert.deepEqual([bob.held(), bob.engine.status().kept?.count], [[MONEY], 1]);
    });
  }

  it("a right that arrives with git pull in a terminal lets the held change out at the next sync", async t => {
    const s = team(t), bob = await joined(s);
    bob.write(MONEY, "bob changed the numbers\n");
    await bob.sync();
    assert.deepEqual([bob.held(), s.remoteText(MONEY)], [[MONEY], "numbers\n"]);
    s.commitAs(s.maint, "bob may edit", { [ACCESS]: access({ "Finance/": { owners: ["alice"], editors: ["bob"] } }) });
    bob.pull();
    await bob.sync();
    assert.deepEqual([bob.held(), s.remoteText(MONEY)], [[], "bob changed the numbers\n"]);
  });

  it("a member whom git pull in a terminal takes off the maintainers' list keeps no maintainer's rights", async t => {
    const s = team(t, { [SYNC]: syncFile(["maint", "bob"]) }), bob = await joined(s);
    assert.equal(bob.config.role, "maintainer");
    s.commitAs(s.maint, "bob no longer maintains", { [SYNC]: syncFile(["maint"]) });
    bob.pull();
    bob.write(GUIDE, "bob rewrote the guide\n");
    await bob.sync();
    assert.deepEqual([bob.config.role, s.remoteText(GUIDE)], ["member", "guide\n"]);
  });

  it("the commit hook follows rules that arrive with git pull in a terminal, also when nothing else changed", async t => {
    const s = team(t, { [PROTECTION]: protection(["Tools/"], { gitHook: true }) }), bob = await joined(s), hook = path.join(s.bob, HOOK);
    bob.write(NOTE, "changed\n");
    await bob.sync();
    await until(() => fs.existsSync(hook));
    assert.doesNotMatch(fs.readFileSync(hook, "utf8"), /guides/);
    s.commitAs(s.maint, "stricter rules", { [PROTECTION]: protection(undefined, { gitHook: true }) });
    bob.pull();
    await bob.sync();
    await until(() => /guides/.test(fs.readFileSync(hook, "utf8")));
  });

  it("an answer that was read before new rules arrived is never taken for them", async t => {
    const s = team(t, { [ACCESS]: access({}, { enforce: false }) }), bob = await joined(s);
    s.commitAs(s.maint, "a team setting", { [ACCESS]: access({ "Legal/": { owners: ["alice"], editors: [] } }, { enforce: false }) });
    bob.pull();
    let release, reached;
    const held = new Promise(resolve => { release = resolve; }), arrived = new Promise(resolve => { reached = resolve; });
    bob.faults.before = async args => { if (args[0] === "show" && String(args[1]).endsWith(ACCESS)) { bob.faults.before = null; reached(); await held; } };
    await bob.config._readyRole();
    const slow = bob.config.accessFile();
    await arrived;
    s.commitAs(s.maint, "stricter rules", { [ACCESS]: access() });
    bob.pull();
    release();
    await slow;
    bob.write(MONEY, "bob changed the numbers\n");
    await bob.sync();
    assert.deepEqual([bob.held(), s.remoteText(MONEY)], [[MONEY], "numbers\n"]);
  });

  it("a cycle after an own commit reads no rule file again", async t => {
    const s = team(t), bob = await joined(s);
    for (const text of ["one\n", "two\n"]) { bob.write(NOTE, text); await bob.sync(); }
    bob.calls.length = 0;
    await bob.sync();
    await bob.sync();
    const named = bob.calls.map(args => args.join(" "));
    assert.deepEqual(named.filter(line => /^show /.test(line)), []);
    assert.ok(named.filter(line => /^log /.test(line)).length <= 1, named.join("\n"));
  });
});

describe("A rules file that cannot be used is not an empty file", () => {
  for (const [what, bad] of [["cut short", DAMAGED], ["whose private folder is no folder name", protection([], { privateFolder: "a/b" })]]) {
    it(`a protection.json ${what} keeps the protected paths and the private folder of the version before, also after a restart`, async t => {
      const s = team(t), bob = await joined(s);
      s.commitAs(s.maint, "a slip of the hand", { [PROTECTION]: bad });
      bob.pull();
      for (const when of ["in the session", "after a restart"]) {
        if (when === "after a restart") bob.restart();
        bob.write(GUIDE, `bob rewrote the guide ${when}\n`);
        bob.write(DIARY, `private ${when}\n`);
        bob.write(NOTE, `shared ${when}\n`);
        await bob.sync();
        assert.deepEqual([s.remoteText(GUIDE), s.remoteText(DIARY), s.remoteText(NOTE)], ["guide\n", null, `shared ${when}\n`], when);
        assert.equal(bob.skipped()[GUIDE], "protection rules could not be read; held for safety");
        assert.match(bob.problem("protection"), /protection\.json.*(damaged|已损坏)/);
      }
      assert.equal(s.read(s.bob, GUIDE), "bob rewrote the guide after a restart\n", "the member's text stays where it is");
      s.commitAs(s.maint, "repaired", { [PROTECTION]: protection() });
      bob.pull();
      await bob.sync();
      assert.deepEqual([s.read(s.bob, GUIDE), bob.engine.status().kept?.count, bob.problem("protection")], ["guide\n", 1, ""]);
    });
  }

  for (const [what, bad] of [["cut short", '{ "schema": 1, "enforce": tr'], ["written by a newer version", access({}, { schema: 2 })]]) {
    it(`edit rules ${what} publish nothing that the version before held, and new ones hold as before`, async t => {
      const s = team(t), bob = await joined(s);
      bob.write(MONEY, "bob changed the numbers\n");
      await bob.sync();
      s.commitAs(s.maint, "a slip of the hand", { [ACCESS]: bad });
      bob.pull();
      for (const when of ["in the session", "after a restart"]) {
        if (when === "after a restart") bob.restart();
        bob.write(NOTE, `shared ${when}\n`);
        await bob.sync();
        assert.deepEqual([s.remoteText(MONEY), s.remoteText(NOTE), bob.held()], ["numbers\n", `shared ${when}\n`, [MONEY]], when);
        assert.match(bob.problem("access"), /access\.json.*(damaged|已损坏)/);
      }
      s.commitAs(s.maint, "repaired, and bob may edit", { [ACCESS]: access({ "Finance/": { owners: ["alice"], editors: ["bob"] } }) });
      bob.pull();
      await bob.sync();
      assert.deepEqual([s.remoteText(MONEY), bob.held(), bob.problem("access")], ["bob changed the numbers\n", [], ""]);
    });
  }

  it("every device applies the newest version of a damaged file that can be read, also a new one and one that was away", async t => {
    const s = team(t), bob = await joined(s);
    s.commitAs(s.maint, "a later version", { [PROTECTION]: protection(["Tools/", "Guides/", "Rules/"]), [ACCESS]: access({ "Finance/": { owners: ["alice"], editors: [] }, "Legal/": { owners: ["alice"], editors: [] } }), "Rules/r.md": "rule\n", "Legal/l.md": "law\n" });
    s.commitAs(s.maint, "a slip of the hand", { [PROTECTION]: DAMAGED, [ACCESS]: "{" });
    s.commitAs(s.maint, "and another one", { [PROTECTION]: `${DAMAGED}\n`, [ACCESS]: "{ " });
    const carol = device(s, "carol", { folder: s.clone("carol") });
    await bob.sync();
    for (const [who, box] of Object.entries({ bob, carol })) {
      for (const [file, text] of [["Rules/r.md", who], ["Legal/l.md", who], [DIARY, "private"], [NOTE, who]]) box.write(file, `${text}\n`);
      await box.sync();
      assert.deepEqual([s.remoteText("Rules/r.md"), s.remoteText("Legal/l.md"), s.remoteText(DIARY), s.remoteText(NOTE)], ["rule\n", "law\n", null, `${who}\n`]);
      assert.deepEqual(box.held(), ["Legal/l.md"]);
    }
  });

  it("a version that a member put in the history is not taken for the team's", async t => {
    const s = team(t);
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.commitAs(s.bob, "bob's own rules", { [ACCESS]: access({ "Finance/": { owners: ["bob"] } }) });
    s.commitAs(s.maint, "a slip of the hand", { [ACCESS]: "{" });
    const folder = s.clone("carol"), carol = device(s, "carol", { folder });
    carol.write(MONEY, "carol\n");
    await carol.sync();
    assert.deepEqual([carol.held(), s.remoteText(MONEY)], [[MONEY], "numbers\n"]);
  });

  it("without any version that can be read, the built-in paths are held, nobody is restricted by unknown edit rules, and no new folder goes out that may be the private one", async t => {
    const s = team(t, { [PROTECTION]: DAMAGED, [ACCESS]: "{" }), bob = await joined(s);
    for (const [file, text] of [[GUIDE, "bob\n"], [MONEY, "bob\n"], [DIARY, "private\n"], ["Finance/new.md", "new\n"]]) bob.write(file, text);
    await bob.sync();
    assert.deepEqual([s.remoteText(GUIDE), s.remoteText(MONEY), s.remoteText(DIARY), s.remoteText("Finance/new.md")], ["guide\n", "bob\n", null, "new\n"]);
    assert.equal(bob.skipped()["Private/"], "waits until Orbit Sync can read which folder is private");
    s.commitAs(s.maint, "repaired", { [PROTECTION]: protection([], { privateFolder: "" }) });
    await bob.sync();
    await bob.sync();
    assert.equal(s.remoteText(DIARY), "private\n", "the team keeps no private folder");
  });

  it("私有 never leaves a device, also in a team that has no protection rules", async t => {
    const s = team(t, { [PROTECTION]: "" }), bob = device(s, "bob");
    s.commitAs(s.maint, "no protection", { [PROTECTION]: null });
    bob.pull();
    bob.write("私有/日记.md", "private\n");
    bob.write(NOTE, "shared\n");
    await bob.sync();
    assert.deepEqual([s.remoteText("私有/日记.md"), s.remoteText(NOTE), bob.skipped()["私有/"]], [null, "shared\n", "inside the private folder"]);
  });

  it("a file that a maintainer deletes ends its rules", async t => {
    const s = team(t), bob = await joined(s);
    s.commitAs(s.maint, "no rules any more", { [PROTECTION]: null, [ACCESS]: null });
    await bob.sync();
    for (const file of [GUIDE, MONEY]) bob.write(file, "bob\n");
    await bob.sync();
    assert.deepEqual([s.remoteText(GUIDE), s.remoteText(MONEY), bob.problem("protection"), bob.problem("access")], ["bob\n", "bob\n", "", ""]);
  });

  it("while Git cannot read rules that this device never knew, its changes wait and pulls go on; then the rules decide", async t => {
    const s = team(t), bob = device(s, "bob");
    bob.faults.failing = args => args[0] === "show" && String(args[1]).endsWith(ACCESS);
    bob.pull();
    bob.write(MONEY, "bob changed the numbers\n");
    bob.write(NOTE, "shared\n");
    await bob.sync();
    s.commitAs(s.maint, "a page", { "notes/new.md": "from maint\n" });
    const status = await bob.sync();
    assert.deepEqual([s.remoteText(MONEY), s.remoteText(NOTE), s.read(s.bob, "notes/new.md")], ["numbers\n", "a\n", "from maint\n"]);
    assert.deepEqual([bob.held(), status.heldAccess.map(item => item.reason), status.accessError.unknown], [[MONEY, NOTE], ["unread", "unread"], true]);
    assert.match(bob.problem("access"), /does not know them yet|还不知道现有的规则/);
    assert.deepEqual(bob.notices, [], "nobody is told that the right is missing");
    bob.faults.failing = null;
    await bob.sync();
    assert.deepEqual([s.remoteText(MONEY), s.remoteText(NOTE), bob.held(), bob.problem("access")], ["numbers\n", "shared\n", [MONEY], ""]);
  });

  it("a note that waits because the rules are unknown takes in what the team wrote in it meanwhile, and goes out with both", async t => {
    const s = team(t, { [NOTE]: "one\n\ntwo\n\nthree\n" }), bob = device(s, "bob");
    bob.faults.failing = args => args[0] === "show" && String(args[1]).endsWith(ACCESS);
    bob.pull();
    bob.write(NOTE, "one bob\n\ntwo\n\nthree\n");
    await bob.sync();
    s.commitAs(s.maint, "the same note", { [NOTE]: "one\n\ntwo\n\nthree maint\n" });
    await bob.sync();
    assert.deepEqual([s.read(s.bob, NOTE), s.remoteText(NOTE), bob.held()], ["one bob\n\ntwo\n\nthree maint\n", "one\n\ntwo\n\nthree maint\n", [NOTE]]);
    bob.faults.failing = null;
    await bob.sync();
    assert.deepEqual([s.remoteText(NOTE), bob.held()], ["one bob\n\ntwo\n\nthree maint\n", []]);
  });

  it("an error in the step that applies the edit rules holds everything while no rules are known", async t => {
    const s = team(t), bob = device(s, "bob");
    bob.faults.failing = args => args[0] === "show" && String(args[1]).endsWith(ACCESS);
    bob.pull();
    bob.engine.rememberMoves = async () => { throw new TypeError("broken"); };
    bob.write(NOTE, "shared\n");
    await bob.sync();
    assert.deepEqual([s.remoteText(NOTE), bob.held()], ["a\n", [NOTE]]);
  });

  it("rules that are overtaken twice while they are read count as unread, never as none", async t => {
    const s = team(t), bob = await joined(s);
    s.commitAs(s.maint, "a team setting", { [ACCESS]: access({ "Finance/": { owners: ["alice"], editors: [] }, "Legal/": { owners: ["alice"] } }) });
    const { authorship } = trust;
    t.after(() => { trust.authorship = authorship; });
    let overtaken = 0;
    trust.authorship = async (git, file, ...rest) => { const who = await authorship(git, file, ...rest); if (file === ACCESS && overtaken < 2) { overtaken += 1; bob.config.invalidateTrust([".obsidian/app.json"]); } return who; };
    bob.pull();
    bob.write(MONEY, "bob changed the numbers\n");
    await bob.sync();
    assert.equal(overtaken, 2);
    assert.deepEqual([bob.held(), s.remoteText(MONEY)], [[MONEY], "numbers\n"]);
  });

  for (const [why, spoil] of [
    ["whose own record of the trusted key was cut off by a crash", async (s, bob) => {
      s.commitAs(s.maint, "signers", { [SIGNERS]: signs(s, s.maint, "maint") });
      await bob.sync();
      await bob.config.signersStatus();
      fs.writeFileSync(path.join(s.bob, ".git", PIN), '{ "schema": 1, "roo');
      bob.restart();
    }],
    ["that finds two unrelated lists of keys and has trusted neither", async (s, bob) => { twoSigners(s); await bob.sync(); }],
  ]) it(`a device ${why} keeps the rules it knew until its member confirms a key`, async t => {
    const s = team(t), bob = await joined(s);
    await spoil(s, bob);
    for (const [file, text] of [[GUIDE, "bob rewrote the guide\n"], [MONEY, "bob changed the numbers\n"], [DIARY, "private\n"], [NOTE, "shared\n"]]) bob.write(file, text);
    await bob.sync();
    assert.deepEqual([s.remoteText(GUIDE), s.remoteText(MONEY), s.remoteText(DIARY), s.remoteText(NOTE), bob.held()], ["guide\n", "numbers\n", null, "shared\n", [MONEY]]);
    assert.deepEqual(["protection", "access"].map(name => typeof JSON.parse(fs.readFileSync(path.join(s.bob, `.git/orbit-sync/${name}-last.json`), "utf8")).text), ["string", "string"], "the copies of the rules stay");
    assert.match(bob.problem("signers"), /until you confirm the key|确认.*密钥之前/);
    s.commitAs(s.maint, "bob may edit", { [ACCESS]: access({ "Finance/": { owners: ["alice"], editors: ["bob"] } }) });
    const { candidates } = await bob.config.signersStatus();
    await bob.config.pinSigners({ commit: candidates[0]?.commit || s.git(s.bob, "log", "-1", "--format=%H", "--", SIGNERS).trim() });
    await bob.sync();
    await bob.sync();
    assert.deepEqual([s.remoteText(GUIDE), s.remoteText(MONEY), bob.held(), bob.problem("signers")], ["guide\n", "bob changed the numbers\n", [], ""]);
  });

  const publishedBy = async (s, bob, when) => {
    for (const [file, text] of [[GUIDE, "bob rewrote the guide"], [MONEY, "bob changed the numbers"], [DIARY, "private"], [NOTE, "shared"]]) bob.write(file, `${text} ${when}\n`);
    await bob.sync();
    return [s.remoteText(GUIDE), s.remoteText(MONEY), s.remoteText(DIARY), s.remoteText(NOTE), bob.held()];
  };
  const onlyTheNote = when => ["guide\n", "numbers\n", null, `shared ${when}\n`, [MONEY]];

  it("two first maintainer lists by the same maintainer can be verified, so the rules stay in force and no warning asks for help", async t => {
    const s = team(t), bob = await joined(s), folder = secondBeginning(s, "maint", { [SYNC]: syncFile(["maint"]) });
    s.git(folder, "checkout", "-q", "collab");
    s.git(folder, "merge", "-q", "-s", "ours", "--allow-unrelated-histories", "-m", "both", "beginning");
    s.git(folder, "push", "-q", "origin", "collab");
    await bob.sync();
    for (const when of ["in the session", "after a restart"]) {
      if (when === "after a restart") bob.restart();
      assert.deepEqual(await publishedBy(s, bob, when), onlyTheNote(when), when);
      assert.deepEqual([bob.problem("maintainer-history"), bob.problem("sync")], ["", ""], when);
    }
  });

  for (const [what, arrive] of [
    ["was replaced by a stranger's, without any rules file,", async s => {
      const folder = secondBeginning(s, "mallory", { [SYNC]: syncFile(["mallory"]), [GUIDE]: "guide\n", [MONEY]: "numbers\n", [NOTE]: "a\n" });
      s.git(folder, "push", "-qf", "origin", "beginning:collab");
      s.git(s.bob, "fetch", "-q", "origin");
      s.git(s.bob, "reset", "-q", "--hard", "origin/collab");
    }],
    ["was cut off behind a member's commit by a shallow fetch", async s => {
      s.commitAs(s.bob, "bob's note", { [NOTE]: "bob\n" });
      s.git(s.bob, "fetch", "-q", "--depth", "1", "origin", "collab");
    }],
  ]) it(`a device that cannot verify the maintainers because the history ${what} keeps the rules it knew, also after a restart`, async t => {
    const s = team(t), bob = await joined(s);
    await arrive(s, bob);
    for (const when of ["in the session", "after a restart"]) {
      if (when === "after a restart") bob.restart();
      assert.deepEqual(await publishedBy(s, bob, when), onlyTheNote(when), when);
      assert.match(bob.problem("maintainer-history"), /first maintainer list|首份维护者名单/, when);
      assert.match(bob.problem("sync"), /shallow/.test(what) ? /fetch --unshallow/ : /cannot confirm yet who wrote it|暂时无法确认它由谁写入/, when);
      assert.deepEqual([...bob.config.problems.keys()].filter(key => key.startsWith("untrusted-")), [], "nobody is blamed");
      assert.deepEqual(["protection-last.json", "access-last.json"].map(file => typeof JSON.parse(fs.readFileSync(path.join(s.bob, ".git", "orbit-sync", file), "utf8")).text), ["string", "string"], "the copies of the rules stay");
    }
  });

  it("one failed look at the list of keys is no answer that counts as no rules once the list can be read", async t => {
    const s = team(t), bob = await joined(s);
    s.commitAs(s.maint, "signers", { [SIGNERS]: signs(s, s.maint, "maint") });
    bob.pull();
    bob.restart();
    let refused = 0;
    bob.faults.failing = (args, options) => args[0] === "cat-file" && String(options?.input).includes(SIGNERS) && Boolean(++refused);
    for (const [file, text] of [[GUIDE, "bob rewrote the guide\n"], [MONEY, "bob changed the numbers\n"], [NOTE, "shared\n"]]) bob.write(file, text);
    await bob.sync();
    bob.faults.failing = null;
    await bob.sync();
    assert.ok(refused);
    assert.deepEqual([s.remoteText(GUIDE), s.remoteText(MONEY), s.remoteText(NOTE), bob.held(), bob.problem("access")], ["guide\n", "numbers\n", "shared\n", [MONEY], ""]);
  });

  it("commits that crossed the rules while a maintainer's device did not know which key to trust are listed once it does", async t => {
    const s = team(t), maint = device(s, "maint");
    s.commitAs(s.maint, "signers", { [SIGNERS]: signs(s, s.maint, "maint") });
    await maint.sync();
    fs.writeFileSync(path.join(s.maint, ".git", PIN), '{ "schema": 1, "roo');
    maint.restart();
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.commitAs(s.bob, "an older build", { [MONEY]: "bob changed the numbers\n" });
    await maint.sync();
    await maint.sync();
    assert.deepEqual([(await maint.config.signersStatus()).state, maint.engine.status().crossed], ["missing", []]);
    await maint.config.pinSigners({ commit: s.git(s.maint, "log", "-1", "--format=%H", "--", SIGNERS).trim() });
    await maint.sync();
    assert.deepEqual(maint.engine.status().crossed.map(item => [item.author, item.path]), [["bob", MONEY]]);
  });

  it("the record of the trusted key is read again when the first look fails", async t => {
    const s = team(t), bob = await joined(s);
    s.commitAs(s.maint, "signers", { [SIGNERS]: signs(s, s.maint, "maint") });
    await bob.sync();
    await bob.config.signersStatus();
    const { readJson } = bob.engine;
    let refused = 0;
    bob.engine.readJson = function (file) { return file === PIN && !refused++ ? { unreadable: true } : readJson.call(this, file); };
    bob.restart();
    s.commitAs(s.maint, "bob may edit", { [ACCESS]: access({ "Finance/": { owners: ["alice"], editors: ["bob"] } }) });
    bob.write(MONEY, "bob changed the numbers\n");
    await bob.sync();
    await bob.sync();
    assert.ok(refused > 1);
    assert.deepEqual([s.remoteText(MONEY), bob.held(), bob.problem("signers")], ["bob changed the numbers\n", [], ""]);
  });

  it("the folder of the members' own pages stays the one read last while the shared settings cannot be read", async t => {
    const settings = `${TEAM}/plugins/orbit-identity.json`, s = team(t, { [settings]: json({ memberRoot: "People" }) }), bob = device(s, "bob");
    bob.pull();
    await bob.config._readyRole();
    assert.equal(await bob.config.memberRoot(), "People");
    s.commitAs(s.maint, "another folder", { [settings]: json({ memberRoot: "Members" }) });
    bob.pull();
    bob.faults.failing = args => args[0] === "show" && String(args[1]).endsWith(settings);
    await bob.config._readyRole();
    assert.equal(await bob.config.memberRoot(), "People");
    bob.faults.failing = null;
    assert.equal(await bob.config.memberRoot(), "Members");
  });

  it("a maintainer's device always shares the repaired file, and keeps the private folder private while its own copy is damaged", async t => {
    const s = team(t), maint = device(s, "maint");
    await maint.sync();
    maint.write(PROTECTION, DAMAGED);
    maint.write(DIARY, "private\n");
    await maint.sync();
    assert.deepEqual([s.remoteText(PROTECTION), s.remoteText(DIARY)], [DAMAGED, null], "what a maintainer writes is shared");
    maint.restart();
    maint.write(NOTE, "shared\n");
    await maint.sync();
    assert.deepEqual([s.remoteText(DIARY), s.remoteText(NOTE)], [null, "shared\n"]);
    maint.write(PROTECTION, protection(["Tools/"]));
    maint.write(ACCESS, access({}));
    await maint.sync();
    assert.deepEqual([s.remoteText(PROTECTION), s.remoteText(ACCESS), s.remoteText(DIARY), maint.problem("protection")], [protection(["Tools/"]), access({}), null, ""]);
  });

  it("commits made while the rules were damaged are listed by the rules before", async t => {
    const s = team(t), maint = device(s, "maint");
    await maint.sync();
    s.commitAs(s.maint, "a slip of the hand", { [ACCESS]: "{" });
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.commitAs(s.bob, "an older build", { [MONEY]: "bob changed the numbers\n", [NOTE]: "shared\n" });
    await maint.sync();
    await maint.sync();
    assert.deepEqual(maint.engine.status().crossed.map(item => [item.author, item.path]), [["bob", MONEY]]);
  });
});
