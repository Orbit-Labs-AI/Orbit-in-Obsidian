import { at, components, type Cycle, type Relations } from "./relations.ts";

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
  for (const p of parents) if (p >= 0) children[p] = at(children, p) + 1;
  for (let i = 0; i < parents.length; i++) {
    if (children[i]) frames[i] = 1;
    else order.push(i);
  }
  for (const i of order) {
    const p = at(parents, i);
    if (p < 0) continue;
    children[p] = at(children, p) - 1;
    if (children[p] === 0) order.push(p);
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
  private readonly today: string | undefined;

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
      const task = at(tasks, i);
      if (!this.live[i] && (task.conflicted || (task.state !== "done" && task.state !== "dropped"))) {
        this.live[i] = this.action[i] = 1;
      }
      const p = at(parents, i);
      if (p >= 0 && this.live[i]) this.live[p] = 1;
    }
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k]!, inherited = this.starts[at(parents, i)], own = at(tasks, i).start;
      this.starts[i] = inherited && (!own || inherited > own) ? inherited : own;
    }
    const size = this.frames.includes(1) ? 2 * n : n;
    this.before = Array.from({ length: size }, () => []);
    this.after = Array.from({ length: size }, () => []);
    this.unlocks = new Array(n);
    this.sole = new Int32Array(n).fill(none);
    this.hasFollower = new Uint8Array(size);
    for (const cycle of cycles) this.issues.push({ code: "cycle", id: cycle.path[0]!, ...cycle });
    this.linkTasks(tree, deleted);
    this.sort(tree);
  }

  exit(i: number) {
    return this.frames[i] && !this.action[i] ? i + this.frames.length : i;
  }

  private link(i: number, j: number) {
    at(this.before, i).push(j);
    at(this.after, j).push(i);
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
    const latest: string[] = [], deadline = new Int32Array(tasks.length).fill(-1);
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k]!, task = at(tasks, i), p = at(parents, i);
      if (!this.frames[i]) continue;
      const above = p < 0 ? -1 : at(deadline, p);
      deadline[i] = task.due && (above < 0 || task.due <= at(tasks, above).due!) ? i : above;
      let last = latest[p] ?? "";
      for (const id of task.prerequisites) {
        const j = index.get(id);
        if (j === undefined) continue;
        const dep = at(tasks, j);
        if (dep.state !== "dropped" && dep.due && dep.due > last) last = dep.due;
      }
      latest[i] = last;
    }
    tasks.forEach(({ id, state, conflicted, prerequisites, due }, i) => {
      const p = at(parents, i), missing = missingParents.get(i);
      if (p >= 0) {
        if (this.live[i]) {
          this.link(i, p);
          this.link(this.exit(p), this.exit(i));
        }
        const limit = at(deadline, p);
        if (due && limit >= 0 && at(tasks, limit).due! < due) {
          const parent = at(tasks, p);
          const early = parent.due && parent.due < due ? parent : at(tasks, limit);
          this.issues.push({ code: "parentDueBeforePart", id: early.id, other: id });
        }
        if (due && due < at(latest, p)) {
          const seen = new Set(prerequisites);
          for (let j = p; j >= 0 && due < at(latest, j); j = at(parents, j)) {
            for (const other of at(tasks, j).prerequisites) {
              if (seen.has(other)) continue;
              seen.add(other);
              const pos = index.get(other);
              if (pos === undefined) continue;
              const dep = at(tasks, pos);
              if (dep.state !== "dropped" && dep.due && due < dep.due) {
                this.issues.push({ code: "dueBeforePrerequisite", id, other, inheritedFrom: at(tasks, j).id });
              }
            }
          }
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
        if (j === undefined || at(tasks, j).state === "dropped") {
          const code = j !== undefined ? "dropped" : deleted?.has(other) ? "deleted" : "missing";
          this.issues.push({ code, id, other });
          if (code === "missing") this.wait(i, other, code);
          continue;
        }
        const dep = at(tasks, j);
        if (due && dep.due && due < dep.due) this.issues.push({ code: "dueBeforePrerequisite", id, other });
        if (this.live[i] && (dep.state !== "done" || dep.conflicted)) {
          this.sole[i] = combine(at(this.sole, i), j);
          this.link(i, this.exit(j));
        }
      }
    });
  }

  private available(i: number) {
    const start = this.starts[i];
    return !start || !!this.today && start <= this.today;
  }

  private candidate(i: number) {
    const task = at(this.relations.tasks, i);
    return !!this.action[i] && task.state === "open" && task.planned !== false && this.available(i);
  }

  private sort(tree: number[]) {
    const { tasks, parents } = this.relations;
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k]!, p = at(parents, i);
      if (p >= 0) this.sole[i] = combine(at(this.sole, i), at(this.sole, p));
    }
    const left = Int32Array.from(this.before, deps => deps.length);
    for (let i = 0; i < left.length; i++) if (!left[i]) this.order.push(i);
    for (const i of this.order) for (const j of at(this.after, i)) {
      left[j] = at(left, j) - 1;
      if (left[j] === 0) this.order.push(j);
    }
    if (this.order.length !== left.length) for (const circle of components(this.before).circles) {
      for (const i of circle) if (this.action[i]) this.cyclic.add(i);
    }
    const followers: number[] = [];
    for (let i = 0; i < tasks.length; i++) {
      if (!this.action[i]) continue;
      followers.push(i);
      const { id } = at(tasks, i);
      if (this.sole[i] === none) this.beginnings.push(id);
      if (this.sole[i] === none && this.available(i)) {
        if (this.candidate(i)) this.ready.push(id);
      } else {
        this.waiting.push(id);
        const source = at(this.sole, i);
        if (source >= 0 && source !== i && this.candidate(i)) {
          (this.unlocks[source] ??= []).push(i);
        }
      }
    }
    for (const i of followers) for (const j of at(this.before, i)) {
      if (this.hasFollower[j]) continue;
      this.hasFollower[j] = 1;
      if (!this.action[j]) followers.push(j);
    }
    tasks.forEach(({ id }, i) => { if (this.action[i] && !this.hasFollower[i]) this.ends.push(id); });
  }

  private waits(i: number) {
    const { tasks, parents } = this.relations, waits = new Map<string, Wait>();
    for (let j = i; j >= 0; j = at(parents, j)) {
      const add = (wait: Wait) => {
        if (!waits.has(wait.id)) waits.set(wait.id, j === i ? wait : { ...wait, inheritedFrom: at(tasks, j).id });
      };
      for (const gap of this.gaps.get(j) ?? []) add(gap);
      for (const gate of at(this.before, j)) {
        if (gate === at(parents, j)) continue;
        const dep = at(tasks, gate % tasks.length);
        add({ id: dep.id, reason: gate >= tasks.length ? "parts" : dep.state === "running" ? "running" : "open" });
      }
    }
    return [...waits.values()];
  }

  private waitingUntil(i: number) {
    const { tasks, parents } = this.relations, day = this.starts[i];
    if (!day || this.available(i)) return;
    let origin = i;
    while (origin >= 0 && at(tasks, origin).start !== day) origin = at(parents, origin);
    return origin === i ? { day } : { day, inheritedFrom: at(tasks, origin).id };
  }

  walk(start: number, arcs: number[][], oneStep = false) {
    const visited = new Set([start]);
    for (const i of visited) {
      if (oneStep && i !== start && this.action[i]) continue;
      for (const other of at(arcs, i)) visited.add(other);
    }
    return visited;
  }

  private roots(i: number) {
    const roots = new Set<string>(), { tasks } = this.relations;
    for (const j of this.walk(i, this.before)) {
      if (j >= tasks.length) continue;
      if (this.cyclic.has(j) || j !== i && this.action[j] && this.sole[j] === none) roots.add(at(tasks, j).id);
      for (const gap of this.gaps.get(j) ?? []) roots.add(gap.id);
    }
    return [...roots].sort();
  }

  task(id: string) {
    const { tasks, index } = this.relations, i = index.get(id);
    if (i === undefined) return;
    const actions = (visited: Set<number>) => [...visited].filter(j => j !== i && this.action[j]).sort((a, b) => a - b);
    const name = (j: number) => at(tasks, j).id;
    const { state } = at(tasks, i);
    const active = state !== "done" && state !== "dropped";
    const followers = active ? actions(this.walk(this.exit(i), this.after, true)) : [];
    const downstream = active ? actions(this.walk(this.exit(i), this.after)) : [];
    const beginning = !!this.action[i] && this.sole[i] === none;
    const end = !!this.action[i] && !this.hasFollower[i];
    return {
      id, frame: !!this.frames[i], start: this.starts[i], beginning, end,
      ready: beginning && this.candidate(i),
      waitingFor: active ? this.waits(i) : [], waitingUntil: active ? this.waitingUntil(i) : undefined,
      roots: active ? this.roots(i) : [], followers: followers.map(name),
      unlocks: (this.unlocks[i] ?? []).map(name), downstream: downstream.map(name),
      goals: end ? [id] : downstream.filter(j => !this.hasFollower[j]).map(name),
      issues: this.issues.filter(x => x.id === id || x.other === id || x.code === "cycle" && x.members.includes(id)),
    };
  }
}
