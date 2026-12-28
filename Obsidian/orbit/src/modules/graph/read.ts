import { at, Relations, type GraphTask } from "./relations.ts";
import { Network } from "./network.ts";
import { planFor, type GraphOptions, type Plan } from "./plan.ts";

export type { GraphTask, Refusal, Edge } from "./relations.ts";
export type { GraphOptions, Plan, WorkingDay } from "./plan.ts";

type Reason = { code: "late" | "dueSoon" | "deciding" | "ready" } | { code: "unlocks"; count: number };

function suggestions(network: Network, plan: Plan, { today, soonThrough, calendar }: GraphOptions) {
  if (!network.ready.length) return [];
  const { index, tasks } = network.relations;
  const deciding = new Set(plan.deciding);
  const soon = soonThrough ?? (today && calendar ? calendar(today, 2) : today);
  const ranked = network.ready.map(id => {
    const i = index.get(id)!, { due } = at(tasks, i);
    const reasons: Reason[] = [];
    const urgency = due && today && due < today ? 2 : due && soon && due <= soon ? 1 : 0;
    if (urgency) reasons.push({ code: urgency === 2 ? "late" : "dueSoon" });
    const onChain = deciding.has(id), count = network.unlocks[i]?.length ?? 0;
    if (onChain) reasons.push({ code: "deciding" });
    if (count) reasons.push({ code: "unlocks", count });
    if (!reasons.length) reasons.push({ code: "ready" });
    return { id, reasons, i, urgency, onChain, count, due: due ?? "" };
  });
  ranked.sort((a, b) => b.urgency - a.urgency
    || (a.urgency && a.due !== b.due ? (a.due < b.due ? -1 : 1) : 0)
    || Number(b.onChain) - Number(a.onChain) || b.count - a.count || a.i - b.i);
  return ranked.map(({ id, reasons }) => ({ id, reasons }));
}

export function readGraph(tasks: readonly GraphTask[], options: GraphOptions = {}) {
  const relations = new Relations(tasks);
  const network = new Network(relations, options.today, options.deleted);
  const settings = { ...options };
  const plan = planFor(network, settings);
  const next = suggestions(network, plan, settings);
  return {
    relations, issues: network.issues,
    beginnings: network.beginnings, ends: network.ends, ready: network.ready, waiting: network.waiting,
    task: (id: string) => network.task(id),
    plan: (goal?: string) => goal === undefined ? plan : planFor(network, settings, goal),
    next: (assignee?: string) => assignee === undefined ? next
      : next.filter(({ id }) => at(relations.tasks, relations.index.get(id)!).assignees?.includes(assignee)),
  };
}
