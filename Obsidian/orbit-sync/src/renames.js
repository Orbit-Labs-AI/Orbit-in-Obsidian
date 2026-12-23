"use strict";

const { isObj, lsTreeNames, pathKey } = require("./git");
const { isPage } = require("./known-moves");

const FILE = "orbit-sync/renames.json", MAX = 5000, NEVER = "never";
const pagesOf = reports => [...chainsOf(reports)].map(([name, { first }]) => [name, first]);
const isRow = row => Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string" && Number.isFinite(row[2]);
const readRows = value => (isObj(value) && value.schema === 1 && Array.isArray(value.renames) && value.renames.every(isRow) ? value.renames : null);

function chainsOf(reports) {
  const chains = new Map();
  for (const report of reports) {
    const { first, steps } = chains.get(report.from) || { first: report.from, steps: [] };
    chains.set(report.from, { first: "", steps: [] });
    if (report.to) chains.set(report.to, { first, steps: [...steps, report] });
  }
  return chains;
}

class Renames {
  constructor() { Object.assign(this, { list: [], turn: 0, settled: new Set(), reading: null, saving: Promise.resolve(), queued: null, saved: "[]" }); }

  note(pairs, at) {
    for (const pair of pairs) {
      const [from, to] = Array.isArray(pair) ? pair : [pair?.from, pair?.to];
      if (typeof from === "string" && typeof to === "string" && from && to && from !== to) this.add(from, to, at);
    }
  }

  noteDeletion(path, at) { if (isPage(path)) this.add(path, "", at); }

  add(from, to, at) {
    this.list.push({ from, to, at, turn: ++this.turn, commit: "" });
    if (this.list.length > MAX) this.list.shift();
  }

  load(host) { return (this.reading ||= this.read(host).catch(err => { this.reading = null; throw err; })); }

  async read(host) {
    const rows = (await host.openJson(FILE, readRows)).value || [], reports = rows.map(([from, to, at]) => ({ from, to, at, turn: 0, commit: "" })), chains = [...chainsOf(reports).values()].filter(({ first }) => first);
    const inHead = await lsTreeNames(host.git, "HEAD", chains.map(({ first }) => first)), known = new Set(chains.filter(({ first }) => inHead.has(first)).flatMap(({ steps }) => steps));
    this.list.unshift(...reports.filter(report => known.has(report)));
    this.saved = JSON.stringify(rows);
  }

  save(host) {
    const write = async () => {
      this.queued = null;
      await this.load(host);
      const known = new Set([...chainsOf(this.open()).values()].filter(({ first }) => first).flatMap(({ steps }) => steps));
      const rows = this.list.filter(report => known.has(report)).map(({ from, to, at }) => [from, to, at]), text = JSON.stringify(rows);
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
    const reached = new Set();
    for (const report of this.open()) {
      const [from, to] = [report.from, report.to].map(p => (!p || tracked.has(p) ? p : spellFolders(p)));
      Object.assign(report, { from: tracked.has(from) || reached.has(from) ? from : lower.get(pathKey(from)) || from, to });
      reached.delete(from);
      reached.add(to);
    }
  }

  get isOpen() { return this.list.some(report => !report.commit); }

  pages(commit = "") {
    const own = this.list.filter(report => report.commit === commit), reports = own.length || this.settled.has(commit) ? own : this.open();
    return new Map(pagesOf(reports));
  }

  pagesSince(turn) { return new Map([...pagesOf(this.open()), ...pagesOf(this.open(turn))]); }

  movedSince(turn, isTaken) {
    return [...chainsOf(this.open())].filter(([, { first, steps }]) => first && steps.at(-1).turn > turn && !steps.some(({ to }) => isTaken(to))).map(([name]) => name);
  }

  carriedOut({ commit = NEVER, moved = new Map(), added = [], modified = [], deleted = [] }, { parent, turn, tracked, waits }) {
    const [fresh, changed, gone] = [added, modified, deleted].map(names => new Set(names)), open = this.open(), seen = this.open(turn), carrier = name => moved.get(name) || commit;
    for (const report of seen) report.commit = commit;
    for (const [name, { first, steps }] of chainsOf(seen)) {
      const by = changed.has(first) || gone.has(first) ? carrier(name) : waits(name) && waits(first) ? "" : tracked.has(name) ? parent : commit;
      for (const report of steps) report.commit = by;
    }
    for (const [name, { first, steps }] of chainsOf(open.filter(report => report.turn > turn))) {
      if (fresh.has(name) || (changed.has(name) && gone.has(first))) for (const report of steps) report.commit = carrier(name);
    }
    this.settled = new Set([...this.settled, parent, ...moved.values(), commit].slice(-MAX));
  }
}

module.exports = { Renames, RENAMES: FILE };
