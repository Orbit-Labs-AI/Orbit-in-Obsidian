import type { MapGoal } from "../../../shared/graph/map.ts";
import type { GraphRead } from "../../../shared/graph/read.ts";
import { isOpen } from "../../../shared/graph/relations.ts";
import { closed } from "../../../shared/tasks.ts";
import type { Keep } from "../../../ui/index.ts";
import type { Read } from "../seat.ts";

export interface KeptMap {
  readonly goal: string | null;
  readonly trail: readonly string[];
  readonly chosen: string | null;
}

export interface OpenMap {
  readonly goal: string | null;
  readonly trail: readonly string[];
}

const EMPTY: KeptMap = { goal: null, trail: [], chosen: null };

export const keepKey = (place: string) => `${place}/graph`;

export function readKept(keep: Keep, place: string): KeptMap {
  const raw = keep.read(keepKey(place));
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY;
  const obj = raw as Record<string, unknown>;
  const goal = typeof obj.goal === "string" && obj.goal.length > 0 ? obj.goal : null;
  const trail = Array.isArray(obj.trail) ? obj.trail.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
  const chosen = typeof obj.chosen === "string" && obj.chosen.length > 0 ? obj.chosen : null;
  return { goal, trail, chosen };
}

export function writeKept(keep: Keep, place: string, next: KeptMap): void {
  keep.write(keepKey(place), { goal: next.goal, trail: [...next.trail], chosen: next.chosen });
}

export function resolveOpen(current: OpenMap, goals: readonly MapGoal[], read: GraphRead): OpenMap {
  if (!goals.length) return { goal: null, trail: [] };
  const goalIds = new Set(goals.map(one => one.task));
  const validInGraph = (id: string) => read.steps(id) !== undefined;

  if (current.goal !== null) {
    if (goalIds.has(current.goal)) return { goal: current.goal, trail: [] };
    if (current.trail.length > 0 && validInGraph(current.goal)) {
      const root = current.trail[0]!;
      if (goalIds.has(root)) {
        const trail = current.trail.filter(id => id === root || validInGraph(id));
        if (trail.length > 0) return { goal: current.goal, trail };
      }
    }
    for (let i = current.trail.length - 1; i >= 0; i -= 1) {
      const anc = current.trail[i]!;
      if (goalIds.has(anc)) return { goal: anc, trail: [] };
      if (validInGraph(anc) && i > 0 && goalIds.has(current.trail[0]!)) {
        return { goal: anc, trail: current.trail.slice(0, i) };
      }
    }
  }
  return { goal: goals[0]!.task, trail: [] };
}

export function stepIntoGoal(current: OpenMap, nextId: string, goals: readonly MapGoal[]): OpenMap {
  if (goals.some(one => one.task === nextId)) return { goal: nextId, trail: [] };
  if (current.goal === null || current.goal === nextId) return { goal: nextId, trail: current.trail };
  const at = current.trail.indexOf(nextId);
  if (at >= 0) return { goal: nextId, trail: current.trail.slice(0, at) };
  return { goal: nextId, trail: [...current.trail, current.goal] };
}

export function stepBack(current: OpenMap, goals: readonly MapGoal[]): OpenMap {
  if (!current.trail.length) return { goal: goals[0]?.task ?? null, trail: [] };
  return { goal: current.trail.at(-1)!, trail: current.trail.slice(0, -1) };
}

export function looseCount(read: Read, shown: ReadonlySet<string> | null): number {
  const { tasks, index, parents, cycles, duplicates } = read.graph.relations;
  const n = tasks.length;
  const faulty = new Uint8Array(n);
  for (const cycle of cycles) {
    for (const member of cycle.members) {
      const idx = index.get(member);
      if (idx !== undefined) faulty[idx] = 1;
    }
  }
  for (let i = 0; i < n; i += 1) {
    const t = tasks[i]!;
    if (duplicates.has(t.id) || t.conflicted || read.graph.steps(t.id) === undefined) faulty[i] = 1;
  }

  const hasOpenChild = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const p = parents[i]!;
    if (p >= 0 && !faulty[i] && isOpen(tasks[i]!)) hasOpenChild[p] = 1;
  }

  const hasOpenEdge = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (faulty[i] || !isOpen(tasks[i]!)) continue;
    for (const pid of tasks[i]!.prerequisites) {
      const j = index.get(pid);
      if (j !== undefined && !faulty[j] && isOpen(tasks[j]!)) {
        hasOpenEdge[i] = 1;
        hasOpenEdge[j] = 1;
      }
    }
  }

  let count = 0;
  for (let i = 0; i < n; i += 1) {
    const t = tasks[i]!;
    const row = read.rows.get(t.id as never);
    if (!row || row.archived || closed(row)) continue;
    if (shown !== null && !shown.has(t.id)) continue;
    if (faulty[i] || hasOpenChild[i] || hasOpenEdge[i]) continue;
    const p = parents[i]!;
    if (p >= 0 && !faulty[p] && isOpen(tasks[p]!)) continue;
    count += 1;
  }
  return count;
}
