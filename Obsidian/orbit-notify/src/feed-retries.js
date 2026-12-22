"use strict";

const BACKOFF = Object.freeze([5000, 30000, 120000, 300000]), TRIES = 4;
const hopeless = e => e?.name === "TypeError" || e?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
const backoff = failures => BACKOFF[Math.min(failures, BACKOFF.length) - 1];

class FeedRetries {
  constructor(clock) { Object.assign(this, { clock, open: new Map() }); }
  get size() { return this.open.size; }
  has(key) { return this.open.has(key); }
  waits(key) { return this.open.get(key)?.at > this.clock(); }
  last(key) { return this.open.get(key)?.tries === TRIES - 1; }
  postpone(key, error, item = null) {
    const tries = (this.open.get(key)?.tries || 0) + 1;
    if (tries >= TRIES || hopeless(error)) { this.open.delete(key); return false; }
    this.open.set(key, { item, tries, at: this.clock() + backoff(tries) });
    return true;
  }
  drop(key) { this.open.delete(key); }
  keep(wanted) { for (const [key, e] of this.open) if (!wanted(key, e.item)) this.open.delete(key); }
  items() { return [...this.open].filter(([, e]) => e.item).map(([key, e]) => [key, e.item]); }
  nextIn() { return this.open.size ? Math.max(0, Math.min(...[...this.open.values()].map(e => e.at)) - this.clock()) : undefined; }
}

module.exports = { FeedRetries, backoff };
