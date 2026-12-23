"use strict";

const nodePath = require("node:path");
const { isGone } = require("./replace-file");

const NONE = "", LINK = "link", OTHER = "other";
const foldersOf = p => p.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

class FoldersOnTheWay {
  constructor({ fs, git, root }) { Object.assign(this, { fs, git, root, known: new Map() }); }

  async gitGoesThrough(folder) {
    return (await this.git.run(["check-ignore", "-q", "--", `./${folder}/x`], { ok: [0, 1, 128], literal: false })).code !== 128;
  }

  async standsAt(folder) {
    const at = nodePath.join(this.root, ...folder.split("/")), st = await this.fs.lstat(at).catch(err => { if (isGone(err)) return null; throw err; });
    if (!st || st.isDirectory()) return NONE;
    if (!st.isSymbolicLink()) return OTHER;
    const leadsToFolder = await this.fs.stat(at).then(s => s.isDirectory(), () => false);
    return leadsToFolder && await this.gitGoesThrough(folder) ? NONE : LINK;
  }

  async obstacle(p) {
    for (const folder of foldersOf(p)) {
      if (!this.known.has(folder)) this.known.set(folder, await this.standsAt(folder));
      const kind = this.known.get(folder);
      if (kind) return { path: folder, isLink: kind === LINK };
    }
    return null;
  }
}

module.exports = { FoldersOnTheWay };
