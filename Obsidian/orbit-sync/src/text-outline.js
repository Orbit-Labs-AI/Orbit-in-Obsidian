"use strict";

const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { blank, wordy } = require("./text-units");

const HEADING = /^ {0,3}(#{1,6})\s/, MARK = /^\s*([-*+](?=\s)|\d+[.)](?=\s)|[>|]|`{3}|~{3})/, OWN_BLOCK = /^[-*+1>`~]/, TABLE_RULE = /^\s*\|?\s*:?-+:?\s*\|[\s|:-]*$/;

const indentOf = line => /^\s*/.exec(line)[0];
const rankOf = line => HEADING.exec(line)?.[1].length ?? 7 + indentOf(line).replace(/\t/g, "    ").length;
const markOf = line => (MARK.exec(line)?.[1] ?? "").replace(/\d+/, "1");
const kindOf = line => (HEADING.test(line) ? "#" : TABLE_RULE.test(line) ? "rule" : /^[-*+1]/.test(markOf(line)) ? "-" : markOf(line));

const rowOf = (line, id) => ({ id, line, rank: blank(line) ? Infinity : rankOf(line), mark: markOf(line), wordy: wordy(line) });

function fenceAfter(open, list) {
  return list.map(line => line.replace(/\r?\n$/, "")).reduce((fence, line) => (!fence ? parseFenceOpen(line) : isFenceClose(line, fence) ? null : fence), open);
}
const hasFence = list => list.some(line => parseFenceOpen(line.replace(/\r?\n$/, "")) !== null || /^ {0,3}(?:`{3,}|~{3,})[ \t]*\r?\n?$/.test(line));

function insideCode(list) {
  let fence = null;
  return list.map(line => { const inside = fence !== null; fence = fenceAfter(fence, [line]); return inside; });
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

function inPlace(sides, rows) {
  const present = new Set(rows.map(row => row.id)), places = sides.map(side => new Map(side.map((row, n) => [row.id, n])));
  return rows.every((row, at) => !row.wordy || sides.some((side, s) => {
    const seat = places[s].has(row.id) ? seatOf(side, places[s].get(row.id), id => present.has(id)) : undefined;
    return seat !== undefined && sitsAt(rows, at, seat);
  }));
}

module.exports = { indentOf, kindOf, fenceAfter, hasFence, insideCode, rowOf, rowsOf, seatOf, sitsAt, inPlace };
