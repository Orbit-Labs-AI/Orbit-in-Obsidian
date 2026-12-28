import { boardView, looks, taskKind, todayParts, updateLook, type BoardView, type Chip, type Filter, type ItemRow, type Layout, type Name, type RowSource, type Tally, type TodayPart } from "../../../contracts/board.ts"
import { items as itemPages, type Act, type ItemCode } from "../../../contracts/detail.ts"
import { amongOf, openItem, openNew, showing } from "../../../contracts/detail.ts"
import { projects as projectRecords, type Project } from "../../../contracts/project.ts"
import { statuses, taskItem, tasks as taskRecords, updateTask, type Assignee, type Status, type Task, type TaskKey } from "../../../contracts/task.ts"
import { Refusal, undo, type ActId, type Revision, type Screen, type Stay } from "../../../kernel/index.ts"
import { derived, fill, state, toast, type From, type Live, type State, type Surface, type Words } from "../../../ui/index.ts"
import { asAct, dropOf } from "../moves.ts"
import { planDrop } from "../rows/drop.ts"
import { boardRows, tally, type BoardRows } from "../rows/rows.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Item } from "../tasks.ts"

export type Row = ItemRow<Item>
export type Verdict = Words | { readonly refused: Words }
type RevisionOf = (key: TaskKey) => Revision

const SAVE_MS = 250, CHIPS: Readonly<Record<string, Chip>> = taskKind.chips
const TODAY: BoardView = {
  layout: "today", group: "today", levels: false, done: "all", order: [{ field: "due" }, { field: "priority" }, { field: "rank" }],
  filters: { today: Object.keys(todayParts).filter(part => part !== "later") },
}
export const pair = (name: Name): Words => [name.zh, name.en]
const words = {
  undo: ["撤销", "Undo"], undone: ["已撤销", "Undone"], anyway: ["仍然这样做", "Do it anyway"],
  kept: ["已撤销，另有 {n} 处之后又被改过，没有动", "Undone; {n} changes made since then stay"],
  changed: ["“{title}”刚被改过，请再看一眼", "{title} has just been changed; look at it again"],
  now: ["“{title}”现在是：{state}", "{title} is now: {state}"], saved: ["“{title}”已修改", "{title} is changed"],
  archived: ["“{title}”已归档", "{title} is archived"], back: ["“{title}”已从归档取回", "{title} is out of the archive"],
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
  readonly values: Live<Tally["values"]>
  readonly #projects = state<readonly Project[]>([])
  readonly #rights = state(0)
  readonly #moving = new Map<string, Promise<unknown>>()
  #editable = new WeakMap<Item, boolean>()
  #cameFromToday = false
  #last: ActId | null = null

  constructor(surface: Surface<Screen, Stay>, device: string) {
    this.surface = surface
    const { stay, life, ground, screen } = surface, { host, clock } = ground
    this.stay = stay
    const place = `${stay.me}/all`, input = screen.input as { readonly view?: BoardView } | undefined, kept = boardView.check(stay.get(looks, place)?.changed ?? {})
    this.view = state<BoardView>(input?.view ?? (kept.ok ? kept.value : {}))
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
    life.own(stay.live(taskRecords, {}, rows => show(this.rows, rows)))
    life.own(stay.live(projectRecords, {}, rows => show(this.#projects, rows)))
    life.own(stay.rights(() => { this.#editable = new WeakMap(); show(this.#rights, this.#rights.peek() + 1) }))
    life.own(stay.items(itemPages, all => { this.code.value = all.find(one => one.data.kind === taskKind.of)?.code }))

    const day = () => { this.today.value = dayOf(clock.now()) }
    const alarm = () => { day(); life.after(untilMidnight(clock.now()), alarm) }
    alarm()
    life.effect(() => life.on(ground.win.value, "focus", day))

    let before: Tasks | undefined
    this.tasks = derived(() => {
      this.#rights.value
      const rows = this.rows.value
      return rows && (before = new Tasks(rows, { look: stay, me: stay.me, device, workspace: stay.workspace.kind, today: this.today.value }, before))
    })
    this.projects = derived(() => {
      const used = new Set(this.tasks.value?.items.map(item => item.project))
      return this.#projects.value.filter(one => !one.archived || used.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, host.language.value))
    })
    this.known = derived(() => knownIn(this.tasks.value?.items ?? [], stay.me, stay.workspace.kind))
    this.source = derived(() => {
      const language = host.language.value
      return sourceOf({ say: name => name[language], person: one => this.person(one), projects: this.projects.value, known: this.known.value }, { me: stay.me, today: this.today.value, workspace: stay.workspace.kind })
    })
    this.layout = derived(() => (this.view.value.layout ?? "today") as Layout)
    this.asked = derived(() => this.layout.value === "today" ? TODAY : { ...taskKind.views[this.layout.value], ...this.view.value })
    let drawn: BoardRows<Item> | undefined
    this.shown = derived(() => this.tasks.value && (drawn = boardRows(this.tasks.value.items, this.source.value, this.asked.value, drawn)))
    this.counts = derived(() => tally(this.tasks.value?.items ?? [], this.source.value, this.asked.value, { chips: Object.fromEntries(this.chips().map(([id, chip]) => [id, chip.filters])), fields: ["project", "status", "assignees"] }))
    this.values = derived(() => tally(this.tasks.value?.items ?? [], this.source.value, this.asked.value, { fields: ["status", "project", "priority", "assignees"] }).values)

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
  clear() { this.#cameFromToday = false; this.set({ search: undefined, filters: undefined, done: undefined }) }
  all(part: TodayPart) { this.#cameFromToday = false; this.set({ layout: "list", search: undefined, filters: { today: [part] }, done: "all" }) }

  mayEdit(item: Item) {
    this.#rights.value
    let may = this.#editable.get(item)
    if (may === undefined) this.#editable.set(item, may = item.status !== "archived" && item.status !== "done" && item.status !== "canceled" && this.stay.may(updateTask, { tasks: [item.key], set: { priority: item.row.priority } }).yes)
    return may
  }

  from(key: string, event: Event): From {
    const { ground, screen: { el }, life } = this.surface
    return { at: el.querySelector(`[data-id="${ground.win.peek().CSS.escape(key)}"]`) ?? el, ground, life, event }
  }

  open(item: Item) {
    const keys = this.shown.peek()?.rows.flatMap(row => row.kind === "item" && !row.context ? [row.item.key] : []) ?? []
    return this.stay.call(openItem, { item: item.key, among: amongOf(keys, item.key) })
  }
  create(known: { readonly project?: string | null | undefined; readonly status?: Status } = {}) {
    const [only] = this.view.peek().filters?.["project"] instanceof Array ? this.view.peek().filters!["project"] as readonly unknown[] : []
    const project = known.project ?? (typeof only === "string" ? only : undefined), status = known.status && known.status in taskItem.creates!.states!.options ? known.status : undefined
    return this.stay.call(openNew, { by: taskItem.creates!.by.id, with: { ...project && { project }, ...status && { status } } })
  }

  async act(item: Item, make: (revision: RevisionOf) => Act, event: Event | undefined, said: (row: Task | undefined) => Words): Promise<boolean> {
    const press = this.surface.screen.pressed(event), tasks = this.tasks.peek(), before = this.#moving.get(item.key)
    const now: RevisionOf = key => this.stay.get(taskRecords, key)!.$.revision, drawn: RevisionOf = key => tasks?.byKey.get(key)?.row.$.revision ?? now(key)
    const run = (async () => {
      await before
      return this.#send(item, make(before ? now : drawn), press, said, () => make(now))
    })()
    this.#moving.set(item.key, run)
    try { return await run } finally { if (this.#moving.get(item.key) === run) this.#moving.delete(item.key) }
  }
  async #send(item: Item, { by, input, expect }: Act, press: ReturnType<Screen["pressed"]>, said: (row: Task | undefined) => Words, again: () => Act): Promise<boolean> {
    const { ground } = this.surface, key = item.key
    try {
      const { act } = await this.stay.call(by, input, { expect, ...press && { press } })
      if (!act) return true
      this.#last = act
      toast(ground, { key, text: said(this.stay.get(taskRecords, item.key)), action: { label: words.undo, onPress: (from: From) => this.undo(act, from.event) } })
      return true
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (error.code !== "changed") toast(ground, { key, text: pair(error.says), tone: "warn" })
      else toast(ground, { key, text: fill(words.changed, { title: item.title }), tone: "warn", action: { label: words.anyway, onPress: (from: From) => this.#send(item, again(), this.surface.screen.pressed(from.event), said, again) } })
      return false
    }
  }
  async undo(act: ActId | null, event: Event) {
    const which = act ?? this.#last
    if (!which) return
    if (which === this.#last) this.#last = null
    const press = this.surface.screen.pressed(event), { out } = await this.stay.call(undo, { act: which }, press ? { press } : {})
    toast(this.surface.ground, { key: "board.undo", text: out.kept.length ? fill(words.kept, { n: out.kept.length }) : words.undone })
  }

  write(item: Item, name: keyof typeof taskItem.fields & string, change: unknown, event?: Event) {
    const write = taskItem.fields[name]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    return this.act(item, revision => write({ key: item.key, title: item.title, revision: revision(item.key) }, change), event, () => fill(words.saved, { title: item.title }))
  }
  isNow(item: Item) {
    return (row: Task | undefined): Words => {
      if (!row) return fill(words.saved, { title: item.title })
      if (row.archived !== item.row.archived) return fill(row.archived ? words.archived : words.back, { title: item.title })
      return fill(words.now, { title: item.title, state: pair(statuses[row.status]) })
    }
  }

  #drop(item: Item, status: Status) {
    const plan = planDrop(this.tasks.peek()!.items, this.source.peek(), this.asked.peek(), item.key, { kind: "group", value: status })
    if (!plan.ok) return { refused: plan.reason, says: plan.says } as const
    const along = status === "done" ? this.tasks.peek()!.openBelow(item.key) : [], drop = dropOf({ key: item.key, status: item.row.status }, { status }, along.map(one => one.key))
    return "refused" in drop ? { refused: drop.refused, says: undefined } as const : { drop, along }
  }
  means(item: Item, status: Status, refusals: Readonly<Record<string, Name>>): Verdict {
    const found = this.#drop(item, status)
    if ("refused" in found) return { refused: pair(found.says ?? refusals[found.refused]!) }
    const may = this.stay.may(found.drop.by, found.drop.input)
    if (!may.yes) return { refused: pair(may.says) }
    const state = pair(statuses[status])
    return found.along.length ? fill(words.along, { state, n: found.along.length }) : fill(words.to, { state })
  }
  move(item: Item, status: Status, event: Event): Promise<boolean> | "ask" {
    const found = this.#drop(item, status)
    if ("refused" in found) return Promise.resolve(false)
    if (found.along.length) return "ask"
    return this.act(item, revision => asAct(found.drop, [revision(item.key)]), event, this.isNow(item))
  }
}
