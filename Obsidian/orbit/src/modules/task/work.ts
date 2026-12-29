import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { beside, tasks, TieSources, type Beside, type Task, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Item, type Look } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { TaskIndex } from "../../shared/tasks.ts";

export const missing = () => new Refusal("missing", { zh: "找不到任务", en: "Task not found" });
export const changed = () => new Refusal("changed", { zh: "任务已改变，请重新查看", en: "The task changed. Review it again." });

export class Work {
  readonly context: Context;
  register?: FileRegister | undefined;
  readonly sources: TieSources;
  #beside: readonly Item<Record<never, never>, Beside>[] = [];

  onBeside?: () => void;

  constructor(context: Context) {
    this.context = context;
    context.items(fileRegister, items => { this.register = items[0]?.code; });
    this.sources = new TieSources(context);
    context.items(beside, items => {
      if (items.length === this.#beside.length && items.every((item, n) => item.code === this.#beside[n]?.code && item.id === this.#beside[n]?.id)) return;
      this.#beside = items;
      this.onBeside?.();
    });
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

  index(look: Look, restoring: readonly Task[] = []) {
    function* rows() { yield* look.all(tasks); yield* restoring; }
    return new TaskIndex<Task, Task>(rows(), {
      today: this.today, deleted: key => this.deleted(look, key), other: this.sources.reader(look),
    });
  }
}

export function need(look: Look, key: TaskKey): Task {
  const row = look.get(tasks, key);
  if (!row) throw missing();
  return row;
}
