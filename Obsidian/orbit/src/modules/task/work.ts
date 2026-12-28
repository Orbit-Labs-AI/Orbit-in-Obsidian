import { beside, tasks, ties, type Beside, type Task, type TaskKey, type TieSource } from "../../contracts/task.ts";
import { Refusal, type Context, type Item, type Look } from "../../kernel/index.ts";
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

  get today() {
    const date = new Date(this.context.now());
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  }

  index(look: Look) {
    return new TaskIndex(look.all(tasks), {
      today: this.today, deleted: key => look.fate(tasks, key) === "deleted" ? look.deleted(tasks, key) : undefined, other: key => this.other(key, look),
    });
  }
}

export function need(look: Look, key: TaskKey): Task {
  const row = look.get(tasks, key);
  if (!row) throw missing();
  return row;
}
