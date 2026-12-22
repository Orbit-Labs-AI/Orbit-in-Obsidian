"use strict";

const { lines, join } = require("./text-units");
const { COUNTED, leadOf } = require("./text-outline");

const NUMBER = new RegExp(`^([>\\s]*)(\\d{1,9}|${COUNTED})(?=[.)]\\s)`), BULLET = /^[>\s]*[-*+]\s/, HEADING = /^#{1,6}\s/;

const withoutNumber = line => line.replace(NUMBER, `$1${COUNTED}`);
const numberOf = line => { const digits = NUMBER.exec(line)?.[2]; return digits === COUNTED ? undefined : Number(digits); };

function listsIn(list) {
  const open = [], found = [];
  let apart = false;
  list.forEach((line, n) => {
    const number = NUMBER.exec(line)?.[2], lead = leadOf(line);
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
    const mates = rows.map(n => ({ number: numberOf(list[n]), text: withoutNumber(list[n]) }));
    mates.forEach((item, k) => items.set(rows[k], Object.assign(item, { mates, place: k, follows: k ? item.number === mates[k - 1].number + 1 : null })));
  }
  return items;
}

class ListNumbers {
  constructor(written) {
    this.items = written.map(itemsIn);
    const [base, ...sides] = this.items.map(items => {
      const known = new Map();
      for (const { text, number, mates } of items.values()) {
        const fact = known.get(text) ?? { start: mates[0].number, numbers: new Set() };
        known.set(text, fact);
        fact.numbers.add(number);
      }
      return known;
    });
    const startOf = ({ mates }) => mates.map(({ text }) => base.get(text)?.start).find(number => number !== undefined) ?? 1;
    const gone = sides.map(side => new Set([...base].flatMap(([text, { numbers }]) => (side.has(text) ? [] : [...numbers]))));
    const counted = (item, s) => item.follows || (item.place === 0 && [1, startOf(item)].includes(item.number))
      || (base.get(item.text)?.numbers ?? gone[s]).has(item.number) || (!base.has(item.text) && sides[1 - s].has(item.text));
    this.lists = written.map((list, s) => list.map((line, n) => {
      const item = this.items[s].get(n);
      return item && (!s || counted(item, s - 1)) ? item.text : line;
    }));
  }

  numbersFor(own, sources) {
    for (const s of [1, 2]) {
      const mine = sources.map(source => source[s]);
      if (mine.every((item, k) => item?.place === k && item.mates.length === mine.length) && sources.every(source => !source[0] || !source[3 - s] || [source[0], source[s]].some(item => item.number === source[3 - s].number))) return mine.map(item => item.number);
    }
    const [base, ours, theirs] = [0, 1, 2].map(s => sources.find(source => source[s])?.[s].mates[0].number), start = (ours === base ? theirs : ours) ?? ours ?? theirs ?? 1;
    const known = sources.map((source, k) => {
      if (own[k] !== undefined) return { number: own[k], stays: true, fixed: true };
      const items = source.filter(Boolean), number = items[0]?.number, agreed = items.every(item => item.number === number), stays = agreed && items.some(item => item.follows === false);
      return { number, moved: !agreed && Boolean(source[0]), stays, fixed: stays && !items.some(item => item.follows) };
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
      rows.forEach((n, k) => { after[n] = before[n].replace(NUMBER, (_, lead) => lead + numbers[k]); });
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
