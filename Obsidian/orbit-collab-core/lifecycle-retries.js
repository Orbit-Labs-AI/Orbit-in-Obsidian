"use strict";

const { lsG, lsS } = require("./lifecycle-monitor");
const { pendingOn } = require("./lifecycle-records");
const { _: { O } } = require("./reference-providers");

const KEY = "orbit-lifecycle-retries";
const canGoOn = ({ action, state }) => state === "planned" || (state === "partial" && action !== "restore");

class Retries {
  constructor(app) {
    this.app = app;
    this.open = new Map();
    this.isKept = false;
  }
  read() {
    const kept = lsG(this.app, KEY);
    this.isKept = O(kept);
    if (this.isKept) for (const [id, actor] of Object.entries(kept)) if (typeof actor === "string" && actor) this.open.set(id, actor);
  }
  write() { lsS(this.app, KEY, Object.fromEntries(this.open)); }
  adopt(operations, device) {
    if (this.isKept) return;
    for (const { id, actor } of pendingOn(operations, device)) this.open.set(id, actor);
    this.isKept = true;
    this.write();
  }
  actorOf(id) { return this.open.get(id) || ""; }
  begin(id, actor) { this.open.set(id, actor); this.write(); }
  end(id) { if (this.open.delete(id)) this.write(); }
  among(operations) { return operations.filter(op => canGoOn(op) && this.open.has(op.id)); }
  forget(operations) { for (const op of operations) if (!canGoOn(op)) this.end(op.id); }
}

module.exports = { Retries };
