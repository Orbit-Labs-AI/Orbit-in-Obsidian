"use strict";
const { namesOfPage } = require("../../orbit-core/collab/activity-parts");

class PageOverTime {
  constructor({ git, moves, unit, isNamed }) {
    const { path, last, at } = unit;
    Object.assign(this, { git, path, last, moves: isNamed && typeof moves?.names === "function" ? moves : null, found: new Map(), written: new Set(unit.paths) });
    this.names = new Set([path, ...namesOfPage(moves, path, { commit: last, since: at }).map(name => name.path), ...unit.paths]);
  }
  include(...paths) {
    for (const path of paths) {
      this.names.add(path);
      this.written.add(path);
    }
  }
  stoodAt(name, commit) {
    const at = { commit: this.last, since: Number.MAX_SAFE_INTEGER, names: [this.path] };
    return !this.moves || this.moves.resolve(name, { commit, at }) === this.path;
  }
  nameAt(commit) {
    if (this.moves && this.names.size === 1) return this.path;
    const key = `${commit}:${this.names.size}`;
    if (!this.found.has(key)) this.found.set(key, this.findName(commit));
    return this.found.get(key);
  }
  async findName(commit) {
    const names = [...this.names], now = `${this.last}:${this.path}`, blobs = await this.git.blobs([now, ...names.map(name => `${commit}:${name}`)], { check: true });
    if (!blobs.get(now)?.present) return "";
    return names.find(name => blobs.get(`${commit}:${name}`)?.present && this.stoodAt(name, commit)) || "";
  }
  commitsUnder(name, commits) {
    const isOwn = (sha, { path, oldPath }) => [path, oldPath].some(p => p === this.path || p === name) || (this.names.has(path) && this.stoodAt(path, sha));
    return commits.map(commit => ({ ...commit, paths: (commit.paths || []).filter(entry => isOwn(commit.sha, entry)).map(entry => ({ ...entry, path: this.path, oldPath: "" })) }));
  }
  async isUnchangedSince(commit, sameText) {
    const name = commit && typeof sameText === "function" ? await this.nameAt(commit) : "", specs = [`${commit}:${name}`, `${this.last}:${this.path}`];
    if (!name) return false;
    const blobs = await this.git.blobs(specs);
    return sameText(...specs.map(spec => blobs.get(spec)?.text));
  }
}

module.exports = { PageOverTime };
