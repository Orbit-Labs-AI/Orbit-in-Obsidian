"use strict";

const { lsG, lsS } = require("./lifecycle-monitor");
const { _: { O } } = require("./reference-providers");

const KEY = "orbit-lifecycle-retries";

class Retries {
  constructor(app) {
    this.app = app;
    this.open = new Map();
  }
  read() {
    const kept = lsG(this.app, KEY);
    if (O(kept)) for (const [id, actor] of Object.entries(kept)) if (typeof actor === "string" && actor) this.open.set(id, actor);
  }
  write() { lsS(this.app, KEY, this.open.size ? Object.fromEntries(this.open) : null); }
  actorOf(id) { return this.open.get(id) || ""; }
  begin(id, actor) { this.open.set(id, actor); this.write(); }
  end(id) { if (this.open.delete(id)) this.write(); }
  among(operations) { return operations.filter(({ id, state }) => state === "partial" && this.open.has(id)); }
  forget(operations) { for (const { id, state } of operations) if (state !== "partial") this.end(id); }
}

module.exports = { Retries };
