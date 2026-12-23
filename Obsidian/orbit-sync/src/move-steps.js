"use strict";

const { hasText, isFile, isPage } = require("./known-moves");
const { nameKey } = require("./new-records");

const MAX_STEPS = 8, START = -Infinity, END = Infinity, LAST = Number.MAX_SAFE_INTEGER;

function pagesOf(change, ways, mayShow) {
  const pages = [], users = new Map();
  for (const [to, { first, steps, freed, isWhole }] of ways) {
    if (!steps.length) continue;
    const from = steps[0].was, { now } = change.get(to) || {}, { was } = change.get(first) || {};
    if (from === to || !isFile(now) || !isPage(from) || !isPage(to) || !hasText(was || now)) continue;
    const page = { from, to, was: isWhole ? now : was || now, isNew: !was, reports: [...steps] };
    page.visits = visitsOf(page, freed);
    for (const visit of page.visits) if (!(users.get(visit.name)?.came > visit.came)) users.set(visit.name, { page, came: visit.came });
    pages.push(page);
  }
  const isFree = (page, name) => users.get(name).page === page && !change.get(name)?.now && mayShow(name);
  for (const page of pages) {
    page.stays = staysOf(page, name => name === page.to || (name === page.from && !page.isNew) || isFree(page, name));
    page.stay = page.isNew ? null : page.stays[0];
  }
  return pages;
}

function visitsOf(page, freed) {
  const time = (report, none) => (report ? [report.turn, report.at] : [none, none]);
  return [page.from, ...page.reports.map(({ now }) => now)].map((name, i) => {
    const [came, since] = time(i ? page.reports[i - 1] : page.isNew && freed, START), [left, until] = time(page.reports[i], END);
    return { name, came, since, left, until };
  });
}

function staysOf(page, isShown) {
  const stays = [];
  for (const visit of page.visits) {
    const back = stays.findIndex(({ name }) => name === visit.name);
    if (back >= 0) stays.splice(back, stays.length, { ...stays[back], left: visit.left });
    else if (isShown(visit.name)) stays.push({ page, name: visit.name, came: stays.at(-1)?.left ?? visit.came, left: visit.left, visits: page.visits.filter(({ name }) => name === visit.name) });
  }
  return stays;
}

function seatsOf(pages, change) {
  const seats = new Map(), homes = new Set(pages.filter(({ isNew }) => !isNew).map(({ from }) => from)), next = new Map();
  const sit = stay => seats.set(nameKey(stay.name), [...(seats.get(nameKey(stay.name)) || []), stay]);
  for (const stay of pages.flatMap(({ stays }) => stays)) {
    sit(stay);
    if (change.get(stay.name)?.was && !homes.has(stay.name) && !(next.get(stay.name)?.came <= stay.came)) next.set(stay.name, stay);
  }
  for (const [name, { came, visits: [{ since }] }] of next) sit({ page: null, name, came: START, left: came, visits: [{ since: START, until: since }] });
  return seats;
}

function orderOf(record, seats) {
  const order = { files: record.files, after: START, before: END, seen: new Map() };
  for (const key of record.names) for (const stay of seats.get(key) || []) {
    const { page, name, came, left, visits } = stay, isThere = visits.some(({ since, until }) => since <= record.at && record.at < until);
    if (isThere) {
      order.seen.set(name, stay);
      order.before = Math.min(order.before, left);
      if (left < END && page?.stay !== stay) order.after = Math.max(order.after, came);
    } else {
      if (!order.seen.has(name)) order.seen.set(name, null);
      if (visits.at(-1).until <= record.at) order.after = Math.max(order.after, left);
      if (visits[0].since > record.at) order.before = Math.min(order.before, came);
    }
  }
  return order;
}

function cutsOf(all) {
  const orders = all.filter(({ after, before }) => before < END && after < before).sort((a, b) => a.before - b.before), turns = [START];
  for (let left = orders; left.length;) {
    const [{ before }] = left;
    turns.push(left.reduce((turn, { after }) => (after < before ? Math.max(turn, after) : turn), START));
    left = left.filter(({ after }) => after >= before);
  }
  const cuts = [...new Set(turns)].map(turn => ({ turn, here: [] }));
  for (const order of orders) cuts.find(({ turn }) => order.after <= turn).here.push(order);
  return cuts.filter(({ here }) => here.length);
}

function stepsTo(moves, taken, { limit, vacant }) {
  const steps = [];
  for (let left = moves; left.length && steps.length < limit;) {
    const going = left.filter(({ to }) => !taken.has(to)), leaving = new Set(left.map(({ from }) => from));
    const gone = [...new Set([...going.map(({ from }) => from).filter(Boolean), ...left.map(({ to }) => to).filter(to => taken.has(to) && !leaving.has(to)), ...vacant.filter(name => taken.has(name))])];
    if (!gone.length && !going.length) break;
    steps.push({ going, pairs: [...gone.map(path => [path, null]), ...going.map(({ to, stay }) => [to, stay.page.was])] });
    for (const path of gone) taken.delete(path);
    for (const { to } of going) taken.add(to);
    left = left.filter(move => !going.includes(move));
  }
  return steps;
}

function planOf(change, ways, records, mayShow) {
  const pages = pagesOf(change, ways, mayShow), standing = new Map(pages.filter(({ stay }) => stay).map(page => [page.from, page])), taken = new Set([...change.values()].filter(({ was }) => was).map(({ path }) => path)), steps = [];
  let waiting = [];
  const movesAt = turnOf => {
    let moves = pages.map(page => ({ from: page.stay?.name || "", stay: page.stays.find(({ left }) => left > turnOf(page)) })).filter(({ from, stay }) => stay && stay.name !== from).map(move => ({ ...move, to: move.stay.name }));
    for (let count = -1; count !== moves.length;) {
      const leaving = new Set(moves.map(({ from }) => from));
      count = moves.length;
      moves = moves.filter(({ to }) => !standing.has(to) || leaving.has(to));
    }
    return moves;
  };
  const carry = (moves, vacant = []) => {
    const made = stepsTo(moves, taken, { limit: MAX_STEPS - steps.length, vacant });
    for (const { going, pairs } of made) {
      for (const { stay: { page }, from } of going) if (standing.get(from) === page) standing.delete(from);
      for (const { stay } of going) { standing.set(stay.name, stay.page); stay.page.stay = stay; }
      steps.push({ pairs, reports: going.flatMap(({ stay: { page, left } }) => page.reports.splice(0, left === END ? page.reports.length : page.reports.findIndex(report => report.turn === left))) });
    }
    if (made.length) made[0].pairs.push(...waiting.splice(0).flatMap(({ files }) => files));
  };
  const seats = seatsOf(pages, change), isRight = ([name, stay]) => (standing.get(name) || null) === (stay?.page || null) || (stay?.left === END && !standing.has(name));
  const cuts = cutsOf(records.map(record => orderOf(record, seats))), left = [...seats.values()].flat().filter(({ page }) => !page).map(({ name }) => name);
  for (const [i, { turn, here }] of cuts.entries()) {
    if (steps.length >= MAX_STEPS) break;
    const wanted = new Set(here.flatMap(({ seen }) => [...seen.values()].map(stay => stay?.left < END && stay.page))), named = new Set(cuts.slice(i).flatMap(cut => cut.here.flatMap(({ seen }) => [...seen.keys()])));
    const turnOf = page => (page.stay || wanted.has(page) ? turn : END), isNamed = page => page.stays.some(({ name }) => named.has(name));
    if (movesAt(turnOf).length) carry(movesAt(page => (page.stay && !isNamed(page) ? LAST : turnOf(page))), left.filter(name => !named.has(name)));
    waiting = [...waiting, ...here.filter(({ seen }) => [...seen].every(isRight))];
  }
  const isPlain = ({ from, to, was, isNew }) => isNew || (!change.get(from).now && !change.get(to).was && change.get(to).now.sha === was.sha);
  if (steps.length || !pages.every(isPlain)) carry(movesAt(({ stay }) => (stay ? LAST : END)));
  const away = pages.filter(({ stay, to }) => steps.length && stay && stay.name !== to);
  return { steps, away: away.length, isStranded: away.some(({ isNew }) => isNew) };
}

function moveSteps(entries, ways, { records = [], mayShow = () => false } = {}) {
  const change = new Map(entries.map(entry => [entry.path, entry])), used = new Set(records.flatMap(({ names }) => [...names])), none = () => false, plain = planOf(change, ways, [], none);
  if (!records.length) return plain.steps;
  const plans = [planOf(change, ways, records, name => used.has(nameKey(name)) && mayShow(name)), planOf(change, ways, records, none), plain];
  return plans.find(({ away, isStranded }) => !isStranded && away <= plain.away).steps;
}

module.exports = { MAX_STEPS, moveSteps };
