"use strict";

const PASTS_MAX = 200, NOBODY = new Map();

function lastReturned(hands, holder) {
  const resting = new Map();
  let last = -1;
  hands.forEach(({ from, to }, index) => {
    const given = from === holder ? index : resting.get(from);
    if (given === undefined) return;
    resting.delete(from);
    if (to === holder) last = Math.max(last, given);
    else resting.set(to, Math.max(given, resting.get(to) ?? -1));
  });
  return last;
}

function pastsOf(lines, owner, wroteAsAdmin) {
  const told = lines.filter(line => line.op === "owner" && line.from && line.to && line.from !== line.to && (line.actor === line.from || wroteAsAdmin(line) !== false)).sort((a, b) => a.order - b.order);
  const hands = told.map((line, index) => ({ from: line.from, to: line.to, order: line.order, index, isCertain: wroteAsAdmin(line) === true })), pasts = new Map(), steps = new Set();
  const walk = (holder, end, had) => {
    const past = JSON.stringify([...had]), step = `${holder} ${end} ${past}`;
    if (steps.has(step) || steps.size > PASTS_MAX) return;
    steps.add(step);
    const before = hands.slice(0, end), returned = lastReturned(before, holder);
    const ways = before.filter(({ to, index }) => to === holder && index > returned), certain = ways.findLastIndex(way => way.isCertain);
    if (certain < 0) pasts.set(past, had);
    for (const { from, order, index } of ways.slice(Math.max(certain, 0))) walk(from, index, from === owner || had.has(from) ? had : new Map([...had, [from, order]]));
  };
  walk(owner, hands.length, NOBODY);
  return steps.size > PASTS_MAX ? null : [...pasts.values()].reverse();
}

module.exports = { PASTS_MAX, NOBODY, pastsOf };
