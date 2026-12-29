import { indexTasks } from "../../../shared/graph/input.ts";

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Rect = Point & Size;
export type Anchor = Point & { id: string; direction?: "right" | "down" };
export type Space = Size & { direction: "right" | "down"; anchors?: readonly Anchor[] };
export type LayoutTask = Size & {
  id: string;
  parent?: string;
  prerequisites?: readonly string[];
  collapsed?: boolean;
  folded?: boolean;
  titleHeight?: number;
};

type Issue = { id: string } & (
  | { kind: "duplicate" | "parent-circle" }
  | { kind: "missing-parent" | "missing-prerequisite"; missing: string }
);

export type Wire = { a: Item; b: Item; from: string; to: string; back: boolean };

class Gate {
  inputs: { before: Gate; wire?: Wire }[] = [];
  step = 0;
  cursor = 0;
  active = false;
}

const finiteNonNeg = (n: number | undefined, fallback = 0): number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : fallback;

export const isCollapsed = (task: LayoutTask): boolean => Boolean(task.collapsed ?? task.folded);

export class Item {
  task: LayoutTask;
  parent?: Item;
  children: Item[] = [];
  level = 0;
  count = 1;
  start = new Gate();
  finish = this.start;
  previous: Item[] = [];
  next: Item[] = [];
  wires: Wire[] = [];
  external = false;
  open: Item[] = [];
  first = 0;
  last = 0;
  u = 0;
  v = 0;
  length = 0;
  breadth = 0;
  lead = 0;
  trail = 0;

  constructor(task: LayoutTask) {
    this.task = {
      ...task,
      width: finiteNonNeg(task.width),
      height: finiteNonNeg(task.height),
      ...(task.titleHeight !== undefined ? { titleHeight: finiteNonNeg(task.titleHeight, 32) } : {}),
    };
  }

  get titleHeight() {
    return this.children.length ? this.task.titleHeight ?? 32 : 0;
  }
}

function rank(gate: Gate) {
  const stack = [gate];
  gate.active = true;
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    const edge = top.inputs[top.cursor];
    if (!edge) {
      top.active = false;
      stack.pop();
    } else if (edge.wire?.back) {
      top.cursor++;
    } else if (edge.before.active) {
      let wire = edge.wire;
      while (!wire) {
        stack.pop()!.active = false;
        const gate = stack[stack.length - 1]!;
        wire = gate.inputs[gate.cursor]!.wire;
      }
      wire.back = true;
    } else if (edge.before.cursor < edge.before.inputs.length) {
      edge.before.active = true;
      stack.push(edge.before);
    } else {
      top.step = Math.max(top.step, edge.before.step + (edge.wire ? 1 : 0));
      top.cursor++;
    }
  }
}

function connect(wire: Wire) {
  let { a, b } = wire;
  b.start.inputs.push({ before: a.finish, wire });
  while (a.parent !== b.parent) {
    if (a.level >= b.level) {
      a.external = true;
      a = a.parent!;
    } else {
      b.external = true;
      b = b.parent!;
    }
  }
  a.next.push(b);
  b.previous.push(a);
  a.wires.push(wire);
}

export function prepare(records: readonly LayoutTask[]) {
  const { tasks, index, parents, missing, detached, duplicates } = indexTasks<LayoutTask>(
    records, id => ({ id, width: 0, height: 0 }),
  );
  const issues: Issue[] = [];
  for (const id of duplicates) issues.push({ kind: "duplicate", id });
  if (duplicates.size) for (const t of records) {
    if (!duplicates.has(t.id)) continue;
    const copy = tasks[index.get(t.id)!]!;
    copy.width = Math.max(finiteNonNeg(copy.width), finiteNonNeg(t.width));
    copy.height = Math.max(finiteNonNeg(copy.height), finiteNonNeg(t.height));
  }
  for (const [i, id] of missing) issues.push({ kind: "missing-parent", id: tasks[i]!.id, missing: id });
  for (const i of detached) issues.push({ kind: "parent-circle", id: tasks[i]!.id });

  const children = tasks.map(() => [] as number[]), order: number[] = [];
  parents.forEach((p, i) => (p < 0 ? order : children[p]!).push(i));
  const visible: Item[] = [], roots: Item[] = [], projection: Item[] = [];
  for (const i of order) {
    const parent = projection[parents[i]!];
    const parts = children[i]!;
    for (const child of parts) order.push(child);
    if (parent && isCollapsed(parent.task)) {
      projection[i] = parent;
      parent.count++;
      continue;
    }
    const item = new Item(tasks[i]!);
    projection[i] = item;
    visible.push(item);
    if (parts.length && !isCollapsed(item.task)) item.finish = new Gate();
    if (parent) {
      item.parent = parent;
      item.level = parent.level + 1;
      parent.children.push(item);
      item.start.inputs.push({ before: parent.start });
      parent.finish.inputs.push({ before: item.finish });
    } else roots.push(item);
  }
  tasks.forEach(({ id, prerequisites }, i) => {
    if (!prerequisites?.length) return;
    for (const from of [...new Set(prerequisites)].sort()) {
      const j = index.get(from);
      if (j === undefined) {
        issues.push({ kind: "missing-prerequisite", id, missing: from });
        continue;
      }
      const a = projection[j]!, b = projection[i]!;
      if (a === b && (id !== from || id !== a.task.id)) continue;
      connect({ a, b, from, to: id, back: false });
    }
  });
  for (const item of visible) rank(item.finish);
  return { visible, roots, issues };
}
