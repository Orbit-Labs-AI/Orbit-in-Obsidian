import { indexTasks } from "./input.ts";

export type GraphTask = {
  readonly id: string;
  readonly state: "open" | "running" | "done" | "dropped";
  readonly parent?: string;
  readonly prerequisites?: readonly string[];
  readonly related?: readonly string[];
  readonly assignees?: readonly string[];
  readonly planned?: boolean;
  readonly rank?: string;
  readonly start?: string;
  readonly due?: string;
  readonly estimate?: number;
  readonly inline?: boolean;
  readonly conflicted?: boolean;
  readonly kind?: "task" | "other";
};

type IndexedTask = GraphTask & { readonly prerequisites: readonly string[]; readonly related: readonly string[] };

type Kind = "parent" | "blocks" | "related";
type Step = "partOf" | "contains" | "waitsFor" | "related";
type Path = { path: string[]; via: Step[] };
export type Refusal = Path & { code: "self" | "missing" | "notTask" | "conflicted" | "inline" | "cycle" | "family" };
export type Cycle = Path & { members: string[] };
export type Edge = { kind: Kind; from: string; to: string; cycle: boolean };

function compareRank(a: GraphTask, b: GraphTask) {
  if (a.rank === b.rank) return 0;
  if (a.rank === undefined) return 1;
  return b.rank === undefined || a.rank < b.rank ? -1 : 1;
}

const empty: readonly string[] = Object.freeze([]);

export function at<T>(items: ArrayLike<T>, i: number): T {
  const value = items[i];
  if (value === undefined) throw new RangeError("Invalid task graph index");
  return value;
}

function unique(ids: readonly string[] | undefined) {
  if (!ids?.length) return empty;
  let previous = "";
  for (const id of ids) {
    if (id <= previous) return [...new Set(ids.filter(Boolean))].sort();
    previous = id;
  }
  return ids.slice();
}

function pathTo(arcs: number[][], from: number, to: number, keep?: (a: number, b: number) => boolean) {
  const queue = [from], prev = new Map([[from, -1]]);
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    if (i === to) {
      const path: number[] = [];
      for (let k = i; k >= 0; k = prev.get(k)!) path.push(k);
      return path.reverse();
    }
    for (const j of at(arcs, i)) {
      if (prev.has(j) || (keep && !keep(i, j))) continue;
      prev.set(j, i);
      queue.push(j);
    }
  }
}

// Iterative Tarjan: unfinished nodes have a discovery number but no component yet.
export function components(arcs: number[][]) {
  const n = arcs.length, index = new Int32Array(n), low = new Int32Array(n);
  const group = new Int32Array(n), cursor = new Int32Array(n);
  const stack: number[] = [], work: number[] = [], circles: number[][] = [];
  let counter = 0, nextGroup = 0;
  function enter(i: number) {
    index[i] = low[i] = ++counter;
    stack.push(i);
    work.push(i);
  }
  for (let root = 0; root < n; root++) {
    if (index[root]) continue;
    enter(root);
    while (work.length) {
      const i = work[work.length - 1]!, edges = at(arcs, i);
      const next = cursor[i]!;
      if (next < edges.length) {
        const other = edges[next]!;
        cursor[i] = next + 1;
        if (!index[other]) enter(other);
        else if (!group[other]) low[i] = Math.min(low[i]!, index[other]!);
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent !== undefined) low[parent] = Math.min(low[parent]!, low[i]!);
      if (low[i] !== index[i]) continue;
      nextGroup++;
      if (stack[stack.length - 1] === i && !edges.includes(i)) {
        group[stack.pop()!] = nextGroup;
        continue;
      }
      const circle: number[] = [];
      let node: number;
      do {
        node = stack.pop()!;
        group[node] = nextGroup;
        circle.push(node);
      } while (node !== i);
      circles.push(circle.sort((a, b) => a - b));
    }
  }
  return { group, circles };
}

export class Relations {
  readonly tasks: IndexedTask[];
  readonly index: Map<string, number>;
  readonly duplicates: Set<string>;
  readonly missingParents: Map<number, string>;
  readonly edges: Edge[] = [];
  readonly cycles: Cycle[] = [];
  readonly parents: Int32Array;
  readonly detached: Set<number>;
  private readonly others = new Set<string>();
  private readonly peers = new Map<string, Set<string>>();
  private readonly arcs: number[][];

  constructor(records: readonly GraphTask[]) {
    const formal: GraphTask[] = [];
    for (const task of records) {
      if (task.kind === "other") this.others.add(task.id);
      else formal.push(task);
    }
    const { tasks, index, parents, duplicates, missing, detached } = indexTasks<GraphTask>(
      formal, id => ({ id, state: "open", conflicted: true }), compareRank,
    );
    this.tasks = tasks.map(task => ({
      ...task, prerequisites: unique(task.prerequisites), related: unique(task.related), assignees: task.assignees?.slice() ?? empty,
    }));
    const n = tasks.length;
    this.index = index;
    this.duplicates = duplicates;
    this.missingParents = missing;
    this.parents = parents;
    this.detached = detached;

    // A part inherits the frame's entry; the frame's exit covers its parts. Neither is a task step.
    this.arcs = Array.from({ length: n * 2 }, (_, i) => i < n ? [] : [i - n]);
    this.tasks.forEach(({ id, parent, prerequisites, related }, i) => {
      const p = parent && this.index.get(parent);
      if (typeof p === "number") {
        at(this.arcs, i).push(p);
        at(this.arcs, n + p).push(n + i);
        this.edges.push({ kind: "parent", from: parent!, to: id, cycle: false });
      }
      for (const from of prerequisites) {
        const j = this.index.get(from);
        if (j === undefined) continue;
        at(this.arcs, i).push(n + j);
        this.edges.push({ kind: "blocks", from, to: id, cycle: false });
      }
      for (const other of related) {
        if (other === id || !this.index.has(other) || this.peers.get(id)?.has(other)) continue;
        this.connect(id, other);
        this.connect(other, id);
        const [from, to] = id < other ? [id, other] : [other, id];
        this.edges.push({ kind: "related", from, to, cycle: false });
      }
    });
    const { group, circles } = components(this.arcs);
    if (!circles.length) return;
    for (const edge of this.edges) {
      if (edge.kind === "related") continue;
      const i = this.index.get(edge.to)!, j = this.index.get(edge.from)!;
      edge.cycle = edge.kind === "blocks" ? group[i] === group[n + j]
        : group[i] === group[j] || group[n + i] === group[n + j];
    }
    const seen = new Set<string>();
    for (const nodes of circles) {
      const members = [...new Set(nodes.map(i => at(this.tasks, i % n).id))].sort();
      const key = JSON.stringify(members);
      if (seen.has(key)) continue;
      seen.add(key);
      const first = nodes[0]!, next = at(this.arcs, first).find(j => group[first] === group[j])!;
      const back = pathTo(this.arcs, next, first, (_, j) => group[j] === group[first])!;
      this.cycles.push({ members, ...this.explain([first, ...back]) });
    }
  }

  private connect(id: string, other: string) {
    let peers = this.peers.get(id);
    if (!peers) this.peers.set(id, peers = new Set());
    peers.add(other);
  }

  related(id: string) {
    return [...this.peers.get(id) ?? []].sort();
  }

  private explain(nodes: number[]): Path {
    const n = this.tasks.length;
    const path = [at(this.tasks, nodes[0]! % n).id], via: Step[] = [];
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1]!, b = nodes[i]!;
      if (a >= n && b === a - n) continue;
      via.push(a >= n ? "contains" : b >= n ? "waitsFor" : "partOf");
      path.push(at(this.tasks, b % n).id);
    }
    return { path, via };
  }

  private lineage(at: number) {
    const line: number[] = [];
    for (; at >= 0; at = this.parents[at]!) line.push(at);
    return line;
  }

  refusal(kind: Kind, from: string, to: string): Refusal | undefined {
    const refuse = (code: Refusal["code"]): Refusal => ({
      code, path: [to, from], via: [kind === "blocks" ? "waitsFor" : kind === "parent" ? "partOf" : "related"],
    });
    if (from === to) return refuse("self");
    const i = this.index.get(to), j = this.index.get(from), n = this.tasks.length;
    if (i === undefined || j === undefined) return refuse(this.others.has(from) || this.others.has(to) ? "notTask" : "missing");
    const target = at(this.tasks, i);
    if (target.conflicted || at(this.tasks, j).conflicted) return refuse("conflicted");
    if (kind === "related") return;
    if (kind !== "parent" && kind !== "blocks") return refuse("missing");
    if (kind === "parent" ? target.parent === from : target.prerequisites.includes(from)) return;
    if (target.inline) return refuse("inline");
    if (kind === "blocks") {
      const up = this.lineage(j), down = this.lineage(i);
      if (up.includes(i)) return { code: "family", ...this.explain([i, n + j, ...up.slice(0, up.indexOf(i) + 1)]) };
      if (down.includes(j)) return { code: "family", ...this.explain([i, ...down.slice(0, down.indexOf(j) + 1).reverse().map(k => n + k)]) };
      const back = pathTo(this.arcs, n + j, i);
      return back ? { code: "cycle", ...this.explain([i, ...back]) } : undefined;
    }
    const old = target.parent ? this.index.get(target.parent) : undefined;
    const keep = old === undefined ? undefined : (a: number, b: number) =>
      !(a === i && b === old || a === n + old && b === n + i);
    const back = pathTo(this.arcs, j, i, keep);
    if (back) return { code: "cycle", ...this.explain([i, ...back]) };
    const above = new Set(this.lineage(j));
    const subtree = [i];
    for (const part of subtree) {
      for (const dep of at(this.arcs, part)) {
        if (dep < n || !above.has(dep - n)) continue;
        const ancestors = this.lineage(j), below = this.lineage(part);
        const down = [...ancestors.slice(0, ancestors.indexOf(dep - n) + 1).reverse(), ...below.slice(0, below.indexOf(i) + 1).reverse()];
        return { code: "family", ...this.explain([part, ...down.map(k => n + k)]) };
      }
      for (const child of at(this.arcs, n + part)) if (child >= n && this.parents[child - n] === part) subtree.push(child - n);
    }
    const forward = pathTo(this.arcs, n + i, n + j, keep);
    if (forward) return { code: "cycle", ...this.explain([n + j, ...forward]) };
  }
}
