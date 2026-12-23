"use strict";

const { hasText, isFile, isPage } = require("./known-moves");

const MAX_STEPS = 8;

function movesOf(change, pages) {
  const moves = [];
  for (const [to, from] of pages) {
    const { was } = change.get(from) || {}, now = change.get(to)?.now;
    if (from !== to && hasText(was) && isFile(now) && isPage(from) && isPage(to)) moves.push({ from, to, was });
  }
  return moves;
}

function moveSteps(entries, pages) {
  const change = new Map(entries.map(entry => [entry.path, entry])), moves = movesOf(change, pages), steps = [];
  if (moves.every(({ from, to, was }) => !change.get(from).now && !change.get(to).was && change.get(to).now.sha === was.sha)) return steps;
  const taken = new Set(entries.filter(entry => entry.was).map(entry => entry.path));
  for (let left = moves; left.length && steps.length < MAX_STEPS;) {
    const going = left.filter(({ to }) => !taken.has(to)), leaving = new Set(left.map(({ from }) => from));
    const gone = [...going.map(({ from }) => from), ...left.map(({ to }) => to).filter(to => taken.has(to) && !leaving.has(to))];
    if (!gone.length) break;
    steps.push([...gone.map(path => [path, null]), ...going.map(({ to, was }) => [to, was])]);
    for (const path of gone) taken.delete(path);
    for (const { to } of going) taken.add(to);
    left = left.filter(move => !going.includes(move));
  }
  return steps;
}

module.exports = { MAX_STEPS, moveSteps };
