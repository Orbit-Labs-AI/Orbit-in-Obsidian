import { boardLayouts, layouts, refusals, taskKind, type BoardField, type BoardView, type Chip, type Filter, type ItemRow, type LayoutData, type Name, type RowSource, type Tally, type TodayPart } from "../../../contracts/board.ts"
import { act, amongOf, items as itemPages, openItem, openNew, sends, showing, type Act, type ItemCode, type ItemNow, type Send, type Step } from "../../../contracts/detail.ts"
import { projects as projectRecords, type Project, type ProjectKey } from "../../../contracts/project.ts"
import { deletedPlaces, listDeleted, priorities, restoreTask, statuses, taskFields, taskItem, tasks as taskRecords, TieSources, type Assignee, type DeletedPlace, type InTrash, type Priority, type Status, type Task, type TaskKey } from "../../../contracts/task.ts"
import { Refusal, undo, type Draw, type Item as Contributed, type Key, type Revision, type Screen, type Stay } from "../../../kernel/index.ts"
import { asWritten, derived, fill, state, toast, type From, type Line as MenuLine, type Live, type Screens, type State, type Surface, type Widths, type Words } from "../../../ui/index.ts"
import { askedOf, fieldsOf, layoutOf } from "../looks.ts"
import { asAct, dropOf, type Drop } from "../moves.ts"
import { localDay } from "../../../shared/day.ts"
import { stayedInTrash } from "../../../shared/tasks.ts"
import { planDrop } from "../rows/drop.ts"
import { boardRows, tally, type BoardRows } from "../rows/rows.ts"
import { knownIn, sharedNames, sourceOf, Tasks, type Item } from "../tasks.ts"
import { builtins } from "../views.ts"
import { Opened, type Back } from "./opened.ts"

export type Row = ItemRow<Item>
export type Verdict = Words | { readonly refused: Words }
export type EditField = "due" | "start" | "estimate" | "priority" | "project" | "assignees" | "acceptor" | "parent" | "tags"
type RevisionOf = (key: TaskKey) => Revision
export type Came = "done" | "changed" | "refused"
export type Guest = Contributed<LayoutData, Draw>
export type Around = Pick<Screens, "again" | "lines" | "pressed" | "stay">

const CHIPS: Readonly<Record<string, Chip>> = taskKind.chips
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
  readonly opened: Opened
  readonly view: State<BoardView>
  readonly name: Live<Words>
  readonly today: State<string>
  readonly rows = state<readonly Task[] | null>(null)
  readonly code = state<ItemCode | undefined>(undefined)
  readonly tasks: Live<Tasks | null>
  readonly projects: Live<readonly Project[]>
  readonly known: Live<readonly Assignee[]>
  readonly source: Live<RowSource<Item>>
  /** The layouts that other modules draw; null until it is known which there are. */
  readonly guests = state<readonly Guest[] | null>(null)
  readonly guest: Live<Guest | undefined>
  readonly layout: Live<string>
  readonly asked: Live<BoardView>
  readonly fields: Live<readonly BoardField[]>
  readonly shown: Live<BoardRows<Item> | null>
  readonly counts: Live<Tally>
  readonly widths: State<Widths>
  readonly deleted = state<{ readonly all: number; readonly places: ReadonlyMap<string, DeletedPlace> }>({ all: 0, places: new Map() })
  readonly trash = state(0)
  readonly inTrash = state<{ readonly tasks: readonly InTrash[]; readonly more: string | null } | null>(null)
  readonly #projects = state<readonly Project[] | null>(null)
  readonly #sharedNames: Live<string>
  readonly #rights = state(0)
  readonly #call: Send
  readonly #moving = new Map<string, Promise<unknown>>()
  #now = new WeakMap<Item, ItemNow | null>()
  #cameFromToday = false
  #last: { readonly key: string; readonly back: Back } | null = null

  /** What the program around the board does for other modules that show something on it. */
  readonly ui: Around

  constructor(surface: Surface<Screen, Stay>, device: string, ui: Around) {
    this.surface = surface
    this.ui = ui
    this.#call = sends(surface.stay, event => surface.screen.pressed(event))
    const { stay, life, ground, screen } = surface, { host, clock } = ground
    this.stay = stay
    const opened = this.opened = new Opened(stay, life, this.#call, device, screen.input as { readonly start?: string; readonly view?: BoardView } | undefined)
    this.view = opened.view
    life.own(stay.items(boardLayouts, all => { this.guests.value = all.filter(one => one.data.of.includes(taskKind.of)) }))
    const guests = derived(() => (this.guests.value ?? []).map(one => one.data))
    this.layout = derived(() => opened.today.value ? "today" : layoutOf(this.view.value, guests.value))
    this.guest = derived(() => this.guests.value?.find(one => one.data.layout === this.layout.value))
    this.name = derived(() => {
      const row = opened.saved.value
      return opened.today.value ? pair(layouts.today) : row ? asWritten(row.name) : pair(builtins(stay.workspace.kind).find(one => one.start === opened.start.value)!.name)
    })
    life.effect(() => { screen.title(this.name.value[host.language.value === "zh" ? 0 : 1]) })
    let sizes = "", sized: Widths = {}
    this.widths = state(sized)
    life.effect(() => { sizes = `board/${stay.me}/${opened.start.value}/columns`; const kept = host.keep.read(sizes); this.widths.value = sized = isWidths(kept) ? kept : {} })
    life.effect(() => { const now = this.widths.value; if (now !== sized) host.keep.write(sizes, sized = now) })
    this.today = state(localDay(clock.now()))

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

    const day = () => { this.today.value = localDay(clock.now()) }
    const alarm = () => { day(); life.after(untilMidnight(clock.now()), alarm) }
    alarm()
    life.effect(() => life.on(ground.win.value, "focus", day))

    const ties = new TieSources(stay), changed = state(0)
    life.own(ties.watch(stay, () => show(changed, changed.peek() + 1)))
    let before: Tasks | undefined
    this.tasks = derived(() => {
      this.#rights.value
      changed.value
      this.#projects.value
      const rows = this.rows.value
      return rows && (before = new Tasks(rows, { look: stay, me: stay.me, device, workspace: stay.workspace.kind, today: this.today.value, ties, deleted: this.deleted.value.places }, before))
    })
    let named: readonly Project[] = []
    this.projects = derived(() => {
      const used = new Set(this.tasks.value?.items.map(item => item.project)), now = (this.#projects.value ?? []).filter(one => !one.archived || used.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, host.language.value))
      return now.length === named.length && now.every((one, at) => one === named[at]) ? named : named = now
    })
    this.known = derived(() => knownIn(this.tasks.value?.items ?? [], stay.me, stay.workspace.kind))
    this.#sharedNames = derived(() => [...sharedNames(this.known.value)].sort().join("\n"))
    this.source = derived(() => {
      const language = host.language.value
      return sourceOf({ say: name => name[language], person: one => this.person(one), personOf: id => this.personOf(id), fileOf: key => this.fileName(key), items: this.tasks.value?.items ?? [], projects: this.projects.value, known: this.known.value }, { me: stay.me, today: this.today.value, workspace: stay.workspace.kind })
    })
    this.asked = derived(() => askedOf(opened.today.value ? { layout: "today" } : this.view.value, guests.value))
    let fields: readonly BoardField[] = []
    this.fields = derived(() => { const now = fieldsOf(opened.today.value ? { layout: "today" } : this.view.value, stay.workspace.kind, this.people, guests.value); return same(now, fields) ? fields : fields = now })
    let drawn: BoardRows<Item> | undefined
    this.shown = derived(() => this.#projects.value && this.tasks.value && (drawn = boardRows(this.tasks.value.items, this.source.value, this.asked.value, drawn)))
    this.counts = derived(() => {
      const base = ["status", "project", "priority", "assignees"], group = this.asked.value.group
      return tally(this.tasks.value?.items ?? [], this.source.value, askedOf(this.view.value, guests.value), { chips: Object.fromEntries(this.chips().map(([id, chip]) => [id, chip.filters])), fields: group && !base.includes(group) ? [...base, group] : base })
    })

    stay.on(showing, ({ item, open }) => {
      const row = !open && this.shown.peek()?.rows.find(row => row.kind === "item" && !row.context && row.id === item)
      if (row) screen.el.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(row.key)}"]`)?.focus({ preventScroll: true })
    })

  }

  /** What other modules offer for what is shown, such as an export: their operations get it as `items`. */
  offered(): readonly MenuLine[] {
    return this.ui.lines("board", { items: this.shown.peek()?.rows.flatMap(row => row.kind === "item" && !row.context ? [row.id] : []) ?? [] })
  }
  place(layout: string) { return `board/${this.stay.me}/${this.opened.start.value}/${layout}` }
  get alone() { return this.stay.workspace.kind === "solo" }
  get people() { return !this.alone || this.known.value.length > 0 }
  chips() { return Object.entries(CHIPS).filter(([, chip]) => !(this.alone && chip.for)) }
  person(one: Assignee): string {
    const name = this.code.value?.nameOf("assignees", one, this.stay) ?? (one.to === "agent" ? one.agent : one.person)
    return one.to === "agent" && this.#sharedNames.value.split("\n").includes(one.agent) ? `${name} (${this.person({ to: "person", person: one.person })})` : name
  }
  personOf(id: string) { return this.code.value?.nameOf("person", id, this.stay) ?? id }
  fileName(key: string) { const name = this.stay.nameOf(key as Key); return name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name }

  set(change: { readonly [K in keyof BoardView]?: BoardView[K] | undefined }) {
    this.view.value = Object.fromEntries(Object.entries({ ...this.view.peek(), ...change }).filter(([, value]) => value !== undefined)) as BoardView
  }
  show(layout: string) {
    this.#cameFromToday = false
    this.opened.today.value = layout === "today"
    if (layout !== "today") this.set({ layout })
  }
  /** Today takes no search and no filter: they open All tasks, or a saved view would be changed by them. */
  #leaveToday() {
    if (!this.opened.today.peek()) return false
    if (this.opened.saved.peek()) this.opened.select("all")
    this.opened.today.value = false
    return true
  }
  search(typed: string) {
    const search = typed.trim() ? typed : undefined
    if (search && this.#leaveToday()) this.#cameFromToday = true
    this.set({ search })
    if (!search && this.#cameFromToday) { this.#cameFromToday = false; this.opened.today.value = true }
  }
  filter(name: string, filter: Filter | undefined) {
    const { [name]: _, ...rest } = this.view.peek().filters ?? {}
    const filters = filter === undefined ? rest : { ...rest, [name]: filter }
    this.set({ filters: Object.keys(filters).length ? filters : undefined, ...name === "today" && { done: undefined } })
  }
  has(name: string, value: string | null) { const filter = this.view.value.filters?.[name]; return Array.isArray(filter) && filter.includes(value) }
  toggle(name: string, value: string | null) {
    this.#leaveToday()
    const filter = this.view.peek().filters?.[name], list = Array.isArray(filter) ? filter : [], next = list.includes(value) ? list.filter(one => one !== value) : [...list, value]
    this.filter(name, next.length ? next : undefined)
  }
  only(name: string, value: string) {
    this.#leaveToday()
    this.filter(name, same(this.view.peek().filters?.[name], [value]) ? undefined : [value])
  }
  isOn(chip: Chip) { return Object.entries(chip.filters).every(([name, filter]) => same(this.view.value.filters?.[name], filter)) }
  press(chip: Chip) {
    const on = this.isOn(chip)
    for (const [name, filter] of Object.entries(chip.filters)) this.filter(name, on ? undefined : filter)
  }
  clear() { this.#cameFromToday = false; this.set({ search: undefined, filters: undefined, done: undefined, showCanceled: undefined, showArchived: undefined }) }
  resetDisplay() { this.set({ group: undefined, order: undefined, fields: undefined, levels: undefined, done: undefined, showCanceled: undefined, showArchived: undefined }) }
  all(part: TodayPart) { this.#cameFromToday = false; this.#leaveToday(); this.set({ layout: "list", search: undefined, filters: { today: [part] }, done: "all" }) }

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
  mayField(item: Item, field: EditField): boolean {
    const now = this.now(item)
    if (now?.fate !== "here" || now.mayNot.includes(field)) return false
    const write = taskItem.fields[field]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    const value = field === "assignees" || field === "tags" ? {} : field === "project" ? item.project : field === "acceptor" ? item.acceptor : field === "parent" ? item.parent : item.row[field]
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
    return this.#during(keys, this.#send({ key, title }, back, event, said).then(came => {
      if (came === "changed") toast(this.surface.ground, { key, text: fill(words.changed, { title }), tone: "warn" })
      return came
    }))
  }
  /** A change that a layout of another module asks for. */
  async does({ key, title }: { readonly key: string; readonly title: string }, what: Act, says: Name, event: unknown): Promise<boolean> {
    const came = await this.#during([key], this.#send({ key: key as TaskKey, title }, what, event as Event | undefined, () => pair(says)))
    if (came === "changed") toast(this.surface.ground, { key, text: fill(words.changed, { title }), tone: "warn" })
    return came === "done"
  }
  async #during(keys: readonly string[], run: Promise<Came>): Promise<Came> {
    for (const key of keys) this.#moving.set(key, run)
    try { return await run } finally { for (const key of keys) if (this.#moving.get(key) === run) this.#moving.delete(key) }
  }
  async act(item: Item, make: (revision: RevisionOf) => Act, event: Event | undefined, said: (row: Task | undefined) => Words, { asks = false, holds }: { readonly asks?: boolean; readonly holds?: (row: Task) => boolean } = {}): Promise<Came> {
    const tasks = this.tasks.peek(), before = this.#moving.get(item.key), { ground } = this.surface, about = { key: item.key, tone: "warn" as const }
    const drawn: RevisionOf = key => (tasks?.byKey.get(key) ?? item).row.$.revision, now: RevisionOf = key => this.stay.get(taskRecords, key)?.$.revision ?? drawn(key)
    return this.#during([item.key], (async (): Promise<Came> => {
      await before
      for (;;) {
        const row = this.stay.get(taskRecords, item.key)
        if (!row) { toast(ground, { ...about, text: fill(words.gone, { title: item.title }) }); return "refused" }
        const came = holds?.(row) === false ? "changed" : await this.#send(item, make(before || holds ? now : drawn), event, said)
        if (came !== "changed") return came
        const next = this.stay.get(taskRecords, item.key)
        if (next && holds?.(next) && next.$.revision !== row.$.revision) continue
        if (!asks) toast(ground, { ...about, text: fill(words.changed, { title: item.title }) })
        return came
      }
    })())
  }
  async #send(item: Pick<Item, "key" | "title">, what: Act, event: Event | undefined, said: (row: Task | undefined) => Words): Promise<Came> {
    const { ground } = this.surface, { key } = item
    try {
      const { act } = await this.#call(what, event)
      if (!act) return "done"
      this.did(key, said(this.stay.get(taskRecords, item.key)), { act })
      return "done"
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (error.code === "changed") return "changed"
      toast(ground, { key, text: pair(error.says), tone: "warn" })
      return "refused"
    }
  }
  /** Says what has been done, and keeps the way back for the message and for Mod+Z; both are spent together. */
  did(key: string, text: Words, back: Back) {
    const last = this.#last = { key, back }
    toast(this.surface.ground, { key, text, action: { label: words.undo, onPress: (from: From) => this.undo(from.event, last) } })
  }
  async undo(event: Event, which = this.#last) {
    if (!which) return
    if (which === this.#last) this.#last = null
    const { key, back } = which, say = (text: Words, tone?: "warn") => toast(this.surface.ground, { key, text, ...tone && { tone } })
    try {
      if ("run" in back) await back.run(event)
      else {
        const { out: { undone, kept } } = await this.#call({ by: undo, input: { act: back.act } }, event)
        if (kept.length) return say(fill(undone ? words.kept : words.nothingBack, { fields: namesOf(kept.map(path => path.split("/")[2] ?? "")) }), "warn")
      }
      back.after?.()
      say(words.undone)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      say(fill(words.notBack, { why: pair(error.says) }), "warn")
    }
  }

  write(item: Item, name: EditField, change: unknown, event?: Event, { asks, seen = item.row[name] }: { readonly asks?: boolean; readonly seen?: unknown } = {}) {
    const write = taskItem.fields[name]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    const holds = (row: Task) => name === "assignees" || name === "tags" || same(row[name], seen) || this.#last !== null && "act" in this.#last.back && this.stay.wrote(taskRecords, item.key, name)?.act === this.#last.back.act
    return this.act(item, revision => write({ key: item.key, title: item.title, revision: revision(item.key) }, change), event, () => fill(words.saved, { title: item.title }), { ...asks && { asks }, holds })
  }
  changedBy(key: TaskKey, name: EditField) { return this.stay.wrote(taskRecords, key, name)?.by }
  isNow(item: Item, title = item.title) {
    return (row: Task | undefined): Words => {
      const name = row?.title ?? title
      if (!row) return fill(words.deleted, { title: name })
      if (row.archived !== item.row.archived) return fill(row.archived ? words.archived : words.back, { title: name })
      return fill(words.now, { title: name, state: pair(statuses[row.status]) })
    }
  }

  #drop(item: Item, lane: string) {
    const by = this.asked.peek().group ?? "status"
    if (item.row.$.open.some(one => one.is === "unreadable") || this.now(item)?.fate === "damaged") return { refused: "read-only" as const, says: undefined }
    if (item.status === "archived") return { refused: "archived" as const, says: undefined }
    if (by === "status" && lane === "archived") return { refused: "to-archive" as const, says: undefined }
    const value = lane === "" ? null : lane
    const plan = planDrop(this.tasks.peek()!.items, this.source.peek(), this.asked.peek(), item.key, { kind: "group", value })
    if (!plan.ok) return { refused: plan.reason, says: plan.says } as const
    const to: Drop = by === "status" ? { status: lane as Status } : by === "project" ? { project: value as ProjectKey | null } : by === "priority" ? { priority: lane as Priority } : by === "parents" ? { parent: value as TaskKey | null } : {}
    if (!Object.keys(to).length) return { refused: "read-only" as const, says: undefined }
    const along = by === "status" && lane === "done" ? this.tasks.peek()!.openBelow(item.key) : [], drop = dropOf({ key: item.key, status: item.row.status }, to, along.map(one => one.key))
    return "refused" in drop ? { refused: drop.refused, says: undefined } as const : { drop, along, by, value }
  }
  #laneWords(by: string, value: string | null): Words {
    if (by === "status" && value && value in statuses) return pair(statuses[value as Status])
    if (by === "priority" && value && value in priorities) return pair(priorities[value as Priority])
    if (by === "project") { const name = value && this.projects.peek().find(one => one.key === value)?.name; return name ? [name, name] : pair(taskKind.fields.project.none) }
    if (by === "parents") { const title = value && this.tasks.peek()?.byKey.get(value)?.title; return title ? [title, title] : pair(taskKind.fields.parents.none) }
    const label = this.shown.peek()?.groups.find(head => head.value === value)?.label ?? String(value ?? "")
    return [label, label]
  }
  means(item: Item, lane: string): Verdict {
    const found = this.#drop(item, lane)
    if ("refused" in found) return { refused: pair(found.says || refusals[found.refused]) }
    const may = this.stay.may(found.drop.by, found.drop.input)
    if (!may.yes) return { refused: pair(may.says) }
    const state = this.#laneWords(found.by, found.value)
    return found.along.length ? fill(words.along, { state, n: found.along.length }) : fill(words.to, { state })
  }
  move(item: Item, lane: string, event: Event): Promise<Came> | "ask" {
    const found = this.#drop(item, lane)
    if ("refused" in found) return Promise.resolve("refused")
    if (found.along.length) return "ask"
    return this.act(item, revision => asAct(found.drop, [revision(item.key)]), event, found.by === "status" ? this.isNow(item) : () => fill(words.saved, { title: item.title }))
  }
}
