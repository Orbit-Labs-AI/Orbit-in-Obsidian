"use strict";

const { hasText, isFile, isPage } = require("./known-moves");
const { nameKey } = require("./new-records");

const MAX_STEPS = 8, START = -Infinity, END = Infinity, LAST = Number.MAX_SAFE_INTEGER;
const isOver = (stay, turn) => stay.left <= turn;

function pagesOf(change, ways, mayShow) {
  const pages = [];
  for (const [to, { first, steps, freed }] of ways) {
    if (!steps.length) continue;
    const from = steps[0].was, { now } = change.get(to) || {}, { was } = change.get(first) || {}, isNew = !was && hasText(now) && mayShow(from);
    if (isFile(now) && isPage(from) && isPage(to) && (isNew || hasText(was))) pages.push({ from, to, was: was || now, isNew, reports: [...steps], came: isNew ? freed : null });
  }
  const olds = new Set(pages.filter(({ isNew }) => !isNew).map(({ from }) => from)), ends = new Set(pages.map(({ to }) => to));
  const isKept = name => Boolean(change.get(name)?.was && change.get(name).now) && !olds.has(name) && !ends.has(name);
  for (const page of pages) {
    page.stays = staysOf(page).filter(({ name, left }, i) => (!i && !page.isNew) || left === END || (mayShow(name) && !isKept(name)));
    page.stay = page.isNew ? null : page.stays[0];
  }
  return pages;
}

function staysOf(page) {
  const time = (report, none) => (report ? [report.turn, report.at] : [none, none]);
  return [page.from, ...page.reports.map(({ now }) => now)].map((name, i) => {
    const [came, since] = time(i ? page.reports[i - 1] : page.came, START), [left, until] = time(page.reports[i], END);
    return { page, name, came, since, left, until };
  });
}

function seatsOf(pages, change) {
  const seats = new Map(), olds = new Set(pages.filter(({ isNew }) => !isNew).map(({ from }) => from)), next = new Map();
  const sit = stay => seats.set(nameKey(stay.name), [...(seats.get(nameKey(stay.name)) || []), stay]);
  for (const stay of pages.flatMap(({ stays }) => stays)) {
    sit(stay);
    if (change.get(stay.name)?.was && !olds.has(stay.name) && !(next.get(stay.name)?.came <= stay.came)) next.set(stay.name, stay);
  }
  for (const [name, { came, since }] of next) sit({ page: null, name, came: START, since: START, left: came, until: since });
  return seats;
}

function orderOf(record, seats) {
  const order = { files: record.files, after: START, before: END, seen: new Map() };
  for (const key of record.names) for (const { page, name, came, since, left, until } of seats.get(key) || []) {
    for (const [turn, at] of [[came, since], [left, until]]) {
      if (at <= record.at) order.after = Math.max(order.after, turn);
      else order.before = Math.min(order.before, turn);
    }
    const isThere = since <= record.at && record.at < until;
    if (isThere || !order.seen.has(name)) order.seen.set(name, isThere ? page : null);
  }
  return order;
}

function cutsOf(orders) {
  const cuts = [];
  for (let left = orders.filter(({ after, before }) => before < END && after < before).sort((a, b) => a.before - b.before); left.length;) {
    const [{ before }] = left, here = left.filter(({ after }) => after < before);
    cuts.push({ turn: here.reduce((turn, { after }) => Math.max(turn, after), START), here });
    left = left.filter(({ after }) => after >= before);
  }
  return cuts;
}

function roundsOf(moves) {
  const next = new Map(moves.map(move => [move.from, move])), seen = new Set(), rounds = [];
  for (const first of moves) {
    const way = [];
    for (let move = first; move && !seen.has(move); move = next.get(move.to)) { seen.add(move); way.push(move); }
    const start = way.length ? way.indexOf(next.get(way.at(-1).to)) : -1;
    if (start >= 0) rounds.push(way.slice(start));
  }
  return rounds;
}

function stepsTo(moves, taken, limit) {
  const steps = [];
  for (let left = moves; left.length && steps.length < limit;) {
    const going = left.filter(({ to }) => !taken.has(to)), leaving = new Set(left.map(({ from }) => from));
    const gone = [...going.map(({ from }) => from).filter(Boolean), ...left.map(({ to }) => to).filter(to => taken.has(to) && !leaving.has(to))];
    if (!gone.length && !going.length) break;
    steps.push({ going, pairs: [...gone.map(path => [path, null]), ...going.map(({ to, stay }) => [to, stay.page.was])] });
    for (const path of gone) taken.delete(path);
    for (const { to } of going) taken.add(to);
    left = left.filter(move => !going.includes(move));
  }
  return steps;
}

function planOf(entries, ways, { records = [], unchanged = new Map(), mayShow = () => false }) {
  const change = new Map([...[...unchanged].map(([path, entry]) => ({ path, was: entry, now: entry })), ...entries].map(entry => [entry.path, entry])), taken = new Set([...change.values()].filter(({ was }) => was).map(({ path }) => path));
  const pages = pagesOf(change, ways, mayShow), seats = seatsOf(pages, change), standing = new Map(pages.filter(({ stay }) => stay).map(page => [page.from, page])), steps = [];
  const moveTo = stay => ({ stay, from: stay.page.stay?.name || "", to: stay.name });
  let waiting = [];
  const movesTo = (turn, isGoing) => {
    let moves = pages.filter(isGoing).map(({ stays }) => moveTo(stays.find(stay => !isOver(stay, turn)))).filter(({ from, to }) => from !== to);
    for (let count = -1; count !== moves.length;) {
      const leaving = new Set(moves.map(({ from }) => from));
      count = moves.length;
      moves = moves.filter(({ to }) => !standing.has(to) || leaving.has(to));
    }
    return moves;
  };
  const detoursTo = (turn, isGoing) => {
    const used = new Set(), isFree = ({ name }) => !standing.has(name) && !used.has(name);
    return roundsOf(movesTo(turn, isGoing)).flatMap(round => {
      const between = round.flatMap(({ stay: { page } }) => page.stays.slice(page.stays.indexOf(page.stay) + 1).filter(stay => isOver(stay, turn))).filter(isFree), stay = between.find(({ name }) => !taken.has(name)) || between[0];
      if (stay) used.add(stay.name);
      return stay ? [moveTo(stay)] : [];
    });
  };
  const carry = moves => {
    const made = stepsTo(moves, taken, MAX_STEPS - steps.length);
    for (const { going, pairs } of made) {
      for (const { stay: { page }, from } of going) if (standing.get(from) === page) standing.delete(from);
      for (const { stay } of going) { standing.set(stay.name, stay.page); stay.page.stay = stay; }
      steps.push({ pairs, reports: going.flatMap(({ stay: { page, came } }) => page.reports.splice(0, page.reports.findLastIndex(({ turn }) => turn <= came) + 1)) });
    }
    if (made.length) made[0].pairs.push(...waiting.splice(0).flatMap(({ files }) => files));
    return made.length > 0;
  };
  const goTo = (turn, isGoing) => { while (carry(detoursTo(turn, isGoing)) || carry(movesTo(turn, isGoing))); };
  for (const { turn, here } of cutsOf(records.map(record => orderOf(record, seats)))) {
    const wanted = new Set(here.flatMap(({ seen }) => [...seen.values()]));
    goTo(turn, page => page.stay || wanted.has(page));
    waiting = [...waiting, ...here.filter(({ seen }) => [...seen].every(([name, page]) => (standing.get(name) || null) === page))];
  }
  const isPlain = ({ from, to, was, isNew }) => isNew || from === to || (!change.get(from).now && !change.get(to).was && change.get(to).now.sha === was.sha);
  if (steps.length || !pages.every(isPlain)) goTo(LAST, ({ stay }) => stay);
  return { steps, isWhole: !steps.length || pages.every(({ stay, to }) => !stay || stay.name === to) };
}

function moveSteps(entries, ways, { records, unchanged, mayShow } = {}) {
  const { steps, isWhole } = planOf(entries, ways, { records, unchanged, mayShow });
  return isWhole ? steps : planOf(entries, ways, { records }).steps;
}

module.exports = { MAX_STEPS, moveSteps };
