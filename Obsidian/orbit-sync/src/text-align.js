"use strict";

const { diffKeys } = require("../../orbit-core/ui/diff");
const { join, same, blank, wordy, wordsOf } = require("./text-units");
const { kindOf, insideCode, rowsOf, seatOf, sitsAt } = require("./text-outline");

const MAX_EDITS = 4000, MAX_PAIRS = 90000;

const keyOf = line => (kindOf(line) === "rule" ? "|-|" : line.trim().replace(/\s+/g, " "));
const crosses = (to, i, j) => to.some((n, m) => n >= 0 && m !== i && (i - m) * (j - n) <= 0);
const matched = to => to.reduce((sum, j) => sum + (j >= 0), 0);

function matches(a, b) {
  const pairs = [];
  let i = 0, j = 0;
  for (const h of diffKeys(a, b, MAX_EDITS)) {
    while (i < h.a0 && j < h.b0) pairs.push([i++, j++]);
    i = h.a1;
    j = h.b1;
  }
  while (i < a.length && j < b.length) pairs.push([i++, j++]);
  return pairs;
}

function* gapsIn(to, size) {
  for (let next = 0, i = 0, j = 0; next <= to.length; next++) {
    const end = next === to.length ? size : to[next];
    if (end < 0) continue;
    if (next > i && end > j) yield [i, next, j, end];
    i = next + 1;
    j = end + 1;
  }
}

function matchWordy(a, b, to) {
  const wordyIn = (list, from, end) => { const found = []; for (let n = from; n < end; n++) if (wordy(list[n])) found.push(n); return found; };
  for (const [from, end, low, high] of gapsIn(to, b.length)) {
    const x = wordyIn(a, from, end), y = wordyIn(b, low, high);
    for (const [m, n] of matches(x.map(i => a[i]), y.map(j => b[j]))) to[x[m]] = y[n];
  }
}

function matchBeside(a, b, to) {
  const taken = new Set(to), last = a.length - 1;
  const pair = (i, j) => { if (to[i] < 0 && a[i] === b[j] && !taken.has(j)) { to[i] = j; taken.add(j); } };
  for (let i = 0; i <= last; i++) if (i === 0 || to[i - 1] >= 0) pair(i, i === 0 ? 0 : to[i - 1] + 1);
  for (let i = last; i >= 0; i--) if (i === last || to[i + 1] >= 0) pair(i, i === last ? b.length - 1 : to[i + 1] - 1);
}

function link(a, b, to = new Array(a.list.length).fill(-1)) {
  matchWordy(a.list, b.list, to);
  if (a.keys !== a.list) matchWordy(a.keys, b.keys, to);
  matchBeside(a.keys, b.keys, to);
  return to;
}

function align([base, ...sides]) {
  const maps = sides.map(side => link(base, side)), [x, y] = sides.map((side, s) => side.list.length - 2 * matched(maps[s]));
  const near = x === y ? Number(join(sides[1].list) < join(sides[0].list)) : Number(y < x), far = 1 - near, on = link(sides[near], sides[far]);
  const through = link(base, sides[far], maps[near].map(j => (j < 0 ? -1 : on[j])));
  if (matched(through) >= matched(maps[far])) maps[far] = through;
  return { maps, near, on };
}

const alignTokens = lists => align(lists.map(list => ({ list, keys: list }))).maps;

const kept = (a, b) => a.length - diffKeys(a, b, MAX_EDITS).reduce((sum, h) => sum + h.a1 - h.a0, 0);
const apart = (a, b, common = kept(a, b)) => a.length + b.length - 2 * common;
const close = (a, b) => apart(a, b) * 8 <= a.length + b.length;
const unlike = (a, b) => kept(a, b) * 3 <= Math.min(a.length, b.length);

function inCommon(a, b) {
  const left = new Map();
  for (const word of a) left.set(word, (left.get(word) || 0) + 1);
  return b.reduce((sum, word) => { const n = left.get(word) || 0; if (n) left.set(word, n - 1); return sum + (n > 0); }, 0);
}

class LineAlignment {
  constructor(lists) {
    this.lists = lists;
    Object.assign(this, align(lists.map(list => ({ list, keys: list.map(keyOf) }))));
    this.known = lists.map(() => []);
    this.code = lists.map(insideCode);
  }

  unchanged(i) { return this.maps.every((to, s) => to[i] >= 0 && this.lists[s + 1][to[i]] === this.lists[0][i]); }

  words(s, n) { return (this.known[s][n] ??= Object.assign(this.code[s][n] ? [] : wordsOf(this.lists[s][n]), { kind: kindOf(this.lists[s][n]) })); }

  nearestTo(i, text) {
    const line = this.words(0, i), own = kept(line, text);
    const clearOf = (other, common, both) => 2 * (own - common) >= line.length - both || 2 * (other.length - line.length + 2 * (own - common)) >= other.length + line.length - 2 * both;
    return this.lists[0].every((_, n) => {
      const other = this.words(0, n);
      return n === i || same(other, line) || clearOf(other, inCommon(other, text), 0) || clearOf(other, kept(other, text), kept(line, other));
    });
  }

  isEdit(i, text) {
    const line = this.words(0, i), away = apart(line, text), size = line.length + text.length;
    return close(line, text) || (line.kind === text.kind && (away * 3 <= size || (line.length >= 4 && away === text.length - line.length)) && this.nearestTo(i, text));
  }

  editedForm(i, s, low, high) {
    const line = this.words(0, i), missing = j => (this.words(s, j).length ? line.length - kept(line, this.words(s, j)) : Infinity), atLeast = j => line.length - inCommon(line, this.words(s, j));
    let best = -1, least = Infinity, next = Infinity;
    for (let j = low; j < high; j++) {
      const lost = atLeast(j) < next ? missing(j) : Infinity;
      if (lost < least) { next = least; least = lost; best = j; } else next = Math.min(next, lost);
    }
    if (best < 0 || least * 2 >= next || !this.isEdit(i, this.words(s, best))) return -1;
    const own = (this.own ??= this.maps.map(to => new Set(to)))[s - 1];
    return this.lists[s].some((_, j) => (j < low || j >= high) && !own.has(j) && atLeast(j) < least && missing(j) < least) ? -1 : best;
  }

  pairEdited({ at, end }, s, to, explained) {
    for (let pairs = null; !pairs || pairs.length;) {
      const found = [];
      for (const [from, stop, low, high] of gapsIn(to, end[s] - at[s])) {
        for (let i = from; i < stop && (stop - from) * (high - low) <= MAX_PAIRS; i++) {
          const j = this.words(0, at[0] + i).length ? this.editedForm(at[0] + i, s, at[s] + low, at[s] + high) - at[s] : -1;
          if (j >= 0 && !explained.has(j)) found.push([i, j]);
        }
      }
      pairs = found.filter(([i, j]) => !found.some(([m, n]) => m !== i && (i - m) * (j - n) <= 0));
      for (const [i, j] of pairs) to[i] = j;
    }
  }

  hunk(piece) {
    const { at, end } = piece, { near } = this, far = 1 - near;
    const inside = (to, from, s) => to.slice(at[from], end[from]).map(j => (j < at[s] || j >= end[s] ? -1 : j - at[s]));
    const lists = this.lists.map((list, s) => list.slice(at[s], end[s])), start = this.maps.map((to, s) => inside(to, 0, s + 1)), on = inside(this.on, near + 1, far + 1);
    const maps = start.map(to => to.map((j, i) => (wordy(lists[0][i]) ? j : -1)));
    this.pairEdited(piece, near + 1, maps[near], new Set());
    maps[near].forEach((j, i) => { if (j >= 0 && on[j] >= 0 && maps[far][i] < 0 && !crosses(maps[far], i, on[j])) maps[far][i] = on[j]; });
    this.pairEdited(piece, far + 1, maps[far], new Set(on));
    start.forEach((to, s) => to.forEach((j, i) => { if (j >= 0 && maps[s][i] < 0 && !crosses(maps[s], i, j)) maps[s][i] = j; }));
    return joinAdditions(lists, maps, near, on);
  }
}

function sharedAdditions(texts, maps, on) {
  const origins = maps.map(to => new Map(to.map((j, i) => [j, i]))), twins = [new Map(), new Map()];
  on.forEach((k, j) => { if (k >= 0 && texts[0][j] === texts[1][k] && !origins[0].has(j) && !origins[1].has(k)) { twins[0].set(j, k); twins[1].set(k, j); } });
  const rows = texts.map((list, s) => rowsOf(list, n => origins[s].get(n) ?? (twins[s].has(n) ? `both:${s ? twins[1].get(n) : n}` : `${s}:${n}`)));
  const present = rows.map(list => new Set(list.map(row => row.id)));
  const sameSeat = (s, n) => {
    const m = twins[s].get(n), [here, there] = [[s, n], [1 - s, m]].map(([side, at]) => (m === undefined ? undefined : seatOf(rows[side], at, id => present[1 - side].has(id))));
    return m !== undefined && (here !== undefined ? sitsAt(rows[1 - s], m, here) : there === undefined || sitsAt(rows[s], n, there));
  };
  const found = new Set(), spare = [new Set(), new Set()];
  for (const s of [0, 1]) {
    for (let n = 0, run = []; n <= texts[s].length; n++) {
      if (n < texts[s].length && !origins[s].has(n)) { run.push(n); continue; }
      const own = run, solid = own.filter(m => !blank(texts[s][m]));
      run = [];
      if (!solid.length || !solid.every(m => sameSeat(s, m))) continue;
      const first = solid.map(m => (s ? twins[1].get(m) : m));
      if (!first.every(j => found.has(j))) for (const m of own) if (blank(texts[s][m])) spare[s].add(m);
      for (const j of first) found.add(j);
    }
  }
  return { pairs: [...found].sort((a, b) => a - b).map(j => [j, twins[0].get(j)]), spare };
}

function joinAdditions(lists, maps, near, on) {
  const order = [near, 1 - near], texts = order.map(s => lists[s + 1]), tos = order.map(s => maps[s]), { pairs, spare } = sharedAdditions(texts, tos, on);
  const between = (to, n, counts) => [to.findLastIndex((j, i) => j >= 0 && j < n && counts(i)) + 1, to.findIndex((j, i) => j > n && counts(i))].map(p => (p < 0 ? to.length : p));
  const added = [];
  for (const pair of pairs) {
    const last = added.at(-1);
    if (last && last.pair[1] > pair[1]) continue;
    for (const counts of [() => true, i => !blank(lists[0][i])]) {
      const [[a, b], [c, d]] = pair.map((n, s) => between(tos[s], n, counts)), at = Math.max(a, c, last?.at ?? 0);
      if (at <= Math.min(b, d)) { added.push({ at, pair }); break; }
    }
  }
  const base = [], out = [[], []];
  const push = (line, places) => { base.push(line); places.forEach((n, s) => out[s].push(n)); };
  for (let i = 0, n = 0; i <= lists[0].length; i++) {
    for (; added[n]?.at === i; n++) push(texts[0][added[n].pair[0]], added[n].pair);
    if (i < lists[0].length) push(lists[0][i], tos.map(to => to[i]));
  }
  out.forEach((to, s) => {
    base.forEach((line, i) => { if (blank(line) && to[i] >= 0 && crosses(to, i, to[i])) to[i] = -1; });
    matchBeside(base.map(keyOf), texts[s].map(keyOf), to);
    const known = new Set(to), stay = [...texts[s].keys()].filter(n => known.has(n) || !spare[s].has(n)), place = new Map(stay.map((n, m) => [n, m]));
    texts[s] = stay.map(n => texts[s][n]);
    out[s] = to.map(n => place.get(n) ?? -1);
  });
  return { lists: [base, texts[near], texts[1 - near]], maps: [out[near], out[1 - near]] };
}

module.exports = { matches, alignTokens, close, unlike, LineAlignment };
