"use strict";
const TEXT_CACHE_BYTES = 16 * 1048576;
class TextCache {
  constructor(limit = TEXT_CACHE_BYTES) { Object.assign(this, { limit, entries: new Map(), bytes: 0 }); }
  sizeOf(v) { return typeof v?.text === "string" ? 2 * v.text.length : 0; }
  has(k) { return this.entries.has(k); }
  get(k) {
    if (!this.entries.has(k)) return undefined;
    const v = this.entries.get(k);
    this.entries.delete(k); this.entries.set(k, v);
    return v;
  }
  set(k, v) {
    if (this.entries.has(k)) { this.bytes -= this.sizeOf(this.entries.get(k)); this.entries.delete(k); }
    const size = this.sizeOf(v);
    if (size > this.limit) return v;
    this.entries.set(k, v); this.bytes += size;
    for (const [old, entry] of this.entries) {
      if (this.bytes <= this.limit) break;
      this.entries.delete(old);
      this.bytes -= this.sizeOf(entry);
      }
    return v;
  }
  clear() { this.entries.clear(); this.bytes = 0; }
}
module.exports = { TextCache, TEXT_CACHE_BYTES };
