"use strict";

const { diffKeys } = require("../../orbit-core/ui/diff");
const { join, blank, wordy, wordsOf } = require("./text-units");
const { kindOf, insideCode, rowsOf, seatOf, sitsAt } = require("./text-outline");
const { withoutNumber } = require("./text-numbers");

const MAX_EDITS = 4000, MAX_PAIRS = 90000, MAX_WORDS = 1e8;

const keyOf = line => {
  const row = /^([ \t]*\|)(.*)\|[ \t]*\n?$/.exec(line);
  if (!row || line.includes("\\|") || line.includes("`")) return line;
  const rule = kindOf(line) === "rule", cells = row[2].split("|").map(cell => cell.trim());
  return row[1] + cells.map(cell => rule && /^:?-+:?$/.test(cell) ? cell.replace(/-+/, "-") : cell).join("|") + "|";
};
const blockId = line => /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line)?.[1];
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

function placesIn(list, from, end, holds) {
  const found = [];
  for (let n = from; n < end; n++) if (holds(list[n])) found.push(n);
  return found;
}

function matchWordy(a, b, to) {
  for (const [from, end, low, high] of gapsIn(to, b.length)) {
    const x = placesIn(a, from, end, wordy), y = placesIn(b, low, high, wordy);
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
  const through = link(base, sides[far], maps[near].map((j, i) => (j < 0 || blank(base.list[i]) ? -1 : on[j])));
  if (matched(through) >= matched(maps[far])) maps[far] = through;
  return { maps, near, on };
}

const alignTokens = lists => align(lists.map(list => ({ list, keys: list }))).maps;

const kept = (a, b, edits = MAX_EDITS) => a.length - diffKeys(a, b, Math.min(edits, MAX_EDITS)).reduce((sum, h) => sum + h.a1 - h.a0, 0);
const isCostly = (a, b) => a.length * b.length > MAX_PAIRS || a.flat().length * b.flat().length > MAX_WORDS;

function inCommon(a, b) {
  const left = new Map();
  for (const word of a) left.set(word, (left.get(word) || 0) + 1);
  return b.reduce((sum, word) => { const n = left.get(word) || 0; if (n) left.set(word, n - 1); return sum + (n > 0); }, 0);
}

function similar(old, fresh) {
  const size = old.length + fresh.length, isEnough = common => common * 3 >= size || (old.length >= 4 && common === old.length);
  return isEnough(inCommon(old, fresh)) && isEnough(kept(old, fresh, Math.max(Math.ceil(size / 3), fresh.length - old.length)));
}

function repeatedLines(lists) {
  const counts = new Map(), uncertain = new Set();
  lists.forEach((list, s) => {
    for (const line of list) {
      if (!s && wordy(line) && !counts.has(line)) counts.set(line, [0, 0, 0]);
      const row = counts.get(line);
      if (row) row[s]++;
    }
  });
  for (const [line, [base, ours, theirs]] of counts) {
    if (Math.max(base, ours, theirs) > 1 && (base !== ours || base !== theirs)) uncertain.add(line);
  }
  return uncertain;
}

class LineAlignment {
  constructor(lists, written = lists, shown = written) {
    const told = lists.map((list, s) => list.map((line, n) => (wordy(line) ? line : written[s][n])));
    Object.assign(this, { lists, shown }, align(told.map(list => ({ list, keys: list.map(line => withoutNumber(keyOf(line))) }))));
    this.known = lists.map(() => []);
    this.code = written.map(insideCode);
    this.repeated = repeatedLines(lists);
    this.single = lists.every(list => list.length === 1);
    this.unmatched = this.maps.map((to, s) => {
      const taken = new Set(to);
      return [[...to.keys()].filter(i => to[i] < 0), [...lists[s + 1].keys()].filter(j => !taken.has(j))];
    });
  }

  unchanged(i) { return !this.repeated.has(this.lists[0][i]) && this.maps.every((to, s) => to[i] >= 0 && this.lists[s + 1][to[i]] === this.lists[0][i]); }

  words(s, n) { return (this.known[s][n] ??= Object.assign(this.code[s][n] ? [] : wordsOf(this.lists[s][n]), { kind: kindOf(this.lists[s][n]) })); }

  isEdit(i, s, j) {
    const line = this.words(0, i), text = this.words(s, j), id = blockId(this.lists[0][i]);
    if (!line.length || !text.length || line.kind !== text.kind || id !== blockId(this.lists[s][j])) return false;
    const [old, fresh] = this.unmatched[s - 1];
    if (old.length * fresh.length > MAX_PAIRS || !(similar(line, text) || (this.single && kept(line, text) === line.length))) return false;
    const alternative = (side, n, target) => {
      if (id) return blockId(this.lists[side][n]) === id;
      const other = this.words(side, n);
      return other.kind === target.kind && other.length && inCommon(target, other) * 2 >= Math.min(target.length, other.length);
    };
    return !fresh.some(n => n !== j && alternative(s, n, line)) && !old.some(n => n !== i && alternative(0, n, text));
  }

  pairEdited({ at, end }, s, to, isFree) {
    const [old, fresh] = [0, s].map(side => this.lists[side].slice(at[side], end[side])), unsure = [];
    for (const [from, stop, low, high] of gapsIn(to, fresh.length)) {
      const [x, y] = [[old, from, stop], [fresh, low, high]].map(range => placesIn(...range, line => !blank(line))), isOnly = x.length === 1 && y.length === 1;
      if (!isOnly && isCostly(x.map(i => this.words(0, at[0] + i)), y.map(j => this.words(s, at[s] + j)))) continue;
      const pairs = x.flatMap(i => y.filter(j => isFree(j, isOnly) && this.isEdit(at[0] + i, s, at[s] + j)).map(j => [i, j]));
      for (const [i, j] of pairs) {
        if (pairs.some(([m, n]) => (m - i) * (n - j) < 0)) continue;
        to[i] = j;
        if (!isOnly) unsure.push(i);
      }
    }
    return unsure;
  }

  pairAlike({ at }, lists, maps, on) {
    const { near } = this, far = 1 - near, taken = maps.map(to => new Set(to)), paired = maps.map(to => [...to]);
    const clear = (s, i, n) => this.isEdit(at[0] + i, s + 1, at[s + 1] + n);
    for (const [j, k] of on.entries()) {
      if (k < 0 || blank(lists[near + 1][j]) || lists[near + 1][j] !== lists[far + 1][k] || taken[near].has(j) || taken[far].has(k)) continue;
      const ends = [[near, j], [far, k]].map(([s, n]) => [paired[s].findLastIndex(m => m >= 0 && m < n) + 1, paired[s].findIndex(m => m > n)]);
      const first = Math.max(...ends.map(([low]) => low)), end = Math.min(...ends.map(([, high]) => (high < 0 ? lists[0].length : high)));
      if (first >= end) continue;
      let i = first;
      while (i < end && !(clear(near, i, j) && clear(far, i, k))) i++;
      if (i === end) return maps;
      paired[near][i] = j;
      paired[far][i] = k;
    }
    return paired;
  }

  pairAlikeInStep(lists, maps, on) {
    const { near } = this, far = 1 - near, places = placesOf({ lists, maps }), below = new Map(places[near].map((j, i) => [j, i]));
    for (const [j, k] of on.entries()) {
      const i = k >= 0 && lists[near + 1][j] === lists[far + 1][k] ? below.get(j) : undefined;
      if (places[far][i] === k && maps[near][i] < 0 && maps[far][i] < 0) { maps[near][i] = j; maps[far][i] = k; }
    }
  }

  hunk(piece) {
    const { at, end } = piece, { near } = this, far = 1 - near;
    const inside = (to, from, s) => to.slice(at[from], end[from]).map(j => (j < at[s] || j >= end[s] ? -1 : j - at[s]));
    const lists = this.lists.map((list, s) => list.slice(at[s], end[s])), start = this.maps.map((to, s) => inside(to, 0, s + 1)), on = inside(this.on, near + 1, far + 1);
    if (this.repeated.size && repeatedLines(lists).size) return null;
    const maps = this.pairAlike(piece, lists, start.map(to => to.map((j, i) => (wordy(lists[0][i]) || kindOf(lists[0][i]) === "rule" ? j : -1))), on);
    const explained = new Set(on), unsure = new Set(this.pairEdited(piece, near + 1, maps[near], (j, isOnly) => isOnly || on[j] < 0));
    maps[near].forEach((j, i) => { if (j >= 0 && on[j] >= 0 && maps[far][i] < 0 && !crosses(maps[far], i, on[j])) maps[far][i] = on[j]; });
    this.pairEdited(piece, far + 1, maps[far], j => !explained.has(j)).forEach(i => unsure.add(i));
    start.forEach((to, s) => to.forEach((j, i) => { if (j >= 0 && maps[s][i] < 0 && !crosses(maps[s], i, j)) maps[s][i] = j; }));
    this.pairAlikeInStep(lists, maps, on);
    const joined = joinAdditions(lists, maps, near, on), [old, ...sides] = this.shown.map((list, s) => list.slice(at[s], end[s]));
    return joined && { ...joined, at, places: placesOf(joined), sure: joined.from.map(i => !unsure.has(i)), written: [joined.from.map((i, n) => old[i] ?? joined.lists[0][n]), ...sides] };
  }

  origins(s, { at, end }) {
    this.back ??= this.maps.map(to => new Map(to.map((n, i) => [n, i])));
    return this.lists[s].slice(at[s], end[s]).map((_, k) => {
      const n = at[s] + k, i = s ? this.back[s - 1].get(n) : n;
      return [i, ...this.maps.map(to => to[i])].map((from, side) => (side === s ? n : from));
    });
  }
}

function sharedAdditions(texts, maps, on) {
  const origins = maps.map(to => new Map(to.map((j, i) => [j, i]))), twins = [new Map(), new Map()];
  on.forEach((k, j) => { if (k >= 0 && texts[0][j] === texts[1][k] && !origins[0].has(j) && !origins[1].has(k)) { twins[0].set(j, k); twins[1].set(k, j); } });
  const rows = texts.map((list, s) => rowsOf(list, n => origins[s].get(n) ?? (twins[s].has(n) ? `both:${s ? twins[1].get(n) : n}` : `${s}:${n}`)));
  const shared = new Set(maps[0].flatMap((j, i) => j >= 0 && maps[1][i] >= 0 ? [i] : []));
  const pairs = [...twins[0]];
  for (const [j, k] of pairs) {
    if (blank(texts[0][j])) continue;
    const here = seatOf(rows[0], j, id => shared.has(id)), there = seatOf(rows[1], k, id => shared.has(id));
    if (here === undefined && there === undefined) continue;
    if (here !== undefined && !sitsAt(rows[1], k, here)) continue;
    if (there !== undefined && !sitsAt(rows[0], j, there)) continue;
    shared.add(rows[0][j].id);
  }
  for (const step of [1, -1]) {
    for (const [j, k] of step === 1 ? pairs : [...pairs].reverse()) {
      if (blank(texts[0][j]) && twins[0].get(j - step) === k - step && shared.has(rows[0][j - step].id)) shared.add(rows[0][j].id);
    }
  }
  return pairs.filter(([j]) => shared.has(rows[0][j].id));
}

function carries(line, next) {
  if (!next || kindOf(line) !== kindOf(next) || blockId(line) !== blockId(next)) return false;
  const old = wordsOf(line), fresh = wordsOf(next);
  return old.length > 0 && (old.every((word, i) => word === fresh[i]) || similar(old, fresh));
}

function joinAdditions(lists, maps, near, on) {
  const order = [near, 1 - near], texts = order.map(s => lists[s + 1]), tos = order.map(s => maps[s]), pairs = sharedAdditions(texts, tos, on);
  const between = (to, n, counts) => [to.findLastIndex((j, i) => j >= 0 && j < n && counts(i)) + 1, to.findIndex((j, i) => j > n && counts(i))].map(p => (p < 0 ? to.length : p));
  const shared = [0, 1].map(s => new Set(pairs.map(pair => pair[s]))), added = [];
  const gapOf = (s, [from, end]) => [from ? tos[s][from - 1] + 1 : 0, tos[s][end] ?? texts[s].length];
  const rivals = (s, low, high) => texts[s].slice(low, high).some((line, n) => !blank(line) && !shared[s].has(low + n));
  const sharedRevision = (pair, from, end) => {
    if (!pair.every((n, s) => n === (from ? tos[s][from - 1] + 1 : 0))) return false;
    const old = lists[0].slice(from, end);
    if (!old.every((line, i) => shared[0].has(pair[0] + i) && on[pair[0] + i] === pair[1] + i && carries(line, texts[0][pair[0] + i]))) return false;
    const rest = pair.flatMap((n, s) => texts[s].slice(n + old.length, tos[s][end]));
    return rest.length * old.length <= MAX_PAIRS && !rest.some(next => old.some(line => carries(line, next)));
  };
  for (const pair of pairs) {
    const last = added.at(-1);
    if (last && last.pair[1] > pair[1]) continue;
    const spans = pair.map((n, s) => between(tos[s], n, () => true));
    const replacing = spans.map(([from, end]) => lists[0].slice(from, end).some(wordy));
    if (replacing.every(Boolean)) {
      const [[a, b], [c, d]] = spans;
      if (!lists[0].slice(Math.max(a, c), Math.min(b, d)).some(wordy)) return null;
      if (a === c && b === d && sharedRevision(pair, a, b)) {
        added.push({ at: b, pair });
        continue;
      }
      const gaps = spans.map((span, s) => gapOf(s, span));
      if (pair.some((n, s) => rivals(s, gaps[s][0], n))) {
        if (pair.some((n, s) => rivals(s, n + 1, gaps[s][1]))) return null;
        added.push({ at: Math.min(b, d), pair });
        continue;
      }
    } else if (replacing.some(Boolean)) {
      const s = replacing.indexOf(true), [from, end] = spans[s], [a, b] = spans[1 - s], [low, high] = gapOf(s, spans[s]);
      const width = end - from, start = a === end ? low : high - width;
      const beside = a === b && (a === end ? start + width <= pair[s] : a === from && pair[s] < start)
        && lists[0].slice(from, end).every((line, i) => texts[1 - s][tos[1 - s][from + i]] === line
          && !shared[s].has(start + i) && carries(line, texts[s][start + i]));
      if (!beside && rivals(s, low, high)) return null;
    }
    for (const counts of [() => true, i => !blank(lists[0][i])]) {
      const [[a, b], [c, d]] = pair.map((n, s) => between(tos[s], n, counts)), at = Math.max(a, c, last?.at ?? 0);
      if (at <= Math.min(b, d)) { added.push({ at, pair }); break; }
    }
  }
  const base = [], from = [], out = [[], []];
  const push = (line, places, i) => { base.push(line); from.push(i); places.forEach((n, s) => out[s].push(n)); };
  for (let i = 0, n = 0; i <= lists[0].length; i++) {
    for (; added[n]?.at === i; n++) push(texts[0][added[n].pair[0]], added[n].pair);
    if (i < lists[0].length) push(lists[0][i], tos.map(to => to[i]), i);
  }
  out.forEach((to, s) => {
    base.forEach((line, i) => { if (blank(line) && to[i] >= 0 && crosses(to, i, to[i])) to[i] = -1; });
    matchBeside(base.map(keyOf), texts[s].map(keyOf), to);
  });
  return { lists: [base, texts[near], texts[1 - near]], maps: [out[near], out[1 - near]], from };
}

function inStep(old, fresh) {
  if (old.length !== fresh.length || old.length ** 2 > MAX_PAIRS) return false;
  if (old.some((line, n) => blank(line) !== blank(fresh[n]) || kindOf(line) !== kindOf(fresh[n]) || blockId(line) !== blockId(fresh[n]))) return false;
  const [x, y] = [old, fresh].map(list => list.map(wordsOf)), closeness = (m, n) => (similar(x[m], y[n]) ? kept(x[m], y[n]) : 0);
  if (isCostly(x, y)) return false;
  const own = x.map((_, n) => closeness(n, n)), isOwn = (m, n) => { const least = Math.max(own[m], own[n]); return Math.min(x[m].length, y[n].length) <= least || closeness(m, n) <= least; };
  return x.every((_, m) => y.every((_, n) => m === n || isOwn(m, n)));
}

function placesOf({ lists: [base, ...sides], maps }) {
  return maps.map((to, s) => {
    const places = [...to];
    for (const [from, end, low, high] of gapsIn(to, sides[s].length)) {
      if (inStep(base.slice(from, end), sides[s].slice(low, high))) for (let i = from; i < end; i++) places[i] = low + i - from;
    }
    return places;
  });
}

module.exports = { matches, alignTokens, keyOf, blockId, LineAlignment };
