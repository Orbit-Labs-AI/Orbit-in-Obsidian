import {
  copyViewLink, createView, deleteView, layouts, looks, ownViews, refusals, taskKind, updateLook, updateView, views,
  type BoardField, type BoardView, type Chip, type Filter, type ItemRow, type Layout, type Name, type OwnSavedView, type RowSource, type SavedView, type Tally, type TodayPart, type ViewKey,
} from "../../../contracts/board.ts"
import { act, amongOf, items as itemPages, openItem, openNew, sends, showing, type Act, type ItemCode, type ItemNow, type Send, type Step } from "../../../contracts/detail.ts"
import { projects as projectRecords, type Project, type ProjectKey } from "../../../contracts/project.ts"
import { deletedPlaces, listDeleted, priorities, restoreTask, statuses, taskFields, taskItem, tasks as taskRecords, type Assignee, type DeletedPlace, type InTrash, type Priority, type Status, type Task, type TaskKey } from "../../../contracts/task.ts"
import { Refusal, undo, type ActId, type Key, type Revision, type Screen, type Stay } from "../../../kernel/index.ts"
import { asWritten, derived, fill, state, toast, type From, type Live, type State, type Surface, type Widths, type Words } from "../../../ui/index.ts"
import { askedOf, countedIn, definedView, fieldsOf, layoutOf, lookOf } from "../looks.ts"
import { asAct, dropOf, type Drop } from "../moves.ts"
import { localDay } from "../../../shared/day.ts"
import { planDrop } from "../rows/drop.ts"
import { boardRows, tally, type BoardRows } from "../rows/rows.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Item } from "../tasks.ts"
import {
  builtinViews, canEditRecord, findVisibleView, patchBetween, sameView, teamFirstView, unsupportedIn, viewOfRecord, visibleSaved,
  type BuiltinView, type UnsupportedFeature,
} from "../views.ts"

export type Row = ItemRow<Item>
export type Verdict = Words | { readonly refused: Words }
export type EditField = "due" | "start" | "estimate" | "priority" | "project" | "assignees" | "acceptor" | "parent" | "tags"
type RevisionOf = (key: TaskKey) => Revision
export type Came = "done" | "changed" | "refused"
export type ActiveSaved = { readonly kind: "own"; readonly row: OwnSavedView } | { readonly kind: "space"; readonly row: SavedView }

const SAVE_MS = 250, CHIPS: Readonly<Record<string, Chip>> = taskKind.chips
const AVAILABLE_LAYOUTS = new Set<string>(Object.keys(layouts))
export const pair = (name: Name): Words => [name.zh, name.en]
const words = {
  undo: ["撤销", "Undo"], undone: ["已撤销", "Undone"], notBack: ["没有撤销：{why}", "Nothing taken back: {why}"], some: ["有些内容", "Some of it"],
  kept: ["已撤销；{fields}之后又被改过，没有动", "Undone; {fields}: changed since then and left as it is"], nothingBack: ["没有撤销：{fields}之后又被改过", "Nothing taken back: {fields} has been changed since"],
  changed: ["“{title}”刚被改过，这次没有动它，请再看一眼", "{title} has just been changed, so nothing was done; look at it again"], gone: ["“{title}”已不在这里", "{title} is no longer here"],
  now: ["“{title}”现在是：{state}", "{title} is now: {state}"], saved: ["“{title}”已修改", "{title} is changed"],
  archived: ["“{title}”已归档", "{title} is archived"], back: ["“{title}”已从归档取回", "{title} is out of the archive"],
  deleted: ["“{title}”已移到回收站", "{title} is in the trash"], restored: ["“{title}”已恢复", "{title} is back"], restoredWith: ["“{title}”已恢复，连同 {n} 个子任务", "{title} is back, with {n} of its subtasks"],
  to: ["移到“{state}”", "Move to {state}"], along: ["移到“{state}”，连同 {n} 项未完成的子任务", "Move to {state}, together with {n} open subtasks"],
  viewSaved: ["已保存视图“{name}”", "Saved view “{name}”"],
  viewUpdated: ["已更新视图“{name}”", "Updated view “{name}”"],
  viewRenamed: ["已重命名为“{name}”", "Renamed to “{name}”"],
  viewDeleted: ["已删除视图“{name}”", "Deleted view “{name}”"],
  viewFirstSet: ["已将“{name}”设为团队首选视图", "Set “{name}” as the team’s first view"],
  viewFirstUnset: ["已取消“{name}”的团队首选", "Removed “{name}” as the team’s first view"],
  linkCopied: ["已复制视图链接", "Copied view link"],
  all: ["全部任务", "All tasks"],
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
  readonly device: string
  readonly start: State<string>
  readonly view: State<BoardView>
  readonly missingView = state(false)
  readonly today: State<string>
  readonly rows = state<readonly Task[] | null>(null)
  readonly code = state<ItemCode | undefined>(undefined)
  readonly tasks: Live<Tasks | null>
  readonly projects: Live<readonly Project[]>
  readonly known: Live<readonly Assignee[]>
  readonly source: Live<RowSource<Item>>
  readonly layout: Live<Layout>
  readonly asked: Live<BoardView>
  readonly fields: Live<readonly BoardField[]>
  readonly shown: Live<BoardRows<Item> | null>
  readonly counts: Live<Tally>
  readonly widths: State<Widths>
  readonly savedViews: Live<{ readonly own: readonly (SavedView | OwnSavedView)[]; readonly shared: readonly SavedView[]; readonly first: ViewKey | undefined }>
  readonly activeSaved: Live<ActiveSaved | undefined>
  readonly activeName: Live<Words>
  readonly activeShared: Live<boolean>
  readonly activeFirst: Live<boolean>
  readonly canEditView: Live<boolean>
  readonly dirty: Live<boolean>
  readonly unsupported: Live<readonly UnsupportedFeature[]>
  readonly deleted = state<{ readonly all: number; readonly places: ReadonlyMap<string, DeletedPlace> }>({ all: 0, places: new Map() })
  readonly trash = state(0)
  readonly inTrash = state<{ readonly tasks: readonly InTrash[]; readonly more: string | null } | null>(null)
  readonly #projects = state<readonly Project[] | null>(null)
  readonly #spaceViews = state<readonly SavedView[]>([])
  readonly #ownViews = state<readonly OwnSavedView[]>([])
  readonly #rights = state(0)
  readonly #call: Send
  readonly #moving = new Map<string, Promise<unknown>>()
  #now = new WeakMap<Item, ItemNow | null>()
  #cameFromToday = false
  #visit = false
  #last: ActId | null = null

  constructor(surface: Surface<Screen, Stay>, device: string) {
    this.surface = surface
    this.device = device
    this.#call = sends(surface.stay, event => surface.screen.pressed(event))
    const { stay, life, ground, screen } = surface, { host, clock } = ground
    this.stay = stay
    const ctx = { workspace: stay.workspace.kind, me: stay.me, device }
    const input = screen.input as { readonly of?: string; readonly start?: string; readonly view?: BoardView; readonly item?: string } | undefined

    let initialStart = "today"
    let initialView: BoardView = {}
    let missing = false

    const resolveStart = (id: string): { readonly start: string; readonly view: BoardView } | null => {
      const built = builtinViews(stay.workspace.kind).find(one => one.start === id)
      if (built) return { start: built.start, view: built.view }
      if (id.startsWith("view:")) {
        const found = findVisibleView(stay, ctx, id as ViewKey, "task")
        if (found) return { start: found.row.view, view: viewOfRecord(found.row) }
      }
      return null
    }

    if (input?.start || input?.view) {
      this.#visit = true
      if (input.start) {
        const found = resolveStart(input.start)
        if (found) {
          initialStart = found.start
          initialView = input.view ? { ...definedView(found.view), ...definedView(input.view) } : found.view
        } else {
          initialStart = "all"
          initialView = input.view ?? { layout: "list" }
          missing = true
        }
      } else if (input.view) {
        initialStart = input.view.layout === "today" ? "today" : "all"
        initialView = input.view
      }
    } else {
      const opened = stay.get(looks, stay.me)?.opened ?? null
      const legacy = stay.get(looks, `${stay.me}/all`)?.changed
      if (opened) {
        const found = resolveStart(opened)
        if (found) {
          initialStart = found.start
          const savedChanged = stay.get(looks, `${stay.me}/${found.start}`)?.changed
          initialView = savedChanged ? lookOf(savedChanged) : found.view
        } else {
          const teamFirst = teamFirstView(stay, ctx, "task")
          initialStart = teamFirst ? teamFirst.view : "all"
          initialView = teamFirst ? viewOfRecord(teamFirst) : { layout: "list" }
          missing = true
        }
      } else if (legacy) {
        const read = lookOf(legacy)
        initialStart = read.layout === "today" ? "today" : "all"
        initialView = read
      } else {
        const teamFirst = teamFirstView(stay, ctx, "task")
        if (teamFirst) {
          initialStart = teamFirst.view
          initialView = viewOfRecord(teamFirst)
        } else {
          initialStart = "today"
          initialView = {}
        }
      }
    }

    this.start = state(initialStart)
    this.view = state<BoardView>(initialView)
    this.missingView.value = missing

    const readWidths = (key: string): Widths => {
      const sized = host.keep.read(key) ?? host.keep.read("board.widths")
      return isWidths(sized) ? sized : {}
    }
    this.layout = derived(() => layoutOf(this.view.value))
    let activeWidthKey = `board/${stay.me}/${initialStart}/${layoutOf(initialView)}`
    let lastWidths = readWidths(activeWidthKey)
    this.widths = state<Widths>(lastWidths)
    life.effect(() => {
      const key = `board/${stay.me}/${this.start.value}/${this.layout.value}`
      if (key !== activeWidthKey) {
        activeWidthKey = key
        lastWidths = readWidths(key)
        this.widths.value = lastWidths
      }
    })
    life.effect(() => {
      const now = this.widths.value
      if (now !== lastWidths) {
        lastWidths = now
        host.keep.write(activeWidthKey, now)
      }
    })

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
    life.own(stay.live(views, {}, rows => show(this.#spaceViews, rows)))
    life.own(stay.live(ownViews, {}, rows => show(this.#ownViews, rows)))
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

    this.savedViews = derived(() => {
      this.#spaceViews.value
      this.#ownViews.value
      const { own, shared } = visibleSaved(stay, ctx, "task")
      const first = teamFirstView(stay, ctx, "task")?.view
      return { own, shared, first }
    })
    this.activeSaved = derived((): ActiveSaved | undefined => {
      this.#spaceViews.value
      this.#ownViews.value
      const id = this.start.value
      if (!id.startsWith("view:")) return undefined
      return findVisibleView(stay, ctx, id as ViewKey, "task")
    })
    this.activeShared = derived(() => {
      if (this.alone) return false
      const active = this.activeSaved.value
      return active?.kind === "space" && active.row.shared
    })
    this.activeFirst = derived(() => {
      if (this.alone) return false
      const active = this.activeSaved.value
      return active !== undefined && active.row.view === this.savedViews.value.first
    })
    this.canEditView = derived(() => {
      const active = this.activeSaved.value
      return active !== undefined && canEditRecord(active.row, stay.by, ctx)
    })
    this.dirty = derived(() => {
      const active = this.activeSaved.value
      if (!active) return false
      return !sameView(viewOfRecord(active.row), this.view.value)
    })
    this.unsupported = derived(() => unsupportedIn(this.view.value, AVAILABLE_LAYOUTS))
    this.activeName = derived((): Words => {
      const active = this.activeSaved.value
      if (active) return asWritten(active.row.name)
      const currentLayout = this.layout.value
      if (currentLayout === "today") return pair(layouts.today)
      const built = builtinViews(stay.workspace.kind).find(one => one.start === this.start.value)
      if (built && built.start !== "today") return pair(built.name)
      return words.all
    })

    life.effect(() => {
      const label = this.activeName.value
      screen.title(label[host.language.value === "zh" ? 0 : 1])
    })

    const initialActive = this.activeSaved.peek()
    let lastSyncedSavedKey: string | null = initialStart.startsWith("view:") ? initialStart : null
    let lastSyncedSavedRev: string | null = initialActive?.row.$.revision ?? null
    let lastSyncedSavedView: BoardView | null = initialActive ? viewOfRecord(initialActive.row) : null
    life.effect(() => {
      const id = this.start.value
      const active = this.activeSaved.value
      if (!id.startsWith("view:")) {
        lastSyncedSavedKey = null
        lastSyncedSavedRev = null
        lastSyncedSavedView = null
        return
      }
      if (!active) {
        if (lastSyncedSavedKey === id) {
          this.missingView.value = true
          this.start.value = "all"
          lastSyncedSavedKey = null
          lastSyncedSavedRev = null
          lastSyncedSavedView = null
        }
        return
      }
      const nextSavedView = viewOfRecord(active.row)
      if (lastSyncedSavedKey === id && lastSyncedSavedRev && lastSyncedSavedRev !== active.row.$.revision) {
        if (lastSyncedSavedView && sameView(lastSyncedSavedView, this.view.peek())) this.view.value = nextSavedView
      }
      lastSyncedSavedKey = id
      lastSyncedSavedRev = active.row.$.revision
      lastSyncedSavedView = nextSavedView
    })

    let before: Tasks | undefined
    this.tasks = derived(() => {
      this.#rights.value
      const rows = this.rows.value
      return rows && (before = new Tasks(rows, { look: stay, me: stay.me, device, workspace: stay.workspace.kind, today: this.today.value, deleted: this.deleted.value.places }, before))
    })
    this.projects = derived(() => {
      const used = new Set(this.tasks.value?.items.map(item => item.project))
      return (this.#projects.value ?? []).filter(one => !one.archived || used.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, host.language.value))
    })
    this.known = derived(() => knownIn(this.tasks.value?.items ?? [], stay.me, stay.workspace.kind))
    this.source = derived(() => {
      const language = host.language.value
      return sourceOf({ say: name => name[language], person: one => this.person(one), personOf: id => this.personOf(id), fileOf: key => this.fileName(key), items: this.tasks.value?.items ?? [], projects: this.projects.value, known: this.known.value }, { me: stay.me, today: this.today.value, workspace: stay.workspace.kind })
    })
    this.asked = derived(() => askedOf(this.view.value))
    this.fields = derived(() => fieldsOf(this.view.value, stay.workspace.kind, this.people))
    let drawn: BoardRows<Item> | undefined
    this.shown = derived(() => this.#projects.value && this.tasks.value && (drawn = boardRows(this.tasks.value.items, this.source.value, this.asked.value, drawn)))
    this.counts = derived(() => {
      const base = ["status", "project", "priority", "assignees"], group = this.asked.value.group
      return tally(this.tasks.value?.items ?? [], this.source.value, countedIn(this.view.value), { chips: Object.fromEntries(this.chips().map(([id, chip]) => [id, chip.filters])), fields: group && !base.includes(group) ? [...base, group] : base })
    })

    stay.on(showing, ({ item, open }) => {
      const row = !open && this.shown.peek()?.rows.find(row => row.kind === "item" && !row.context && row.id === item)
      if (row) screen.el.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(row.key)}"]`)?.focus({ preventScroll: true })
    })

    const save = () => {
      if (this.#visit) return
      const currentStart = this.start.peek()
      const currentView = this.view.peek()
      const active = this.activeSaved.peek()
      const changed = active && sameView(viewOfRecord(active.row), currentView) ? null : currentView
      void stay.call(updateLook, { place: stay.me, opened: currentStart })
      void stay.call(updateLook, { place: `${stay.me}/${currentStart}`, changed })
    }
    let waits: (() => void) | null = null, first = true
    life.effect(() => {
      this.view.value
      this.start.value
      if (first || this.#visit) { first = false; return }
      waits?.()
      waits = life.after(SAVE_MS, () => { waits = null; save() })
    })
    stay.leaving(() => { if (waits) save() })
  }

  place(layout: string) { return `board/${this.stay.me}/${this.start.value}/${layout}` }
  get alone() { return this.stay.workspace.kind === "solo" }
  get people() { return !this.alone || this.known.value.length > 0 }
  builtins(): readonly BuiltinView[] { return builtinViews(this.stay.workspace.kind) }
  chips() { return Object.entries(CHIPS).filter(([, chip]) => !(this.alone && chip.for)) }
  person(one: Assignee) { return this.code.value?.nameOf("assignees", one, this.stay) ?? valueOf(one) }
  personOf(id: string) { return this.code.value?.nameOf("person", id, this.stay) ?? id }
  fileName(key: string) { const name = this.stay.nameOf(key as Key); return name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name }

  selectView(nextStart: string) {
    this.#visit = false
    this.#cameFromToday = false
    this.missingView.value = false
    const ctx = { workspace: this.stay.workspace.kind, me: this.stay.me, device: this.device }
    const built = builtinViews(this.stay.workspace.kind).find(one => one.start === nextStart)
    if (built) {
      this.start.value = built.start
      this.view.value = built.view
      void this.stay.call(updateLook, { place: this.stay.me, opened: built.start })
      return
    }
    if (nextStart.startsWith("view:")) {
      const found = findVisibleView(this.stay, ctx, nextStart as ViewKey, "task")
      if (found) {
        this.start.value = found.row.view
        const remembered = this.stay.get(looks, `${this.stay.me}/${found.row.view}`)?.changed
        this.view.value = remembered ? lookOf(remembered) : viewOfRecord(found.row)
        void this.stay.call(updateLook, { place: this.stay.me, opened: found.row.view })
        return
      }
    }
    this.missingView.value = true
    this.start.value = "all"
    this.view.value = { ...taskKind.views.list }
  }

  resetView() {
    const active = this.activeSaved.peek()
    if (!active) return
    this.view.value = viewOfRecord(active.row)
    void this.stay.call(updateLook, { place: `${this.stay.me}/${active.row.view}`, changed: null })
  }

  async createSavedView(name: string, shared: boolean, event?: Event) {
    const press = this.surface.screen.pressed(event)
    const current = this.view.peek()
    const snapshot: BoardView = current.layout ? current : { ...current, layout: this.layout.peek() }
    const { out: { view: key } } = await this.stay.call(
      createView,
      { name, view: snapshot, ...(!this.alone && { shared }) },
      press ? { press } : {},
    )
    this.#visit = false
    this.missingView.value = false
    this.start.value = key
    this.view.value = snapshot
    void this.stay.call(updateLook, { place: this.stay.me, opened: key })
    void this.stay.call(updateLook, { place: `${this.stay.me}/${key}`, changed: null })
    toast(this.surface.ground, { key: "board.view", text: fill(words.viewSaved, { name: name.trim() }) })
  }

  async saveViewChanges(event?: Event) {
    const active = this.activeSaved.peek()
    if (!active) return
    const press = this.surface.screen.pressed(event)
    const diff = patchBetween(viewOfRecord(active.row), this.view.peek())
    if (!diff.set && !diff.clear && !diff.drop) return
    try {
      const { act } = await this.stay.call(updateView, { view: active.row.view, ...diff }, press ? { press } : {})
      void this.stay.call(updateLook, { place: `${this.stay.me}/${active.row.view}`, changed: null })
      if (act) this.#last = act
      toast(this.surface.ground, {
        key: "board.view",
        text: fill(words.viewUpdated, { name: active.row.name }),
        ...(act && { action: { label: words.undo, onPress: (from: From) => this.undo(act, from.event) } }),
      })
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      toast(this.surface.ground, { key: "board.view", text: pair(error.says), tone: "warn" })
    }
  }

  async renameActiveView(name: string, event?: Event) {
    const active = this.activeSaved.peek()
    if (!active) return
    const press = this.surface.screen.pressed(event)
    const { act } = await this.stay.call(updateView, { view: active.row.view, name }, press ? { press } : {})
    if (act) this.#last = act
    toast(this.surface.ground, {
      key: "board.view",
      text: fill(words.viewRenamed, { name: name.trim() }),
      ...(act && { action: { label: words.undo, onPress: (from: From) => this.undo(act, from.event) } }),
    })
  }

  async toggleFirstView(event?: Event) {
    const active = this.activeSaved.peek()
    if (!active || active.kind !== "space" || !active.row.shared || this.alone) return
    const next = !this.activeFirst.peek()
    const press = this.surface.screen.pressed(event)
    try {
      const { act } = await this.stay.call(updateView, { view: active.row.view, first: next }, press ? { press } : {})
      if (act) this.#last = act
      toast(this.surface.ground, {
        key: "board.view",
        text: fill(next ? words.viewFirstSet : words.viewFirstUnset, { name: active.row.name }),
        ...(act && { action: { label: words.undo, onPress: (from: From) => this.undo(act, from.event) } }),
      })
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      toast(this.surface.ground, { key: "board.view", text: pair(error.says), tone: "warn" })
    }
  }

  async deleteActiveView(event?: Event) {
    const active = this.activeSaved.peek()
    if (!active) return
    const press = this.surface.screen.pressed(event)
    const name = active.row.name, key = active.row.view
    await this.stay.call(deleteView, { view: key }, { expect: [active.row.$.revision], ...(press && { press }) })
    const ctx = { workspace: this.stay.workspace.kind, me: this.stay.me, device: this.device }
    const nextFirst = teamFirstView(this.stay, ctx, "task")
    this.start.value = nextFirst ? nextFirst.view : "all"
    this.view.value = nextFirst ? viewOfRecord(nextFirst) : { ...taskKind.views.list }
    void this.stay.call(updateLook, { place: this.stay.me, opened: this.start.peek() })
    void this.stay.call(updateLook, { place: `${this.stay.me}/${key}`, changed: null })
    toast(this.surface.ground, { key: "board.view", text: fill(words.viewDeleted, { name }) })
  }

  async copyCurrentViewLink(event?: Event) {
    const press = this.surface.screen.pressed(event)
    const currentStart = this.start.peek()
    const active = this.activeSaved.peek()
    const includeView = !active || this.dirty.peek()
    try {
      await this.stay.call(copyViewLink, { start: currentStart, ...(includeView && { view: this.view.peek() }) }, press ? { press } : {})
      toast(this.surface.ground, { key: "board.view", text: words.linkCopied })
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      toast(this.surface.ground, { key: "board.view", text: pair(error.says), tone: "warn" })
    }
  }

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
  only(name: string, value: string) {
    const filter = this.view.peek().filters?.[name]
    this.filter(name, same(filter, [value]) ? undefined : [value])
    if (this.layout.peek() === "today") this.set({ layout: "list" })
  }
  isOn(chip: Chip) { return Object.entries(chip.filters).every(([name, filter]) => same(this.view.value.filters?.[name], filter)) }
  press(chip: Chip) {
    const on = this.isOn(chip)
    for (const [name, filter] of Object.entries(chip.filters)) this.filter(name, on ? undefined : filter)
  }
  clear() { this.#cameFromToday = false; this.set({ search: undefined, filters: undefined, done: undefined, showCanceled: undefined, showArchived: undefined }) }
  resetDisplay() { this.set({ group: undefined, order: undefined, fields: undefined, levels: undefined, done: undefined, showCanceled: undefined, showArchived: undefined }) }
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
    return row.may && this.stay.may(restoreTask, { tasks: [row.key] }).yes
  }

  restore({ key, title, revision, along }: InTrash, event: Event): Promise<Came> {
    const back = act(restoreTask, { tasks: [key, ...along.map(one => one.key)] }, [revision, ...along.map(one => one.revision)]), n = along.length, keys = [key, ...along.map(one => one.key)]
    if (keys.some(one => this.#moving.has(one)) || this.stay.fate(taskRecords, key) !== "deleted") return Promise.resolve("refused")
    return this.#during(keys, this.#send({ key, title }, back, event, () => n ? fill(words.restoredWith, { title, n }) : fill(words.restored, { title })).then(came => {
      if (came === "changed") toast(this.surface.ground, { key, text: fill(words.changed, { title }), tone: "warn" })
      return came
    }))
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
      this.#last = act
      toast(ground, { key, text: said(this.stay.get(taskRecords, item.key)), action: { label: words.undo, onPress: (from: From) => this.undo(act, from.event) } })
      return "done"
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (error.code === "changed") return "changed"
      toast(ground, { key, text: pair(error.says), tone: "warn" })
      return "refused"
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

  write(item: Item, name: EditField, change: unknown, event?: Event, { asks, seen = item.row[name] }: { readonly asks?: boolean; readonly seen?: unknown } = {}) {
    const write = taskItem.fields[name]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    const holds = (row: Task) => name === "assignees" || name === "tags" || same(row[name], seen) || this.stay.wrote(taskRecords, item.key, name)?.act === this.#last
    return this.act(item, revision => write({ key: item.key, title: item.title, revision: revision(item.key) }, change), event, () => fill(words.saved, { title: item.title }), { ...asks && { asks }, holds })
  }
  changedBy(key: TaskKey, name: EditField) { return this.stay.wrote(taskRecords, key, name)?.by }
  isNow(item: Item) {
    return (row: Task | undefined): Words => {
      if (!row) return fill(words.deleted, { title: item.title })
      if (row.archived !== item.row.archived) return fill(row.archived ? words.archived : words.back, { title: item.title })
      return fill(words.now, { title: item.title, state: pair(statuses[row.status]) })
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
