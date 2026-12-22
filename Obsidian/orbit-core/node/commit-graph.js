"use strict";

class CommitGraph {
  constructor() { Object.assign(this, { nodes: new Map(), tips: [] }); }

  of(sha) { return this.nodes.get(sha) || null; }
  add(sha, parentShas = []) {
    const known = this.nodes.get(sha);
    if (known) return known;
    const parents = parentShas.flatMap(parent => this.nodes.get(parent) || []), [first] = parents;
    let seen = first?.seen || [], line = parents.length === 1 && this.tips[first.line] === first ? first.line : -1;
    if (line < 0) {
      seen = [];
      const see = (on, place) => { seen[on] = Math.max(seen[on] ?? -1, place); };
      for (const parent of parents) { parent.seen.forEach((place, on) => see(on, place)); see(parent.line, parent.place); }
      line = this.tips.findIndex((tip, on) => seen[on] === tip.place);
      if (line < 0) line = this.tips.length;
    }
    const node = { sha, parents, line, place: (this.tips[line]?.place ?? -1) + 1, seen, depth: 1 + Math.max(0, ...parents.map(parent => parent.depth)) };
    this.tips[line] = node;
    this.nodes.set(sha, node);
    return node;
  }

  rows() {
    const at = new Map();
    return [...this.nodes.values()].map((node, index) => { at.set(node, index); return [node.sha, ...node.parents.map(parent => at.get(parent))]; });
  }
  static from(rows) {
    const graph = new CommitGraph();
    for (const [sha, ...parents] of rows) graph.add(sha, parents.map(index => rows[index][0]));
    return graph;
  }
}

const sees = (later, earlier) => earlier.place <= (later.line === earlier.line ? later.place : later.seen[earlier.line] ?? -1);

module.exports = { CommitGraph, sees };
