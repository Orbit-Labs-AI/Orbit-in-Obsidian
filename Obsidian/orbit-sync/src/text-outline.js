"use strict";

const { fenceOpener, fenceCloses, fenceLeft } = require("../../orbit-core/markdown/fences");
const { blank, wordy } = require("./text-units");

const COUNTED = "\uFDD0", ITEM_MARK = `(?:[-*+]|[\\d${COUNTED}]+[.)])`;
const HEADING = /^ {0,3}(#{1,6})\s/, MARK = new RegExp(`^\\s*(${ITEM_MARK}(?=\\s)|[>|]|\`{3}|~{3})`), OWN_BLOCK = /^[-*+1>`~]/, TABLE_RULE = /^\s*\|?\s*:?-+:?\s*\|[\s|:-]*$/;

const indentOf = line => /^\s*/.exec(line)[0], leadOf = line => /^[>\s]*/.exec(line)[0];
const rankOf = line => HEADING.exec(line)?.[1].length ?? 7 + indentOf(line).replace(/\t/g, "    ").length;
const markOf = line => (MARK.exec(line)?.[1] ?? "").replace(/.+(?=[.)])/, "1");
const kindOf = line => (HEADING.test(line) ? "#" : TABLE_RULE.test(line) ? "rule" : /^[-*+1]/.test(markOf(line)) ? "-" : markOf(line));

const rowOf = (line, id) => ({ id, line, rank: blank(line) ? Infinity : rankOf(line), mark: markOf(line), wordy: wordy(line) });

const withoutEnd = line => line.replace(/\r?\n$/, "");
const hasFence = list => list.some(line => fenceOpener(withoutEnd(line)));

function advance(open, line) {
  if (!open || fenceLeft(open, line)) return fenceOpener(line);
  return fenceCloses(open, line) ? null : open;
}

const fenceAfter = (open, list) => list.reduce((fence, raw) => advance(fence, withoutEnd(raw)), open);

function insideCode(list) {
  let fence = null;
  return list.map(raw => {
    const line = withoutEnd(raw), inside = fence && !fenceLeft(fence, line);
    fence = advance(fence, line);
    return !!inside;
  });
}

function rowsOf(list, idOf) {
  const code = insideCode(list);
  return list.map((line, n) => (code[n] ? { id: idOf(n), line, rank: Infinity, mark: "", wordy: false } : rowOf(line, idOf(n))));
}

function seatOf(rows, at, isPresent) {
  const { rank, mark } = rows[at];
  for (let n = at - 1, joined = true; n >= 0; n--) {
    const up = rows[n];
    if (up.rank === Infinity) joined = false;
    else if (up.rank <= rank && isPresent(up.id)) return up.id;
    else if (up.rank < rank || (up.rank === rank && joined && up.mark !== mark)) return undefined;
  }
  return null;
}

function sitsAt(rows, at, seat) {
  const { rank, mark } = rows[at];
  for (let n = at - 1, joined = true; n >= 0; n--) {
    const up = rows[n];
    if (up.rank === Infinity) joined = false;
    else if (up.rank <= rank && up.id === seat) return true;
    else if (up.rank < rank || (up.rank === rank && joined && up.mark !== mark && !OWN_BLOCK.test(mark))) return false;
  }
  return seat === null;
}

function crossedSections(lists, pieces, code) {
  const parents = [], spans = [];
  for (let n = 0; n < pieces.length; n++) {
    const { at, end, firm } = pieces[n];
    const inserted = !firm && at[0] === end[0] && (at[1] === end[1] || at[2] === end[2]);
    const side = inserted ? (at[1] === end[1] ? 2 : 1) : 0;
    for (let i = at[side]; i < end[side]; i++) {
      const line = lists[side][i];
      if (code[side][i] || blank(line)) continue;
      const rank = rankOf(line), item = kindOf(line) === "-";
      while (parents.length && parents.at(-1).rank >= rank) parents.pop();
      if (item && inserted) {
        const other = parents.find(parent => parent.side && parent.side !== side);
        if (other) {
          let from = other.piece;
          while (spans.length && spans.at(-1)[1] >= from) from = Math.min(from, spans.pop()[0]);
          spans.push([from, n]);
        }
      }
      if (inserted && (item || rank <= 6)) parents.push({ rank, side, piece: n });
    }
  }
  return new Map(spans);
}

function inPlace(sides, rows) {
  const present = new Set(rows.map(row => row.id)), places = sides.map(side => new Map(side.map((row, n) => [row.id, n])));
  return rows.every((row, at) => !row.wordy || sides.some((side, s) => {
    const n = places[s].get(row.id), seat = side[n]?.rank === row.rank ? seatOf(side, n, id => present.has(id)) : undefined;
    return seat !== undefined && sitsAt(rows, at, seat);
  }));
}

module.exports = { COUNTED, ITEM_MARK, leadOf, kindOf, fenceAfter, hasFence, insideCode, rowOf, rowsOf, seatOf, sitsAt, inPlace, crossedSections };
