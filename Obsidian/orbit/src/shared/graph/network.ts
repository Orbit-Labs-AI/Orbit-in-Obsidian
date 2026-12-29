import { at, components, isDropped, isKnownState, isOpen, type Cycle, type GraphTask, type Relations } from "./relations.ts";

type Defect = "conflicted" | "unknownState" | "missing";
export type Issue = { readonly id: string; readonly other?: string; readonly inheritedFrom?: string } & (
  | {
    readonly code: Defect | "deleted" | "missingParent" | "dropped" | "duplicate"
      | "doneWithOpenParts" | "droppedWithOpenParts" | "dueBeforePrerequisite" | "parentDueBeforePart";
  }
  | ({ readonly code: "cycle" } & Cycle)
);
type Gap = { readonly id: string; readonly reason: "cycle" | Defect };
export type Wait = { readonly id: string; readonly reason: "open" | "running" | "parts" | Gap["reason"]; readonly inheritedFrom?: string };
export type WaitingUntil = { readonly day: string; readonly inheritedFrom?: string };
export type TaskRead = {
  readonly id: string;
  readonly frame: boolean;
  readonly start: string | undefined;
  readonly beginning: boolean;
  readonly end: boolean;
  readonly ready: boolean;
  readonly waitingFor: readonly Wait[];
  readonly waitingUntil: WaitingUntil | undefined;
  readonly roots: readonly string[];
  readonly followers: readonly string[];
  readonly unlocks: readonly string[];
  readonly downstream: readonly string[];
  readonly goals: readonly string[];
  readonly issues: readonly Issue[];
};

/** Step 1 can be done now. A parent begins with its first open part and ends with its last. */
export type Steps = { readonly from: number; readonly to: number };

const none = -1, several = -2;

function ignoresStart(task: GraphTask) {
  return !task.conflicted && (task.state === "dropped" || task.state === "running");
}
const emptyIssues: readonly Issue[] = Object.freeze([]);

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
  readonly issues: readonly Issue[];
  readonly starts: (string | undefined)[] = [];
  readonly before: number[][];
  readonly after: number[][];
  readonly action: Uint8Array;
  readonly frames: Uint8Array;
  readonly live: Uint8Array;
  readonly gaps = new Map<number, Gap[]>();
  readonly order: number[] = [];
  readonly unlocks: number[][];
  readonly beginnings: readonly string[];
  readonly ends: readonly string[];
  readonly ready: readonly string[];
  readonly waiting: readonly string[];
  private readonly sole: Int32Array;
  private readonly looped = new Set<number>();
  private spans?: { readonly from: Int32Array; readonly to: Int32Array };
  private readonly hasFollower: Uint8Array;
  readonly cyclic = new Set<number>();
  private readonly today: string;
  private readonly issueList: Issue[] = [];
  private issuesById?: Map<string, readonly Issue[]>;

  constructor(relations: Relations, today: string, deleted?: ReadonlySet<string>) {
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
      if (!this.live[i] && isOpen(task)) {
        this.live[i] = this.action[i] = 1;
      }
      const p = at(parents, i);
      if (p >= 0 && this.live[i]) this.live[p] = 1;
    }
    for (let k = tree.length - 1; k >= 0; k--) {
      const i = tree[k]!, task = at(tasks, i);
      const inherited = this.starts[at(parents, i)];
      const own = ignoresStart(task) ? undefined : task.start;
      this.starts[i] = inherited && (!own || inherited > own) ? inherited : own;
    }
    const size = this.frames.includes(1) ? 2 * n : n;
    this.before = Array.from({ length: size }, () => []);
    this.after = Array.from({ length: size }, () => []);
    this.unlocks = new Array(n);
    this.sole = new Int32Array(n).fill(none);
    this.hasFollower = new Uint8Array(size);
    for (const cycle of cycles) this.issueList.push({ code: "cycle", id: cycle.path[0]!, ...cycle });
    this.linkTasks(tree, deleted);
    const { beginnings, ends, ready, waiting } = this.sort(tree);
    this.issues = Object.freeze(this.issueList);
    this.beginnings = Object.freeze(beginnings);
    this.ends = Object.freeze(ends);
    this.ready = Object.freeze(ready);
    this.waiting = Object.freeze(waiting);
  }

  exit(i: number) {
    return this.frames[i] && !this.action[i] ? i + this.frames.length : i;
  }

  private link(i: number, j: number) {
    at(this.before, i).push(j);
    at(this.after, j).push(i);
  }

  private wait(i: number, id: string, reason: Gap["reason"]) {
    if (!this.live[i] || isDropped(at(this.relations.tasks, i))) return;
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
      deadline[i] = isOpen(task) && task.due && (above < 0 || task.due <= at(tasks, above).due!) ? i : above;
      let last = latest[p] ?? "";
      if (!isDropped(task)) {
        for (const id of task.prerequisites) {
          const j = index.get(id);
          if (j === undefined) continue;
          const dep = at(tasks, j);
          if (isOpen(dep) && dep.due && dep.due > last) last = dep.due;
        }
      }
      latest[i] = last;
    }
    tasks.forEach((task, i) => {
      const { id, state, conflicted, prerequisites, due } = task;
      const open = isOpen(task), dropped = isDropped(task);
      const p = at(parents, i), missing = missingParents.get(i);
      if (p >= 0) {
        if (this.live[i]) {
          this.link(i, p);
          this.link(this.exit(p), this.exit(i));
        }
        const limit = at(deadline, p);
        if (open && due && limit >= 0 && at(tasks, limit).due! < due) {
          const parent = at(tasks, p);
          const early = isOpen(parent) && parent.due && parent.due < due ? parent : at(tasks, limit);
          this.issueList.push({ code: "parentDueBeforePart", id: early.id, other: id });
        }
        if (open && due && due < at(latest, p)) {
          const seen = new Set(prerequisites);
          for (let j = p; j >= 0 && due < at(latest, j); j = at(parents, j)) {
            if (isDropped(at(tasks, j))) continue;
            for (const other of at(tasks, j).prerequisites) {
              if (seen.has(other)) continue;
              seen.add(other);
              const pos = index.get(other);
              if (pos === undefined) continue;
              const dep = at(tasks, pos);
              if (isOpen(dep) && dep.due && due < dep.due) {
                this.issueList.push({ code: "dueBeforePrerequisite", id, other, inheritedFrom: at(tasks, j).id });
              }
            }
          }
        }
      }
      if (missing) {
        this.issueList.push({ code: "missingParent", id, other: missing });
        if (!deleted?.has(missing)) this.wait(i, missing, "missing");
      }
      if (conflicted) {
        this.issueList.push({ code: duplicates.has(id) ? "duplicate" : "conflicted", id });
        this.wait(i, id, "conflicted");
      } else if (!isKnownState(state)) {
        this.issueList.push({ code: "unknownState", id });
        this.wait(i, id, "unknownState");
      }
      if (detached.has(i)) this.wait(i, id, "cycle");
      if (!conflicted && this.live[i] && this.frames[i]) {
        if (state === "done") this.issueList.push({ code: "doneWithOpenParts", id });
        else if (state === "dropped") this.issueList.push({ code: "droppedWithOpenParts", id });
      }
      for (const other of prerequisites) {
        const j = index.get(other);
        if (j === undefined || isDropped(at(tasks, j))) {
          const code = j !== undefined ? "dropped" : deleted?.has(other) ? "deleted" : "missing";
          this.issueList.push({ code, id, other });
          if (code === "missing") this.wait(i, other, code);
          continue;
        }
        const dep = at(tasks, j), depOpen = isOpen(dep);
        if (open && depOpen && due && dep.due && due < dep.due) {
          this.issueList.push({ code: "dueBeforePrerequisite", id, other });
        }
        if (this.live[i] && !dropped && depOpen) {
          this.sole[i] = combine(at(this.sole, i), j);
          this.link(i, this.exit(j));
        }
      }
    });
  }

  private available(i: number) {
    const task = at(this.relations.tasks, i);
    if (!task.conflicted && task.state === "running") return true;
    const start = this.starts[i];
    return !start || start <= this.today;
  }

  private readyCandidate(i: number) {
    const task = at(this.relations.tasks, i);
    return !task.conflicted && task.state === "open" && task.planned !== false && this.available(i);
  }

  private sort(tree: number[]) {
    const { tasks, parents } = this.relations;
    const beginnings: string[] = [], ends: string[] = [], ready: string[] = [], waiting: string[] = [];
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
      for (const i of circle) {
        this.looped.add(i);
        if (this.action[i]) this.cyclic.add(i);
      }
    }
    const followers: number[] = [];
    for (let i = 0; i < tasks.length; i++) {
      const task = at(tasks, i);
      if (!isOpen(task)) continue;
      const { id } = task;
      if (this.action[i]) {
        followers.push(i);
        if (this.sole[i] === none) beginnings.push(id);
      }
      if (this.sole[i] === none && this.available(i)) {
        if (this.readyCandidate(i)) ready.push(id);
      } else {
        waiting.push(id);
        if (this.action[i]) {
          const source = at(this.sole, i);
          if (source >= 0 && source !== i && this.readyCandidate(i)) {
            (this.unlocks[source] ??= []).push(i);
          }
        }
      }
    }
    for (const i of followers) for (const j of at(this.before, i)) {
      if (this.hasFollower[j]) continue;
      this.hasFollower[j] = 1;
      if (!this.action[j]) followers.push(j);
    }
    tasks.forEach(({ id }, i) => { if (this.action[i] && !this.hasFollower[i]) ends.push(id); });
    return { beginnings, ends, ready, waiting };
  }

  private waits(i: number): Wait[] {
    const { tasks, parents } = this.relations, waits = new Map<string, Wait>();
    for (let j = i; j >= 0; j = at(parents, j)) {
      const add = (wait: Wait) => {
        if (!waits.has(wait.id)) waits.set(wait.id, j === i ? wait : { ...wait, inheritedFrom: at(tasks, j).id });
      };
      for (const gap of this.gaps.get(j) ?? []) add(gap);
      for (const gate of at(this.before, j)) {
        if (gate === at(parents, j)) continue;
        const dep = at(tasks, gate % tasks.length);
        const reason: Wait["reason"] = dep.conflicted
          ? "conflicted"
          : !isKnownState(dep.state)
            ? "unknownState"
            : gate >= tasks.length
              ? "parts"
              : dep.state === "running"
                ? "running"
                : "open";
        add({ id: dep.id, reason });
      }
    }
    return [...waits.values()];
  }

  private waitingUntil(i: number): WaitingUntil | undefined {
    const { tasks, parents } = this.relations, day = this.starts[i];
    if (!day || this.available(i)) return;
    let origin = i;
    while (origin >= 0 && ((origin !== i && ignoresStart(at(tasks, origin))) || at(tasks, origin).start !== day)) {
      origin = at(parents, origin);
    }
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

  /** A step is one more than the longest open way before it. What waits for a loop is counted as if the loop weren't there. */
  private measure() {
    const n = this.relations.tasks.length, reached = new Int32Array(this.before.length);
    const from = new Int32Array(n), to = new Int32Array(n), free = (i: number) => !this.looped.has(i);
    let order: readonly number[] = this.order;
    if (this.looped.size) {
      const left = Int32Array.from(this.before, before => before.filter(free).length), again: number[] = [];
      for (let i = 0; i < left.length; i++) if (!left[i] && free(i)) again.push(i);
      for (const i of again) for (const j of at(this.after, i)) {
        if (!free(j)) continue;
        left[j] = at(left, j) - 1;
        if (left[j] === 0) again.push(j);
      }
      order = again;
    }
    for (const i of order) {
      let last = 0;
      for (const j of at(this.before, i)) last = Math.max(last, at(reached, j));
      if (!this.action[i]) { reached[i] = last; continue; }
      const step = reached[i] = last + 1;
      for (let up = i; up >= 0; up = at(this.relations.parents, up)) {
        from[up] = from[up] ? Math.min(at(from, up), step) : step;
        to[up] = Math.max(at(to, up), step);
      }
    }
    return { from, to };
  }

  steps(id: string): Steps | undefined {
    const i = this.relations.index.get(id);
    if (i === undefined) return;
    const { from, to } = this.spans ??= this.measure();
    return from[i] ? { from: from[i], to: at(to, i) } : undefined;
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

  private issuesFor(id: string): readonly Issue[] {
    if (!this.issuesById) {
      const map = new Map<string, Issue[]>();
      const add = (key: string, issue: Issue) => {
        let list = map.get(key);
        if (!list) map.set(key, list = []);
        list.push(issue);
      };
      for (const issue of this.issueList) {
        const seen = new Set<string>([issue.id]);
        add(issue.id, issue);
        if (issue.other !== undefined && !seen.has(issue.other)) {
          seen.add(issue.other);
          add(issue.other, issue);
        }
        if (issue.code === "cycle") {
          for (const member of issue.members) {
            if (!seen.has(member)) {
              seen.add(member);
              add(member, issue);
            }
          }
        }
      }
      for (const list of map.values()) Object.freeze(list);
      this.issuesById = map;
    }
    return this.issuesById.get(id) ?? emptyIssues;
  }

  /** Only what a task waits for: nothing is walked for it, unlike for all that `task` tells. */
  waitsOf(id: string): Pick<TaskRead, "waitingFor" | "waitingUntil"> | undefined {
    const { tasks, index } = this.relations, i = index.get(id);
    if (i === undefined) return;
    const active = isOpen(at(tasks, i));
    return { waitingFor: active ? this.waits(i) : [], waitingUntil: active ? this.waitingUntil(i) : undefined };
  }

  task(id: string): TaskRead | undefined {
    const { tasks, index } = this.relations, i = index.get(id);
    if (i === undefined) return;
    const actions = (visited: Set<number>) => [...visited].filter(j => j !== i && this.action[j]).sort((a, b) => a - b);
    const name = (j: number) => at(tasks, j).id;
    const task = at(tasks, i);
    const active = isOpen(task);
    const followers = active ? actions(this.walk(this.exit(i), this.after, true)) : [];
    const downstream = active ? actions(this.walk(this.exit(i), this.after)) : [];
    const beginning = !!this.action[i] && this.sole[i] === none;
    const end = !!this.action[i] && !this.hasFollower[i];
    return {
      id,
      frame: !!this.frames[i],
      start: this.starts[i],
      beginning,
      end,
      ready: active && this.sole[i] === none && this.readyCandidate(i),
      ...this.waitsOf(id)!,
      roots: active ? this.roots(i) : [],
      followers: followers.map(name),
      unlocks: (this.unlocks[i] ?? []).map(name),
      downstream: downstream.map(name),
      goals: end ? [id] : downstream.filter(j => !this.hasFollower[j]).map(name),
      issues: this.issuesFor(id),
    };
  }
}
