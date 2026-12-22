"use strict";

const { mergeFile } = require("./merge");
const { lf } = require("./git");

const bytes = text => Buffer.from(text, "utf8");

function joinNote(path, base, ours, theirs, at = Date.now()) {
  const res = mergeFile({ path, base: bytes(base), ours: bytes(ours), theirs: bytes(theirs), now: new Date(at) });
  if (res.content !== null && !res.copies.length) return { text: lf(res.content.toString("utf8")), conflicts: res.conflicts };
  return { text: ours, conflicts: [{ kind: "text", line: 0, from: 0, to: ours.length, quote: "", prefix: "", suffix: "", base, ours, theirs }] };
}

function lineChanges(from, to) {
  const count = new Map();
  for (const [text, step] of [[to, 1], [from, -1]]) for (const line of text.split("\n")) if (line.trim()) count.set(line, (count.get(line) || 0) + step);
  return new Set([...count].filter(([, more]) => more).map(([line, more]) => `${Math.sign(more)}${line}`));
}

function holdsNothingOf(text, from, to) {
  const own = lineChanges(from, text);
  return text !== from && own.isDisjointFrom(lineChanges(from, to));
}

const isDispute = (a, b) => ["kind", "base", "ours", "theirs"].every(key => a[key] === b[key]) && JSON.stringify(a.pointer) === JSON.stringify(b.pointer);

module.exports = { joinNote, holdsNothingOf, isDispute };
