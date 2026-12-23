"use strict";

const { plainIn } = require("../../orbit-core/storage/note-text");
const { mergeFile } = require("./merge");
const { withoutNumber } = require("./text-numbers");
const { lf } = require("./git");

const bytes = text => Buffer.from(text, "utf8");
const wordsOnly = text => text.split("\n").map(withoutNumber);

function joinNote(path, base, ours, theirs, at = Date.now()) {
  const res = mergeFile({ path, base: bytes(base), ours: bytes(ours), theirs: bytes(theirs), now: new Date(at) });
  if (res.content !== null && !res.copies.length) return { text: lf(res.content.toString("utf8")), conflicts: res.conflicts };
  return { text: ours, conflicts: [{ kind: "text", line: 0, from: 0, to: ours.length, quote: "", prefix: "", suffix: "", base, ours, theirs }] };
}

function afterThoseHeard(states) {
  const left = [...states], order = [];
  while (left.length) order.push(...left.splice(Math.max(0, left.findIndex(({ from }) => !left.some(({ view }) => from.includes(view)))), 1));
  return order;
}

function typings(all, disk) {
  const isKnown = all.some(({ base }) => base === disk), states = all.map(state => (isKnown && state.base !== disk ? { ...state, short: true } : state));
  const [lead, ...others] = [...states].sort((a, b) => a.short - b.short || b.fresh - a.fresh);
  if (!lead) return [];
  const here = new Set(states.map(({ view }) => view)), own = state => ({ ...state, base: state.from.every(view => here.has(view)) ? state.heard : state.base });
  return (lead.short ? afterThoseHeard(states).map(own) : [lead, ...others.map(state => ({ ...state, base: state.told }))]).filter(({ base, text }) => base !== text);
}

function joinTyping(path, raw, ...groups) {
  const disputes = new Map(), disk = plainIn(path, raw);
  let text = disk, other = raw;
  for (const { base, text: ours } of groups.flatMap(states => typings(states, disk))) {
    if (ours === text) continue;
    const out = base === text ? { text: ours, conflicts: [] } : joinNote(path, base, ours, text);
    for (const conflict of out.conflicts) {
      const same = JSON.stringify([conflict.kind, conflict.pointer ?? null, conflict.base, conflict.ours, conflict.theirs]);
      let key = same;
      for (let i = 1; disputes.has(key); i++) key = `${same}${i}`;
      disputes.set(key, { conflict, base, ours, other });
    }
    text = other = plainIn(path, out.text);
  }
  return { text, disputes };
}

function lineChanges(from, to) {
  const count = new Map();
  for (const [text, step] of [[to, 1], [from, -1]]) for (const line of wordsOnly(text)) if (line.trim()) count.set(line, (count.get(line) || 0) + step);
  return new Set([...count].filter(([, more]) => more).map(([line, more]) => `${Math.sign(more)}${line}`));
}

function holdsNothingOf(text, from, to) {
  const own = lineChanges(from, text);
  return text !== from && own.isDisjointFrom(lineChanges(from, to));
}

const disputeOf = ({ kind, pointer, base, ours, theirs }) => JSON.stringify([kind, pointer, ...[base, ours, theirs].map(wordsOnly)]);
const isDispute = (a, b) => disputeOf(a) === disputeOf(b);

module.exports = { joinNote, joinTyping, holdsNothingOf, isDispute };
