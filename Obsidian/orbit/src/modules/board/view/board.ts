import { looks, refusals, taskKind, updateLook, type BoardView, type Chip, type Filter, type ItemRow, type Layout, type Name, type RowSource, type Tally, type TodayPart } from "../../../contracts/board.ts"
import { items as itemPages, type Act, type ItemCode, type ItemNow, type Step } from "../../../contracts/detail.ts"
import { act, amongOf, openItem, openNew, sends, showing, type Send } from "../../../contracts/detail.ts"
import { projects as projectRecords, type Project } from "../../../contracts/project.ts"
import { deletedPlaces, listDeleted, restoreTask, statuses, taskFields, taskItem, tasks as taskRecords, TieSources, type Assignee, type DeletedPlace, type InTrash, type Status, type Task, type TaskKey } from "../../../contracts/task.ts"
import { Refusal, undo, type ActId, type Revision, type Screen, type Stay } from "../../../kernel/index.ts"
import { stayedInTrash } from "../../../shared/tasks.ts"
import { derived, fill, state, toast, type From, type Live, type State, type Surface, type Widths, type Words } from "../../../ui/index.ts"
import { askedOf, countedIn, layoutOf, lookOf } from "../looks.ts"
import { asAct, dropOf } from "../moves.ts"
import { planDrop } from "../rows/drop.ts"
import { boardRows, tally, type BoardRows } from "../rows/rows.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Item } from "../tasks.ts"

export type Row = ItemRow<Item>
export type Verdict = Words | { readonly refused: Words }
type RevisionOf = (key: TaskKey) => Revision
export type Came = "done" | "changed" | "refused"

const SAVE_MS = 250, CHIPS: Readonly<Record<string, Chip>> = taskKind.chips
export const pair = (name: Name): Words => [name.zh, name.en]
const words = {
  undo: ["撤销", "Undo"], undone: ["已撤销", "Undone"], notBack: ["没有撤销：{why}", "Nothing taken back: {why}"], some: ["有些内容", "Some of it"],
  kept: ["已撤销；{fields}之后又被改过，没有动", "Undone; {fields}: changed since then and left as it is"], nothingBack: ["没有撤销：{fields}之后又被改过", "Nothing taken back: {fields} has been changed since"],
  changed: ["“{title}”刚被改过，这次没有动它，请再看一眼", "{title} has just been changed, so nothing was done; look at it again"], gone: ["“{title}”已不在这里", "{title} is no longer here"],
  now: ["“{title}”现在是：{state}", "{title} is now: {state}"], saved: ["“{title}”已修改", "{title} is changed"],
  archived: ["“{title}”已归档", "{title} is archived"], back: ["“{title}”已从归档取回", "{title} is out of the archive"],
  deleted: ["“{title}”已移到回收站", "{title} is in the trash"], restored: ["“{title}”已恢复", "{title} is back"], restoredWith: ["“{title}”已恢复，连同 {n} 个子任务", "{title} is back, with {n} of its subtasks"],
  restoredLeft: ["“{title}”已恢复；{left}留在回收站", "{title} is back; {left} stayed in the trash"], restoredWithLeft: ["“{title}”已恢复，连同 {n} 个子任务；{left}留在回收站", "{title} is back, with {n} of its subtasks; {left} stayed in the trash"],
  to: ["移到“{state}”", "Move to {state}"], along: ["移到“{state}”，连同 {n} 项未完成的子任务", "Move to {state}, together with {n} open subtasks"],
} as const satisfies Record<string, Words>

const dayOf = (now: number) => {
  const date = new Date(now)
  return new Date(now - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
const untilMidnight = (now: number) => {
  const next = new Date(now)
  next.setHours(24, 0, 0, 0)
  return next.getTime() - now + 50
}
export const namesOf = (fields: readonly string[]): Words => {
  const names = [...new Set(fields)].flatMap(field => field in taskFields ? [taskFields[field as keyof typeof taskFields]] : [])
  return names.length ? [names.map(one => one.zh).join("、"), names.map(one => one.en).join(", ")] : words.some
}
const isWidths = (value: unknown): value is Widths => typeof value === "object" && value !== null && Object.values(value).every(one => typeof one === "number")
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export class Board {
  readonly surface: Surface<Screen, Stay>
  readonly stay: Stay
  readonly view: State<BoardView>
  readonly today: State<string>
  readonly rows = state<readonly Task[] | null>(null)
  readonly code = state<ItemCode | undefined>(undefined)
  readonly tasks: Live<Tasks | null>
  readonly projects: Live<readonly Project[]>
  readonly known: Live<readonly Assignee[]>
  readonly source: Live<RowSource<Item>>
  readonly layout: Live<Layout>
  readonly asked: Live<BoardView>
  readonly shown: Live<BoardRows<Item> | null>
  readonly counts: Live<Tally>
  readonly widths: State<Widths>
  readonly deleted = state<{ readonly all: number; readonly places: ReadonlyMap<string, DeletedPlace> }>({ all: 0, places: new Map() })
  readonly trash = state(0)
  readonly inTrash = state<{ readonly tasks: readonly InTrash[]; readonly more: string | null } | null>(null)
  readonly #projects = state<readonly Project[] | null>(null)
  readonly #rights = state(0)
  readonly #call: Send
  readonly #moving = new Map<string, Promise<unknown>>()
  #now = new WeakMap<Item, ItemNow | null>()
  #cameFromToday = false
  #last: ActId | null = null

  constructor(surface: Surface<Screen, Stay>, device: string) {
    this.surface = surface
    this.#call = sends(surface.stay, event => surface.screen.pressed(event))
    const { stay, life, ground, screen } = surface, { host, clock } = ground
    this.stay = stay
    const place = `${stay.me}/all`, input = screen.input as { readonly view?: BoardView } | undefined, sizes = "board.widths", sized = host.keep.read(sizes)
    this.view = state<BoardView>(input?.view ?? lookOf(stay.get(looks, place)?.changed))
    this.widths = state<Widths>(isWidths(sized) ? sized : {})
    life.effect(() => { if (this.widths.value !== sized) host.keep.write(sizes, this.widths.value) })
    this.today = state(dayOf(clock.now()))

    let seen = true
    const late = new Map<State<never>, unknown>()
    const show = <T>(box: State<T>, value: T) => { if (seen) box.value = value; else late.set(box as unknown as State<never>, value) }
    life.seen(screen.el, now => {
      seen = now
      if (!now) return
      for (const [box, value] of late) box.value = value as never
      late.clear()
    })
    life.own(stay.live(taskRecords, {}, rows => { this.#now = new WeakMap(); show(this.rows, rows) }))
    life.own(stay.live(projectRecords, {}, rows => { this.#now = new WeakMap(); show(this.#projects, rows) }))
    life.own(stay.answer(deletedPlaces, {}, ({ all, places }) => show(this.deleted, { all, places: new Map(places.map(one => [one.key, one])) })))
    life.effect(() => {
      const limit = this.trash.value
      if (limit) return stay.answer(listDeleted, { limit }, found => { this.inTrash.value = found })
      this.inTrash.value = null
    })
    life.own(stay.rights(() => { this.#now = new WeakMap(); show(this.#rights, this.#rights.peek() + 1) }))
    life.own(stay.items(itemPages, all => { this.#now = new WeakMap(); this.code.value = all.find(one => one.data.kind === taskKind.of)?.code }))

    const day = () => { this.today.value = dayOf(clock.now()) }
    const alarm = () => { day(); life.after(untilMidnight(clock.now()), alarm) }
    alarm()
    life.effect(() => life.on(ground.win.value, "focus", day))

    const ties = new TieSources(stay), changed = state(0)
    life.own(ties.watch(stay, () => show(changed, changed.peek() + 1)))
    let before: Tasks | undefined
    this.tasks = derived(() => {
      this.#rights.value
      changed.value
      const rows = this.rows.value
      return rows && (before = new Tasks(rows, { look: stay, me: stay.me, device, workspace: stay.workspace.kind, today: this.today.value, ties, deleted: this.deleted.value.places }, before))
    })
    this.projects = derived(() => {
      const used = new Set(this.tasks.value?.items.map(item => item.project))
      return (this.#projects.value ?? []).filter(one => !one.archived || used.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, host.language.value))
    })
    this.known = derived(() => knownIn(this.tasks.value?.items ?? [], stay.me, stay.workspace.kind))
    this.source = derived(() => {
      const language = host.language.value
      return sourceOf({ say: name => name[language], person: one => this.person(one), projects: this.projects.value, known: this.known.value }, { me: stay.me, today: this.today.value, workspace: stay.workspace.kind })
    })
    this.layout = derived(() => layoutOf(this.view.value))
    this.asked = derived(() => askedOf(this.view.value))
    let drawn: BoardRows<Item> | undefined
    this.shown = derived(() => this.#projects.value && this.tasks.value && (drawn = boardRows(this.tasks.value.items, this.source.value, this.asked.value, drawn)))
    this.counts = derived(() => tally(this.tasks.value?.items ?? [], this.source.value, countedIn(this.view.value), { chips: Object.fromEntries(this.chips().map(([id, chip]) => [id, chip.filters])), fields: ["status", "project", "priority", "assignees"] }))

    stay.on(showing, ({ item, open }) => {
      const row = !open && this.shown.peek()?.rows.find(row => row.kind === "item" && !row.context && row.id === item)
      if (row) screen.el.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(row.key)}"]`)?.focus({ preventScroll: true })
    })

    const save = () => { void stay.call(updateLook, { place, changed: this.view.peek() }) }
    let waits: (() => void) | null = null, first = true
    life.effect(() => {
      this.view.value
      if (first || input?.view) { first = false; return }
      waits?.()
      waits = life.after(SAVE_MS, () => { waits = null; save() })
    })
    stay.leaving(() => { if (waits) save() })
  }

  get alone() { return this.stay.workspace.kind === "solo" }
  get people() { return !this.alone || this.known.value.length > 0 }
  chips() { return Object.entries(CHIPS).filter(([, chip]) => !(this.alone && chip.for)) }
  person(one: Assignee) { return this.code.value?.nameOf("assignees", one, this.stay) ?? valueOf(one) }
  personOf(id: string) { return this.code.value?.nameOf("person", id, this.stay) ?? id }

  set(change: { readonly [K in keyof BoardView]?: BoardView[K] | undefined }) {
    this.view.value = Object.fromEntries(Object.entries({ ...this.view.peek(), ...change }).filter(([, value]) => value !== undefined)) as BoardView
  }
  show(layout: Layout) { this.#cameFromToday = false; this.set({ layout }) }
  search(typed: string) {
    const search = typed.trim() ? typed : undefined
    if (search && this.layout.peek() === "today") { this.#cameFromToday = true; this.set({ layout: "list", search }) }
    else if (!search && this.#cameFromToday) { this.#cameFromToday = false; this.set({ layout: "today", search }) }
    else this.set({ search })
  }
  filter(name: string, filter: Filter | undefined) {
    const { [name]: _, ...rest } = this.view.peek().filters ?? {}
    const filters = filter === undefined ? rest : { ...rest, [name]: filter }
    this.set({ filters: Object.keys(filters).length ? filters : undefined, ...name === "today" && { done: undefined } })
  }
  has(name: string, value: string | null) { const filter = this.view.value.filters?.[name]; return Array.isArray(filter) && filter.includes(value) }
  toggle(name: string, value: string | null) {
    const filter = this.view.peek().filters?.[name], list = Array.isArray(filter) ? filter : [], next = list.includes(value) ? list.filter(one => one !== value) : [...list, value]
    this.filter(name, next.length ? next : undefined)
    if (this.layout.peek() === "today") this.set({ layout: "list" })
  }
  isOn(chip: Chip) { return Object.entries(chip.filters).every(([name, filter]) => same(this.view.value.filters?.[name], filter)) }
  press(chip: Chip) {
    const on = this.isOn(chip)
    for (const [name, filter] of Object.entries(chip.filters)) this.filter(name, on ? undefined : filter)
  }
  clear() { this.#cameFromToday = false; this.set({ search: undefined, filters: undefined, done: undefined, showCanceled: undefined, showArchived: undefined }) }
  all(part: TodayPart) { this.#cameFromToday = false; this.set({ layout: "list", search: undefined, filters: { today: [part] }, done: "all" }) }

  now(item: Item): ItemNow | null {
    this.#rights.value
    this.rows.value
    const code = this.code.value
    if (!code?.now) return null
    let found = this.#now.get(item)
    if (found === undefined) this.#now.set(item, found = code.now(item.key, this.stay))
    return found
  }
  stepsOf(item: Item): readonly Step[] {
    const now = this.now(item)
    if (now?.fate !== "here") return []
    return now.steps.filter(step => {
      const call = step.act({ words: "", along: step.along?.whole ? step.along.items : [] })
      return this.stay.may(call.by, call.input).yes
    })
  }
  mayField(item: Item, field: "due" | "priority" | "assignees" | "project"): boolean {
    const now = this.now(item)
    if (now?.fate !== "here" || now.mayNot.includes(field)) return false
    const write = taskItem.fields[field]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    const value = field === "assignees" ? {} : field === "due" ? item.due : field === "priority" ? item.row.priority : item.project
    const call = write({ key: item.key, title: item.title, revision: item.row.$.revision }, value)
    return this.stay.may(call.by, call.input).yes
  }

  from(key: string, event: Event): From {
    const { ground, screen: { el }, life } = this.surface
    return { at: el.querySelector(`[data-id="${ground.win.peek().CSS.escape(key)}"]`) ?? el, ground, life, event }
  }

  open(item: Pick<Item, "key">) {
    const keys = this.trash.peek() ? this.inTrash.peek()?.tasks.map(one => one.key) ?? [] : this.shown.peek()?.rows.flatMap(row => row.kind === "item" && !row.context ? [row.item.key] : []) ?? []
    return this.stay.call(openItem, { item: item.key, among: amongOf(keys, item.key) })
  }
  create(known: { readonly project?: string | null | undefined; readonly status?: Status } = {}) {
    const [only] = this.view.peek().filters?.["project"] instanceof Array ? this.view.peek().filters!["project"] as readonly unknown[] : []
    const project = known.project ?? (typeof only === "string" ? only : undefined), status = known.status && known.status in taskItem.creates!.states!.options ? known.status : undefined
    return this.stay.call(openNew, { by: taskItem.creates!.by.id, with: { ...project && { project }, ...status && { status } } })
  }

  mayRestore(row: InTrash): boolean {
    this.#rights.value
    return row.may && this.stay.may(restoreTask, { tasks: [row.key, ...row.along.map(one => one.key)] }).yes
  }

  restore({ key, title, revision, along, stays }: InTrash, event: Event): Promise<Came> {
    const back = act(restoreTask, { tasks: [key, ...along.map(one => one.key)] }, [revision, ...along.map(one => one.revision)]), n = along.length, keys = [key, ...along.map(one => one.key)]
    if (keys.some(one => this.#moving.has(one)) || this.stay.fate(taskRecords, key) !== "deleted") return Promise.resolve("refused")
    const left = stays.length ? pair(stayedInTrash(stays).names) : null
    const said = left ? () => n ? fill(words.restoredWithLeft, { title, n, left }) : fill(words.restoredLeft, { title, left }) : () => n ? fill(words.restoredWith, { title, n }) : fill(words.restored, { title })
    return this.#during(keys, this.#send({ key, title }, back, event, said, false))
  }
  async #during(keys: readonly string[], run: Promise<Came>): Promise<Came> {
    for (const key of keys) this.#moving.set(key, run)
    try { return await run } finally { for (const key of keys) if (this.#moving.get(key) === run) this.#moving.delete(key) }
  }
  act(item: Item, make: (revision: RevisionOf) => Act, event: Event | undefined, said: (row: Task | undefined) => Words, asks = false): Promise<Came> {
    const tasks = this.tasks.peek(), before = this.#moving.get(item.key)
    const drawn: RevisionOf = key => (tasks?.byKey.get(key) ?? item).row.$.revision, now: RevisionOf = key => this.stay.get(taskRecords, key)?.$.revision ?? drawn(key)
    return this.#during([item.key], (async (): Promise<Came> => {
      await before
      if (!this.stay.get(taskRecords, item.key)) { toast(this.surface.ground, { key: item.key, text: fill(words.gone, { title: item.title }), tone: "warn" }); return "refused" }
      return this.#send(item, make(before ? now : drawn), event, said, asks)
    })())
  }
  async #send(item: Pick<Item, "key" | "title">, what: Act, event: Event | undefined, said: (row: Task | undefined) => Words, asks: boolean): Promise<Came> {
    const { ground } = this.surface, { key, title } = item
    try {
      const { act } = await this.#call(what, event)
      if (!act) return "done"
      this.#last = act
      toast(ground, { key, text: said(this.stay.get(taskRecords, item.key)), action: { label: words.undo, onPress: (from: From) => this.undo(act, from.event) } })
      return "done"
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      const changed = error.code === "changed"
      if (!changed || !asks) toast(ground, { key, text: changed ? fill(words.changed, { title }) : pair(error.says), tone: "warn" })
      return changed ? "changed" : "refused"
    }
  }
  async undo(act: ActId | null, event: Event) {
    const which = act ?? this.#last
    if (!which) return
    if (which === this.#last) this.#last = null
    const say = (text: Words, tone?: "warn") => toast(this.surface.ground, { key: "board.undo", text, ...tone && { tone } })
    try {
      const { out: { undone, kept } } = await this.#call({ by: undo, input: { act: which } }, event)
      if (!kept.length) return say(words.undone)
      say(fill(undone ? words.kept : words.nothingBack, { fields: namesOf(kept.map(path => path.split("/")[2] ?? "")) }), "warn")
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      say(fill(words.notBack, { why: pair(error.says) }), "warn")
    }
  }

  write(item: Item, name: keyof typeof taskItem.fields & string, change: unknown, event?: Event) {
    const write = taskItem.fields[name]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    return this.act(item, revision => write({ key: item.key, title: item.title, revision: revision(item.key) }, change), event, () => fill(words.saved, { title: item.title }))
  }
  isNow(item: Item, title = item.title) {
    return (row: Task | undefined): Words => {
      const name = row?.title ?? title
      if (!row) return fill(words.deleted, { title: name })
      if (row.archived !== item.row.archived) return fill(row.archived ? words.archived : words.back, { title: name })
      return fill(words.now, { title: name, state: pair(statuses[row.status]) })
    }
  }

  #drop(item: Item, status: Status | "archived") {
    if (item.row.$.open.some(one => one.is === "unreadable") || this.now(item)?.fate === "damaged") return { refused: "read-only", says: undefined } as const
    if (item.status === "archived" || status === "archived") return { refused: item.status === "archived" ? "archived" : "to-archive", says: undefined } as const
    const plan = planDrop(this.tasks.peek()!.items, this.source.peek(), this.asked.peek(), item.key, { kind: "group", value: status })
    if (!plan.ok) return { refused: plan.reason, says: plan.says } as const
    const along = status === "done" ? this.tasks.peek()!.openBelow(item.key) : [], drop = dropOf({ key: item.key, status: item.row.status }, { status }, along.map(one => one.key))
    return "refused" in drop ? { refused: drop.refused, says: undefined } as const : { drop, along }
  }
  means(item: Item, status: Status | "archived"): Verdict {
    const found = this.#drop(item, status)
    if ("refused" in found || status === "archived") return { refused: pair("refused" in found && found.says || refusals["refused" in found ? found.refused : "to-archive"]) }
    const may = this.stay.may(found.drop.by, found.drop.input)
    if (!may.yes) return { refused: pair(may.says) }
    const state = pair(statuses[status])
    return found.along.length ? fill(words.along, { state, n: found.along.length }) : fill(words.to, { state })
  }
  move(item: Item, status: Status | "archived", event: Event): Promise<Came> | "ask" {
    const found = this.#drop(item, status)
    if ("refused" in found) return Promise.resolve("refused")
    if (found.along.length) return "ask"
    return this.act(item, revision => asAct(found.drop, [revision(item.key)]), event, this.isNow(item))
  }
}
