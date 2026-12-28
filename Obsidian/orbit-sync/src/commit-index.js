"use strict";

const nodePath = require("node:path");
const { catCheck, rawChanges, treeChanges } = require("./git");
const { FoldersOnTheWay } = require("./folders-on-the-way");
const { isGone } = require("./replace-file");

const IS_LINK = "symbolic link", TOO_LARGE = "larger than 50 MB", CHANGED = "";
const BEHIND_LINK = "in a folder that is a link on this device; the team keeps it";
const UNREADABLE = "cannot be read: another program has the file open, or this device may not read it; Orbit Sync tries again by itself";
const OWN_REPOSITORY = "a Git repository of its own";
const LINK = "120000", GITLINK = "160000", RAW = ["--raw", "-z", "--ignore-submodules=none"];
const isFile = entry => /^100/.test(entry?.mode || "");
const pathLines = paths => Buffer.from(paths.map(p => `${p}\0`).join(""), "utf8");
const entryLines = (pairs, length) => Buffer.from(pairs.map(([p, e]) => `${e ? `${e.mode} ${e.sha}` : `0 ${"0".repeat(length)}`}\t${p}\0`).join(""), "utf8");

function changedGroups(groups, parent, actual) {
  const changed = new Set();
  for (const { head, blobs } of groups) {
    if (head !== parent || [...blobs].some(([p, oid]) => actual.get(p) !== oid)) {
      for (const p of blobs.keys()) changed.add(p);
    }
  }
  return changed;
}

async function copyIndex(fs, from, to) {
  const { mtimeMs } = await fs.stat(from), second = Math.floor(mtimeMs / 1000);
  await fs.copyFile(from, to);
  await fs.utimes(to, second, second).catch(() => {});
}

async function canRead(fs, file) {
  let handle = null;
  try {
    if (!(await fs.lstat(file)).isFile()) return true;
    handle = await fs.open(file, "r");
    await handle.read(Buffer.alloc(1), 0, 1, 0);
    return true;
  } catch (err) { return isGone(err); }
  finally { await handle?.close().catch(() => {}); }
}

class CommitIndex {
  constructor({ fs, git, root, file, source, maxBytes = Infinity }) {
    Object.assign(this, { fs, git, root, file, source, maxBytes, env: { GIT_INDEX_FILE: file }, base: "", refresh: new Map(), taken: new Set(), changes: new Map(), left: new Map() });
  }

  begin({ parent, staged = new Set(), deleted = new Set(), leaving = new Set() }) { Object.assign(this, { parent, staged, deleted, leaving }); }

  async open() {
    this.opened = true;
    await copyIndex(this.fs, this.source, this.file).catch(err => { if (!isGone(err)) throw err; });
    this.base = this.parent || await this.git.trimmed(["hash-object", "-t", "tree", "--stdin"]);
  }

  update(flags, input) { return this.git.run(["update-index", "-z", ...flags], { env: this.env, input }); }

  async take(paths) {
    const fresh = paths.filter(p => !this.taken.has(p));
    if (fresh.length) {
      if (!this.base) await this.open();
      const renamed = fresh.filter(p => this.leaving.has(p)), others = fresh.filter(p => !this.leaving.has(p));
      try {
        if (renamed.length) await this.update(["--force-remove", "--stdin"], pathLines(renamed));
        const reset = others.filter(p => this.refresh.has(p)).map(p => [p, this.refresh.get(p)]);
        if (reset.length) await this.update(["--index-info"], entryLines(reset, this.base.length));
        if (others.length) await this.read(others);
        for (const p of fresh) this.taken.add(p);
      } finally {
        const { entries } = rawChanges(await this.git.fields(["diff-index", "--cached", "--no-renames", ...RAW, this.base], { env: this.env }));
        this.changes = new Map(entries.map(e => [e.path, e]));
      }
      const unlike = await this.unlikeChecked(fresh.map(p => this.changes.get(p)).filter(Boolean));
      for (const [{ path }, reason] of unlike) this.left.set(path, reason);
      await this.putBack([...unlike.keys()]);
    }
    return new Map(paths.filter(p => this.changes.has(p)).map(p => [p, this.changes.get(p).now]));
  }

  async read(paths) {
    const flags = ["--add", "--remove", "--replace", "--stdin"];
    try { await this.update(flags, pathLines(paths)); }
    catch (err) {
      const refused = await this.unreadable(paths), rest = paths.filter(p => !refused.has(p));
      if (!refused.size) throw err;
      for (const [p, reason] of refused) this.left.set(p, reason);
      if (rest.length) await this.update(flags, pathLines(rest));
    }
  }

  async isBehindLink(p, folders) { return (await folders.obstacle(p).catch(() => null))?.isLink === true; }

  async unreadable(paths) {
    const folders = new FoldersOnTheWay(this), found = new Map();
    for (const p of paths) {
      if (await this.isBehindLink(p, folders)) found.set(p, BEHIND_LINK);
      else if (!await canRead(this.fs, nodePath.join(this.root, ...p.split("/")))) found.set(p, UNREADABLE);
    }
    return found;
  }

  async unlikeChecked(changes) {
    const files = changes.filter(c => isFile(c.now)), sizes = await catCheck(this.git, files.map(c => c.now.sha), "%(objectsize)");
    const large = new Set(files.filter((c, i) => !(Number(sizes[i]) <= this.maxBytes))), folders = new FoldersOnTheWay(this), unlike = new Map();
    for (const c of changes) {
      if (this.deleted.has(c.path)) {
        if (c.now) unlike.set(c, CHANGED);
        else if (await this.isBehindLink(c.path, folders)) unlike.set(c, BEHIND_LINK);
      }
      else if (c.now?.mode === LINK) unlike.set(c, IS_LINK);
      else if (large.has(c)) unlike.set(c, TOO_LARGE);
      else if (c.now?.mode === GITLINK) { if (c.was?.mode !== GITLINK) unlike.set(c, OWN_REPOSITORY); }
      else if (!isFile(c.now)) unlike.set(c, CHANGED);
    }
    return unlike;
  }

  async putBack(changes) {
    if (changes.length) await this.update(["--index-info"], entryLines(changes.map(c => [c.path, c.was]), this.base.length));
    for (const { path } of changes) this.changes.delete(path);
  }

  async treeOf(paths, groups = []) {
    const blobs = new Map(paths.filter(p => this.taken.has(p) && this.changes.has(p)).map(p => [p, this.changes.get(p).now?.sha || ""])), apart = changedGroups(groups, this.parent, blobs);
    const others = [...this.changes.values()].filter(c => !blobs.has(c.path) || apart.has(c.path));
    for (const { path } of others) if (apart.has(path) || ![this.taken, this.staged, this.deleted].some(known => known.has(path))) this.left.set(path, CHANGED);
    await this.putBack(others);
    const tree = await this.git.trimmed(["write-tree"], { env: this.env });
    return { tree, ...await treeChanges(this.git, this.base, tree) };
  }

  async lend(work) {
    const copy = `${this.file}-lent`;
    try { await copyIndex(this.fs, this.file, copy); return await work({ GIT_INDEX_FILE: copy }); }
    finally { await this.fs.unlink(copy).catch(() => {}); }
  }

  async close() { if (this.opened) await this.fs.unlink(this.file).catch(() => {}); }
}

module.exports = { CommitIndex, BEHIND_LINK, IS_LINK, OWN_REPOSITORY, TOO_LARGE, UNREADABLE, changedGroups, copyIndex, entryLines };
