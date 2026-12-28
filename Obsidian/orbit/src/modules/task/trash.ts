import { restoreTask, tasks, type Task, type TaskAction, type TaskKey } from "../../contracts/task.ts";
import type { Look } from "../../kernel/index.ts";
import { closed } from "../../shared/tasks.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

export class Trash {
  readonly rows: readonly Task[];
  readonly #above = new Map<TaskKey, TaskKey>();
  readonly #below = new Map<TaskKey, Task[]>();
  readonly #may: (row: Task, action: TaskAction) => boolean;

  constructor(work: Work, look: Look & { may?: (operation: typeof restoreTask, input?: { readonly tasks: readonly TaskKey[] }) => { readonly yes: boolean } }, all: Iterable<Task> = look.deletedOf(tasks)) {
    this.rows = [...all].filter(row => work.deleted(look, row.key));
    this.#may = (row, action) => rights(work.context, look, look.by, row, action === "restore").may(action)
      && (action !== "restore" || (look.may?.(restoreTask, { tasks: [row.key] }).yes ?? true));
    const rows = new Map(this.rows.map(row => [row.key, row]));
    for (const row of this.rows) {
      const met = new Set([row.key]);
      let up = row.parent ? rows.get(row.parent) : undefined;
      while (up && !met.has(up.key) && up.$.last.act !== row.$.last.act) { met.add(up.key); up = up.parent ? rows.get(up.parent) : undefined; }
      if (up && !met.has(up.key)) this.#above.set(row.key, up.key);
    }
    const settled = new Set<TaskKey>();
    for (const { key } of this.rows) {
      const path = new Set<TaskKey>();
      let at: TaskKey | undefined = key;
      for (; at && !settled.has(at) && !path.has(at); at = this.#above.get(at)) path.add(at);
      if (at && path.has(at)) this.#above.delete([...path].slice([...path].indexOf(at)).sort()[0]!);
      for (const one of path) settled.add(one);
    }
    for (const row of this.rows) {
      const above = this.parent(row), list = above && this.#below.get(above);
      if (list) list.push(row); else if (above) this.#below.set(above, [row]);
    }
  }

  may(row: Task) { return this.#may(row, "restore"); }

  parent(row: Task): TaskKey | null { return this.#above.get(row.key) ?? null; }

  /** What was deleted in one act and hangs together, the parent before its subtasks. */
  families(): readonly (readonly [root: Task, ...below: Task[]])[] {
    return this.rows.filter(row => !this.#above.has(row.key)).map(root => [root, ...this.#under(root, () => true)]);
  }

  along(row: Task): Task[] {
    return this.#under(row, (one, above) => this.may(one) && (closed(one) || one.archived || this.#may(above, "attach")));
  }

  #under(row: Task, wanted: (one: Task, above: Task) => boolean): Task[] {
    const found: Task[] = [], next = [row];
    for (let above = next.pop(); above; above = next.pop()) {
      if (above !== row) found.push(above);
      const up = above;
      next.push(...(this.#below.get(up.key) ?? []).filter(one => wanted(one, up)).reverse());
    }
    return found;
  }
}
