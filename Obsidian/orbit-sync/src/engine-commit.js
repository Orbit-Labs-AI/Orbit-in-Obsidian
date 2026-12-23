"use strict";

const nodePath = require("node:path");
const { constants } = require("node:fs");
const { randomUUID, randomBytes } = require("node:crypto");
const { ensureWrite, lsTreeNames, revParseHead, treeChanges } = require("./git");
const { CommitIndex, changedGroups, entryLines } = require("./commit-index");
const { moveSteps } = require("./move-steps");
const { nameKey, newRecords } = require("./new-records");
const { isPage } = require("./known-moves");
const { COMMIT_TOKEN_REL, isProtected, topOf } = require("./protection");
const { SyncStop, SyncWait } = require("./engine-access");
const { isTaken } = require("./replace-file");

const INDEX = "orbit-sync-index-", LOCK_NOTE = "orbit-sync/index-lock", COMMIT_HOOKS = ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit"];
const LETTER_CASE = "the new letter case waits, because a file here is not synced yet or you may not rename it; the text syncs as usual";
const DISK_NAME = "the team writes this name in another letter case, but another program holds it here; Orbit Sync tries again, and the text syncs as usual", SPELLINGS = new Set([LETTER_CASE, DISK_NAME]);
const pad = v => String(v).padStart(2, "0");

function zoneOf(d) {
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  return [off >= 0 ? "+" : "-", pad(Math.floor(a / 60)), pad(a % 60)];
}

function commitTitle(d, count) {
  const [sign, hours, minutes] = zoneOf(d);
  return `docs(sync): ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
    + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} `
    + `${sign}${hours}:${minutes} · ${count} files`;
}

function oneDate(d) {
  const date = `@${Math.floor(d.getTime() / 1000)} ${zoneOf(d).join("")}`;
  return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

class CommitPart {
  async withCommitIndex(work) {
    const index = new CommitIndex({ fs: this.fs, git: this.git, root: this.root, source: this.gitFile("index"), file: this.gitFile(`${INDEX}${randomUUID()}`), maxBytes: this.settings.maxBytes });
    try { return await work(index); }
    finally {
      const count = [...index.left.values()].filter(reason => !reason).length;
      if (count) { this.dirty = true; this._log("info", "sync.staged-elsewhere", { count }); }
      await index.close();
    }
  }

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
    return this.git.run(["update-index", "-z", "--index-info"], { ...opts, input: entryLines(pairs, this.lastTips.head.length || 40) });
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

  async undoEdits(paths, tree) {
    const { vaultFiles } = this, id = randomUUID(), files = [...await this.treeEntries(tree, paths)].map(([path, entry]) => ({ path, was: entry, now: entry }));
    try {
      const edited = await vaultFiles.changed(files);
      await this.withPrivateIndex(tree, ({ GIT_INDEX_FILE }) => vaultFiles.stage(id, GIT_INDEX_FILE, files));
      const { mine, waits } = await vaultFiles.land(id, files, { lends: edited }), left = new Set([...mine, ...waits].map(f => f.path)), undone = files.filter(f => !left.has(f.path));
      if (undone.length) await this.setIndex(undone.map(f => [f.path, f.now]));
      if (left.size) this.dirty = true;
      return { undone: undone.map(f => f.path), waits: waits.map(f => f.path) };
    } finally { await this.returnTakenNow().catch(() => {}); }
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

  async runPreCommit(index) {
    const token = randomBytes(32).toString("hex"), file = this._gitRel(COMMIT_TOKEN_REL);
    try {
      await ensureWrite(this.fs, file, `${token}\n`, { mode: 0o600 });
      await index.lend(env => this.runHook("pre-commit", [], { ...env, ORBIT_SYNC_COMMIT_TOKEN: token }));
    } finally { await this.fs.unlink(file).catch(() => {}); }
  }

  movedPages(turn) {
    const ways = this.renames.waysSince(turn), guard = this.accessGuardNow, isUnjudged = this.state.accessError?.kind === "step", ends = ([to, { first }]) => [to, first].filter(Boolean);
    const refused = guard?.rules ? this.pathRefusals([...new Set([...ways].flatMap(ends))], () => "edit", guard) : new Map();
    return new Map([...ways].map(([to, way]) => [to, { ...way, isWhole: isUnjudged || ends([to, way]).some(p => refused.has(p)) }]));
  }

  async moveTrees({ entries }, parent, ways) {
    const steps = moveSteps(entries, ways, await this.writtenOnTheWay(entries, parent, ways));
    if (!steps.length) return [];
    return (await this.treesOf(steps.map(({ pairs }) => pairs), parent)).map((made, i) => ({ ...made, reports: steps[i].reports }));
  }

  async writtenOnTheWay(entries, parent, ways) {
    const names = [...new Set([...ways].flatMap(([to, { steps }]) => steps.flatMap(({ was, now }) => [was, now]).filter(name => name !== to && isPage(name))))], keys = new Set(names.map(nameKey));
    const records = names.length ? (await newRecords(entries, blobs => this.catBlobs(blobs))).filter(record => [...record.names].some(key => keys.has(key))) : [], shown = new Set(records.length ? await this.namesToShow(names, entries, parent) : []);
    return { records, mayShow: name => shown.has(name) };
  }

  async namesToShow(names, entries, parent) {
    const changed = new Set(entries.map(({ path }) => path)), unseen = names.filter(name => !changed.has(name)), tops = new Set([...changed].map(topOf)), rules = (await this.hooks.protection?.())?.rules, guard = this.accessGuardNow;
    const barred = unseen.length ? [await lsTreeNames(this.git, parent, unseen), await this.ignoredPaths(unseen)] : [];
    if (guard?.rules) barred.push(this.pathRefusals(names, () => "create", guard));
    return names.filter(name => !this.privateUnknown && !this.privatePath(name) && !isProtected(name, rules) && (!rules?.topLevel || tops.has(topOf(name))) && !barred.some(known => known.has(name)));
  }

  treesOf(steps, parent) {
    return this.withPrivateIndex(parent, async env => {
      const made = [];
      for (const pairs of steps) {
        await this.setIndex(pairs, { env });
        const before = made.at(-1)?.tree || parent, tree = await this.git.trimmed(["write-tree"], { env });
        made.push({ tree, ...await treeChanges(this.git, before, tree) });
      }
      return made;
    });
  }

  async namesOnDisk(repo) {
    try { return this.diskNames.isDue ? await this.diskNames.look(this, await this.trackedFiles(repo)) : { news: [], stuck: [] }; }
    catch (err) { this._log("warn", "sync.disk-names-unread", { error: String(err?.code || err?.name || "Error") }); return { news: [], stuck: [] }; }
  }

  async commitSpelling(repo) {
    const { news, stuck } = await this.namesOnDisk(repo), isAsked = news.length > 0 || this.renames.respellings().length > 0;
    const { names, waits } = isAsked ? await require("./letter-case").commitSpelling(this, repo, news) : { names: [], waits: [] };
    this.unspelt = [...waits.map(path => ({ path, reason: LETTER_CASE })), ...stuck.map(path => ({ path, reason: DISK_NAME }))];
    return names;
  }

  async commitSteps(staged, index, { pages, ...options }) {
    const moves = await this.moveTrees(staged, index.parent, pages).catch(err => { this._log("warn", "sync.moves-not-first", { error: String(err?.code || err?.name || "Error") }); return []; });
    const last = moves.at(-1), moved = new Map(), at = new Date(this.clock.now()), how = { ...options, at, env: last ? oneDate(at) : {} };
    let made = { commit: index.parent };
    for (const move of moves) {
      made = await this.commitTree(move, { parent: made.commit, lend: work => this.withPrivateIndex(move.tree, work) }, how);
      how.sign = made.signed;
      for (const report of move.reports) moved.set(report, made.commit);
    }
    if (last?.tree !== staged.tree) {
      const rest = last ? { tree: staged.tree, ...await treeChanges(this.git, last.tree, staged.tree) } : staged;
      made = await this.commitTree(rest, { parent: made.commit, lend: work => index.lend(work) }, how);
    }
    return { ...made, moved };
  }

  async commitTree({ tree, named }, index, { hooks, sign, at, env }) {
    let trailer = "";
    try { trailer = String((await this.hooks.commitTrailer?.(named)) || "").trim(); } catch {}
    const title = commitTitle(at, named.length), texts = [title, trailer].filter(Boolean);
    const edits = hooks.filter(h => h.endsWith("commit-msg")), file = this.gitFile("COMMIT_EDITMSG");
    if (edits.length) await this.fs.writeFile(file, `${texts.join("\n\n")}\n`);
    for (const h of edits) await index.lend(env => this.runHook(h, h === "commit-msg" ? [file] : [file, "message"], env));
    const message = edits.length ? ["-F", file] : texts.flatMap(text => ["-m", text]);
    return { title, ...await this.signing.commit([tree, ...(index.parent ? ["-p", index.parent] : []), ...message], { sign, env }) };
  }

  async commitChecked(repo, index, paths, { signing, needsSigning, holdUnsigned, groups, pages }) {
    let staged = await index.treeOf(paths, groups);
    if (!staged.named.length) return null;
    const hooks = await this.commitHooks();
    if (hooks.includes("pre-commit")) await this.runPreCommit(index);
    const sign = signing.sign || signing.signOther || (signing.usable && staged.paths.some(p => this.hooks.signersFile?.(p) === true));
    let made = await this.commitSteps(staged, index, { pages, hooks, sign });
    const unsigned = sign && !made.signed ? staged.paths.filter(needsSigning) : [];
    if (unsigned.length) {
      holdUnsigned(unsigned, true);
      const back = new Set([...unsigned, ...await this.heldConflicts.takeBack(unsigned)]);
      staged = await index.treeOf(paths.filter(p => !back.has(p)), groups);
      if (!staged.named.length) return null;
      made = await this.commitSteps(staged, index, { pages, hooks, sign: false });
    }
    this.checkRetired();
    await this.onBranch(repo);
    await this.setIndex(staged.entries.map(e => [e.path, e.now]));
    await this.moveBranch(repo, made.commit, index.parent, `commit: ${made.title}`);
    if (hooks.includes("post-commit")) await this.runHook("post-commit").catch(() => {});
    return { ...staged, commit: made.commit, moved: made.moved, signed: made.signed && signing.ssh };
  }
}

module.exports = { CommitPart, INDEX, SPELLINGS };
