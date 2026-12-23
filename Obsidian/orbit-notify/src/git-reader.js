"use strict";
const { GitHistory, gitBinary } = require("../../orbit-core/node/git-history");
const { ERR, safely } = require("./common");

class GitReader {
  constructor({ app, active }) { Object.assign(this, { app, active, reader: null, readerPromise: null, blobBatch: null }); }
  open() {
    return (this.readerPromise ||= (async () => {
      const root = this.app.vault.adapter?.getBasePath?.();
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const git = new GitHistory({ root, gitPath: await gitBinary(this.app), remember: true });
      if (!this.active()) { git.dispose(); throw new Error(ERR.unloading); }
      return (this.reader = git);
    })().catch(e => { this.readerPromise = null; throw e; }));
  }
  blobs(specs) {
    const batch = (this.blobBatch ||= { specs: new Set(), promise: null });
    for (const s of specs) batch.specs.add(s);
    return (batch.promise ||= new Promise(r => setTimeout(r, 0)).then(async () => {
      if (this.blobBatch === batch) this.blobBatch = null;
      return (await this.open()).blobs([...batch.specs]);
    }));
  }
  drop() { const git = this.reader; this.reader = this.readerPromise = null; safely(() => git?.dispose()); }
}

module.exports = { GitReader };
