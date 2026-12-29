import { dueTimes, taskKind, todayParts, type BoardField, type DueTime, type Field, type FilterContext, type Name, type RowSource, type TodayPart, type Value } from "../../contracts/board.ts"
import type { Seen } from "../../contracts/detail.ts"
import { projects as projectRecords, type Project, type ProjectKey } from "../../contracts/project.ts"
import { nameOfAssignee, priorities, statuses, tasks as taskRecords, type Assignee, type DeletedPlace, type Status, type Task, type TaskKey, type TieSources, type Waiting } from "../../contracts/task.ts"
import type { Look } from "../../kernel/index.ts"
import { addDays, localDay } from "../../shared/day.ts"
import { accepted, acceptorOf, concerns, heldOf, identities, type Acceptance } from "../../shared/held.ts"
import { rankKey } from "../../shared/rank.ts"
import { closed, taskReading, type TaskIndex } from "../../shared/tasks.ts"
import { Kin } from "./kin.ts"
import { partsOfToday } from "./today.ts"

export interface Item {
  readonly key: TaskKey
  readonly title: string
  readonly row: Task
  readonly status: Status | "archived"
  readonly parent: TaskKey | null
  /** By this one it stands in the order that is made by hand. */
  readonly place: string
  readonly path: readonly { readonly key: TaskKey; readonly title: string; readonly project: ProjectKey | null }[]
  readonly project: ProjectKey | null
  readonly due: string | null
  readonly finished: string | null
  readonly canceled: string | null
  readonly waiting: readonly Waiting[]
  readonly waits: boolean
  readonly ready: boolean
  readonly overdue: boolean
  readonly acceptance: Acceptance
  readonly acceptor: string | null
  readonly askedBy: string | null
  readonly subtasks: { readonly done: number; readonly all: number }
  readonly created: string | null
  readonly changed: string | null
  readonly assignees: readonly Assignee[]
  readonly who: readonly string[]
  readonly concerns: readonly string[]
  readonly today: TodayPart | null
  readonly circle: readonly TaskKey[]
  readonly goneAbove: string | null
}

export interface Asking {
  readonly look: Look
  readonly me: string
  readonly device: string
  readonly workspace: "solo" | "team"
  readonly today: string
  readonly ties?: TieSources
  readonly deleted?: ReadonlyMap<string, DeletedPlace>
}

type Index = TaskIndex<Task, DeletedPlace>
type Other = ReturnType<ReturnType<TieSources["reader"]>>

export class Tasks {
  readonly rows: readonly Task[]
  readonly items: readonly Item[]
  readonly byKey: ReadonlyMap<string, Item>
  readonly #today: string
  readonly #deleted: ReadonlyMap<string, DeletedPlace>
  readonly #others: Map<string, Other>
  readonly #kin: Kin
  #index: Index | undefined

  /** With `near` only those are read, the others stay the items of `before`: that is for `next` alone. */
  constructor(rows: readonly Task[], asking: Asking, before?: Tasks, near?: ReadonlySet<string>) {
    const { look, today, deleted, ties } = asking, kept = near && before
    this.rows = rows
    this.#today = today
    this.#deleted = kept ? kept.#deleted : new Map([...deleted ?? []].filter(([key]) => look.fate(taskRecords, key as TaskKey) === "deleted"))
    this.#others = kept ? kept.#others : new Map()
    this.#kin = kept ? kept.#kin : new Kin(rows, this.#deleted)
    const asked = near ? rows.filter(row => near.has(row.key)) : rows, other = ties?.reader(look)
    if (other) for (const row of asked) for (const key of [...row.prerequisites, ...row.related]) if (!key.startsWith("task:") && !this.#others.has(key)) this.#others.set(key, other(key))
    const index = this.#read(asked), items = itemsOf(asked, index, asking, before), found = new Map(items.map(item => [item.key as string, item]))
    if (!kept) {
      this.#index = index
      this.items = items
      this.byKey = found
      return
    }
    const byKey = new Map(kept.byKey)
    for (const key of near) if (!found.has(key)) byKey.delete(key)
    for (const [key, item] of found) byKey.set(key, item)
    this.byKey = byKey
    this.items = rows.map(row => byKey.get(row.key)!)
  }

  /** After a change of the records alone, by the same person on the same day, with the same rights, projects, decisions and trash. */
  next(rows: readonly Task[], asking: Asking): Tasks { return new Tasks(rows, asking, this, this.#kin.follow(this.rows, rows)) }

  /** All relations at once, for whoever asks across them. */
  get index(): Index { return this.#index ??= this.#read(this.rows) }
  #read(rows: readonly Task[]): Index { return taskReading(rows, { today: this.#today, deleted: this.#deleted, other: key => this.#others.get(key) }) }

  seen(key: TaskKey): Seen<TaskKey> {
    const { title, row } = this.byKey.get(key)!
    return { key, title, revision: row.$.revision }
  }

  openBelow(key: TaskKey): readonly Seen<TaskKey>[] { return this.index.omitted([key]).map(one => this.seen(one)) }
}

function itemsOf(rows: readonly Task[], index: Index, { look, me, device, workspace, today }: Asking, before: Tasks | undefined): readonly Item[] {
  const who = identities(workspace, me, device), sees = new Map<ProjectKey, boolean>()
  const projectOf = (key: TaskKey) => {
    const project = index.project(key)
    if (project && !sees.has(project)) sees.set(project, look.get(projectRecords, project) !== undefined)
    return project && sees.get(project) ? project : null
  }
  const found = rows.map(row => {
    const held = heldOf(row, who, (field, member) => look.wrote(taskRecords, row.key, field, member), nameOfAssignee)
    const acceptance = accepted(row, index.openBelow(row.key)), waiting = closed(row) || row.archived ? [] : index.waiting(row.key)
    const status: Item["status"] = row.archived ? "archived" : row.status, path = index.parents(row.key).map(key => ({ key, title: index.rows.get(key)!.title, project: projectOf(key) }))
    const kids = (index.children.get(row.key) ?? []).map(key => index.rows.get(key)!).filter(child => !child.archived && child.status !== "canceled")
    return {
      key: row.key, title: row.title, row, status, parent: path.at(-1)?.key ?? null, place: rankKey(row.rank, row.key), path, project: projectOf(row.key), due: row.due,
      finished: row.status === "done" ? look.wrote(taskRecords, row.key, "status")?.at ?? null : null,
      canceled: row.status === "canceled" ? look.wrote(taskRecords, row.key, "status")?.at ?? null : null,
      waiting, waits: waiting.length > 0, ready: !row.archived && index.ready.has(row.key), overdue: !row.archived && !closed(row) && !!row.due && row.due < today,
      acceptance, acceptor: acceptorOf(held), askedBy: held.askedBy, subtasks: { done: kids.filter(child => child.status === "done").length, all: kids.length },
      created: row.$.made.at ?? null, changed: row.$.last.at ?? null,
      assignees: held.assignees, who: held.assignees.map(valueOf), concerns: concerns({ ...held, acceptance }), circle: index.circles.get(row.key) ?? [], goneAbove: index.goneAbove(row.key)?.title ?? null,
    }
  })
  const parts = partsOfToday(found.map(({ key, parent, row, concerns, acceptor, acceptance, overdue, waits }) => ({ key, parent, status: row.status, archived: row.archived, concerns, acceptor, acceptance, overdue, waits })), me)
  return found.map(one => {
    const item: Item = { ...one, today: parts.get(one.key) ?? null }, old = before?.byKey.get(one.key)
    return old && old.row === item.row && factsOf(old) === factsOf(item) ? old : item
  })
}

const factsOf = ({ row: _, ...facts }: Item) => JSON.stringify(facts)

/** An agent is known by whose it is and its name, since two people may both have one of that name. */
export const valueOf = (one: Assignee): string => one.to === "agent" ? `${one.person}/${one.agent}` : one.person
export function sharedNames(known: readonly Assignee[]): ReadonlySet<string> {
  const owners = new Map<string, string>(), shared = new Set<string>()
  for (const one of known) if (one.to === "agent") { if ((owners.get(one.agent) ?? one.person) !== one.person) shared.add(one.agent); owners.set(one.agent, one.person) }
  return shared
}

export interface Naming {
  readonly say: (name: Name) => string
  readonly person: (one: Assignee) => string
  readonly personOf?: (id: string) => string
  readonly fileOf?: (key: string) => string
  readonly items?: readonly Item[]
  readonly projects: readonly Project[]
  readonly known: readonly Assignee[]
}

const fold = (words: string) => words.normalize("NFKC").toLowerCase()
interface Choice { readonly value: string; readonly label: string }

export function sourceOf({ say, person, personOf = id => id, fileOf = key => key, items = [], projects, known }: Naming, { me, today, workspace }: Pick<Asking, "me" | "today" | "workspace">): RowSource<Item> & { readonly choicesReady: boolean } {
  const names = new Map<string, string>(projects.map(one => [one.key, one.name])), hay = new WeakMap<Item, string>()
  const words = (options: Readonly<Record<string, Name>>) => Object.entries(options).map(([value, name]) => ({ value, label: say(name) }))
  const plain = (read: (item: Item) => Value | readonly Value[], more: Partial<Field<Item>> = {}): Field<Item> => ({ read, ...more })
  const moment = (at: (item: Item) => string | null) => plain(item => { const found = at(item); return found && localDay(found) }, { order: at })
  const none = (field: "status" | "due" | "project" | "files" | "tags" | "acceptor" | "parents" | "start" | "askedBy") => say(taskKind.fields[field].none)
  const context: FilterContext = { me, today, myAgents: known.filter(one => one.to === "agent" && one.person === me).map(valueOf), weekStartsOn: 1 }
  const week = weekOf(today)
  /** What stands in the items is gathered when somebody asks for the values of such a field, and once for all of them. */
  let gathered: { readonly people: readonly Choice[]; readonly parents: readonly Choice[]; readonly tags: readonly Choice[]; readonly files: readonly Choice[] } | undefined
  const gather = () => {
    if (gathered) return gathered
    const people = new Map<string, string>(known.filter(one => one.to === "person").map(one => [one.person, person(one)])), parents = new Map<string, string>(), tags = new Set<string>(), files = new Map<string, string>()
    for (const { key, title, acceptor, askedBy, subtasks, row } of items) {
      for (const id of [acceptor, askedBy]) if (id && !people.has(id)) people.set(id, personOf(id))
      if (subtasks.all > 0) parents.set(key, title)
      for (const tag of row.tags) tags.add(tag)
      for (const file of row.files) if (!files.has(file)) files.set(file, fileOf(file))
    }
    const choices = (all: Iterable<readonly [string, string]>): Choice[] => Array.from(all, ([value, label]) => ({ value, label }))
    return gathered = { people: choices(people), parents: choices(parents), tags: choices([...tags].sort().map(tag => [tag, tag])), files: choices(files) }
  }
  const found = (of: keyof ReturnType<typeof gather>, read: (item: Item) => Value | readonly Value[], more: Partial<Field<Item>>) =>
    Object.defineProperty(plain(read, more), "values", { enumerable: true, get: () => gather()[of] })
  const fields: Record<BoardField, Field<Item>> = {
    title: plain(item => item.title),
    status: plain(item => item.status, { writable: true, values: [...words(statuses), { value: "archived", label: say(archived) }], none: none("status") }),
    due: plain(item => item.due, { none: none("due") }),
    assignees: plain(item => item.who, { writable: true, multiple: true, none: say(taskKind.fields.assignees[workspace === "solo" ? "noneAlone" : "none"]), values: known.map(one => ({ value: valueOf(one), label: person(one) })) }),
    project: plain(item => item.project, { writable: true, none: none("project"), values: projects.map(one => ({ value: one.key, label: one.name })) }),
    priority: plain(item => item.row.priority, { writable: true, values: words(priorities).reverse() }),
    waits: plain(item => item.waits),
    files: found("files", item => item.row.files, { multiple: true, none: none("files") }),
    tags: found("tags", item => item.row.tags, { multiple: true, none: none("tags") }),
    subtasks: plain(item => item.subtasks.all),
    acceptor: found("people", item => item.acceptor, { none: none("acceptor") }),
    parents: found("parents", item => item.parent, { writable: true, none: none("parents") }),
    start: plain(item => item.row.start, { none: none("start") }),
    estimate: plain(item => item.row.estimate, { sum: true }),
    askedBy: found("people", item => item.askedBy, { none: none("askedBy") }),
    created: moment(item => item.created),
    changed: moment(item => item.changed),
    finished: moment(item => item.finished),
    rank: plain(item => item.row.rank, { writable: true, order: item => item.place }),
    ready: plain(item => item.ready),
    overdue: plain(item => item.overdue),
    when: plain(item => dueTimeOf(item, today, week), { values: words(dueTimes) }),
    repeat: plain(item => !!item.row.repeat),
    concerns: plain(item => item.concerns, { multiple: true }),
    today: plain(item => item.today, { values: words(todayParts) }),
  }
  const shown = Object.fromEntries(Object.entries(fields).filter(([name]) => workspace === "team" || !("for" in taskKind.fields[name as BoardField]))) as Record<string, Field<Item>>
  return {
    get choicesReady() { return gathered !== undefined },
    id: item => item.key, parent: item => item.parent, context, fields: shown, finished: "finished", reparent: true,
    states: { done: { status: ["done"] }, canceled: { status: ["canceled"] }, archived: { status: ["archived"] } },
    match(item, search) {
      let words = hay.get(item)
      if (words === undefined) hay.set(item, words = fold([item.title, ...item.row.tags, item.project ? names.get(item.project) ?? "" : ""].join("\n")))
      return fold(search).split(/\s+/).every(word => words.includes(word))
    },
  }
}

export const archived: Name = { zh: "已归档", en: "Archived" }

export function knownIn(items: readonly Item[], me: string, workspace: "solo" | "team"): Assignee[] {
  const found = new Map<string, Assignee>()
  if (workspace === "team") found.set(me, { to: "person", person: me })
  for (const item of items) for (const one of item.assignees) if (workspace === "team" || one.to === "agent") found.set(valueOf(one), one)
  return [...found.values()]
}

/** When it was closed, one way or the other, also in the archive; the field Finished tells only of what is done. */
export const closedAt = ({ finished, canceled }: Item): string | null => finished ?? canceled

const WEEK = 7
const weekOf = (today: string) => addDays(today, WEEK - 1)
export function dueTimeOf({ row, due, overdue }: Pick<Item, "row" | "due" | "overdue">, today: string, week = weekOf(today)): DueTime | null {
  if (closed(row)) return null
  return !due ? "none" : overdue ? "overdue" : due === today ? "today" : due <= week ? "week" : "later"
}
/** Today is one of the seven days on either side, as in a filter by the last or the next seven. */
export function whenOf(item: Item, today: string): "overdue" | "week" | "later" | "none" | "just" | "before" {
  const at = closedAt(item)
  if (closed(item.row)) return at && localDay(at) >= addDays(today, 1 - WEEK) ? "just" : "before"
  return !item.due ? "none" : item.overdue ? "overdue" : item.due < today ? "before" : item.due <= addDays(today, WEEK - 1) ? "week" : "later"
}
