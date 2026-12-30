import { anchors as anchorsPoint, type Anchors, type FileKey } from "../../contracts/anchor.ts";
import { inConflict } from "../../contracts/docmodel.ts";
import { registeredFiles } from "../../contracts/document.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { askers as askersPoint, beside, openFromSelection, tasks, TieSources, type Askers, type Beside, type Task, type TaskAction, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Eye, type Item, type Look, type Of } from "../../kernel/index.ts";
import { conflictsIn } from "../../shared/markdown/conflict.ts";
import { localDay } from "../../shared/day.ts";
import { watchPoint } from "../../shared/points.ts";
import { rankKey } from "../../shared/rank.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";

export const missing = () => new Refusal("missing", { zh: "找不到任务", en: "Task not found" });
export const changed = () => new Refusal("changed", { zh: "任务已改变，请重新查看", en: "The task changed. Check it again." });

export function requireResolved(text: string) {
  if (conflictsIn(text).length) throw new Refusal("in-conflict", inConflict);
}

export interface WorkHooks {
  readonly anchors?: () => Anchors | undefined | Promise<Anchors | undefined>;
  readonly askers?: () => Askers | undefined | Promise<Askers | undefined>;
  readonly fileKnown?: (file: FileKey, eye: Look) => boolean;
  readonly openFromSelection?: (input: Of<typeof openFromSelection.input>, eye: Eye) => Promise<Of<typeof openFromSelection.output>>;
}

export class Work {
  readonly context: Context;
  get register() { return this.sources.register; }
  readonly sources: TieSources;
  readonly hooks: WorkHooks;
  #identity: IdentityReads | undefined;
  readonly #identityWatch: { readonly ready: Promise<void> };
  readonly homes = new Map<FileKey, Set<TaskKey>>();
  #beside: readonly Beside[] = [];
  #offered: readonly Item<{ readonly readable?: true }, Beside>[] = [];
  #anchors: readonly Item<Record<string, never>, Anchors>[] = [];
  #askers: readonly Item<Record<never, never>, Askers>[] = [];
  readonly #listed = Promise.withResolvers<void>();

  onBeside?: () => void;

  constructor(context: Context, hooks: WorkHooks = {}) {
    this.context = context;
    this.sources = new TieSources(context);
    this.hooks = hooks;
    const identityWatch = watchPoint(context, identityReads, code => { this.#identity = code; });
    context.defer(identityWatch.dispose);
    this.#identityWatch = identityWatch;
    context.items(beside, items => {
      this.#offered = items.filter(item => item.data.readable);
      this.#listed.resolve();
      const sources = items.flatMap(item => item.code ?? []);
      if (sources.length === this.#beside.length && sources.every((code, n) => code === this.#beside[n])) return;
      this.#beside = sources;
      this.onBeside?.();
    });
    context.items(anchorsPoint, items => { this.#anchors = items; });
    context.items(askersPoint, items => { this.#askers = items; });
  }

  get beside() { return this.#beside; }

  get identity(): IdentityReads | undefined { return this.#identity; }

  identified(): Promise<void> { return this.#identityWatch.ready; }

  /** Whether the people of this row are known for certain, so that what is taken from them may be kept for good. */
  knowsPeople(row: Task): boolean {
    return this.context.workspace.kind === "solo" || row.$.private || Boolean(this.#identity) && this.#identity?.isCurrent?.() !== false;
  }

  async agents() {
    await this.identified();
    const agents = this.#identity?.localAgents() ?? [];
    return (names: readonly string[]) => agents.filter(({ id, name }) => names.some(one =>
      id.toLowerCase() === one || name.toLowerCase() === one)).map(({ id }) => ({ to: "agent" as const, person: this.context.me, agent: id }));
  }

  async discussions() {
    await this.#listed.promise;
    return Promise.all(this.#offered.map(item => item.code ?? item.load()));
  }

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
    return this.hooks.fileKnown ? this.hooks.fileKnown(file, eye) : Boolean(this.fileName(eye, file));
  }

  other(key: string, look: Look) {
    return this.sources.read(key, look);
  }

  get today() { return localDay(this.context.now()); }

  /** Who may not see a task hears neither that it was deleted nor what it said; `fate` asks for whoever looks. */
  deleted(look: Look, key: TaskKey): Task | undefined {
    return look.fate(tasks, key) === "deleted" ? look.deleted(tasks, key) ?? this.context.deleted(tasks, key) : undefined;
  }

  noteTask(look: Look, file: FileKey, scope?: "shared" | "private") {
    for (const key of this.register?.keysOf(file, look) ?? [file]) for (const task of this.homes.get(key) ?? []) {
      const row = look.get(tasks, task);
      if (row?.home?.as === "note" && row.home.file === key && (!scope || row.$.private === (scope === "private"))) return row;
    }
    return undefined;
  }

  homeScope(file: FileKey, look: Look): { readonly scope: "shared" | "private"; readonly file: FileKey } | undefined {
    const found = this.register?.about(file, look);
    if (found?.is !== "here") return undefined;
    const privacy = this.register?.privacy(found.path, look);
    if (privacy === "shared" && !found.private && look.get(registeredFiles, found.key)?.$.private === false)
      return { scope: "shared", file: found.key };
    if (privacy === "private" && found.private && look.get(registeredFiles, found.key)?.$.private === true)
      return { scope: "private", file: found.key };
    return undefined;
  }

  shared(file: FileKey, look: Look) {
    return this.homeScope(file, look)?.scope === "shared";
  }

  requireScope(file: FileKey, look: Look, expected?: "shared" | "private") {
    const resolved = this.homeScope(file, look);
    if (!resolved || expected && resolved.scope !== expected)
      throw new Refusal("private", { en: "The note is private or its sharing is unknown. Nothing was written.", zh: "笔记为私密或共享范围不明，未写入任何内容。" });
    return resolved;
  }

  fileName(look: Look, file: FileKey) {
    const name = look.nameOf(file);
    if (name === file) return null;
    const found = this.register?.about(file, look);
    return !found ? name : found.is === "here" && look.nameOf(found.key) !== found.key ? found.path : null;
  }

  here(row: Task, look: Look) {
    return this.sources.present(row, look);
  }

  *rows(look: Look, scope?: "shared") {
    for (const row of look.all(tasks, scope)) {
      if (!this.here(row, look)) continue;
      if (scope === "shared" && row.home && !this.shared(row.home.file, look)) continue;
      yield row;
    }
  }

  index(look: Look, restoring: readonly Task[] = [], scope?: "shared") {
    const live = this.rows(look, scope);
    function* rows() { yield* live; yield* restoring; }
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

export function goingWith(row: Task, index: Pick<TaskIndex<Task, Task>, "rows" | "children">, may: (row: Task, action: TaskAction) => boolean) {
  const along: Task[] = [], stays: Task[] = [], met = new Set([row.key]), next = [row];
  for (let above = next.pop(); above; above = next.pop()) {
    if (above !== row) along.push(above);
    const takes = may(above, "attach"), goes: Task[] = [];
    for (const one of inTaskOrder((index.children.get(above.key) ?? []).map(child => index.rows.get(child)!))) {
      if (met.has(one.key)) continue;
      met.add(one.key);
      (takes && !one.archived && !closed(one) && Boolean(one.$.private) === Boolean(row.$.private) && may(one, "delete") ? goes : stays).push(one);
    }
    next.push(...goes.reverse());
  }
  return { along, stays };
}
