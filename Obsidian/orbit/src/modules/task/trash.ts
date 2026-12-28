import { tasks, type Task, type TaskAction, type TaskKey } from "../../contracts/task.ts";
import type { Look } from "../../kernel/index.ts";
import { closed } from "../../shared/tasks.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

export class Trash {
  readonly rows: readonly Task[];
  readonly #act: ReadonlyMap<TaskKey, string>;
  readonly #below = new Map<TaskKey, Task[]>();
  readonly #may: (row: Task, action: TaskAction) => boolean;

  constructor(work: Work, look: Look) {
    this.rows = [...look.deletedOf(tasks)];
    this.#act = new Map(this.rows.map(row => [row.key, row.$.last.act]));
    this.#may = (row, action) => rights(work.context, look, look.by, row, action === "restore").may(action);
    for (const row of this.rows) if (row.parent) {
      const list = this.#below.get(row.parent);
      if (list) list.push(row); else this.#below.set(row.parent, [row]);
    }
  }

  may(row: Task) { return this.#may(row, "restore"); }

  parent(row: Task) { return row.parent && this.#act.get(row.parent) === row.$.last.act ? row.parent : null; }

  along(row: Task): Task[] {
    const found: Task[] = [], met = new Set([row.key]), queue = [row];
    for (const above of queue) for (const one of this.#below.get(above.key) ?? []) {
      if (met.has(one.key) || one.$.last.act !== row.$.last.act || !this.may(one)) continue;
      if (!closed(one) && !one.archived && !this.#may(above, "attach")) continue;
      met.add(one.key);
      found.push(one);
      queue.push(one);
    }
    return found;
  }
}
