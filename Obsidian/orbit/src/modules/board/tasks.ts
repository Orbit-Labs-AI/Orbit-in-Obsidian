import { dueTimes, taskKind, todayParts, type BoardField, type DueTime, type Field, type FilterContext, type Name, type RowSource, type TodayPart, type Value } from "../../contracts/board.ts"
import type { Seen } from "../../contracts/detail.ts"
import { projects as projectRecords, type Project, type ProjectKey } from "../../contracts/project.ts"
import { nameOfAssignee, priorities, statuses, tasks as taskRecords, type Assignee, type DeletedPlace, type Status, type Task, type TaskKey, type TieSources, type Waiting } from "../../contracts/task.ts"
import type { Look } from "../../kernel/index.ts"
import { addDays, localDay } from "../../shared/day.ts"
import { accepted, acceptorOf, concerns, heldOf, identities, type Acceptance } from "../../shared/held.ts"
import { closed, notesOf, taskReading, type TaskIndex } from "../../shared/tasks.ts"
import { foldersOf } from "./belongs.ts"
import { awayNote, calledOf, type NoteFiles } from "./notes.ts"
import { partsOfToday } from "./today.ts"

export interface Item {
  readonly key: TaskKey
  readonly title: string
  readonly row: Task
  readonly status: Status | "archived"
  readonly parent: TaskKey | null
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

export class Tasks {
  readonly items: readonly Item[]
  readonly index: TaskIndex<Task, DeletedPlace>
  readonly byKey: ReadonlyMap<string, Item>

  constructor(rows: readonly Task[], { look, me, device, workspace, today, deleted, ties }: Asking, before?: Tasks) {
    if (ties?.register) rows = rows.filter(row => ties.present(row, look))
    const index = this.index = taskReading(rows, { today, deleted, isDeleted: key => look.fate(taskRecords, key) === "deleted", ...ties && { other: ties.reader(look) } }), who = identities(workspace, me, device)
    const sees = new Map<ProjectKey, boolean>(), projectOf = (key: TaskKey) => {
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
        key: row.key, title: row.title, row, status, parent: path.at(-1)?.key ?? null, path, project: projectOf(row.key), due: row.due,
        finished: row.status === "done" ? look.wrote(taskRecords, row.key, "status")?.at ?? null : null,
        canceled: row.status === "canceled" ? look.wrote(taskRecords, row.key, "status")?.at ?? null : null,
        waiting, waits: waiting.length > 0, ready: !row.archived && index.ready.has(row.key), overdue: !row.archived && !closed(row) && !!row.due && row.due < today,
        acceptance, acceptor: acceptorOf(held), askedBy: held.askedBy, subtasks: { done: kids.filter(child => child.status === "done").length, all: kids.length },
        created: row.$.made.at ?? null, changed: row.$.last.at ?? null,
        assignees: held.assignees, who: held.assignees.map(valueOf), concerns: concerns({ ...held, acceptance }), circle: index.circles.get(row.key) ?? [], goneAbove: index.goneAbove(row.key)?.title ?? null,
      }
    })
    const parts = partsOfToday(found.map(one => ({ ...one, status: one.row.status, archived: one.row.archived })), me)
    this.items = found.map(one => {
      const item: Item = { ...one, today: parts.get(one.key) ?? null }, old = before?.byKey.get(one.key)
      return old && old.row === item.row && factsOf(old) === factsOf(item) ? old : item
    })
    this.byKey = new Map(this.items.map(item => [item.key, item]))
  }

  seen(key: TaskKey): Seen<TaskKey> {
    const row = this.index.rows.get(key)!
    return { key, title: row.title, revision: row.$.revision }
  }

  openBelow(key: TaskKey): readonly Seen<TaskKey>[] {
    const mine = Boolean(this.index.rows.get(key)?.$.private)
    return this.index.omitted([key]).filter(one => Boolean(this.index.rows.get(one)?.$.private) === mine).map(one => this.seen(one))
  }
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
  readonly notes?: NoteFiles
  readonly items?: readonly Item[]
  readonly projects: readonly Project[]
  readonly known: readonly Assignee[]
}

export const fold = (words: string) => words.normalize("NFKC").toLowerCase()
/** Whether every word that was typed stands somewhere in this text, which has been folded. */
export const holdsAll = (folded: string, search: string) => fold(search).split(/\s+/).every(word => folded.includes(word))

export function sourceOf({ say, person, personOf = id => id, notes, items = [], projects, known }: Naming, { me, today, workspace }: Pick<Asking, "me" | "today" | "workspace">): RowSource<Item> {
  const names = new Map<string, string>(projects.map(one => [one.key, one.name])), hay = new WeakMap<Item, string>()
  const words = (options: Readonly<Record<string, Name>>) => Object.entries(options).map(([value, name]) => ({ value, label: say(name) }))
  const plain = (read: (item: Item) => Value | readonly Value[], more: Partial<Field<Item>> = {}): Field<Item> => ({ read, ...more })
  const moment = (at: (item: Item) => string | null) => plain(item => { const found = at(item); return found && localDay(found) }, { order: at })
  const none = (field: "status" | "due" | "project" | "files" | "tags" | "acceptor" | "parents" | "start" | "askedBy") => say(taskKind.fields[field].none)
  const context: FilterContext = { me, today, myAgents: known.filter(one => one.to === "agent" && one.person === me).map(valueOf), weekStartsOn: 1 }
  const people = new Map<string, string>(known.filter(one => one.to === "person").map(one => [one.person, person(one)]))
  const about = new WeakMap<Item, readonly string[]>(), notesIn = (item: Item) => {
    let found = about.get(item)
    if (!found) about.set(item, found = [...new Set(notesOf(item.row).map(key => notes?.keyOf(key) ?? key))])
    return found
  }
  const parentValues = new Map<string, string>(), tagSet = new Set<string>(), noted = new Set<string>()
  for (const item of items) {
    if (item.acceptor && !people.has(item.acceptor)) people.set(item.acceptor, personOf(item.acceptor))
    if (item.askedBy && !people.has(item.askedBy)) people.set(item.askedBy, personOf(item.askedBy))
    if (item.subtasks.all > 0) parentValues.set(item.key, item.title)
    for (const tag of item.row.tags) tagSet.add(tag)
    for (const note of notesIn(item)) noted.add(note)
  }
  const personList = [...people.entries()].map(([value, label]) => ({ value, label }))
  const fields: Record<BoardField, Field<Item>> = {
    title: plain(item => item.title),
    status: plain(item => item.status, { writable: true, values: [...words(statuses), { value: "archived", label: say(archived) }], none: none("status") }),
    due: plain(item => item.due, { none: none("due") }),
    assignees: plain(item => item.who, { writable: true, multiple: true, none: say(taskKind.fields.assignees[workspace === "solo" ? "noneAlone" : "none"]), values: known.map(one => ({ value: valueOf(one), label: person(one) })) }),
    project: plain(item => item.project, { writable: true, none: none("project"), values: projects.map(one => ({ value: one.key, label: one.name })) }),
    priority: plain(item => item.row.priority, { writable: true, values: words(priorities).reverse() }),
    waits: plain(item => item.waits),
    folder: plain(item => [...new Set(notesIn(item).flatMap(note => foldersOf(notes?.pathOf(note) ?? "")))], { multiple: true }),
    files: plain(notesIn, { multiple: true, none: none("files"), values: [...calledOf(noted, notes ?? { pathOf: () => null }, say(awayNote))].map(([value, label]) => ({ value, label })) }),
    tags: plain(item => item.row.tags, { multiple: true, none: none("tags"), values: [...tagSet].sort().map(value => ({ value, label: value })) }),
    subtasks: plain(item => item.subtasks.all),
    acceptor: plain(item => item.acceptor, { none: none("acceptor"), values: personList }),
    parents: plain(item => item.parent, { writable: true, none: none("parents"), values: [...parentValues.entries()].map(([value, label]) => ({ value, label })) }),
    start: plain(item => item.row.start, { none: none("start") }),
    estimate: plain(item => item.row.estimate, { sum: true }),
    askedBy: plain(item => item.askedBy, { none: none("askedBy"), values: personList }),
    created: moment(item => item.created),
    changed: moment(item => item.changed),
    finished: moment(item => item.finished),
    rank: plain(item => item.row.rank, { writable: true }),
    ready: plain(item => item.ready),
    overdue: plain(item => item.overdue),
    when: plain(item => dueTimeOf(item, today), { values: words(dueTimes) }),
    repeat: plain(item => !!item.row.repeat),
    concerns: plain(item => item.concerns, { multiple: true }),
    today: plain(item => item.today, { values: words(todayParts) }),
  }
  const shown = Object.fromEntries(Object.entries(fields).filter(([name]) => workspace === "team" || !("for" in taskKind.fields[name as BoardField]))) as Record<string, Field<Item>>
  return {
    id: item => item.key, parent: item => item.parent, context, fields: shown, finished: "finished", reparent: true,
    states: { done: { status: ["done"] }, canceled: { status: ["canceled"] }, archived: { status: ["archived"] } },
    match(item, search) {
      let words = hay.get(item)
      if (words === undefined) hay.set(item, words = fold([item.title, ...item.row.tags, item.project ? names.get(item.project) ?? "" : ""].join("\n")))
      return holdsAll(words, search)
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
export function dueTimeOf({ row, due, overdue }: Pick<Item, "row" | "due" | "overdue">, today: string): DueTime | null {
  if (closed(row)) return null
  return !due ? "none" : overdue ? "overdue" : due === today ? "today" : due <= addDays(today, WEEK - 1) ? "week" : "later"
}
/** Today is one of the seven days on either side, as in a filter by the last or the next seven. */
export function whenOf(item: Item, today: string): "overdue" | "week" | "later" | "none" | "just" | "before" {
  const at = closedAt(item)
  if (closed(item.row)) return at && localDay(at) >= addDays(today, 1 - WEEK) ? "just" : "before"
  return !item.due ? "none" : item.overdue ? "overdue" : item.due < today ? "before" : item.due <= addDays(today, WEEK - 1) ? "week" : "later"
}
