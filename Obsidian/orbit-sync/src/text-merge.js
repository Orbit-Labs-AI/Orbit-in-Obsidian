"use strict";

const { tokens, lines, join, same, blank, wordy } = require("./text-units");
const { indentOf, fenceAfter, hasFence, rowOf, rowsOf, inPlace, crossedSections } = require("./text-outline");
const { alignTokens, keyOf, blockId, LineAlignment } = require("./text-align");

const STOP = /^[。！？；\n]$/, STOP_ASCII = /^[.!?;]$/;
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
    texts[0].forEach((token, i) => {
      if (!STOP.test(token) && !(STOP_ASCII.test(token) && /^\s/.test(texts[0][i + 1] || ""))) return;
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

function sectionsOf(lists, maps, piece) {
  const edges = maps.map((to, s) => borders(to, lists[s + 1].length)), out = [];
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
  const box = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])\s+\[).\](.+)/u.exec(line);
  return box ? box[1] + "]" + box[2] : null;
}

const emptyItem = line => blank(line) || /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\n?$/.test(line);

function mergeHunk(hunk, following) {
  if (!hunk) return null;
  const { lists, maps } = hunk;
  const sides = maps.map((to, s) => {
    const origin = new Map(to.map((j, i) => [j, i]));
    return rowsOf(lists[s + 1], n => origin.get(n) ?? `${s}:${n}`).map((row, n) => ({ ...row, added: !origin.has(n) }));
  });
  const rowsIn = ({ at, end }) => sides.map((side, s) => side.slice(at[s + 1], end[s + 1]));
  const settledRows = piece => { const texts = cut(lists, piece); return settle(texts) && rowsIn(piece)[same(texts[1], texts[0]) ? 1 : 0]; };
  const mergeLine = (texts, id) => {
    const exact = settle(texts);
    if (exact) return { texts, rows: [rowOf(exact[0], id)], clean: true };
    const keys = texts.map(([line]) => [keyOf(line)]), content = settle(keys);
    if (content) return { texts, rows: [rowOf(texts[same(content, keys[1]) ? 1 : 2][0], id)], clean: true };
    const indents = texts.map(([line]) => indentOf(line)), indent = settle(indents.map(own => [own]));
    if (!indent) return { texts, rows: [rowOf(texts[1][0], id)], clean: false };
    const { text, clean } = mergeWords(texts.map(([line], s) => line.slice(indents[s].length)));
    return { texts, rows: [rowOf(indent[0] + text, id)], clean };
  };
  const mergeAdded = piece => {
    const rows = rowsIn(piece), texts = cut(lists, piece), settled = settledRows(piece);
    if (settled) return { texts, rows: settled, clean: true };
    for (const s of [0, 1]) {
      const [short, long] = [texts[s + 1], texts[2 - s]];
      if (!texts[0].length && short.every(blank) && ("\n" + join(long)).includes("\n" + join(short))) return { texts, rows: rows[1 - s], clean: true };
    }
    const added = new Set(rows[0].map(additionKey).filter(Boolean));
    if (rows[1].some(row => added.has(additionKey(row)))) return { texts, rows: rows[0], clean: false };
    const inTurn = sectionsOf(lists, maps, piece).flatMap(section => settledRows(section) ?? rowsIn(section).flat());
    const ids = rows.map(side => new Set(side.map(row => row.id))), after = (first, then) => [...rows[first].filter(row => row.added || ids[then].has(row.id)), ...rows[then].filter(row => row.added)];
    const orders = [inTurn, after(1, 0), after(0, 1)];
    return { texts, rows: orders.find(order => inPlace(rows, order)) ?? inTurn, clean: true };
  };
  const mergeLost = section => {
    const texts = cut(lists, section), [base, ours, theirs] = texts, settled = settledRows(section);
    if (settled) return { texts, rows: settled, clean: true };
    if (base.every(emptyItem) && (!base.length || (ours.some(wordy) && theirs.some(wordy)))) return mergeAdded(section);
    return { texts, rows: rowsIn(section)[0], clean: false };
  };
  const parts = split(lists, maps, i => !blank(lists[0][i])).flatMap(piece => {
    if (piece.firm) return cut(lists, piece)[0].map((_, n) => mergeLine(lists.map((list, s) => [list[piece.at[s] + n]]), piece.at[0] + n));
    return cut(lists, piece)[0].every(emptyItem) ? [mergeAdded(piece)] : sectionsOf(lists, maps, piece).map(mergeLost);
  });
  const rows = parts.flatMap(part => part.rows), lowest = [...rows, ...sides.flat()].reduce((least, row) => Math.min(least, row.rank), Infinity), below = [];
  for (const row of rowsOf(following, n => `below:${n}`)) {
    if (below.length && below.at(-1).rank <= lowest) break;
    if (row.rank < (below.at(-1)?.rank ?? Infinity)) below.push(row);
  }
  return inPlace(sides.map(side => [...side, ...below]), [...rows, ...below]) ? parts.map(part => ({ texts: part.texts, text: join(part.rows.map(row => row.line)), clean: part.clean })) : null;
}

function linePlan(texts) {
  const lists = texts.map(text => lines(text === "" || text.endsWith("\n") ? text : `${text}\n`)), alignment = new LineAlignment(lists);
  const pieces = split(lists, alignment.maps, i => alignment.unchanged(i));
  return { lists, alignment, pieces };
}

function crossesSection(texts) {
  const { lists, alignment, pieces } = linePlan(texts);
  return crossedSections(lists, pieces, alignment.code).size > 0;
}

function mergeText(base, ours, theirs, { words = true } = {}) {
  const { lists, alignment, pieces } = linePlan([base, ours, theirs]), conflicts = [];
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
  for (let n = 0; n < pieces.length; n++) {
    let piece = pieces[n];
    if (spans.has(n)) {
      n = spans.get(n);
      const texts = cut(lists, { at: piece.at, end: pieces[n].end });
      clash(texts, join(texts[1]));
      continue;
    }
    while (!piece.firm && pieces[n + 2] && !spans.has(n + 2) && cut(lists, pieces[n + 1])[0].every(blank) && prose(piece) && prose(pieces[n + 2])) { piece = { firm: false, at: piece.at, end: pieces[n + 2].end }; n += 2; }
    const texts = cut(lists, piece), settled = piece.firm ? texts[0] : settle(texts);
    if (settled) { text += join(settled); continue; }
    const whole = [{ texts, text: join(texts[1]), clean: false }], tail = pieces[n + 1] ? cut(lists, pieces[n + 1])[0] : [];
    for (const part of (prose(piece) ? mergeHunk(alignment.hunk(piece), tail) : null) ?? whole) { if (part.clean) text += part.text; else clash(part.texts, part.text); }
  }
  const size = ours !== "" && !ours.endsWith("\n") && text.endsWith("\n") ? text.length - 1 : text.length;
  return { text: text.slice(0, size), conflicts: conflicts.map(entry => ({ ...entry, to: Math.min(entry.to, size) })) };
}

module.exports = { mergeText, crossesSection };
