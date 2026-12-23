"use strict";

const { isObj, lsTreeNames, pathKey } = require("./git");
const { isPage } = require("./known-moves");

const FILE = "orbit-sync/renames.json", MAX = 5000, NEVER = "never";
const pagesOf = reports => [...chainsOf(reports)].map(([name, { first }]) => [name, first]);
const isRow = row => Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string" && Number.isFinite(row[2]);
const isSpelling = ({ from, to }) => from !== to && pathKey(from) === pathKey(to), endsOf = ({ steps }) => ({ from: steps[0].from, to: steps.at(-1).to }), isRespelt = chain => Boolean(chain.first && chain.steps.length) && isSpelling(endsOf(chain));
const readRows = value => (isObj(value) && value.schema === 1 && Array.isArray(value.renames) && value.renames.every(isRow) ? value.renames : null);

function chainsOf(reports) {
  const chains = new Map();
  for (const report of reports) {
    const { first, steps, freed } = chains.get(report.was) || { first: report.was, steps: [], freed: null };
    chains.set(report.was, { first: "", steps: [], freed: report });
    if (report.now) chains.set(report.now, { first, steps: [...steps, report], freed });
  }
  return chains;
}

class Renames {
  constructor() { Object.assign(this, { list: [], turn: 0, spellNext: null, settled: new Set(), reading: null, saving: Promise.resolve(), queued: null, saved: "[]" }); }

  note(pairs, at) {
    for (const pair of pairs) {
      const [from, to] = Array.isArray(pair) ? pair : [pair?.from, pair?.to];
      if (typeof from === "string" && typeof to === "string" && from && to && from !== to) this.add(from, to, at);
    }
  }

  noteDeletion(path, at) { if (isPage(path)) this.add(path, "", at); }

  add(from, to, at) {
    const report = { from, to, was: from, now: to, at, turn: ++this.turn, commit: "" };
    this.list.push(report);
    this.spellNext?.(report);
    if (this.list.length > MAX) this.list.shift();
  }

  load(host) { return (this.reading ||= this.read(host).catch(err => { this.reading = null; throw err; })); }

  async read(host) {
    const rows = (await host.openJson(FILE, readRows)).value || [], reports = rows.map(([from, to, at, was = from, now = to], i) => ({ from, to, was, now, at, turn: i - rows.length, commit: "" })), chains = [...chainsOf(reports).values()].filter(({ first }) => first);
    const inHead = await lsTreeNames(host.git, "HEAD", chains.map(({ first }) => first)), cards = chains.length ? await host.heldConflicts.load() : new Map();
    const known = new Set(chains.filter(({ first, steps }) => inHead.has(first) || steps.some(({ was }) => cards.has(was))).flatMap(({ steps }) => steps));
    this.list.unshift(...reports.filter(report => known.has(report)));
    this.saved = JSON.stringify(rows);
  }

  save(host) {
    const write = async () => {
      this.queued = null;
      await this.load(host);
      const known = new Set([...chainsOf(this.open()).values()].filter(({ first }) => first).flatMap(({ steps }) => steps));
      const rows = this.list.filter(report => known.has(report)).map(({ from, to, was, now, at }) => [from, to, at, ...(was === from && now === to ? [] : [was, now])]), text = JSON.stringify(rows);
      if (text === this.saved) return;
      if (rows.length) await host.writeJson(FILE, { schema: 1, renames: rows });
      else await host.removeJson(FILE);
      this.saved = text;
    };
    return (this.queued ||= this.saving = this.saving.then(write, write));
  }

  last(since = 0) {
    const last = new Map();
    for (const report of this.list) if (report.to && report.at >= since) { last.delete(report.to); last.set(report.to, report); }
    return last;
  }

  open(turn = Infinity) { return this.list.filter(report => !report.commit && report.turn <= turn); }

  spell({ tracked, lower, spellFolders }) {
    const reached = new Set(), inGit = p => (tracked.has(p) ? p : spellFolders(p));
    this.spellNext = report => {
      if (!report.to) return;
      const [from, now] = [report.from, report.to].map(inGit), was = tracked.has(from) || reached.has(from) ? from : lower.get(pathKey(from)) || from;
      Object.assign(report, { was, now });
      reached.delete(from);
      reached.add(now);
    };
    for (const report of this.open()) this.spellNext(report);
  }

  endStep() { this.spellNext = null; }

  respellings(turn) { return [...new Map([...this.open(turn), ...[...chainsOf(this.open(turn)).values()].filter(isRespelt).map(endsOf)].filter(isSpelling).map(pair => [`${pair.from}\0${pair.to}`, pair])).values()]; }

  tookSpelling({ commit, moves, isWaiting }, turn) {
    for (const { first, steps } of [...chainsOf(this.open(turn)).values()].filter(isRespelt)) {
      if (isWaiting(steps.at(-1).to)) continue;
      const now = moves.get(first);
      if (now) steps.at(-1).now = now;
      for (const report of steps) report.commit = now ? commit : NEVER;
    }
    if (commit) this.settled.add(commit);
  }

  reaches(place) {
    const key = pathKey(place), depth = place.split("/").length, cut = name => name.split("/").slice(0, depth).join("/");
    return this.open().some(({ from, to, was, now }) => to && [from, to, was, now].some(name => pathKey(name) === key))
      || this.respellings().map(({ from, to }) => ({ from: cut(from), to: cut(to) })).some(pair => isSpelling(pair) && pathKey(pair.to) === key);
  }

  get isOpen() { return this.list.some(report => !report.commit); }

  pages(commit = "") {
    const own = this.list.filter(report => report.commit === commit), reports = own.length || this.settled.has(commit) ? own : this.open();
    return new Map(pagesOf(reports));
  }

  placeOf(page) { const key = pathKey(page); return [...this.pages()].find(([, first]) => first && pathKey(first) === key)?.[0] || ""; }

  nextOf(name) { return [...chainsOf(this.open())].find(([to, { first, steps }]) => first && to !== name && (first === name || steps.some(({ now }) => now === name)))?.[0] || ""; }

  pagesSince(turn) { return new Map([...pagesOf(this.open()), ...pagesOf(this.open(turn))]); }

  ways() { return chainsOf(this.open()); }

  waysSince(turn) { return new Map([...this.ways(), ...chainsOf(this.open(turn))]); }

  movedSince(turn, isTaken) {
    return [...chainsOf(this.open())].filter(([, { first, steps }]) => first && steps.at(-1).turn > turn && !steps.some(({ now }) => isTaken(now))).map(([name]) => name);
  }

  carriedOut({ commit = NEVER, moved = new Map(), added = [], modified = [], deleted = [] }, { parent, turn, tracked, waits }) {
    const [fresh, changed, gone] = [added, modified, deleted].map(names => new Set(names)), open = this.open(), seen = this.open(turn), carrier = report => moved.get(report) || commit;
    for (const report of seen) report.commit = commit;
    for (const [name, chain] of chainsOf(seen)) {
      const { first, steps } = chain, stays = isRespelt(chain) || (waits(name) && waits(first) && !changed.has(first) && !gone.has(first));
      for (const report of steps) report.commit = stays ? "" : changed.has(first) || gone.has(first) || !tracked.has(name) ? carrier(report) : parent;
    }
    for (const [name, { first, steps }] of chainsOf(open.filter(report => report.turn > turn))) {
      if (fresh.has(name) || (changed.has(name) && gone.has(first))) for (const report of steps) report.commit = carrier(report);
    }
    this.settled = new Set([...this.settled, parent, ...moved.values(), commit].slice(-MAX));
  }
}

module.exports = { Renames, RENAMES: FILE };
