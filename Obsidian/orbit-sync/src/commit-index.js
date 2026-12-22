"use strict";

const { catCheck, rawChanges } = require("./git");
const { isGone } = require("./replace-file");

const IS_LINK = "symbolic link", TOO_LARGE = "larger than 50 MB", CHANGED = "";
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

class CommitIndex {
  constructor({ fs, git, file, source, maxBytes = Infinity }) {
    Object.assign(this, { fs, git, file, source, maxBytes, env: { GIT_INDEX_FILE: file }, base: "", taken: new Set(), changes: new Map(), left: new Map() });
  }

  begin({ parent, staged = new Set(), deleted = new Set(), leaving = new Set() }) { Object.assign(this, { parent, staged, deleted, leaving }); }

  async open() {
    this.opened = true;
    await this.fs.copyFile(this.source, this.file).catch(err => { if (!isGone(err)) throw err; });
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
        if (others.length) await this.update(["--add", "--remove", "--stdin"], pathLines(others));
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

  async unlikeChecked(changes) {
    const files = changes.filter(c => isFile(c.now)), sizes = await catCheck(this.git, files.map(c => c.now.sha), "%(objectsize)");
    const large = new Set(files.filter((c, i) => !(Number(sizes[i]) <= this.maxBytes))), unlike = new Map();
    for (const c of changes) {
      if (this.deleted.has(c.path)) { if (c.now) unlike.set(c, CHANGED); }
      else if (c.now?.mode === LINK) unlike.set(c, IS_LINK);
      else if (large.has(c)) unlike.set(c, TOO_LARGE);
      else if (!isFile(c.now) && !(c.now?.mode === GITLINK && c.was?.mode === GITLINK)) unlike.set(c, CHANGED);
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
    for (const { path } of others) if (apart.has(path) || !(this.taken.has(path) || this.staged.has(path))) this.left.set(path, CHANGED);
    await this.putBack(others);
    const tree = await this.git.trimmed(["write-tree"], { env: this.env });
    return { tree, ...rawChanges(await this.git.fields(["diff-tree", "-r", "-M", ...RAW, this.base, tree])) };
  }

  async lend(work) {
    const copy = `${this.file}-lent`;
    try { await this.fs.copyFile(this.file, copy); return await work({ GIT_INDEX_FILE: copy }); }
    finally { await this.fs.unlink(copy).catch(() => {}); }
  }

  async close() { if (this.opened) await this.fs.unlink(this.file).catch(() => {}); }
}

module.exports = { CommitIndex, IS_LINK, TOO_LARGE, changedGroups, entryLines };
