import { beside, tasks, ties, type Beside, type Task, type TaskKey, type TieSource } from "../../contracts/task.ts";
import { Refusal, type Context, type Item, type Look } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { TaskIndex } from "../../shared/tasks.ts";

export const missing = () => new Refusal("missing", { zh: "找不到任务", en: "Task not found" });
export const changed = () => new Refusal("changed", { zh: "任务已改变，请重新查看", en: "The task changed. Review it again." });

export class Work {
  readonly context: Context;
  #sources: readonly Item<{ readonly kind: "decision" | "review" | "github" }, TieSource>[] = [];
  #beside: readonly Item<Record<never, never>, Beside>[] = [];

  constructor(context: Context) {
    this.context = context;
    context.items(ties, items => { this.#sources = items; });
    context.items(beside, items => { this.#beside = items; });
  }

  get beside() { return this.#beside.flatMap(item => item.code ?? []); }

  other(key: string, look: Look) {
    const kind = key.split(":", 1)[0];
    for (const source of this.#sources) if (source.data.kind === kind) {
      const found = source.code?.read(key, look);
      if (found) return found;
    }
    return undefined;
  }

  get today() { return localDay(this.context.now()); }

  /** Who may not see a task hears neither that it was deleted nor what it said; `fate` asks for whoever looks. */
  deleted(look: Look, key: TaskKey): Task | undefined {
    return look.fate(tasks, key) === "deleted" ? look.deleted(tasks, key) ?? this.context.deleted(tasks, key) : undefined;
  }

  index(look: Look, restoring: readonly Task[] = []) {
    function* rows() { yield* look.all(tasks); yield* restoring; }
    return new TaskIndex<Task, Task>(rows(), {
      today: this.today, deleted: key => this.deleted(look, key), other: key => this.other(key, look),
    });
  }
}

export function need(look: Look, key: TaskKey): Task {
  const row = look.get(tasks, key);
  if (!row) throw missing();
  return row;
}
