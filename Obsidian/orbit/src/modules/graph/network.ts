import { components, type Cycle, type Relations } from "./relations.ts";

type Defect = "conflicted" | "unknownState" | "missing";
type Issue = { id: string; other?: string; inheritedFrom?: string } & (
  | { code: Defect | "deleted" | "missingParent" | "dropped" | "duplicate"
    | "doneWithOpenParts" | "dueBeforePrerequisite" | "parentDueBeforePart" }
  | ({ code: "cycle" } & Cycle)
);
type Gap = { id: string; reason: "cycle" | Defect };
type Wait = { id: string; reason: "open" | "running" | "parts" | Gap["reason"]; inheritedFrom?: string };

const none = -1, several = -2;

function combine(a: number, b: number) {
  if (a === none) return b;
  return b === none || a === b ? a : several;
}

function treeOrder(parents: Int32Array, frames: Uint8Array) {
  const children = new Int32Array(parents.length), order: number[] = [];
  for (const p of parents) if (p >= 0) children[p]++;
  for (let i = 0; i < parents.length; i++) {
    if (children[i]) frames[i] = 1;
    else order.push(i);
  }
  for (const i of order) {
    const p = parents[i];
    if (p >= 0 && --children[p] === 0) order.push(p);
  }
  return order;
}

export class Network {
  readonly relations: Relations;
  readonly issues: Issue[] = [];
  readonly starts: (string | undefined)[] = [];
  readonly before: number[][];
  readonly after: number[][];
  readonly action: Uint8Array;
  readonly frames: Uint8Array;
  readonly live: Uint8Array;
  readonly gaps = new Map<number, Gap[]>();
  readonly order: number[] = [];
  readonly unlocks: number[][];
  readonly beginnings: string[] = [];
  readonly ends: string[] = [];
  readonly ready: string[] = [];
  readonly waiting: string[] = [];
  private readonly sole: Int32Array;
  private readonly hasFollower: Uint8Array;
  readonly cyclic = new Set<number>();
  private readonly today?: string;

  constructor(relations: Relations, today?: string, deleted?: ReadonlySet<string>) {
    this.relations = relations;
    this.today = today;
    const { tasks, parents, cycles } = relations;
    const n = tasks.length;
    this.frames = new Uint8Array(n);
    this.live = new Uint8Array(n);
    this.action = new Uint8Array(n);
    const tree = treeOrder(parents, this.frames);
    for (const i of tree) {
      const task = tasks[i];
      if (!this.live[i] && (task.conflicted || (task.state !== "done" && task.state !== "dropped"))) {
        this.live[i] = this.action[i] = 1;
      }
      if (parents[i] >= 0 && this.live[i]) this.live[parents[i]] = 1;
    }
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k], inherited = this.starts[parents[i]], own = tasks[i].start;
      this.starts[i] = inherited && (!own || inherited > own) ? inherited : own;
    }
    const size = this.frames.includes(1) ? 2 * n : n;
    this.before = Array.from({ length: size }, () => []);
    this.after = Array.from({ length: size }, () => []);
    this.unlocks = new Array(n);
    this.sole = new Int32Array(n).fill(none);
    this.hasFollower = new Uint8Array(size);
    for (const cycle of cycles) this.issues.push({ code: "cycle", id: cycle.path[0], ...cycle });
    this.linkTasks(tree, deleted);
    this.sort(tree);
  }

  exit(i: number) {
    return this.frames[i] && !this.action[i] ? i + this.frames.length : i;
  }

  private link(i: number, j: number) {
    this.before[i].push(j);
    this.after[j].push(i);
  }

  private wait(i: number, id: string, reason: Gap["reason"]) {
    if (!this.live[i]) return;
    const gaps = this.gaps.get(i);
    if (gaps) gaps.push({ id, reason });
    else this.gaps.set(i, [{ id, reason }]);
    this.sole[i] = several;
  }

  private linkTasks(tree: number[], deleted?: ReadonlySet<string>) {
    const { tasks, parents, index, missingParents, detached, duplicates } = this.relations;
    const latest: { id: string; due: string; from: string }[] = [];
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k], task = tasks[i], p = parents[i];
      if (!this.frames[i]) continue;
      let last = latest[p];
      for (const id of task.prerequisites) {
        const j = index.get(id), due = j === undefined ? undefined : tasks[j].due;
        if (due && (!last || last.due < due)) last = { id, due, from: task.id };
      }
      latest[i] = last;
    }
    tasks.forEach(({ id, state, conflicted, prerequisites, due }, i) => {
      const p = parents[i], missing = missingParents.get(i);
      if (p >= 0) {
        if (this.live[i]) {
          this.link(i, p);
          this.link(this.exit(p), this.exit(i));
        }
        const parent = tasks[p];
        if (due && parent.due && parent.due < due) this.issues.push({ code: "parentDueBeforePart", id: parent.id, other: id });
        const inherited = latest[p];
        if (due && inherited && due < inherited.due && !prerequisites.includes(inherited.id)) {
          this.issues.push({ code: "dueBeforePrerequisite", id, other: inherited.id, inheritedFrom: inherited.from });
        }
      }
      if (missing) this.issues.push({ code: "missingParent", id, other: missing });
      if (detached.has(i)) this.wait(i, id, "cycle");
      if (conflicted) {
        this.issues.push({ code: duplicates.has(id) ? "duplicate" : "conflicted", id });
        this.wait(i, id, "conflicted");
      } else if (state !== "open" && state !== "running" && state !== "done" && state !== "dropped") {
        this.issues.push({ code: "unknownState", id });
        this.wait(i, id, "unknownState");
      }
      if (state === "done" && this.live[i] && this.frames[i]) this.issues.push({ code: "doneWithOpenParts", id });
      for (const other of prerequisites) {
        const j = index.get(other);
        if (j === undefined || tasks[j].state === "dropped") {
          const code = j !== undefined ? "dropped" : deleted?.has(other) ? "deleted" : "missing";
          this.issues.push({ code, id, other });
          if (code === "missing") this.wait(i, other, code);
          continue;
        }
        const dep = tasks[j];
        if (due && dep.due && due < dep.due) this.issues.push({ code: "dueBeforePrerequisite", id, other });
        if (this.live[i] && (dep.state !== "done" || dep.conflicted)) {
          this.sole[i] = combine(this.sole[i], j);
          this.link(i, this.exit(j));
        }
      }
    });
  }

  private available(i: number) {
    const start = this.starts[i];
    return !start || !!this.today && start <= this.today;
  }

  private sort(tree: number[]) {
    const { tasks, parents } = this.relations;
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k], p = parents[i];
      if (p >= 0) this.sole[i] = combine(this.sole[i], this.sole[p]);
    }
    const left = Int32Array.from(this.before, deps => deps.length);
    for (let i = 0; i < left.length; i++) if (!left[i]) this.order.push(i);
    for (const i of this.order) for (const j of this.after[i]) if (!--left[j]) this.order.push(j);
    if (this.order.length !== left.length) for (const circle of components(this.before).circles) {
      for (const i of circle) if (this.action[i]) this.cyclic.add(i);
    }
    const followers: number[] = [];
    for (let i = 0; i < tasks.length; i++) {
      if (!this.action[i]) continue;
      followers.push(i);
      const { id, state, planned } = tasks[i];
      if (this.sole[i] === none) this.beginnings.push(id);
      if (this.sole[i] === none && this.available(i)) {
        if (state === "open" && planned !== false) this.ready.push(id);
      } else {
        this.waiting.push(id);
        const source = this.sole[i];
        if (state === "open" && planned !== false && source >= 0 && source !== i && this.available(i)) {
          (this.unlocks[source] ??= []).push(i);
        }
      }
    }
    for (const i of followers) for (const j of this.before[i]) {
      if (this.hasFollower[j]) continue;
      this.hasFollower[j] = 1;
      if (!this.action[j]) followers.push(j);
    }
    tasks.forEach(({ id }, i) => { if (this.action[i] && !this.hasFollower[i]) this.ends.push(id); });
  }

  private waits(i: number) {
    const { tasks, parents } = this.relations, waits = new Map<string, Wait>();
    for (let j = i; j >= 0; j = parents[j]) {
      const add = (wait: Wait) => {
        if (!waits.has(wait.id)) waits.set(wait.id, j === i ? wait : { ...wait, inheritedFrom: tasks[j].id });
      };
      for (const gap of this.gaps.get(j) ?? []) add(gap);
      for (const gate of this.before[j]) {
        if (gate === parents[j]) continue;
        const dep = tasks[gate % tasks.length];
        add({ id: dep.id, reason: gate >= tasks.length ? "parts" : dep.state === "running" ? "running" : "open" });
      }
    }
    return [...waits.values()];
  }

  private waitingUntil(i: number) {
    const { tasks, parents } = this.relations, day = this.starts[i];
    if (!day || this.available(i)) return;
    let origin = i;
    while (origin >= 0 && tasks[origin].start !== day) origin = parents[origin];
    return origin === i ? { day } : { day, inheritedFrom: tasks[origin].id };
  }

  walk(start: number, arcs: number[][], oneStep = false) {
    const visited = new Set([start]);
    for (const i of visited) {
      if (oneStep && i !== start && this.action[i]) continue;
      for (const other of arcs[i]) visited.add(other);
    }
    return visited;
  }

  private roots(i: number) {
    const roots = new Set<string>(), { tasks } = this.relations;
    for (const j of this.walk(i, this.before)) {
      if (j >= tasks.length) continue;
      if (this.cyclic.has(j) || j !== i && this.action[j] && this.sole[j] === none) roots.add(tasks[j].id);
      for (const gap of this.gaps.get(j) ?? []) roots.add(gap.id);
    }
    return [...roots].sort();
  }

  task(id: string) {
    const { tasks, index } = this.relations, i = index.get(id);
    if (i === undefined) return;
    const actions = (visited: Set<number>) => [...visited].filter(j => j !== i && this.action[j]).sort((a, b) => a - b);
    const name = (j: number) => tasks[j].id;
    const followers = actions(this.walk(this.exit(i), this.after, true));
    const downstream = actions(this.walk(this.exit(i), this.after));
    const beginning = !!this.action[i] && this.sole[i] === none;
    const end = !!this.action[i] && !this.hasFollower[i];
    const active = tasks[i].state !== "done" && tasks[i].state !== "dropped";
    return {
      id, frame: !!this.frames[i], start: this.starts[i], beginning, end,
      ready: beginning && this.available(i) && tasks[i].state === "open" && tasks[i].planned !== false,
      waitingFor: active ? this.waits(i) : [], waitingUntil: active ? this.waitingUntil(i) : undefined,
      roots: active ? this.roots(i) : [], followers: followers.map(name),
      unlocks: (this.unlocks[i] ?? []).map(name), downstream: downstream.map(name),
      goals: end ? [id] : downstream.filter(j => !this.hasFollower[j]).map(name),
      issues: this.issues.filter(x => x.id === id || x.code === "cycle" && x.members.includes(id)),
    };
  }
}
