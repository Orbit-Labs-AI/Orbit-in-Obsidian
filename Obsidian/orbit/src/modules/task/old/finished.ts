import type { OldSource } from "../../../contracts/old-records.ts";
import type { Task } from "../../../contracts/task.ts";
import { digest, type Stamp } from "../../../kernel/index.ts";
import { oldChanges } from "../../../shared/old-history.ts";
import { timeOf } from "../../../shared/old.ts";

export async function finishedTasks(source: OldSource) {
  const last = new Map<string, { at: string; person: string | null; done: boolean }>();
  for await (const change of oldChanges(source, digest)) {
    if (!("task" in change) || change.event === "initial-index" || change.event.endsWith("-intent")) continue;
    const { before, after, at, person, task } = change;
    if (typeof after?.status !== "string" || before?.status === after.status || !before && change.event === "source-observation") continue;
    const previous = last.get(task);
    if (!previous || timeOf(at) > timeOf(previous.at)) last.set(task, { at, person, done: after.status === "done" });
  }
  return new Map([...last].flatMap(([task, { at, person, done }]) => done ? [[task, { at, person }] as const] : []));
}

export function statusStamp(row: Task, stamp: Stamp | null | undefined): Stamp | null | undefined {
  if (!stamp?.old || row.status !== "done") return stamp;
  if (!row.oldFinish) return null;
  const { by, ...source } = stamp, { at, person } = row.oldFinish;
  return { ...source, at, ...(person && { by: { person } }) };
}
