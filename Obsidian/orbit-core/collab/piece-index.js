"use strict";

const { unitList } = require("./comment-anchor");

const SHINGLES = 0.3, SHORT = 64;

function shingles(piece) {
  if (piece.shingles) return piece.shingles;
  const units = unitList(piece.text), counts = new Map();
  const add = key => counts.set(key, (counts.get(key) || 0) + 1);
  if (units.length === 1) add(units[0]);
  for (let n = 0; n + 1 < units.length; n++) add(units[n] + "\0" + units[n + 1]);
  return (piece.shingles = { counts, total: Math.max(1, units.length - 1) });
}

function resembles(x, y) {
  if (x.text.length + y.text.length <= SHORT) return true;
  const mine = shingles(x), theirs = shingles(y), [few, many] = mine.counts.size <= theirs.counts.size ? [mine, theirs] : [theirs, mine];
  let shared = 0;
  for (const [key, count] of few.counts) shared += Math.min(count, many.counts.get(key) || 0);
  return shared / Math.min(mine.total, theirs.total) >= SHINGLES;
}

function* byShingle(list) {
  const postings = new Map(), short = [], few = [];
  for (const piece of list) {
    yield;
    if (piece.text.length < SHORT) short.push(piece);
    const { counts, total } = shingles(piece);
    if (total < 3) few.push(piece);
    for (const key of counts.keys()) {
      const found = postings.get(key);
      if (!found) postings.set(key, piece);
      else if (Array.isArray(found)) found.push(piece);
      else postings.set(key, [found, piece]);
    }
  }
  const possible = piece => {
    const found = new Set();
    if (piece.text.length < SHORT) for (const other of short) if (other.text.length + piece.text.length <= SHORT) found.add(other);
    for (const key of shingles(piece).counts.keys()) {
      const matches = postings.get(key);
      if (Array.isArray(matches)) for (const other of matches) found.add(other);
      else if (matches) found.add(matches);
    }
    return found;
  };
  return { possible, few };
}

function otherPieces(gone, fresh) {
  let old, now;
  return {
    *targets(x) {
      if (fresh.length < 16 || shingles(x).total < 3) return fresh;
      return (now ??= yield* byShingle(fresh)).possible(x);
    },
    *sources(y) {
      if (gone.length < 16) return gone;
      const { possible, few } = (old ??= yield* byShingle(gone)), found = possible(y);
      for (const x of few) found.add(x);
      return found;
    },
  };
}

module.exports = { resembles, otherPieces };
