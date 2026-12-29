import { at, Relations, type GraphTask } from "./relations.ts";
import { Network, type Issue, type Steps, type TaskRead } from "./network.ts";
import { chainFor, planFor, type Chain, type GraphOptions, type Plan } from "./plan.ts";

export type { Cycle, Edge, GraphTask, Refusal, RelationKind, RelationStep, Relations } from "./relations.ts";
export type { Issue, Steps, TaskRead, Wait, WaitingUntil } from "./network.ts";
export type { Chain, GraphOptions, MissingYears, Plan, PlanMissing, Timing, WorkingDay } from "./plan.ts";

export type Reason =
  | { readonly code: "late" | "dueSoon" | "deciding" | "going" | "accept" | "ready" }
  | { readonly code: "unlocks"; readonly count: number };
export type NextTask = { readonly id: string; readonly reasons: readonly Reason[] };
export type GraphRead = {
  readonly relations: Relations;
  readonly issues: readonly Issue[];
  readonly beginnings: readonly string[];
  readonly ends: readonly string[];
  readonly ready: readonly string[];
  readonly waiting: readonly string[];
  readonly task: (id: string) => TaskRead | undefined;
  readonly waits: (id: string) => Pick<TaskRead, "waitingFor" | "waitingUntil"> | undefined;
  /** In which steps it is worked on; undefined for what has ended and for what lies on a loop. */
  readonly steps: (id: string) => Steps | undefined;
  /** The way that is drawn thick and read step by step; without a goal, the longest of all. */
  readonly chain: (goal?: string) => Chain;
  readonly plan: (goal?: string) => Plan;
  readonly next: (assignee?: string) => readonly NextTask[];
};

const emptyNext: readonly NextTask[] = Object.freeze([]);

function suggestions(network: Network, plan: Plan, { today, soonThrough, calendar }: GraphOptions): readonly NextTask[] {
  const { index, tasks } = network.relations;
  const actionable = network.beginnings.filter(id => {
    const i = index.get(id)!, task = at(tasks, i);
    if (task.conflicted) return false;
    if (task.state === "running") return true;
    const start = network.starts[i];
    return task.state === "open" && task.planned !== false && (!start || start <= today);
  });
  if (!actionable.length) return emptyNext;
  const deciding = new Set(plan.deciding);
  const soon = soonThrough ?? (calendar ? calendar(today, 2) : today);
  const ranked = actionable.map(id => {
    const i = index.get(id)!, task = at(tasks, i), { due } = task;
    const reasons: Reason[] = [];
    const urgency = due ? (due < today ? 2 : due <= soon ? 1 : 0) : 0;
    if (urgency) reasons.push(Object.freeze({ code: urgency === 2 ? "late" : "dueSoon" }));
    const onChain = deciding.has(id), count = network.unlocks[i]?.length ?? 0;
    if (onChain) reasons.push(Object.freeze({ code: "deciding" }));
    if (count) reasons.push(Object.freeze({ code: "unlocks", count }));
    const progress = task.state === "running" ? (task.accept ? 1 : 2) : 0;
    if (task.state === "running") reasons.push(Object.freeze({ code: task.accept ? "accept" : "going" }));
    else if (!reasons.length) reasons.push(Object.freeze({ code: "ready" }));
    return { id, reasons: Object.freeze(reasons), i, urgency, onChain, count, progress, due: due ?? "" };
  });
  ranked.sort((a, b) => b.urgency - a.urgency
    || (a.urgency && a.due !== b.due ? (a.due < b.due ? -1 : 1) : 0)
    || Number(b.onChain) - Number(a.onChain) || b.count - a.count || b.progress - a.progress || a.i - b.i);
  return Object.freeze(ranked.map(({ id, reasons }) => Object.freeze({ id, reasons })));
}

export function readGraph(tasks: readonly GraphTask[], options: GraphOptions): GraphRead {
  const relations = new Relations(tasks);
  const network = new Network(relations, options.today, options.deleted);
  const settings = { ...options };
  let whole: Plan | undefined, all: readonly NextTask[] | undefined;
  const plan = () => whole ??= planFor(network, settings), next = () => all ??= suggestions(network, plan(), settings);
  return {
    relations,
    issues: network.issues,
    beginnings: network.beginnings,
    ends: network.ends,
    ready: network.ready,
    waiting: network.waiting,
    task: (id: string) => network.task(id),
    waits: (id: string) => network.waitsOf(id),
    steps: (id: string) => network.steps(id),
    chain: (goal?: string) => chainFor(network, goal),
    plan: (goal?: string) => goal === undefined ? plan() : planFor(network, settings, goal),
    next: (assignee?: string) => assignee === undefined ? next()
      : Object.freeze(next().filter(({ id }) => at(relations.tasks, relations.index.get(id)!).assignees?.includes(assignee))),
  };
}
