"use strict";

const { retryUnreadable } = require("../../orbit-core/runtime/plugin-data");
const { asideName, readRecord } = require("../../orbit-core/runtime/record-file");
const { flushFile } = require("../../orbit-core/storage/vault-paths");
const { ensureWrite } = require("./git");
const { isGone } = require("./replace-file");

const TWICE = new Set(["pull", "held-merges", "half-moves"].map(name => `orbit-sync/${name}.json`)), BUSY = new Set(["EBUSY", "EPERM", "EACCES", "EMFILE", "ENFILE"]);
const copyOf = rel => `${rel}.copy`;

class GitRecords {
  constructor({ fs, at, now, log }) {
    Object.assign(this, { fs, at, now, log });
    this.files = { read: rel => fs.readFile(at(rel), "utf8").catch(err => { if (isGone(err)) return null; throw err; }) };
  }

  async text(rel) {
    const { text, failed } = await retryUnreadable(() => this.files.read(rel).then(text => ({ text }), failed => ({ failed })), found => found.failed);
    if (failed) throw failed;
    return text;
  }

  async read(rel, parse) {
    const found = await readRecord(this.files, rel, parse);
    if (!found.unreadable || BUSY.has(found.failed?.code) || !TWICE.has(rel)) return found;
    const copy = await readRecord(this.files, copyOf(rel), parse);
    if (copy.value === undefined) return copy.failed ? copy : found;
    try { await this.restore(rel); } catch (failed) { return { unreadable: true, failed }; }
    return copy;
  }

  async restore(rel) {
    const damaged = await this.fs.readFile(this.at(rel)).catch(() => null), aside = asideName(rel, this.now());
    await this.put(rel, await this.text(copyOf(rel)));
    if (damaged && await this.fs.writeFile(this.at(aside), damaged).then(() => true, () => false)) this.noteAside(rel, aside);
  }

  async open(rel, parse) {
    const found = await this.read(rel, parse);
    if (found.failed) throw found.failed;
    return found.unreadable ? { value: null, aside: await this.setAside(rel) } : { value: found.value ?? null };
  }

  async setAside(rel) {
    const aside = asideName(rel, this.now());
    await this.fs.rename(this.at(rel), this.at(aside));
    this.noteAside(rel, aside);
    return aside;
  }

  noteAside(rel, aside) { this.log("warn", "sync.record-set-aside", { file: `.git/${rel}`, kept: `.git/${aside}` }, { keep: true }); }

  async write(rel, value) {
    const text = `${JSON.stringify(value, null, 2)}\n`;
    if (TWICE.has(rel)) await this.put(copyOf(rel), text);
    await this.put(rel, text);
  }

  async remove(rel) {
    for (const name of [copyOf(rel), rel]) await this.fs.unlink(this.at(name)).catch(err => { if (!isGone(err)) throw err; });
  }

  async put(rel, text) {
    const file = this.at(rel), fresh = `${file}.tmp`;
    await ensureWrite(this.fs, fresh, text);
    await flushFile(this.fs, fresh);
    await this.fs.rename(fresh, file);
  }
}

module.exports = { GitRecords };
