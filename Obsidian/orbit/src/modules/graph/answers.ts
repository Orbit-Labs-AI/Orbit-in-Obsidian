import {
  checkRelations, graphLimits, listNext, listSteps, reasons,
  type Explained,
} from "../../contracts/graph.ts";
import type { ProjectKey } from "../../contracts/project.ts";
import { limits, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Of } from "../../kernel/index.ts";
import type { Day } from "../../shared/day.ts";
import type { Plan, PlanMissing, Reason } from "../../shared/graph/read.ts";
import { closed } from "../../shared/tasks.ts";
import { faultsOf, goneTitles } from "./says.ts";
import type { Read } from "./seat.ts";

export interface Scope {
  readonly project?: ProjectKey | undefined;
  readonly projectOf?: ((key: TaskKey) => ProjectKey | null) | undefined;
}
export interface NextOptions extends Scope {
  readonly mine?: ((row: Task) => boolean) | undefined;
  readonly limit?: number | undefined;
}
export interface StepsOptions extends Scope {
  readonly to?: TaskKey | undefined;
}
export type CheckOptions = Scope;

type ReasonCode = keyof typeof reasons;
type LackCode = Of<typeof listSteps.output>["lacks"][number];

const reasonMap: Readonly<Record<Reason["code"], ReasonCode>> = {
  late: "overdue",
  dueSoon: "due-soon",
  deciding: "deciding",
  unlocks: "frees",
  going: "going",
  accept: "accept",
  ready: "ready",
};

const lackOrder: readonly LackCode[] = ["estimate", "unread", "loop", "holidays"];

function lacksOf(missing: readonly PlanMissing[]): LackCode[] {
  const found = new Set<LackCode>();
  for (const item of missing) {
    if (item.code === "estimate") found.add("estimate");
    else if (item.code === "unresolved") found.add("unread");
    else if (item.code === "cycle") found.add("loop");
    else if (item.code === "holidays") found.add("holidays");
  }
  return lackOrder.filter(code => found.has(code));
}

function heldFrom(read: Read, plan: Plan): Of<typeof listSteps.output>["held"] {
  if (plan.kind !== "criticalPath") return null;
  const first = plan.chain[0];
  const row = first ? read.rows.get(first as TaskKey) : undefined;
  if (!first || !row || row.status === "in-progress" || row.status === "in-review") return null;
  const from = read.graph.task(first)?.start;
  return from && from > read.today
    ? { task: row.key, title: row.title.slice(0, limits.title), from: from as Day }
    : null;
}

function buildSteps(read: Read, ids: readonly string[]): Of<typeof listSteps.output>["steps"] {
  const result: Of<typeof listSteps.output>["steps"][number][] = [];
  for (let i = 0; i < ids.length && result.length < limits.atOnce; i++) {
    const id = ids[i]!, row = read.rows.get(id as TaskKey);
    if (!row) continue;
    result.push({
      step: read.graph.steps(id)?.from ?? (i + 1),
      task: row.key,
      title: row.title.slice(0, limits.title),
      due: row.due,
      estimate: row.estimate,
    });
  }
  return result;
}

export function explain(read: Read, task: TaskKey): Explained | undefined {
  const row = read.rows.get(task), info = read.graph.task(task);
  if (!row || !info) return;
  const gone = goneTitles(read);
  const indexOf = (id: string) => read.graph.relations.index.get(id) ?? Number.MAX_SAFE_INTEGER;
  let partial = read.missing.has(task);

  const waitsAll: Explained["waits"][number][] = [];
  for (const wait of info.waitingFor) {
    if (wait.id === task && (wait.reason === "conflicted" || wait.reason === "unknownState" || wait.reason === "cycle")) {
      if (wait.reason !== "cycle") partial = true;
      continue;
    }
    const title = read.title(wait.id);
    if (title === undefined) {
      partial = true;
      continue;
    }
    let through: { key: string; title: string } | null = null;
    if (wait.inheritedFrom) {
      const parentTitle = read.title(wait.inheritedFrom);
      if (parentTitle === undefined) partial = true;
      else through = { key: wait.inheritedFrom, title: parentTitle.slice(0, limits.title) };
    }
    waitsAll.push({ key: wait.id, title: title.slice(0, limits.title), through });
  }

  const rootsAll: Explained["roots"][number][] = [];
  for (const id of info.roots) {
    const title = read.title(id);
    if (title === undefined) {
      partial = true;
      continue;
    }
    rootsAll.push({ key: id, title: title.slice(0, limits.title) });
  }

  const dependentsAll: Explained["dependents"][number][] = [];
  if (!row.archived && !closed(row)) {
    const direct = (read.dependents.get(task) ?? [])
      .map(key => read.rows.get(key))
      .filter((dep): dep is Task => !!dep && !dep.archived && !closed(dep))
      .sort((a, b) => indexOf(a.key) - indexOf(b.key));
    for (const dep of direct) dependentsAll.push({ key: dep.key, title: dep.title.slice(0, limits.title) });
  }

  const namedList = (ids: readonly string[]) => {
    const out: { key: string; title: string }[] = [];
    for (const id of ids) {
      const title = read.title(id);
      if (title === undefined) {
        partial = true;
        continue;
      }
      out.push({ key: id, title: title.slice(0, limits.title) });
    }
    return out;
  };

  const freesAll = namedList(info.unlocks);
  const goalsAll = namedList(info.goals);

  let chain: Explained["chain"] = null;
  for (const goal of info.goals) {
    const way = read.graph.chain(goal);
    if (!way.tasks.includes(task)) continue;
    chain = way.days !== null ? "critical-path" : "longest-chain";
    if (chain === "critical-path") break;
  }

  for (const issue of info.issues) {
    if (issue.code === "missing" || issue.code === "missingParent" || issue.code === "conflicted" || issue.code === "unknownState") {
      partial = true;
    }
  }
  const faultsAll = faultsOf(info.issues, read, gone);

  const cap = <T>(list: readonly T[]) => {
    if (list.length > graphLimits.named) {
      partial = true;
      return list.slice(0, graphLimits.named);
    }
    return [...list];
  };

  return {
    task,
    ready: info.ready,
    steps: read.graph.steps(task) ?? null,
    waits: cap(waitsAll),
    until: (info.waitingUntil?.day as Day | undefined) ?? null,
    roots: cap(rootsAll),
    dependents: cap(dependentsAll),
    frees: cap(freesAll),
    affects: info.downstream.length,
    goals: cap(goalsAll),
    chain,
    faults: cap(faultsAll),
    partial,
  };
}

export function nextTasks(read: Read, options: NextOptions = {}): Of<typeof listNext.output> {
  const projectOf = options.projectOf ?? (key => read.project(key));
  const limit = Math.min(options.limit ?? graphLimits.next, graphLimits.next);
  const matched: { readonly row: Task; readonly reasons: ReasonCode[] }[] = [];
  for (const item of read.graph.next()) {
    const row = read.rows.get(item.id as TaskKey);
    if (!row) continue;
    if (options.project && projectOf(row.key) !== options.project) continue;
    if (options.mine && !options.mine(row)) continue;
    matched.push({ row, reasons: item.reasons.map(one => reasonMap[one.code]) });
  }
  return {
    tasks: matched.slice(0, limit).map(({ row, reasons: why }) => ({
      task: row.key,
      title: row.title.slice(0, limits.title),
      due: row.due,
      reasons: why,
      frees: read.graph.task(row.key)?.unlocks.length ?? 0,
    })),
    all: matched.length,
  };
}

export function stepsTo(read: Read, options: StepsOptions = {}): Of<typeof listSteps.output> {
  const projectOf = options.projectOf ?? (key => read.project(key));
  if (options.to !== undefined) {
    const target = read.rows.get(options.to);
    if (!target) {
      return { chain: "longest-chain", goal: null, due: null, days: null, steps: [], held: null, lacks: ["unread"] };
    }
    if (options.project && projectOf(target.key) !== options.project) {
      return { chain: "longest-chain", goal: null, due: null, days: null, steps: [], held: null, lacks: [] };
    }
    const way = read.graph.chain(target.key), plan = read.graph.plan(target.key);
    return {
      chain: way.days !== null ? "critical-path" : "longest-chain",
      goal: { key: target.key, title: target.title.slice(0, limits.title) },
      due: target.due,
      days: way.days,
      steps: buildSteps(read, way.tasks),
      held: heldFrom(read, plan),
      lacks: lacksOf(plan.missing),
    };
  }

  if (options.project !== undefined) {
    const ends = read.graph.ends.filter(id => read.rows.has(id as TaskKey) && projectOf(id as TaskKey) === options.project);
    if (!ends.length) {
      const inLoop = read.graph.relations.cycles.some(cycle => cycle.members.some(id => read.rows.has(id as TaskKey) && projectOf(id as TaskKey) === options.project));
      return { chain: "longest-chain", goal: null, due: null, days: null, steps: [], held: null, lacks: inLoop ? ["loop"] : [] };
    }
    const indexOf = (id: string) => read.graph.relations.index.get(id) ?? Number.MAX_SAFE_INTEGER;
    const entries = ends.map(id => ({ id: id as TaskKey, way: read.graph.chain(id), plan: read.graph.plan(id) }));
    const allEstimated = entries.every(one => one.way.days !== null);
    entries.sort((a, b) => (allEstimated ? (b.way.days! - a.way.days!) : 0)
      || b.way.tasks.length - a.way.tasks.length
      || indexOf(a.id) - indexOf(b.id));
    const best = entries[0]!, bestRow = read.rows.get(best.id)!;
    const missing = entries.length === 1 ? best.plan.missing : entries.flatMap(one => one.plan.missing);
    const days = allEstimated ? best.way.days : null;
    return {
      chain: days !== null ? "critical-path" : "longest-chain",
      goal: { key: bestRow.key, title: bestRow.title.slice(0, limits.title) },
      due: bestRow.due,
      days,
      steps: buildSteps(read, best.way.tasks),
      held: allEstimated ? heldFrom(read, best.plan) : null,
      lacks: lacksOf(missing),
    };
  }

  const way = read.graph.chain(), plan = read.graph.plan();
  const endKey = way.tasks.at(-1) as TaskKey | undefined;
  const endRow = endKey ? read.rows.get(endKey) : undefined;
  return {
    chain: way.days !== null ? "critical-path" : "longest-chain",
    goal: endRow ? { key: endRow.key, title: endRow.title.slice(0, limits.title) } : null,
    due: endRow?.due ?? null,
    days: way.days,
    steps: buildSteps(read, way.tasks),
    held: heldFrom(read, plan),
    lacks: lacksOf(plan.missing),
  };
}

export function check(read: Read, options: CheckOptions = {}): Of<typeof checkRelations.output> {
  const projectOf = options.projectOf ?? (key => read.project(key));
  const allFaults = faultsOf(read.graph.issues, read);
  const filtered = options.project
    ? allFaults.filter(fault => fault.items.some(one => one.key.startsWith("task:") && projectOf(one.key as TaskKey) === options.project))
    : allFaults;
  return {
    faults: filtered.slice(0, graphLimits.faults),
    all: filtered.length,
  };
}
