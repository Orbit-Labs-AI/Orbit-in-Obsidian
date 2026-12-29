import { beside, tasks, TieSources, type Beside, type Task, type TaskAction, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Item, type Look } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { rankKey } from "../../shared/rank.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";

export const missing = () => new Refusal("missing", { zh: "找不到任务", en: "Task not found" });
export const changed = () => new Refusal("changed", { zh: "任务已改变，请重新查看", en: "The task changed. Check it again." });

export class Work {
  readonly context: Context;
  readonly sources: TieSources;
  #beside: readonly Item<Record<never, never>, Beside>[] = [];

  constructor(context: Context) {
    this.context = context;
    this.sources = new TieSources(context);
    context.items(beside, items => { this.#beside = items; });
  }

  get beside() { return this.#beside.flatMap(item => item.code ?? []); }

  other(key: string, look: Look) {
    return this.sources.read(key, look);
  }

  get today() { return localDay(this.context.now()); }

  /** Who may not see a task hears neither that it was deleted nor what it said; `fate` asks for whoever looks. */
  deleted(look: Look, key: TaskKey): Task | undefined {
    return look.fate(tasks, key) === "deleted" ? look.deleted(tasks, key) ?? this.context.deleted(tasks, key) : undefined;
  }

  index(look: Look, restoring: readonly Task[] = [], visibility?: "shared") {
    function* rows() { yield* look.all(tasks, visibility); yield* restoring; }
    return new TaskIndex<Task, Task>(rows(), {
      today: this.today, ...!visibility && { deleted: (key: TaskKey) => this.deleted(look, key), other: this.sources.reader(look) },
    });
  }
}

export function need(look: Look, key: TaskKey): Task {
  const row = look.get(tasks, key);
  if (!row) throw missing();
  return row;
}

export function inTaskOrder(rows: readonly Task[]): Task[] {
  return rows
    .map(row => ({ row, at: rankKey(row.rank, row.key) }))
    .sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.row.key < b.row.key ? -1 : 1)
    .map(one => one.row);
}

export function goingWith(row: Task, index: TaskIndex<Task, Task>, may: (row: Task, action: TaskAction) => boolean) {
  const along: Task[] = [], stays: Task[] = [], met = new Set([row.key]), next = [row];
  for (let above = next.pop(); above; above = next.pop()) {
    if (above !== row) along.push(above);
    const takes = may(above, "attach"), goes: Task[] = [];
    for (const one of inTaskOrder((index.children.get(above.key) ?? []).map(child => index.rows.get(child)!))) {
      if (met.has(one.key)) continue;
      met.add(one.key);
      (takes && !one.archived && !closed(one) && may(one, "delete") ? goes : stays).push(one);
    }
    next.push(...goes.reverse());
  }
  return { along, stays };
}
