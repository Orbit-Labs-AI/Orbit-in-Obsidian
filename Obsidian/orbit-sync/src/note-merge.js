"use strict";

const { mergeFile } = require("./merge");
const { lf } = require("./git");

const bytes = text => (text === null ? null : Buffer.from(text, "utf8"));
const conflictKey = c => JSON.stringify([c.kind, c.pointer ?? null, c.theirs]);

function mergeNote(path, base, ours, theirs, at = Date.now()) {
  const res = mergeFile({ path, base: bytes(base), ours: bytes(ours), theirs: bytes(theirs), now: new Date(at) });
  return res.copies.length || res.content === null ? null : { text: lf(res.content.toString("utf8")), conflicts: res.conflicts };
}

function lineChanges(from, to) {
  const count = new Map(), gained = [], lost = [];
  for (const [text, step] of [[to, 1], [from, -1]]) for (const line of (text ?? "").split("\n")) if (line.trim()) count.set(line, (count.get(line) || 0) + step);
  for (const [line, more] of count) if (more) (more > 0 ? gained : lost).push(line);
  return { gained, lost };
}
const apart = (a, b) => { const set = new Set(b); return a.every(line => !set.has(line)); };

function holdsChange(path, text, from, to) {
  const change = lineChanges(from, to), away = lineChanges(to, text);
  if (!change.gained.length && !change.lost.length) return mergeNote(path, from, text, to)?.text === text;
  return apart(change.gained, away.lost) && apart(change.lost, away.gained);
}

function lacksChange(text, from, to) {
  const change = lineChanges(from, to), away = lineChanges(from, text);
  return change.gained.length + change.lost.length > 0 && apart(change.gained, away.gained) && apart(change.lost, away.lost);
}

function mergeOpen({ path, baseText, theirsText, disk = null, saves = [], editor = null, editorBase = null, at }) {
  const step = (from, ours, theirs) => mergeNote(path, from, ours, theirs, at)?.text ?? null;
  const conflictsOf = text => (text === theirsText ? [] : mergeNote(path, baseText, text, theirsText, at)?.conflicts || []);
  const pulled = disk !== null && disk !== theirsText && (baseText === null || holdsChange(path, disk, baseText, theirsText));
  let merged = pulled ? disk : theirsText;
  for (const text of [...(disk === null || pulled ? [] : [disk]), ...saves].map(lf)) {
    if (text === merged || text === baseText) continue;
    if ((merged = step(baseText, text, merged)) === null) return null;
  }
  if (editor !== null && editor !== merged) {
    const copied = editorBase !== null && lacksChange(editor, baseText, theirsText) && !lacksChange(editorBase, baseText, theirsText);
    const from = editorBase === null || copied ? baseText : editorBase;
    if (editor !== from && (merged = step(from, editor, merged)) === null) return null;
  }
  const known = new Set(pulled ? conflictsOf(disk).map(conflictKey) : []);
  return { text: merged, conflicts: conflictsOf(merged).filter(c => !known.has(conflictKey(c))) };
}

module.exports = { mergeNote, holdsChange, lacksChange, mergeOpen, conflictKey };
