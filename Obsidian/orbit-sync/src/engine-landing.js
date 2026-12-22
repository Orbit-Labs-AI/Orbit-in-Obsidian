"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { ensureWrite } = require("./git");
const { keptFolder } = require("./protection");
const { replaceFile, place, sameFile, isGone } = require("./replace-file");

const FRESH = "fresh", TAKEN = "taken";

class LandingPart {
  async landingFolder() {
    if (!this.landingRoot) {
      const [vault, git] = await Promise.all([this.root, this.gitDir].map(folder => this.fs.stat(folder)));
      this.landingRoot = vault.dev === git.dev ? this._gitRel("orbit-sync/landing") : this.workFile(".orbit-sync/landing");
    }
    return this.landingRoot;
  }

  async landingFiles(id, p) {
    const folder = await this.landingFolder(), at = p.split("/");
    return { file: this.workFile(p), fresh: nodePath.join(folder, FRESH, id, ...at), claim: nodePath.join(folder, TAKEN, id, ...at) };
  }

  async flushFile(file) {
    const handle = await this.fs.open(file, "r+");
    try { await handle.sync(); } finally { await handle.close(); }
  }

  async replaceText(p, was, next) {
    const { file, fresh, claim } = await this.landingFiles(randomUUID(), p);
    let mode;
    try { mode = (await this.fs.stat(file)).mode & 0o777; } catch (err) { if (isGone(err)) return false; throw err; }
    try {
      await ensureWrite(this.fs, fresh, next);
      await this.flushFile(fresh);
      await this.fs.chmod(fresh, mode);
      return await replaceFile(this.fs, { file, fresh, claim, holds: async taken => was.equals(await this.fs.readFile(taken)) });
    } finally { await this.fs.unlink(fresh).catch(() => {}); }
  }

  async namesIn(folder) {
    try { return await this.fs.readdir(folder, { withFileTypes: true }); } catch (err) { if (isGone(err)) return []; throw err; }
  }

  async filesUnder(folder) {
    const found = [];
    for (const entry of await this.namesIn(folder)) {
      if (!entry.isDirectory()) found.push(entry.name);
      else for (const name of await this.filesUnder(nodePath.join(folder, entry.name))) found.push(`${entry.name}/${name}`);
    }
    return found;
  }

  async returnTaken() {
    const folder = await this.landingFolder(), taken = nodePath.join(folder, TAKEN), back = [], kept = [], keptIn = keptFolder(this.clock.now());
    if (!(await this.namesIn(folder)).length) return;
    for (const { name: id } of await this.namesIn(taken)) {
      for (const p of await this.filesUnder(nodePath.join(taken, id))) {
        const { file, fresh, claim } = await this.landingFiles(id, p);
        if (await sameFile(this.fs, fresh, file)) continue;
        if (await place(this.fs, claim, file).then(() => true, () => false)) { back.push(p); continue; }
        const target = nodePath.join(this._gitRel(keptIn), ...p.split("/"));
        await this.fs.mkdir(nodePath.dirname(target), { recursive: true });
        await this.moveFile(claim, target);
        this.noteAccess({ path: p, kind: "kept", kept: `.git/${keptIn}` });
        kept.push(p);
      }
    }
    await this.fs.rm(folder, { recursive: true, force: true });
    if (!back.length && !kept.length) return;
    this.dirty = true;
    this._log("info", "sync.file-returned", { returned: back.length, kept: kept.length, paths: [...back, ...kept].slice(0, 20) }, { keep: true });
  }
}

module.exports = { LandingPart, FRESH, TAKEN };
