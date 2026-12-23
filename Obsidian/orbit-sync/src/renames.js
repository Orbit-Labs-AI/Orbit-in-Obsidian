"use strict";

const MAX = 5000, NEVER = "never";

function chainsOf(reports) {
  const chains = new Map();
  for (const report of reports) {
    const { first, steps } = chains.get(report.from) || { first: report.from, steps: [] };
    chains.set(report.from, { first: "", steps: [] }).set(report.to, { first, steps: [...steps, report] });
  }
  return chains;
}

class Renames {
  constructor() { Object.assign(this, { list: [], turn: 0, settled: new Set() }); }

  note(pairs, at) {
    for (const pair of pairs) {
      const [from, to] = Array.isArray(pair) ? pair : [pair?.from, pair?.to];
      if (typeof from === "string" && typeof to === "string" && from && to && from !== to) this.list.push({ from, to, at, turn: ++this.turn, commit: "" });
    }
    this.list.splice(0, this.list.length - MAX);
  }

  last(since = 0) {
    const last = new Map();
    for (const report of this.list) if (report.at >= since) { last.delete(report.to); last.set(report.to, report); }
    return last;
  }

  pages(commit = "") {
    const own = this.list.filter(report => report.commit === commit), reports = own.length || this.settled.has(commit) ? own : this.list.filter(report => !report.commit);
    return new Map([...chainsOf(reports)].map(([name, { first }]) => [name, first]));
  }

  get isOpen() { return this.list.some(report => !report.commit); }

  carriedOut({ commit = NEVER, added = [], modified = [], deleted = [] }, { parent, turn, tracked, waits }) {
    const [fresh, changed, gone] = [added, modified, deleted].map(names => new Set(names)), open = this.list.filter(report => !report.commit), seen = open.filter(report => report.turn <= turn);
    for (const report of seen) report.commit = commit;
    for (const [name, { first, steps }] of chainsOf(seen)) {
      const by = changed.has(first) || gone.has(first) ? commit : waits(name) ? "" : tracked.has(name) ? parent : commit;
      for (const report of steps) report.commit = by;
    }
    for (const [name, { first, steps }] of chainsOf(open.filter(report => report.turn > turn))) {
      if (fresh.has(name) || (changed.has(name) && gone.has(first))) for (const report of steps) report.commit = commit;
    }
    this.settled = new Set([...this.settled, parent, commit].slice(-MAX));
  }
}

module.exports = { Renames };
