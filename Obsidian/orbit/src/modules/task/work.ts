import { anchors as anchorsPoint, type Anchors, type FileKey } from "../../contracts/anchor.ts";
import { askers as askersPoint, beside, openFromSelection, tasks, TieSources, type Askers, type Beside, type Task, type TaskAction, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Eye, type Item, type Look, type Of } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { rankKey } from "../../shared/rank.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";

export const missing = () => new Refusal("missing", { zh: "找不到任务", en: "Task not found" });
export const changed = () => new Refusal("changed", { zh: "任务已改变，请重新查看", en: "The task changed. Review it again." });

export interface WorkHooks {
  readonly anchors?: () => Anchors | undefined | Promise<Anchors | undefined>;
  readonly askers?: () => Askers | undefined | Promise<Askers | undefined>;
  readonly fileKnown?: (file: FileKey, eye: Look) => boolean;
  readonly openFromSelection?: (input: Of<typeof openFromSelection.input>, eye: Eye) => Promise<Of<typeof openFromSelection.output>>;
}

export class Work {
  readonly context: Context;
  readonly sources: TieSources;
  readonly hooks: WorkHooks;
  #beside: readonly Item<Record<never, never>, Beside>[] = [];
  #anchors: readonly Item<Record<string, never>, Anchors>[] = [];
  #askers: readonly Item<Record<never, never>, Askers>[] = [];

  constructor(context: Context, hooks: WorkHooks = {}) {
    this.context = context;
    this.sources = new TieSources(context);
    this.hooks = hooks;
    context.items(beside, items => { this.#beside = items; });
    context.items(anchorsPoint, items => { this.#anchors = items; });
    context.items(askersPoint, items => { this.#askers = items; });
  }

  get beside() { return this.#beside.flatMap(item => item.code ?? []); }

  async anchors(): Promise<Anchors | undefined> {
    if (this.hooks.anchors) return this.hooks.anchors();
    const item = this.#anchors[0];
    return item ? item.code ?? item.load() : undefined;
  }

  async askers(): Promise<Askers | undefined> {
    if (this.hooks.askers) return this.hooks.askers();
    const item = this.#askers[0];
    return item ? item.code ?? item.load() : undefined;
  }

  fileKnown(file: FileKey, eye: Look): boolean {
    return this.hooks.fileKnown ? this.hooks.fileKnown(file, eye) : eye.nameOf(file) !== file;
  }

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
