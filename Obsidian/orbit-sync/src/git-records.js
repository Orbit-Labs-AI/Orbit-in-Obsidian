"use strict";

const { retryUnreadable } = require("../../orbit-core/runtime/plugin-data");
const { asideName, readRecord } = require("../../orbit-core/runtime/record-file");
const { flushFile } = require("../../orbit-core/storage/vault-paths");
const { ensureWrite } = require("./git");
const { isGone } = require("./replace-file");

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

  read(rel, parse) { return readRecord(this.files, rel, parse); }

  async open(rel, parse) {
    const found = await this.read(rel, parse);
    if (found.failed) throw found.failed;
    if (!found.unreadable) return { value: found.value ?? null };
    const aside = asideName(rel, this.now());
    await this.fs.rename(this.at(rel), this.at(aside));
    this.log("warn", "sync.record-set-aside", { file: `.git/${rel}`, kept: `.git/${aside}` }, { keep: true });
    return { value: null, aside };
  }

  write(rel, value) { return this.put(rel, `${JSON.stringify(value, null, 2)}\n`); }

  async put(rel, text) {
    const file = this.at(rel), fresh = `${file}.tmp`;
    await ensureWrite(this.fs, fresh, text);
    await flushFile(this.fs, fresh);
    await this.fs.rename(fresh, file);
  }
}

module.exports = { GitRecords };
