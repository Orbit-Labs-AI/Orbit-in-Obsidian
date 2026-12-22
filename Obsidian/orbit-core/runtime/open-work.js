"use strict";

const LIMIT_MS = 600000;

class OpenWork {
  constructor() { this.items = new Set(); }
  track(promise) {
    const item = { since: Date.now() }, end = () => { this.items.delete(item); };
    this.items.add(item);
    promise.then(end, end);
    return promise;
  }
  get busy() {
    const now = Date.now();
    return [...this.items].some(item => now - item.since < LIMIT_MS);
  }
}

module.exports = { OpenWork };
