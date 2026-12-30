import { dueTimes, taskKind, todayParts, type BoardField, type DueTime, type Field, type FilterContext, type Name, type RowSource, type TodayPart, type Value } from "../../contracts/board.ts"
import type { Seen } from "../../contracts/detail.ts"
import { projects as projectRecords, type Project, type ProjectKey } from "../../contracts/project.ts"
import { nameOfAssignee, priorities, statuses, tasks as taskRecords, type Assignee, type DeletedPlace, type Status, type Task, type TaskField, type TaskKey, type TieSources, type Waiting } from "../../contracts/task.ts"
import type { Look } from "../../kernel/index.ts"
import { authorOf } from "../../shared/author.ts"
import { addDays, localDay } from "../../shared/day.ts"
import { accepted, assigned, type Acceptance, type Wrote } from "../../shared/held.ts"
import { rankKey } from "../../shared/rank.ts"
import type { ProofSource } from "../../shared/record-credit.ts"
import { closed, notesOf, taskPeopleForDisplay, taskReading, type TaskIndex } from "../../shared/tasks.ts"
import { foldersOf } from "./belongs.ts"
import { awayNote, calledOf, type NoteFiles } from "./notes.ts"
import { Kin } from "./kin.ts"
import { guardField } from "./rows/fields.ts"
import { partOf, type ForToday } from "./today.ts"

export interface Item {
  readonly key: TaskKey
  readonly title: string
  readonly row: Task
  readonly status: Status | "archived"
  readonly parent: TaskKey | null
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
  readonly identity?: ProofSource | null | undefined
}

interface RowFacts {
  readonly assignees: () => readonly Assignee[]
  readonly who: () => readonly string[]
  readonly askedBy: () => string | null
  readonly acceptor: () => string | null
  readonly finished: () => string | null
  readonly canceled: () => string | null
}

type Index = TaskIndex<Task, DeletedPlace>
type Other = ReturnType<ReturnType<TieSources["reader"]>>

const EMPTY_ASSIGNEES: readonly Assignee[] = Object.freeze([])
const EMPTY_STRINGS: readonly string[] = Object.freeze([])
const EMPTY_WAITING: readonly Waiting[] = Object.freeze([])
const EMPTY_KEYS: readonly TaskKey[] = Object.freeze([])
const EMPTY_PATH: Item["path"] = Object.freeze([])
const EMPTY_SUBTASKS: Item["subtasks"] = Object.freeze({ done: 0, all: 0 })

export class Tasks {
  readonly rows: readonly Task[]
  readonly items: readonly Item[]
  readonly byKey: ReadonlyMap<string, Item>
  readonly #today: string
  readonly #deleted: ReadonlyMap<string, DeletedPlace>
  readonly #others: Map<string, Other>
  readonly #kin: Kin
  readonly #facts: WeakMap<Item, RowFacts>
  #index: Index | undefined

  constructor(rows: readonly Task[], asking: Asking, before?: Tasks, near?: ReadonlySet<string>) {
    const { look, today, deleted, ties } = asking, kept = near && before
    if (!near && ties?.register) rows = rows.filter(row => ties.present(row, look))
    this.rows = rows
    this.#today = today
    this.#deleted = kept ? kept.#deleted : new Map([...deleted ?? []].filter(([key]) => look.fate(taskRecords, key as TaskKey) === "deleted"))
    this.#others = kept ? kept.#others : new Map()
    this.#kin = kept ? kept.#kin : new Kin(rows, this.#deleted)
    this.#facts = kept ? kept.#facts : new WeakMap()
    const asked = near ? rows.filter(row => near.has(row.key)) : rows, other = ties?.reader(look)
    if (other) for (const row of asked) for (const key of [...row.prerequisites, ...row.related]) if (!key.startsWith("task:") && !this.#others.has(key)) this.#others.set(key, other(key))
    const index = this.#read(asked), items = itemsOf(asked, index, asking, before, !!near, this.#facts), found = new Map(items.map(item => [item.key as string, item]))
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

  next(rows: readonly Task[], asking: Asking): Tasks {
    const visible = asking.ties?.register ? rows.filter(row => asking.ties!.present(row, asking.look)) : rows
    return new Tasks(visible, asking, this, this.#kin.follow(this.rows, visible))
  }

  get index(): Index { return this.#index ??= this.#read(this.rows) }
  #read(rows: readonly Task[]): Index { return taskReading(rows, { today: this.#today, deleted: this.#deleted, other: key => this.#others.get(key) }) }

  seen(key: TaskKey): Seen<TaskKey> {
    const { title, row } = this.byKey.get(key)!
    return { key, title, revision: row.$.revision }
  }

  openBelow(key: TaskKey): readonly Seen<TaskKey>[] {
    const mine = Boolean(this.index.rows.get(key)?.$.private)
    return this.index.omitted([key]).filter(one => Boolean(this.index.rows.get(one)?.$.private) === mine).map(one => this.seen(one))
  }
}

function makeRowFacts(row: Task, look: Look, who: (id: string, wrote: Wrote, role?: "writer") => string | null): RowFacts {
  const wrote = (field: TaskField, member?: string) => look.wrote(taskRecords, row.key, field, member)
  const resolve = (id: string | null, by: Wrote | null, role?: "address") => id && by ? who(id, by, role) : null
  let assigneesCache: readonly Assignee[] | undefined
  let whoCache: readonly string[] | undefined
  let askedByCache: string | null | undefined
  let acceptorCache: string | null | undefined
  let finishedCache: string | null | undefined
  let canceledCache: string | null | undefined
  const assignees = (): readonly Assignee[] => {
    if (assigneesCache !== undefined) return assigneesCache
    if (!row.assignees.length) return assigneesCache = EMPTY_ASSIGNEES
    return assigneesCache = [...assigned(row.assignees, who, wrote, nameOfAssignee).values()].map(entry => entry.one)
  }
  const whoValues = (): readonly string[] => {
    if (whoCache !== undefined) return whoCache
    const list = assignees()
    return whoCache = list.length ? list.map(valueOf) : EMPTY_STRINGS
  }
  const askedBy = (): string | null => {
    if (askedByCache !== undefined) return askedByCache
    return askedByCache = row.askedBy ? resolve(row.askedBy, wrote("askedBy") ?? row.$.made) : null
  }
  const acceptor = (): string | null => {
    if (acceptorCache !== undefined) return acceptorCache
    const explicit = row.acceptor ? resolve(row.acceptor, wrote("acceptor"), "address") : null
    if (explicit) return acceptorCache = explicit
    const asker = askedBy()
    if (asker) return acceptorCache = asker
    const made = row.$.made, maker = authorOf(made)
    return acceptorCache = row.repeatedFrom ? resolve(row.repeatedFrom.maker, wrote("repeatedFrom")) : maker ? who(maker.person, made, "writer") : null
  }
  const finished = (): string | null => {
    if (finishedCache !== undefined) return finishedCache
    return finishedCache = row.status === "done" ? wrote("status")?.at ?? null : null
  }
  const canceled = (): string | null => {
    if (canceledCache !== undefined) return canceledCache
    return canceledCache = row.status === "canceled" ? wrote("status")?.at ?? null : null
  }
  return { assignees, who: whoValues, askedBy, acceptor, finished, canceled }
}

function itemsOf(rows: readonly Task[], index: Index, { look, me, device, workspace, today, identity }: Asking, before: Tasks | undefined, incremental: boolean, rowFactsOf: WeakMap<Item, RowFacts>): readonly Item[] {
  const whoFor = (row: Task) => taskPeopleForDisplay(me, device, { workspace, identity, private: row.$.private })
  const sees = new Map<ProjectKey, boolean>()
  const projectOf = (key: TaskKey) => {
    const project = index.project(key)
    if (project && !sees.has(project)) sees.set(project, look.get(projectRecords, project) !== undefined)
    return project && sees.get(project) ? project : null
  }
  const byKey = new Map<TaskKey, Item>()
  const ownParts = new Map<TaskKey, TodayPart | null>()
  const activeBelow = new Map<TaskKey, boolean>()
  const forToday = (item: Item): ForToday => ({
    key: item.key, parent: item.parent, status: item.row.status, archived: item.row.archived,
    get concerns() { return item.concerns },
    get acceptor() { return item.acceptor },
    get acceptance() { return item.acceptance },
    overdue: item.overdue,
    get waits() { return item.waits },
  })
  const ownPartOf = (item: Item): TodayPart | null => {
    let got = ownParts.get(item.key)
    if (got === undefined) ownParts.set(item.key, got = partOf(forToday(item), me))
    return got
  }
  const hasActiveChild = (key: TaskKey): boolean => {
    const cached = activeBelow.get(key)
    if (cached !== undefined) return cached
    let active = false
    for (const childKey of index.children.get(key) ?? []) {
      const child = byKey.get(childKey)
      if (!child) continue
      const part = ownPartOf(child)
      if ((part && part !== "later") || hasActiveChild(childKey)) {
        active = true
        break
      }
    }
    activeBelow.set(key, active)
    return active
  }
  const todayOf = (item: Item): TodayPart | null => {
    const own = ownPartOf(item)
    if (!own || own === "overdue") return own
    return hasActiveChild(item.key) ? null : own
  }

  const made = rows.map(row => {
    const prior = incremental ? before?.byKey.get(row.key) : undefined
    const rf = prior && prior.row === row ? rowFactsOf.get(prior) ?? makeRowFacts(row, look, whoFor(row)) : makeRowFacts(row, look, whoFor(row))
    const status: Item["status"] = row.archived ? "archived" : row.status
    const parent = index.parent(row.key)
    const place = rankKey(row.rank, row.key)
    const project = projectOf(row.key)
    const overdue = !row.archived && !closed(row) && !!row.due && row.due < today
    const created = row.$.made.at ?? null
    const changed = row.$.last.at ?? null
    const circle = index.circles.get(row.key) ?? EMPTY_KEYS
    let pathCache: Item["path"] | undefined
    let waitingCache: readonly Waiting[] | undefined
    let waitsCache: boolean | undefined
    let readyCache: boolean | undefined
    let acceptanceCache: Acceptance | undefined
    let subtasksCache: Item["subtasks"] | undefined
    let concernsCache: readonly string[] | undefined
    let todayCache: TodayPart | null | undefined
    let goneAboveCache: string | null | undefined
    const getAcceptance = (): Acceptance => acceptanceCache ??= accepted(row, index.openBelow(row.key))
    const item: Item = {
      key: row.key,
      title: row.title,
      row,
      status,
      parent,
      place,
      get path() {
        if (pathCache !== undefined) return pathCache
        const parents = index.parents(row.key)
        return pathCache = parents.length ? parents.map(key => ({ key, title: index.rows.get(key)!.title, project: projectOf(key) })) : EMPTY_PATH
      },
      project,
      due: row.due,
      get finished() { return rf.finished() },
      get canceled() { return rf.canceled() },
      get waiting() {
        if (waitingCache !== undefined) return waitingCache
        return waitingCache = closed(row) || row.archived ? EMPTY_WAITING : index.waiting(row.key)
      },
      get waits() {
        if (waitsCache !== undefined) return waitsCache
        if (waitingCache !== undefined) return waitsCache = waitingCache.length > 0
        return waitsCache = closed(row) || row.archived ? false : index.waits(row.key)
      },
      get ready() {
        if (readyCache !== undefined) return readyCache
        return readyCache = !row.archived && index.isReady(row.key)
      },
      overdue,
      get acceptance() { return getAcceptance() },
      get acceptor() { return rf.acceptor() },
      get askedBy() { return rf.askedBy() },
      get subtasks() {
        if (subtasksCache !== undefined) return subtasksCache
        const childKeys = index.children.get(row.key)
        if (!childKeys?.length) return subtasksCache = EMPTY_SUBTASKS
        let all = 0, done = 0
        for (const key of childKeys) {
          const child = index.rows.get(key)!
          if (child.archived || child.status === "canceled") continue
          all += 1
          if (child.status === "done") done += 1
        }
        return subtasksCache = all ? { done, all } : EMPTY_SUBTASKS
      },
      created,
      changed,
      get assignees() { return rf.assignees() },
      get who() { return rf.who() },
      get concerns() {
        if (concernsCache !== undefined) return concernsCache
        if (row.archived) return concernsCache = EMPTY_STRINGS
        const list = rf.assignees(), acc = getAcceptance()
        const people = new Set(list.map(one => String(one.person)))
        if (acc === "asked" || acc === "again" || !people.size) {
          const accepts = rf.acceptor()
          if (accepts) people.add(accepts)
        }
        return concernsCache = people.size ? [...people] : EMPTY_STRINGS
      },
      get today() {
        if (todayCache !== undefined) return todayCache
        return todayCache = todayOf(item)
      },
      circle,
      get goneAbove() {
        if (goneAboveCache !== undefined) return goneAboveCache
        return goneAboveCache = index.goneAbove(row.key)?.title ?? null
      },
    }
    rowFactsOf.set(item, rf)
    byKey.set(row.key, item)
    return item
  })

  if (!before) return made
  return made.map(item => {
    const old = before.byKey.get(item.key)
    if (!old || old.row !== item.row) return item
    return incremental ? (sameRelational(old, item) ? old : item) : (factsOf(old) === factsOf(item) ? old : item)
  })
}

const sameRelational = (a: Item, b: Item): boolean =>
  a.parent === b.parent
  && a.project === b.project
  && a.waits === b.waits
  && a.ready === b.ready
  && a.acceptance === b.acceptance
  && a.goneAbove === b.goneAbove
  && a.subtasks.done === b.subtasks.done
  && a.subtasks.all === b.subtasks.all
  && a.today === b.today
  && JSON.stringify(a.circle) === JSON.stringify(b.circle)
  && JSON.stringify(a.path) === JSON.stringify(b.path)
  && JSON.stringify(a.waiting) === JSON.stringify(b.waiting)

const factsOf = ({ row: _, ...facts }: Item) => JSON.stringify(facts)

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
  readonly known: readonly Assignee[] | (() => readonly Assignee[])
}

export const fold = (words: string) => words.normalize("NFKC").toLowerCase()
/** Whether every word that was typed stands somewhere in this text, which has been folded. */
export const holdsAll = (folded: string, search: string) => fold(search).split(/\s+/).every(word => folded.includes(word))
interface Choice { readonly value: string; readonly label: string }

export function sourceOf({ say, person, personOf = id => id, notes, items = [], projects, known }: Naming, { me, today, workspace }: Pick<Asking, "me" | "today" | "workspace">): RowSource<Item> {
  const names = new Map<string, string>(projects.map(one => [one.key, one.name])), hay = new WeakMap<Item, string>()
  const words = (options: Readonly<Record<string, Name>>) => Object.entries(options).map(([value, name]) => ({ value, label: say(name) }))
  const plain = (read: (item: Item) => Value | readonly Value[], more: Partial<Field<Item>> = {}): Field<Item> => ({ read, ...more })
  const moment = (at: (item: Item) => string | null) => plain(item => { const found = at(item); return found && localDay(found) }, { order: at })
  const none = (field: "status" | "due" | "project" | "files" | "tags" | "acceptor" | "parents" | "start" | "askedBy") => say(taskKind.fields[field].none)
  const about = new WeakMap<Item, readonly string[]>(), notesIn = (item: Item) => {
    let found = about.get(item)
    if (!found) about.set(item, found = [...new Set(notesOf(item.row).map(key => notes?.keyOf(key) ?? key))])
    return found
  }
  const getKnown = typeof known === "function" ? known : () => known
  let myAgentsCache: readonly string[] | undefined
  const getMyAgents = (): readonly string[] => {
    if (myAgentsCache !== undefined) return myAgentsCache
    if (Array.isArray(known)) return myAgentsCache = known.filter(one => one.to === "agent" && one.person === me).map(valueOf)
    const found = new Set<string>()
    for (const item of items) {
      if (!item.row.assignees.some(one => one.to === "agent")) continue
      for (const one of item.assignees) if (one.to === "agent" && one.person === me) found.add(valueOf(one))
    }
    return myAgentsCache = [...found]
  }
  const context: FilterContext = {
    me,
    today,
    get myAgents() { return getMyAgents() },
    weekStartsOn: 1,
  }
  const week = weekOf(today)
  let gathered: { readonly people: readonly Choice[]; readonly parents: readonly Choice[]; readonly tags: readonly Choice[]; readonly files: readonly Choice[] } | undefined
  const gather = () => {
    if (gathered) return gathered
    const people = new Map<string, string>(getKnown().filter(one => one.to === "person").map(one => [one.person, person(one)])), parents = new Map<string, string>(), tags = new Set<string>(), files = new Set<string>()
    for (const item of items) {
      const { key, title, acceptor, askedBy, subtasks, row } = item
      for (const id of [acceptor, askedBy]) if (id && !people.has(id)) people.set(id, personOf(id))
      if (subtasks.all > 0) parents.set(key, title)
      for (const tag of row.tags) tags.add(tag)
      for (const file of notesIn(item)) files.add(file)
    }
    const choices = (all: Iterable<readonly [string, string]>): Choice[] => Array.from(all, ([value, label]) => ({ value, label }))
    return gathered = { people: choices(people), parents: choices(parents), tags: choices([...tags].sort().map(tag => [tag, tag])), files: choices(calledOf(files, notes ?? { pathOf: () => null }, say(awayNote))) }
  }
  const found = (of: keyof ReturnType<typeof gather>, read: (item: Item) => Value | readonly Value[], more: Partial<Field<Item>>) =>
    Object.defineProperty(plain(read, more), "values", { enumerable: true, get: () => gather()[of] })
  let assigneeChoices: readonly Choice[] | undefined
  const assigneesField = guardField(
    Object.defineProperty(
      plain(item => item.who, { writable: true, multiple: true, none: say(taskKind.fields.assignees[workspace === "solo" ? "noneAlone" : "none"]) }),
      "values",
      { enumerable: true, get: () => assigneeChoices ??= getKnown().map(one => ({ value: valueOf(one), label: person(one) })) },
    ),
    (item, resolved) =>
      !Array.isArray(resolved)
      || !resolved.every(v => typeof v === "string" && v.includes("/"))
      || item.row.assignees.some(one => one.to === "agent"),
  )
  const fields: Record<BoardField, Field<Item>> = {
    title: plain(item => item.title),
    status: plain(item => item.status, { writable: true, values: [...words(statuses), { value: "archived", label: say(archived) }], none: none("status") }),
    due: plain(item => item.due, { none: none("due") }),
    assignees: assigneesField,
    project: plain(item => item.project, { writable: true, none: none("project"), values: projects.map(one => ({ value: one.key, label: one.name })) }),
    priority: plain(item => item.row.priority, { writable: true, values: words(priorities).reverse() }),
    waits: plain(item => item.waits),
    folder: plain(item => [...new Set(notesIn(item).flatMap(note => foldersOf(notes?.pathOf(note) ?? "")))], { multiple: true }),
    files: found("files", notesIn, { multiple: true, none: none("files") }),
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
  for (const item of items) {
    if (!item.row.assignees.length) continue
    if (workspace === "solo" && !item.row.assignees.some(one => one.to === "agent")) continue
    for (const one of item.assignees) if (workspace === "team" || one.to === "agent") found.set(valueOf(one), one)
  }
  return [...found.values()]
}

export const closedAt = ({ finished, canceled }: Item): string | null => finished ?? canceled

const WEEK = 7
const weekOf = (today: string) => addDays(today, WEEK - 1)
export function dueTimeOf({ row, due, overdue }: Pick<Item, "row" | "due" | "overdue">, today: string, week = weekOf(today)): DueTime | null {
  if (closed(row)) return null
  return !due ? "none" : overdue ? "overdue" : due === today ? "today" : due <= week ? "week" : "later"
}

export function whenOf(item: Item, today: string): "overdue" | "week" | "later" | "none" | "just" | "before" {
  const at = closedAt(item)
  if (closed(item.row)) return at && localDay(at) >= addDays(today, 1 - WEEK) ? "just" : "before"
  return !item.due ? "none" : item.overdue ? "overdue" : item.due < today ? "before" : item.due <= addDays(today, WEEK - 1) ? "week" : "later"
}
