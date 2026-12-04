"use strict";

const TEXT_CACHE_BYTES = 16 * 1048576;

class TextCache {
  constructor(limit = TEXT_CACHE_BYTES) { this.limit = limit; this.entries = new Map(); this.bytes = 0; }
  sizeOf(value) { return typeof value?.text === "string" ? 2 * value.text.length : 0; }
  has(key) { return this.entries.has(key); }
  get(key) {
    if (!this.entries.has(key)) return undefined;
    const value = this.entries.get(key);
    this.entries.delete(key); this.entries.set(key, value);
    return value;
  }
  set(key, value) {
    if (this.entries.has(key)) { this.bytes -= this.sizeOf(this.entries.get(key)); this.entries.delete(key); }
    const size = this.sizeOf(value);
    if (size > this.limit) return value;
    this.entries.set(key, value); this.bytes += size;
    for (const [oldest, entry] of this.entries) {
      if (this.bytes <= this.limit) break;
      this.entries.delete(oldest); this.bytes -= this.sizeOf(entry);
    }
    return value;
  }
  clear() { this.entries.clear(); this.bytes = 0; }
}

module.exports = { TextCache, TEXT_CACHE_BYTES };
