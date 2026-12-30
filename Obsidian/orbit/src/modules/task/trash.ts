import { limits, restoreTask, tasks, type Task, type TaskAction, type TaskKey } from "../../contracts/task.ts";
import type { Look } from "../../kernel/index.ts";
import { closed } from "../../shared/tasks.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

export interface RestorePlan {
  readonly along: readonly Task[];
  readonly stays: readonly Task[];
}

type TrashLook = Look & { may?: (operation: typeof restoreTask, input?: { readonly tasks: readonly TaskKey[] }) => { readonly yes: boolean } };

export class Trash {
  readonly rows: readonly Task[];
  readonly #look: TrashLook;
  readonly #deleted: ReadonlyMap<TaskKey, Task>;
  readonly #above = new Map<TaskKey, TaskKey>();
  readonly #below = new Map<TaskKey, Task[]>();
  readonly #may: (row: Task, action: TaskAction) => boolean;

  constructor(work: Work, look: TrashLook, all: Iterable<Task> = look.deletedOf(tasks)) {
    this.#look = look;
    this.rows = [...all].filter(row => work.deleted(look, row.key));
    this.#may = (row, action) => rights(work.context, look, look.by, row, action === "restore", work.identity).may(action)
      && (action !== "restore" || (look.may?.(restoreTask, { tasks: [row.key] }).yes ?? true));
    const deleted = new Map(this.rows.map(row => [row.key, row]));
    this.#deleted = deleted;
    for (const row of this.rows) {
      const met = new Set([row.key]);
      let at = row.parent;
      while (at && !met.has(at)) {
        const gone = deleted.get(at);
        if (gone) {
          if (gone.$.last.act === row.$.last.act) { this.#above.set(row.key, gone.key); break; }
          met.add(gone.key);
          at = gone.parent;
          continue;
        }
        const live = look.get(tasks, at);
        if (!live) break;
        met.add(live.key);
        at = live.parent;
      }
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
    return this.rows.filter(row => !this.#above.has(row.key)).map(root => [root, ...this.#under(root)]);
  }

  /** Subtasks deleted in the same act that can come back with this task, checked against the resulting live or restoring parent, and those that must stay in the trash. */
  plan(row: Task): RestorePlan {
    if (!this.may(row)) return { along: [], stays: [] };
    const along: Task[] = [], stays: Task[] = [], coming = new Set<TaskKey>([row.key]);
    for (const one of this.#under(row)) {
      const up = !one.archived && !closed(one) ? this.#parentAfter(one, coming) : undefined;
      if (
        coming.size < limits.atOnce
        && this.may(one)
        && (!up || this.#may(up, "attach"))
        && (this.#look.may?.(restoreTask, { tasks: [...coming, one.key] }).yes ?? true)
      ) {
        coming.add(one.key);
        along.push(one);
      } else stays.push(one);
    }
    return { along, stays };
  }

  #parentAfter(row: Task, coming: ReadonlySet<TaskKey>): Task | undefined {
    const met = new Set<TaskKey>([row.key]);
    let at = row.parent;
    while (at && !met.has(at)) {
      const live = this.#look.get(tasks, at);
      if (live) return live;
      if (coming.has(at)) return this.#deleted.get(at);
      const gone = this.#deleted.get(at);
      if (!gone) return undefined;
      met.add(at);
      at = gone.parent;
    }
    return undefined;
  }

  #under(row: Task): Task[] {
    const found: Task[] = [], next = [row];
    for (let above = next.pop(); above; above = next.pop()) {
      if (above !== row) found.push(above);
      next.push(...(this.#below.get(above.key) ?? []).slice().reverse());
    }
    return found;
  }
}
