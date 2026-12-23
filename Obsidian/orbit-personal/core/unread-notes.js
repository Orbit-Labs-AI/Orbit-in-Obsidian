"use strict";

const { isIndexComplete, whenIndexComplete } = require("../../orbit-core/runtime/metadata-index");

const LOOK_AGAIN_MS = 250;

class UnreadNotes {
  constructor(app, onRead) { Object.assign(this, { app, onRead, files: new Set(), timer: null, isWaiting: false, stopped: false }); }
  isRead(file) { return Boolean(this.app.metadataCache?.getFileCache?.(file)); }
  watch(files) {
    for (const file of files) if (!this.isRead(file)) this.files.add(file);
    this.wait();
  }
  wait() {
    if (this.isWaiting || this.stopped || !this.files.size) return;
    this.isWaiting = true;
    whenIndexComplete(this.app, () => {
      if (!this.stopped) this.timer = setTimeout(() => { this.isWaiting = false; this.look(); }, LOOK_AGAIN_MS);
    });
  }
  look() {
    const isLast = isIndexComplete(this.app), read = [...this.files].filter(file => this.isRead(file));
    for (const file of read) this.files.delete(file);
    if (read.length) this.onRead(read);
    if (!isLast) this.wait();
  }
  delete(file) { return this.files.delete(file); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.files.clear(); }
}

module.exports = { UnreadNotes };
