import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { configSyncFor, dropUnsavedMemos, installWindow, pluginManager, require, syncFile, trust } from "./config-fixtures.mjs";

const { scratchRepos, engineFor, gitCalls } = require("./engine-helpers.cjs");
installWindow();

export const TEAM = "Tools/obsidian", SYNC = `${TEAM}/sync.json`, PROTECTION = `${TEAM}/protection.json`, ACCESS = `${TEAM}/access.json`;
export const GUIDE = "Guides/a.md", MONEY = "Finance/b.md", NOTE = "notes/a.md", DIARY = "Private/diary.md";
export const MEMBERS = ["maint", "bob", "alice"].map(id => ({ id, label: id }));
export const json = value => `${JSON.stringify(value, null, 2)}\n`;
export const protection = (paths = ["Tools/", "Guides/"], extra = {}) => json({ schema: 1, paths, allow: [], privateFolder: "Private", ...extra });
export const access = (rules = { "Finance/": { owners: ["alice"], editors: [] } }, extra = {}) => json({ schema: 1, enforce: true, rules, ...extra });
export const DAMAGED = '{ "schema": 1, "paths": ["Tools/" }\n';
export const HOOK = ".git/hooks/pre-commit", SIGNERS = `${TEAM}/allowed_signers`, PIN = "orbit-sync/signers-pin.json";

export function team(t, files = {}) {
  const s = scratchRepos("orbit-team-rules-");
  t.after(() => { dropUnsavedMemos(); trust.clearTrustCaches(); s.cleanup(); });
  s.commitAs(s.maint, "the team's files", { [SYNC]: syncFile(["maint"]), [PROTECTION]: protection(), [ACCESS]: access(), [GUIDE]: "guide\n", [MONEY]: "numbers\n", ...files });
  return s;
}

export function device(s, login, { folder = s[login], members = MEMBERS } = {}) {
  const calls = [], faults = { failing: null }, plain = gitCalls(s.env, folder, calls), notices = [];
  const run = async (args, options) => { await faults.before?.(args); if (faults.failing?.(args, options)) throw Object.assign(new Error(`Git timed out: git ${args[0]}`), { name: "GitError", code: "TIMEOUT" }); return plain.run(args, options); };
  const git = { ...plain, run, text: async (...a) => (await run(...a)).stdout.toString("utf8"), trimmed: async (...a) => (await git.text(...a)).trim(), fields: async (...a) => (await git.text(...a)).split("\0").filter(Boolean) };
  let config = null;
  const hook = (name, fallback) => (...args) => config?.[name]?.(...args) || fallback;
  const engine = engineFor(s, folder, { git, hooks: {
    protection: hook("protection", null), privateFolder: hook("privateFolder", ""), access: hook("access", null), accessFallback: hook("accessFallback", null), accessAudit: hook("accessAudit", null),
    accessContext: () => ({ memberRoot: "", members, key: "" }), filterCommit: (paths, options) => config.filterCommit(paths, options), afterRevert: paths => config.afterRevert(paths),
    afterCommit: (staged, detail) => { void config.afterCommit(staged, detail); }, afterIntegrate: info => config.afterIntegrate(info.changed, info.before), verifyObsidian: info => config.verifyPulledObsidian(info.changed, info.before, info.here),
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
export const joined = async (s, login = "bob", options = {}) => { const box = device(s, login, options); box.pull(); await box.sync(); return box; };
export function signs(s, folder, name) {
  const key = path.join(s.root, `${name}_key`);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" });
  for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", key], ["commit.gpgsign", "true"]]) s.git(folder, "config", option, value);
  return `maint@users.noreply.github.com ${fs.readFileSync(`${key}.pub`, "utf8").split(" ").slice(0, 2).join(" ")}\n`;
}
export function twoSigners(s) {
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
export function secondBeginning(s, author, files) {
  const folder = s.clone(`beginning-${author}`);
  for (const [option, value] of [["user.name", author], ["user.email", `${author}@users.noreply.github.com`]]) s.git(folder, "config", option, value);
  s.git(folder, "checkout", "-q", "--orphan", "beginning");
  s.git(folder, "rm", "-rfq", ".");
  for (const [file, text] of Object.entries(files)) s.write(folder, file, text);
  s.git(folder, "add", "-A");
  s.git(folder, "commit", "-q", "-m", "another beginning");
  return folder;
}
