"use strict";

const { lines, join } = require("./text-units");
const { COUNTED, insideCode } = require("./text-outline");

const NUMBER = new RegExp(`^([>\\s]*)(\\d{1,9}|${COUNTED})(?=[.)]\\s)`), BULLET = /^[>\s]*[-*+]\s/, LEAD = /^[>\s]*/, HEADING = /^#{1,6}\s/;

const withoutNumber = line => line.replace(NUMBER, `$1${COUNTED}`);
const numberOf = line => { const digits = NUMBER.exec(line)?.[2]; return digits === COUNTED ? undefined : Number(digits); };

function listsIn(list) {
  const code = insideCode(list), open = [], found = [];
  let apart = false;
  list.forEach((line, n) => {
    const number = NUMBER.exec(line)?.[2], [lead] = LEAD.exec(line);
    if (code[n] && number !== COUNTED) return;
    if (lead === line) { apart = true; return; }
    const item = number !== undefined || BULLET.test(line), depth = lead.split(">").length, indent = lead.replace(/^.*> ?/, "").replace(/\t/g, "    ").length;
    const ended = top => top.depth > depth || (top.depth === depth && (top.indent > indent
      || (top.indent === indent && (item ? !top.rows !== (number === undefined) : apart || HEADING.test(line.slice(lead.length))))));
    while (open.length && ended(open.at(-1))) open.pop();
    apart = false;
    if (!item) return;
    if (open.at(-1)?.depth !== depth || open.at(-1).indent !== indent) {
      open.push({ depth, indent, rows: number === undefined ? null : [] });
      if (number !== undefined) found.push(open.at(-1).rows);
    }
    open.at(-1).rows?.push(n);
  });
  return found;
}

function itemsIn(list) {
  const items = new Map();
  for (const rows of listsIn(list)) {
    const numbers = rows.map(n => numberOf(list[n]));
    rows.forEach((n, k) => items.set(n, { number: numbers[k], start: numbers[0], place: k, size: rows.length, follows: k ? numbers[k] === numbers[k - 1] + 1 : null, text: withoutNumber(list[n]) }));
  }
  return items;
}

class ListNumbers {
  constructor(written) {
    this.items = written.map(itemsIn);
    const known = Map.groupBy(this.items[0].values(), item => item.text);
    this.lists = written.map((list, s) => {
      const here = new Set([...this.items[s].values()].map(item => item.text)), reworded = new Set([...this.items[0].values()].filter(item => !here.has(item.text)).map(item => item.number));
      let start = 1;
      return list.map((line, n) => {
        const item = this.items[s].get(n);
        if (!item) return line;
        const before = known.get(item.text);
        if (item.place === 0) start = before?.[0].start ?? 1;
        const counted = !s || item.follows || (item.place === 0 && item.number === start) || (before ? before.some(({ number }) => number === item.number) : reworded.has(item.number));
        return counted ? item.text : line;
      });
    });
  }

  numbersFor(own, sources) {
    for (const s of [1, 2]) {
      const mine = sources.map(source => source[s]);
      if (mine.every((item, k) => item?.place === k && item.size === mine.length) && sources.every(source => !source[3 - s] || source[3 - s].number === (source[0] ?? source[s]).number)) return mine.map(item => item.number);
    }
    const [base, ours, theirs] = [0, 1, 2].map(s => sources.find(source => source[s])?.[s].start), start = (ours === base ? theirs : ours) ?? ours ?? theirs ?? 1;
    const known = sources.map((source, k) => {
      if (own[k] !== undefined) return { number: own[k], stays: true, fixed: true };
      const items = source.filter(Boolean), number = source[0]?.number, moved = items.some(item => source[0] && item.number !== number);
      const stays = Boolean(source[0]) && !moved && items.some(item => item.follows === false);
      return { number, moved, stays, fixed: stays && !items.some(item => item.follows) };
    });
    const run = recount => {
      const out = [];
      for (const { number, moved, stays, fixed } of known) {
        const last = out.at(-1) ?? start - 1, kept = recount ? fixed : stays;
        if (!recount && (moved || (stays && !fixed && number <= last))) return null;
        out.push(kept ? number : last + 1);
      }
      return out;
    };
    return run(false) ?? run(true);
  }

  finish(text, conflicts, origins) {
    const before = lines(text), after = [...before], places = new Map([[0, 0]]);
    for (const rows of listsIn(before)) {
      const numbers = this.numbersFor(rows.map(n => numberOf(before[n])), rows.map(n => origins[n].map((i, s) => this.items[s].get(i))));
      rows.forEach((n, k) => { after[n] = before[n].replace(COUNTED, numbers[k]); });
    }
    const numbered = join(after);
    let from = 0, to = 0;
    before.forEach((line, n) => places.set(from += line.length, to += after[n].length));
    return { text: numbered, conflicts: conflicts.map(entry => {
      const [start, end] = [entry.from, entry.to].map(at => places.get(at));
      return { ...entry, from: start, to: end, ours: numbered.slice(start, end) };
    }) };
  }
}

module.exports = { withoutNumber, ListNumbers };
