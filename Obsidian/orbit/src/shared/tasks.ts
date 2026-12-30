import type { DeletedPlace, Prerequisite, Related, Remainder as Place, Task, TaskKey as Key, Waiting } from "../contracts/task.ts";
import type { ProjectKey as Project } from "../contracts/project.ts";
import type { Day as CalendarDay } from "./day.ts";
import { workingDayStepper } from "./days/index.ts";
import type { Who } from "./held.ts";
import { fileOfPlace } from "./passage/rules.ts";
import { creditedPerson, proofWho, type CreditContext } from "./record-credit.ts";
import { rankKey } from "./rank.ts";
import { readGraph, type GraphRead, type GraphTask, type MissingYears, type WorkingDay } from "./graph/read.ts";

type Tie = Prerequisite;
type Day = NonNullable<Task["start"]>;
type Other = { readonly title: string; readonly state: "open" | "finished" | "canceled" };
type Row = Place & Pick<Task, "title" | "status" | "rank" | "start" | "due" | "prerequisites" | "related">
  & Partial<Pick<Task, "$" | "archived" | "estimate">>;
const state = {
  todo: "open", backlog: "open", "in-progress": "running", "in-review": "running", done: "done", canceled: "dropped",
} as const satisfies Record<Task["status"], GraphTask["state"]>;

export function workingDays(): { readonly workingDay: WorkingDay; readonly missingYears: MissingYears } {
  const step = workingDayStepper();
  return {
    workingDay: (day, by) => step(day as CalendarDay, by).day,
    missingYears: (day, by) => step(day as CalendarDay, by).missingYears,
  };
}

interface Options<P extends Place = Place> {
  readonly today: string;
  readonly workingDay?: WorkingDay;
  readonly missingYears?: MissingYears;
  readonly deleted?: (key: Key) => P | undefined;
  readonly other?: (key: string) => Other | undefined;
}
function add<K>(map: Map<K, Key[]>, at: K, key: Key) {
  const list = map.get(at);
  if (list) list.push(key);
  else map.set(at, [key]);
}

/** Display only: the founder's own pre-team fields say "me" on every device. */
export function taskPeopleForDisplay(me: string, device: string, credit: CreditContext): Who {
  const read = proofWho(credit.workspace, me, device, credit.identity, { old: true, private: credit.private });
  if (credit.workspace === "solo" || credit.private) return read;
  return (id, wrote, role) => id === "me" && wrote.by?.person === id && !wrote.old && wrote.act !== undefined
    ? creditedPerson({ ...wrote, act: wrote.act }, credit)
    : read(id, wrote, role);
}

export const closed = (row: Pick<Row, "status">) => row.status === "done" || row.status === "canceled";

/** The notes that a task has to do with, each once: the one it lives in, those it is about, and those that its words point to. */
export function notesOf({ home, files, names }: Pick<Task, "home" | "files" | "names">): readonly Task["files"][number][] {
  const found = new Set(home ? [home.file, ...files] : files);
  for (const on of Object.values(names)) {
    if (on.to === "file") found.add(on.file);
    if (on.to === "place" && on.place.startsWith("file:")) found.add(fileOfPlace(on.place));
  }
  return [...found];
}

const SHOWN_LEFT = 5;

export function stayedInTrash(rows: readonly { readonly title: string }[]) {
  const shown = rows.slice(0, SHOWN_LEFT), rest = rows.length - shown.length;
  const zhNames = shown.map(one => `“${one.title}”`).join("、"), enNames = shown.map(one => `“${one.title}”`).join(", ");
  const names = {
    zh: rest > 0 ? `${zhNames}和另外 ${rest} 项` : zhNames,
    en: rest > 0 ? `${enNames} and ${rest} more` : enNames,
  } as const;
  const places = shown.map((_, at) => `“{t${at}}”`), values: Record<string, string | number> = Object.fromEntries(shown.map((one, at) => [`t${at}`, one.title]));
  if (rest > 0) values["rest"] = rest;
  const zh = rest > 0 ? `${places.join("、")}和另外 {rest} 项` : places.join("、");
  const en = rest > 0 ? `${places.join(", ")} and {rest} more` : places.join(", ");
  const ask = {
    words: {
      zh: `${zh}不能一起恢复，会留在回收站。`,
      en: `${en} can’t come back with it and ${rows.length === 1 ? "stays" : "stay"} in the trash.`,
    },
    with: values,
  } as const;
  return { names, ask };
}

export class TaskTree<T extends Place, P extends Place = Place> {
  readonly rows = new Map<Key, T>();
  readonly children = new Map<Key, Key[]>();
  readonly circles = new Map<Key, Key[]>();
  readonly missing = new Map<Key, Key>();
  protected readonly parentByKey = new Map<Key, Key>();
  readonly #project = new Map<Key, Project>();
  protected readonly goneByKey = new Map<Key, P | undefined>();
  protected readonly conflicts = new Set<Key>();
  readonly #lookup: Options<P>["deleted"];

  constructor(rows: Iterable<T>, deleted?: Options<P>["deleted"]) {
    this.#lookup = deleted;
    for (const row of rows) {
      const prior = this.rows.get(row.key);
      if (prior) {
        const a = JSON.stringify(prior), b = JSON.stringify(row);
        if (a !== b) this.conflicts.add(row.key);
        if (a <= b) continue;
      }
      this.rows.set(row.key, row);
    }
    const settled = new Set<Key>();
    for (const row of this.rows.values()) {
      if (!settled.has(row.key)) this.#place(row, settled);
      const parent = this.parentByKey.get(row.key);
      if (parent && this.rows.has(parent)) add(this.children, parent, row.key);
    }
  }

  protected deleted(key: Key) {
    if (!this.goneByKey.has(key)) this.goneByKey.set(key, this.#lookup?.(key));
    return this.goneByKey.get(key);
  }

  #place(row: Place, settled: Set<Key>) {
    if (!row.parent || settled.has(row.parent)) {
      settled.add(row.key);
      this.#inherit(row);
      return;
    }
    const path: Place[] = [];
    let at: Place | undefined = row;
    while (at && !settled.has(at.key)) {
      settled.add(at.key);
      path.push(at);
      at = at.parent ? this.rows.get(at.parent) ?? this.deleted(at.parent) : undefined;
    }
    const start = at && path.findIndex(one => one.key === at!.key);
    let cut: Key | undefined, stood: Project | null = null;
    if (start !== undefined && start >= 0) {
      const circle = path.slice(start).map(one => one.key).sort();
      cut = circle[0];
      const live = circle.filter(key => this.rows.has(key));
      for (const key of live) this.circles.set(key, live);
      const pivot = path.findIndex(one => one.key === cut);
      const from = [...path.slice(pivot), ...path.slice(start, pivot)].find(one => one.project ?? one.beforeMove);
      stood = from ? from.project ?? from.beforeMove : null;
      path.splice(start, 0, ...path.splice(pivot + 1));
    }
    while (path.length) this.#inherit(path.pop()!, cut, stood);
  }

  #inherit({ key, parent, project }: Place, cut?: Key, stood?: Project | null) {
    const up = key === cut ? null : parent;
    const known = up && this.rows.has(up);
    const above = up && (known ? up : this.parentByKey.get(up));
    if (above) this.parentByKey.set(key, above);
    if (up && !known) {
      const missing = this.goneByKey.get(up) ? this.missing.get(up) : up;
      if (missing) this.missing.set(key, missing);
    }
    const effective = project ?? (key === cut ? stood : up && this.#project.get(up));
    if (effective) this.#project.set(key, effective);
  }

  goneAbove(key: Key): P | undefined {
    const parent = this.rows.get(key)?.parent;
    return parent && !this.rows.has(parent) ? this.deleted(parent) : undefined;
  }

  parents(key: Key): Key[] {
    const path: Key[] = [];
    for (let up = this.parentByKey.get(key); up; up = this.parentByKey.get(up)) path.push(up);
    return path.reverse();
  }

  parent(key: Key): Key | null { return this.parentByKey.get(key) ?? null; }
  project(key: Key) { return this.#project.get(key) ?? null; }
}

export class TaskIndex<T extends Row, P extends Place = Place> extends TaskTree<T, P> {
  readonly dependents = new Map<Tie, Key[]>();
  readonly related = new Map<Related, Set<Related>>();
  readonly today: string;
  readonly #options: Options<P>;
  readonly #openBelow = new Set<Key>();
  readonly #mayWait = new Set<Key>();
  #read?: GraphRead;
  #ready?: Set<string>;
  #waitingSet?: Set<string>;
  #next?: Set<string>;

  constructor(rows: Iterable<T>, options: Options<P>) {
    super(rows, options.deleted);
    this.#options = options;
    this.today = options.today;
    for (const row of this.rows.values()) {
      for (const key of row.prerequisites) add(this.dependents, key, row.key);
      for (const key of row.related) {
        this.#tie(key, row.key);
        this.#tie(row.key, key);
      }
      const parent = this.parentByKey.get(row.key);
      if (!row.archived && !closed(row)) for (let at = parent; at && !this.#openBelow.has(at); at = this.parentByKey.get(at)) this.#openBelow.add(at);
    }
    const ownWait = (row: T) =>
      row.prerequisites.length > 0
      || (!!row.start && row.start > this.today)
      || this.circles.has(row.key)
      || this.missing.has(row.key)
      || this.conflicts.has(row.key)
      || !(row.status in state)
      || !!row.$?.open.some(one => one.is === "incomplete" || one.is === "unreadable");
    const waitState = new Map<Key, boolean>();
    const checkWait = (key: Key): boolean => {
      const seen = waitState.get(key);
      if (seen !== undefined) return seen;
      waitState.set(key, false);
      const row = this.rows.get(key);
      if (!row) return false;
      const up = this.parentByKey.get(key);
      const yes = ownWait(row) || (up !== undefined && checkWait(up));
      if (yes) { waitState.set(key, true); this.#mayWait.add(key); }
      return yes;
    };
    for (const key of this.rows.keys()) checkWait(key);
  }

  #tie(a: Related, b: Related) {
    const set = this.related.get(a);
    if (set) set.add(b);
    else this.related.set(a, new Set([b]));
  }

  gone(): P[] {
    for (const key of this.dependents.keys()) if (key.startsWith("task:") && !this.rows.has(key as Key)) this.deleted(key as Key);
    return [...this.goneByKey.values()].filter(one => one !== undefined);
  }

  /** Of a task, or of what a task waits for in another module. */
  title(key: string): string | undefined { return (this.rows.get(key as Key) ?? this.#options.other?.(key))?.title; }
  openBelow(key: Key) { return this.#openBelow.has(key); }

  omitted(keys: readonly Key[]) {
    const seen = new Set(keys), queue = [...keys], open: Key[] = [];
    for (const at of queue) for (const child of this.children.get(at) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const row = this.rows.get(child)!;
      if (!row.archived && !closed(row)) open.push(child);
      if (this.openBelow(child)) queue.push(child);
    }
    return open.sort();
  }

  get graph(): GraphRead {
    if (this.#read) return this.#read;
    const nodes: GraphTask[] = [], deleted = new Set<string>();
    for (const key of this.dependents.keys()) {
      if (key.startsWith("task:")) {
        if (!this.rows.has(key as Key) && this.deleted(key as Key)) deleted.add(key);
      } else {
        const tie = this.#options.other?.(key);
        if (tie) nodes.push({ id: key, state: tie.state === "open" ? "open" : tie.state === "finished" ? "done" : "dropped", planned: false });
      }
    }
    const liveCycleParent = (row: T): Key | undefined => {
      let at: Key | null | undefined = row.parent;
      const seen = new Set<Key>();
      while (at && !this.rows.has(at) && !seen.has(at)) {
        seen.add(at);
        at = this.deleted(at)?.parent ?? null;
      }
      return at && this.rows.has(at) ? at : undefined;
    };
    for (const row of this.rows.values()) {
      const { key, status, start, due, rank, prerequisites, related, estimate } = row;
      const parent = this.parentByKey.get(key) ?? (this.circles.has(key) ? liveCycleParent(row) : undefined) ?? this.missing.get(key);
      const damaged = !!row.$?.open.some(one => one.is === "incomplete" || one.is === "unreadable");
      const node: GraphTask = {
        id: key, rank: rankKey(rank, key), prerequisites, related,
        state: row.archived ? "dropped" : state[status],
        planned: status === "todo",
        ...(status === "in-review" && { accept: true }),
        conflicted: this.conflicts.has(key) || damaged,
        ...(start && { start }), ...(due && { due }), ...(parent && { parent }), ...(estimate && { estimate }),
      };
      nodes.push(node);
      if (this.conflicts.has(key)) nodes.push({ id: key, state: "open", conflicted: true });
    }
    const { today, workingDay, missingYears } = this.#options;
    return this.#read = readGraph(nodes, { today, deleted, ...workingDay && { calendar: workingDay }, ...missingYears && { missingYears } });
  }

  get ready(): ReadonlySet<string> { return this.#ready ??= new Set(this.graph.ready); }
  get next(): ReadonlySet<string> { return this.#next ??= new Set(this.graph.next().map(row => row.id)); }

  waits(key: Key): boolean {
    if (!this.#mayWait.has(key)) return false;
    return (this.#waitingSet ??= new Set(this.graph.waiting)).has(key);
  }

  isReady(key: Key): boolean {
    const row = this.rows.get(key);
    if (!row || row.archived) return false;
    if (!this.#mayWait.has(key)) return row.status === "todo";
    return this.ready.has(key);
  }

  waiting(key: Key): Waiting[] {
    if (!this.#mayWait.has(key)) return [];
    const read = this.graph.waits(key), result: Waiting[] = [];
    if (!read) return result;
    const seen = new Set<Key[]>();
    for (const { id, reason, inheritedFrom } of read.waitingFor) {
      const through = (inheritedFrom ?? null) as Key | null;
      const circle = this.circles.get(id as Key);
      if (circle && seen.has(circle)) continue;
      if (circle) seen.add(circle);
      const item = this.rows.get(id as Key) ?? this.#options.other?.(id);
      if (circle || reason === "cycle") result.push({ on: "circle", tasks: (circle ?? [id as Key]).slice(0, 20) });
      else if (!item || reason === "conflicted" || reason === "unknownState") result.push({ on: "not-here", through });
      else result.push({ on: "prerequisite", key: id as Tie, title: item.title, through });
    }
    const start = read.waitingUntil;
    if (start) result.push({ on: "start", day: start.day as Day, through: (start.inheritedFrom ?? null) as Key | null });
    return result;
  }
}

export function taskReading<T extends Row, P extends Place = DeletedPlace>(
  rows: Iterable<T>,
  options: {
    readonly today: string;
    readonly deleted?: ReadonlyMap<string, P> | undefined;
    readonly isDeleted?: ((key: Key) => boolean) | undefined;
    readonly other?: ((key: string) => Other | undefined) | undefined;
    readonly workingDay?: WorkingDay | undefined;
    readonly missingYears?: MissingYears | undefined;
  },
): TaskIndex<T, P> {
  const { today, deleted, isDeleted, other } = options;
  const calendar = options.workingDay
    ? { workingDay: options.workingDay, ...(options.missingYears && { missingYears: options.missingYears }) }
    : workingDays();
  return new TaskIndex(rows, {
    today,
    ...calendar,
    ...(deleted && { deleted: key => (!isDeleted || isDeleted(key)) ? deleted.get(key) : undefined }),
    ...(other && { other }),
  });
}
