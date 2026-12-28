import { Relations, type GraphTask } from "./relations.ts";
import { Network } from "./network.ts";

export type { GraphTask } from "./relations.ts";

export function readGraph(tasks: readonly GraphTask[], options: { today?: string; deleted?: ReadonlySet<string> } = {}) {
  const relations = new Relations(tasks);
  const network = new Network(relations, options.today, options.deleted);
  return {
    relations, issues: network.issues,
    beginnings: network.beginnings, ends: network.ends, ready: network.ready, waiting: network.waiting,
    task: (id: string) => network.task(id),
  };
}
