"use strict";

const { tokens, lines, join, same, blank, wordy, wordsOf } = require("./text-units");
const { indentOf, fenceAfter, hasFence, rowOf, rowsOf, inPlace } = require("./text-outline");
const { alignTokens, close, unlike, LineAlignment } = require("./text-align");

const STOP = /^[。！？；\n]$/, STOP_ASCII = /^[.!?;]$/, FILLER = /^[\s|:-]*$/;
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
    const [base, ...sides] = texts, solid = list => list.filter(token => !FILLER.test(token)), changed = sides.map(side => !same(solid(side), solid(base)));
    if (changed[0] && changed[1] && !same(solid(sides[0]), solid(sides[1]))) return null;
    const side = changed[0] === changed[1] ? 0 : changed[0] ? 1 : 2;
    if (side && last && side !== last && between < 2) return null;
    if (side) { last = side; between = 0; }
    text += join(side ? texts[side] : settle(texts) ?? sides[0]);
  }
  return text;
}

function mergeWords(texts) {
  const lists = texts.map(list => tokens(join(list)));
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

function mergeHunk({ lists, maps }, following) {
  const sides = maps.map((to, s) => {
    const origin = new Map(to.map((j, i) => [j, i]));
    return rowsOf(lists[s + 1], n => origin.get(n) ?? `${s}:${n}`).map((row, n) => ({ ...row, added: !origin.has(n) }));
  });
  const rowsIn = ({ at, end }) => sides.map((side, s) => side.slice(at[s + 1], end[s + 1]));
  const settledRows = piece => { const texts = cut(lists, piece); return settle(texts) && rowsIn(piece)[same(texts[1], texts[0]) ? 1 : 0]; };
  const mergeLine = (texts, id) => {
    const indents = texts.map(([line]) => indentOf(line)), indent = settle(indents.map(own => [own]));
    if (!indent) return { texts, rows: [rowOf(texts[1][0], id)], clean: false };
    const { text, clean } = mergeWords(texts.map(([line], s) => [line.slice(indents[s].length)]));
    return { texts, rows: [rowOf(indent[0] + text, id)], clean };
  };
  const mergeAdded = piece => {
    const rows = rowsIn(piece), inTurn = sectionsOf(lists, maps, piece).flatMap(section => settledRows(section) ?? rowsIn(section).flat());
    const ids = rows.map(side => new Set(side.map(row => row.id))), after = (first, then) => [...rows[first].filter(row => row.added || ids[then].has(row.id)), ...rows[then].filter(row => row.added)];
    const orders = [inTurn, after(1, 0), after(0, 1)];
    return { texts: cut(lists, piece), rows: settledRows(piece) ?? orders.find(order => inPlace(rows, order)) ?? inTurn, clean: true };
  };
  const mergeLost = section => {
    const texts = cut(lists, section), rows = rowsIn(section), [base, ours, theirs] = texts, settled = settledRows(section);
    if (settled) return { texts, rows: settled, clean: true };
    if (!base.some(wordy) && (!base.length || (ours.some(wordy) && theirs.some(wordy)))) return mergeAdded(section);
    const left = !theirs.length ? 1 : !ours.length ? 2 : 0, words = texts.map(list => list.filter(wordy).map(wordsOf));
    if (left && words[left].every(line => words[0].every(old => unlike(old, line)))) return { texts, rows: rows[left - 1], clean: true };
    const { text, clean } = words[0].length === 1 ? mergeWords(texts) : { text: "", clean: false };
    const holder = clean && words[1].length === 1 && words[2].length === 1 ? [1, 2].find(s => join(texts[s]) === text) : 0;
    if (holder) return { texts, rows: rows[holder - 1], clean };
    const rewrapped = clean && [1, 2].every(s => close(words[0].flat(), words[s].flat()) || (base.length === 1 && maps[s - 1][section.at[0]] >= 0)) ? lines(text) : null, layout = rewrapped && rows.find(side => side.length === rewrapped.length);
    return layout ? { texts, rows: rewrapped.map((line, n) => rowOf(line, layout[n].id)), clean } : { texts, rows: rows[0], clean: false };
  };
  const parts = split(lists, maps, i => !blank(lists[0][i])).flatMap(piece => {
    if (piece.firm) return cut(lists, piece)[0].map((_, n) => mergeLine(lists.map((list, s) => [list[piece.at[s] + n]]), piece.at[0] + n));
    return cut(lists, piece)[0].some(wordy) ? sectionsOf(lists, maps, piece).map(mergeLost) : [mergeAdded(piece)];
  });
  const rows = parts.flatMap(part => part.rows), lowest = [...rows, ...sides.flat()].reduce((least, row) => Math.min(least, row.rank), Infinity), below = [];
  for (const row of rowsOf(following, n => `below:${n}`)) {
    if (below.length && below.at(-1).rank <= lowest) break;
    if (row.rank < (below.at(-1)?.rank ?? Infinity)) below.push(row);
  }
  return inPlace(sides.map(side => [...side, ...below]), [...rows, ...below]) ? parts.map(part => ({ texts: part.texts, text: join(part.rows.map(row => row.line)), clean: part.clean })) : null;
}

function mergeText(base, ours, theirs, { words = true } = {}) {
  const lists = [base, ours, theirs].map(text => lines(text === "" || text.endsWith("\n") ? text : `${text}\n`)), alignment = new LineAlignment(lists);
  const pieces = split(lists, alignment.maps, i => alignment.unchanged(i)), conflicts = [];
  let text = "", fence = null;
  const add = own => { text += own; if (words && (fence || own.includes("`") || own.includes("~"))) fence = fenceAfter(fence, lines(own)); };
  const clash = (texts, own) => {
    const last = conflicts.at(-1), from = text.length, to = from + own.length, [b, , t] = texts.map(join);
    if (last && last.to === from) Object.assign(last, { to, base: last.base + b, ours: last.ours + own, theirs: last.theirs + t });
    else conflicts.push({ from, to, base: b, ours: own, theirs: t });
    add(own);
  };
  const prose = piece => { const [old, ...sides] = cut(lists, piece); return words && !fence && !hasFence(old) && sides.every(side => fenceAfter(null, side) === null); };
  for (let n = 0; n < pieces.length; n++) {
    let piece = pieces[n];
    while (!piece.firm && pieces[n + 2] && cut(lists, pieces[n + 1])[0].every(blank) && prose(piece) && prose(pieces[n + 2])) { piece = { firm: false, at: piece.at, end: pieces[n + 2].end }; n += 2; }
    const texts = cut(lists, piece), settled = piece.firm ? texts[0] : settle(texts);
    if (settled) { add(join(settled)); continue; }
    const whole = [{ texts, text: join(texts[1]), clean: false }], tail = pieces[n + 1] ? cut(lists, pieces[n + 1])[0] : [];
    for (const part of (prose(piece) ? mergeHunk(alignment.hunk(piece), tail) : null) ?? whole) { if (part.clean) add(part.text); else clash(part.texts, part.text); }
  }
  const size = ours !== "" && !ours.endsWith("\n") && text.endsWith("\n") ? text.length - 1 : text.length;
  return { text: text.slice(0, size), conflicts: conflicts.map(entry => ({ ...entry, to: Math.min(entry.to, size) })) };
}

module.exports = { mergeText };
