"use strict";

const { tokens, lines, join, same, blank, wordy, isStop } = require("./text-units");
const { ITEM_MARK, leadOf, fenceAfter, hasFence, rowOf, rowsOf, inPlace, crossedSections } = require("./text-outline");
const { alignTokens, keyOf, blockId, LineAlignment } = require("./text-align");
const { ListNumbers } = require("./text-numbers");
const { withSpacing } = require("./text-spacing");
const { keepShared } = require("./text-kept");

const BOX = new RegExp(`^((?:[ \\t]*>)*[ \\t]*${ITEM_MARK}\\s+\\[).\\](.+)`, "u"), EMPTY_ITEM = new RegExp(`^[ \\t]*${ITEM_MARK}[ \\t]+\\n?$`);
const settle = ([base, ours, theirs]) => (same(ours, base) || same(ours, theirs) ? theirs : same(theirs, base) ? ours : null);
const cut = (lists, { at, end }) => lists.map((list, s) => list.slice(at[s], end[s]));

function split([base, ...sides], maps, holds) {
  const out = [], firm = i => maps.every(to => to[i] >= 0) && holds(i);
  for (let at = [0, 0, 0];;) {
    let next = at[0];
    while (next < base.length && !firm(next)) next++;
    const end = next < base.length ? [next, ...maps.map(to => to[next])] : [base, ...sides].map(list => list.length);
    if (end.some((n, s) => n > at[s])) out.push({ firm: false, at, end });
    if (next >= base.length) return out;
    let stop = next + 1;
    while (stop < base.length && firm(stop) && maps.every(to => to[stop] === to[stop - 1] + 1)) stop++;
    at = end.map(n => n + stop - next);
    out.push({ firm: true, at: end, end: at });
  }
}

function sentences(lists, pieces) {
  const out = [[]];
  for (const piece of pieces) {
    const texts = cut(lists, piece);
    if (!piece.firm) { out.at(-1).push({ firm: false, texts }); continue; }
    let from = 0;
    texts[0].forEach((_, i) => {
      if (!isStop(texts[0], i)) return;
      out.at(-1).push({ firm: true, texts: [texts[0].slice(from, i + 1)] });
      out.push([]);
      from = i + 1;
    });
    out.at(-1).push({ firm: true, texts: [texts[0].slice(from)] });
  }
  return out;
}

function mergeSentence(pieces) {
  let text = "", last = 0, between = 0;
  for (const { firm, texts } of pieces) {
    if (firm) { text += join(texts[0]); between += texts[0].filter(token => !blank(token)).length; continue; }
    const [base, ours, theirs] = texts, kept = settle(texts);
    if (!kept) return null;
    const side = same(ours, theirs) ? 0 : same(ours, base) ? 2 : 1;
    if (side && last && side !== last && between < 2) return null;
    if (side) { last = side; between = 0; }
    text += join(kept);
  }
  return text;
}

function mergeWords(texts) {
  const lists = texts.map(tokens);
  let text = "", clean = true;
  for (const pieces of sentences(lists, split(lists, alignTokens(lists), () => true))) {
    const merged = mergeSentence(pieces);
    if (merged === null) clean = false;
    text += merged ?? join(pieces.map(({ firm, texts: own }) => join(own[firm ? 0 : 1])));
  }
  return { text, clean };
}

function borders(to, size) {
  const above = [0], below = new Array(to.length + 1).fill(size);
  for (let p = 0; p < to.length; p++) above.push(to[p] < 0 ? above[p] : to[p] + 1);
  for (let p = to.length - 1; p >= 0; p--) below[p] = to[p] < 0 ? below[p + 1] : to[p];
  return above.map((low, p) => {
    const high = below[p], stays = p === 0 || to[p - 1] >= 0, follows = p === to.length || to[p] >= 0;
    return stays && follows ? [low, high] : stays ? [low, low] : follows ? [high, high] : low === high ? [low, low] : null;
  });
}

function sectionsOf(lists, places, piece) {
  const edges = places.map((to, s) => borders(to, lists[s + 1].length)), out = [];
  let at = piece.at;
  const push = end => { if (end.some((n, s) => n > at[s])) out.push({ at, end }); at = end; };
  for (let p = piece.at[0]; p <= piece.end[0]; p++) {
    const [o, t] = edges.map(edge => edge[p]);
    if (!o || !t) continue;
    if (p > piece.at[0]) push([p, o[0], t[0]]);
    push(p < piece.end[0] || p === piece.at[0] ? [p, o[1], t[1]] : piece.end);
  }
  return out;
}

function additionKey({ line }) {
  const id = blockId(line);
  if (id) return "^" + id;
  const box = BOX.exec(line);
  return box ? box[1] + "]" + box[2] : null;
}

const emptyItem = line => blank(line) || EMPTY_ITEM.test(line);

function mergeHunk(hunk, following) {
  if (!hunk) return null;
  const { at, lists, maps, places, sure, from, written } = hunk;
  const originOf = ({ id }) => {
    if (typeof id === "number") return [from[id], ...maps.map(to => to[id])].map((n, s) => (n >= 0 ? at[s] + n : -1));
    const [s, n] = id.split(":").map(Number);
    return at.map((start, side) => (side === s + 1 ? start + n : -1));
  };
  const sides = maps.map((to, s) => {
    const origin = new Map(to.map((j, i) => [j, i]));
    return rowsOf(lists[s + 1], n => origin.get(n) ?? `${s}:${n}`).map((row, n) => ({ ...row, added: !origin.has(n) }));
  });
  const rowsIn = ({ at, end }) => sides.map((side, s) => side.slice(at[s + 1], end[s + 1]));
  const settledRows = piece => { const texts = cut(lists, piece); return settle(texts) && rowsIn(piece)[same(texts[1], texts[0]) ? 1 : 0]; };
  const mergeLine = (piece, id) => {
    const texts = cut(lists, piece), exact = settle(texts);
    if (exact) return { piece, rows: [rowOf(exact[0], id)], clean: true };
    const keys = texts.map(([line]) => [keyOf(line)]), content = settle(keys);
    if (content) return { piece, rows: [rowOf(texts[same(content, keys[1]) ? 1 : 2][0], id)], clean: true };
    const leads = texts.map(([line]) => leadOf(line)), lead = settle(leads.map(own => [own]));
    if (!lead || !sure[id]) return { piece, rows: [rowOf(texts[1][0], id)], clean: false };
    const { text, clean } = mergeWords(texts.map(([line], s) => line.slice(leads[s].length)));
    return { piece, rows: [rowOf(lead[0] + text, id)], clean };
  };
  const mergeAdded = piece => {
    const rows = rowsIn(piece), texts = cut(lists, piece), settled = settledRows(piece);
    if (settled) return { piece, rows: settled, clean: true };
    for (const s of [0, 1]) {
      const [short, long] = [texts[s + 1], texts[2 - s]];
      if (!texts[0].length && short.every(blank) && ("\n" + join(long)).includes("\n" + join(short))) return { piece, rows: rows[1 - s], clean: true };
    }
    const added = new Set(rows[0].map(additionKey).filter(Boolean));
    if (rows[1].some(row => added.has(additionKey(row)))) return { piece, rows: rows[0], clean: false };
    const inTurn = sectionsOf(lists, places, piece).flatMap(section => settledRows(section) ?? rowsIn(section).flat());
    const ids = rows.map(side => new Set(side.map(row => row.id))), after = (first, then) => [...rows[first].filter(row => row.added || ids[then].has(row.id)), ...rows[then].filter(row => row.added)];
    const orders = [inTurn, after(1, 0), after(0, 1)];
    return { piece, rows: orders.find(order => inPlace(rows, order)) ?? inTurn, clean: true };
  };
  const mergeLost = piece => {
    const [base, ours, theirs] = cut(lists, piece), settled = settledRows(piece);
    if (settled) return { piece, rows: settled, clean: true };
    if (base.every(emptyItem) && (!base.length || (ours.some(wordy) && theirs.some(wordy)))) return mergeAdded(piece);
    return { piece, rows: rowsIn(piece)[0], clean: false };
  };
  const missing = ({ at, end }) => [1, 2].filter(s => at[s] === end[s]);
  const isBlank = ({ piece }) => cut(lists, piece).flat().every(blank);
  const isGapOf = (gap, dispute) => { const sides = missing(gap.piece); return gap.clean && !dispute.clean && sides.length === 1 && missing(dispute.piece).includes(sides[0]) && isBlank(gap); };
  const disputed = parts => ({ piece: { at: parts[0].piece.at, end: parts.at(-1).piece.end }, rows: parts.flatMap(({ piece, rows, clean }) => (clean ? rowsIn(piece)[0] : rows)), clean: false, held: parts.some(({ held }) => held) });
  const withGaps = (parts, part) => {
    const last = parts.at(-1);
    return last && (isGapOf(last, part) || isGapOf(part, last)) ? [...parts.slice(0, -1), disputed([last, part])] : [...parts, part];
  };
  const withHeld = (parts, part) => {
    const n = parts.findLastIndex(own => !isBlank(own)), last = parts[n];
    return last && !last.clean && !part.clean && (last.held || part.held) ? [...parts.slice(0, n), disputed([...parts.slice(n), part])] : [...parts, part];
  };
  let parts = split(lists, maps, i => !blank(lists[0][i])).flatMap(piece => {
    if (piece.firm) return cut(lists, piece)[0].map((_, n) => mergeLine({ at: piece.at.map(from => from + n), end: piece.at.map(from => from + n + 1) }, piece.at[0] + n));
    return cut(lists, piece)[0].every(emptyItem) ? [mergeAdded(piece)] : sectionsOf(lists, places, piece).map(mergeLost);
  });
  return () => {
    parts = parts.reduce(withGaps, []).reduce(withHeld, []);
    const rows = parts.flatMap(part => part.rows), lowest = [...rows, ...sides.flat()].reduce((least, row) => Math.min(least, row.rank), Infinity), below = [];
    for (const row of rowsOf(following, n => `below:${n}`)) {
      if (below.length && below.at(-1).rank <= lowest) break;
      if (row.rank < (below.at(-1)?.rank ?? Infinity)) below.push(row);
    }
    if (!inPlace(sides.map(side => [...side, ...below]), [...rows, ...below])) return null;
    return parts.map(part => Object.assign(part, { byWords: true, texts: cut(written, part.piece), versions: cut(lists, part.piece), lines: part.rows.map(row => row.line), origins: part.rows.map(originOf), hold: () => Object.assign(part, { rows: rowsIn(part.piece)[0], clean: false, held: true }) }));
  };
}

function linePlan(texts, words = true) {
  const written = texts.map(lines), ended = texts.map(text => lines(text === "" || text.endsWith("\n") ? text : `${text}\n`));
  const numbers = words ? new ListNumbers(ended) : null, lists = numbers?.lists ?? ended, alignment = new LineAlignment(lists, ended, written);
  return { written, numbers, lists, alignment, pieces: split(lists, alignment.maps, i => alignment.unchanged(i)) };
}

function crossesSection(texts) {
  const { lists, alignment, pieces } = linePlan(texts);
  return crossedSections(lists, pieces, alignment.code).size > 0;
}

function mergeText(base, ours, theirs, { words = true } = {}) {
  const { written, numbers, lists, alignment, pieces } = linePlan([base, ours, theirs], words), conflicts = [], origins = [], passages = [];
  const spans = words ? crossedSections(lists, pieces, alignment.code) : new Map();
  let text = "";
  const clash = (texts, own) => {
    const last = conflicts.at(-1), from = text.length, to = from + own.length, [b, , t] = texts.map(join);
    if (last && last.to === from) Object.assign(last, { to, base: last.base + b, ours: last.ours + own, theirs: last.theirs + t });
    else conflicts.push({ from, to, base: b, ours: own, theirs: t });
    text += own;
  };
  const prose = piece => {
    if (!words || piece.at.some((n, s) => alignment.code[s][n])) return false;
    const [old, ...sides] = cut(lists, piece);
    return !hasFence(old) && !sides.every(hasFence) && sides.every(side => fenceAfter(null, side) === null);
  };
  const partOf = (piece, side, clean = false) => {
    const versions = cut(lists, piece);
    return { texts: cut(written, piece), versions, lines: versions[side], origins: alignment.origins(side, piece), firm: piece.firm, byWords: !piece.firm && prose(piece), clean };
  };
  const settledSide = piece => { const texts = cut(lists, piece); return piece.firm ? 0 : texts.indexOf(settle(texts)); };
  const passageOf = (piece, next) => {
    const side = settledSide(piece), byLines = () => (prose(piece) ? mergeHunk(alignment.hunk(piece), next ? cut(lists, next)[0] : []) : null);
    const settled = side < 0 ? null : { ...partOf(piece, side, true), hold: () => { partsOf = byLines(); } };
    let partsOf = settled ? () => [settled] : byLines();
    return () => partsOf?.() ?? [partOf(piece, 1)];
  };
  for (let n = 0; n < pieces.length; n++) {
    const first = n;
    let piece = pieces[n];
    if (spans.has(n)) {
      n = spans.get(n);
      const span = partOf({ at: piece.at, end: pieces[n].end }, 1);
      passages.push(() => [span]);
      continue;
    }
    while (!piece.firm && pieces[n + 2] && !spans.has(n + 2) && cut(lists, pieces[n + 1])[0].every(blank) && prose(piece) && prose(pieces[n + 2])) { piece = { firm: false, at: piece.at, end: pieces[n + 2].end }; n += 2; }
    if (settledSide(piece) < 0) passages.push(passageOf(piece, pieces[n + 1]));
    else for (let own = first; own <= n; own++) passages.push(passageOf(pieces[own], pieces[own + 1]));
  }
  for (const part of keepShared(passages)) { if (part.clean) text += join(part.lines); else clash(part.texts, join(part.lines)); origins.push(part.origins); }
  const spaced = words && withSpacing({ text, conflicts, origins: origins.flat() }, lists, alignment.code);
  const done = spaced ? numbers.finish(spaced.text, spaced.conflicts, spaced.origins) : { text, conflicts };
  const size = ours !== "" && !ours.endsWith("\n") && done.text.endsWith("\n") ? done.text.length - 1 : done.text.length;
  return { text: done.text.slice(0, size), conflicts: done.conflicts.map(entry => { const to = Math.min(entry.to, size); return { ...entry, to, ours: done.text.slice(entry.from, to) }; }) };
}

module.exports = { mergeText, crossesSection };
