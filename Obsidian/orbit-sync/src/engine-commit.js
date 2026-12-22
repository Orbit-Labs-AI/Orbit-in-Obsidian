"use strict";

const nodePath = require("node:path");
const { constants } = require("node:fs");
const { randomUUID, randomBytes } = require("node:crypto");
const { ensureWrite, rawChanges, revParseHead } = require("./git");
const { COMMIT_TOKEN_REL } = require("./protection");
const { SyncStop, SyncWait } = require("./engine-access");
const { isTaken } = require("./replace-file");

const INDEX = "orbit-sync-index-", LOCK_NOTE = "orbit-sync/index-lock", COMMIT_HOOKS = ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit"];
const SIGNING_ERROR = new RegExp(
  "failed to write commit object|gpg failed to sign|Couldn't load public key|ssh-keygen|signing failed"
  + "|signingkey|defaultKeyCommand|Load key|incorrect passphrase|agent refused operation",
  "i",
);
const signingFailed = err => SIGNING_ERROR.test(`${err?.stderr || ""}\n${err?.message || ""}`);
const pad = v => String(v).padStart(2, "0");

function commitTitle(d, count) {
  const off = -d.getTimezoneOffset(), s = off >= 0 ? "+" : "-", a = Math.abs(off);
  return `docs(sync): ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
    + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} `
    + `${s}${pad(Math.floor(a / 60))}:${pad(a % 60)} · ${count} files`;
}

function changedGroups(groups, parent, actual) {
  const changed = new Set();
  for (const { head, blobs } of groups) {
    if (head !== parent || [...blobs].some(([p, oid]) => actual.get(p) !== oid)) {
      for (const p of blobs.keys()) changed.add(p);
    }
  }
  return changed;
}

class CommitPart {
  async withPrivateIndex(tree, work) {
    const index = this.gitFile(`${INDEX}${randomUUID()}`), env = { GIT_INDEX_FILE: index };
    try { await this.git.run(["read-tree", tree], { env }); return await work(env); }
    finally { await this.fs.unlink(index).catch(() => {}); }
  }

  async withIndexLock(work) {
    const lock = this.gitFile("index.lock"), note = this._gitRel(LOCK_NOTE);
    await ensureWrite(this.fs, note, `${randomUUID()}\n`);
    try {
      await this.fs.link(note, lock).catch(err => { if (isTaken(err)) throw err; return this.fs.copyFile(note, lock, constants.COPYFILE_EXCL); });
    } catch (err) { throw isTaken(err) ? new SyncWait("Waiting for another Git process") : err; }
    try { return await work(); }
    finally { await this.fs.unlink(lock).then(() => this.fs.unlink(note)).catch(() => {}); }
  }

  async dropOwnLock(locks) {
    const lock = this.gitFile("index.lock");
    if (!locks.some(l => l.file === lock)) return false;
    const [held, own] = await Promise.all([lock, this._gitRel(LOCK_NOTE)].map(file => this.fs.readFile(file).catch(() => null)));
    if (!own?.length || !held?.equals(own)) return false;
    await this.fs.unlink(lock);
    this._log("info", "sync.pull-lock-removed", {}, { keep: true });
    return true;
  }

  setIndex(pairs, opts = {}) {
    const zero = "0".repeat(this.lastTips.head.length || 40);
    const lines = pairs.map(([p, e]) => `${e ? `${e.mode} ${e.sha}` : `0 ${zero}`}\t${p}\0`);
    return this.git.run(["update-index", "-z", "--index-info"], { ...opts, input: Buffer.from(lines.join(""), "utf8") });
  }

  async moveBranch(repo, to, from, note) {
    await this.onBranch(repo);
    try { await this.git.run(["update-ref", "-m", note, `refs/heads/${repo.branch}`, to, from]); }
    catch (err) { throw (await this.tips(repo)).head === from ? err : new SyncWait("Waiting for another Git process"); }
  }

  async recheckReverts(paths, parent, groups) {
    const hashes = await this.hashFiles(groups.flatMap(g => [...g.blobs.keys()]));
    const changed = changedGroups(groups, await revParseHead(this.git) === parent ? parent : "", hashes);
    if (changed.size) this.dirty = true;
    return paths.filter(p => !changed.has(p));
  }

  async stagedTree(parent, checked, groups) {
    const base = parent || await this.git.trimmed(["hash-object", "-t", "tree", "--stdin"]);
    const changes = async tree => ({ tree, ...rawChanges(await this.git.fields(["diff-tree", "-r", "-z", "-M", "--raw", base, tree])) });
    const staged = await changes(await this.git.trimmed(["write-tree"]));
    const actual = new Map();
    if (groups?.length) {
      for (const { path, now } of staged.entries) {
        if (checked.get(path) === (now ? "kept" : "deleted") && (!now || /^100/.test(now.mode))) actual.set(path, now?.sha || "");
      }
    }
    const changed = changedGroups(groups || [], parent, actual);
    const foreign = staged.entries.filter(e => changed.has(e.path) || checked.get(e.path) !== (e.now ? "kept" : "deleted"));
    if (!foreign.length) return staged;
    this.dirty = true;
    this._log("info", "sync.staged-elsewhere", { count: foreign.length });
    return this.withPrivateIndex(staged.tree, async env => {
      await this.setIndex(foreign.map(e => [e.path, e.was]), { env });
      return changes(await this.git.trimmed(["write-tree"], { env }));
    });
  }

  async commitHooks(names = COMMIT_HOOKS) {
    const cfg = await this.readGitConfig();
    if (Object.keys(cfg).some(k => k === "core.hookspath" || k.startsWith("hook."))) return names;
    const found = await this.fs.readdir(nodePath.join(await this.commonDir(), "hooks")).catch(() => []);
    return names.filter(h => found.some(n => n.replace(/\.exe$/i, "") === h));
  }

  async runHook(name, args = [], env = {}) {
    try { await this.git.run(["hook", "run", "--ignore-missing", name, ...(args.length ? ["--", ...args] : [])], { env }); }
    catch (err) {
      if (typeof err?.code !== "number") throw err;
      throw new SyncStop("error", "A Git hook stopped the commit", `${err.stdout}\n${err.stderr}`.trim().slice(0, 2000));
    }
  }

  async runPreCommit() {
    const token = randomBytes(32).toString("hex"), file = this._gitRel(COMMIT_TOKEN_REL);
    try {
      await ensureWrite(this.fs, file, `${token}\n`, { mode: 0o600 });
      await this.runHook("pre-commit", [], { ORBIT_SYNC_COMMIT_TOKEN: token });
    } finally { await this.fs.unlink(file).catch(() => {}); }
  }

  async commitTree({ tree, named }, parent, { hooks, sign }) {
    let trailer = "";
    try { trailer = String((await this.hooks.commitTrailer?.(named)) || "").trim(); } catch {}
    const title = commitTitle(new Date(this.clock.now()), named.length), texts = [title, trailer].filter(Boolean);
    const edits = hooks.filter(h => h.endsWith("commit-msg")), file = this.gitFile("COMMIT_EDITMSG");
    if (edits.length) await this.fs.writeFile(file, `${texts.join("\n\n")}\n`);
    for (const h of edits) await this.runHook(h, h === "commit-msg" ? [file] : [file, "message"]);
    const message = edits.length ? ["-F", file] : texts.flatMap(text => ["-m", text]);
    return { title, commit: await this.git.trimmed(["commit-tree", tree, ...(parent ? ["-p", parent] : []), ...(sign ? ["-S"] : []), ...message]) };
  }

  async commitChecked(repo, parent, checked, { signing, needsSigning, holdUnsigned, groups }) {
    const hooks = await this.commitHooks();
    if (hooks.includes("pre-commit")) await this.runPreCommit();
    let staged = await this.stagedTree(parent, checked, groups), made;
    if (!staged.named.length) return null;
    let signed = signing.sign || (signing.usable && staged.named.some(p => this.hooks.signersFile?.(p) === true));
    try { made = await this.commitTree(staged, parent, { hooks, sign: signed || (signing.wanted && !signing.ssh) }); }
    catch (err) {
      if (!signed || !signingFailed(err)) throw err;
      this.noteSigningFailure(err);
      signed = false;
      const unsigned = staged.named.filter(needsSigning);
      if (unsigned.length) { await this.git.chunked(["reset", "-q"], unsigned); holdUnsigned(unsigned, true); }
      for (const p of unsigned) checked.delete(p);
      staged = await this.stagedTree(parent, checked, groups);
      if (!staged.named.length) return null;
      made = await this.commitTree(staged, parent, { hooks, sign: false });
    }
    this.checkRetired();
    await this.moveBranch(repo, made.commit, parent, `commit: ${made.title}`);
    if (hooks.includes("post-commit")) await this.runHook("post-commit").catch(() => {});
    return { ...staged, commit: made.commit, signed };
  }
}

module.exports = { CommitPart, INDEX, signingFailed };
