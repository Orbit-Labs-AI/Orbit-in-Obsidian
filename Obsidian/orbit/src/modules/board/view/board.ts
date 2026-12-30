import { watchPoint } from "../../../shared/points.ts"
import { boardLayouts, copyViewLink, layouts, taskKind, type BoardField, type BoardView, type Chip, type Filter, type ItemRow, type LayoutData, type Name, type RowSource, type Tally, type TodayPart } from "../../../contracts/board.ts"
import { act, amongOf, cameOf, copyLinkMenu, items as itemPages, openItem, openNew, parts as detailParts, sends, showing, type Act, type ItemCode, type ItemNow, type Send, type Step } from "../../../contracts/detail.ts"
import { ensureFile, type FileKey } from "../../../contracts/document.ts"
import { identityChanged, identityReads, type IdentityReads, type RecordProof } from "../../../contracts/identity.ts"
import { countWaiting as inboxCountWaiting, inboxModule, openInbox as openInboxOp } from "../../../contracts/inbox.ts"
import { projects as projectRecords, type Project, type ProjectKey } from "../../../contracts/project.ts"
import { createTask, deletedPlaces, listDeleted, restoreTask, statuses, taskFields, taskItem, tasks as taskRecords, TieSources, type Assignee, type DeletedPlace, type InTrash, type Task, type TaskKey } from "../../../contracts/task.ts"
import { Refusal, rereading, undo, type Draw, type Item as Contributed, type Json, type Key, type Revision, type Screen, type Stay } from "../../../kernel/index.ts"
import { asWritten, derived, fill, state, toast, type From, type Line as MenuLine, type Live, type Screens, type State, type Surface, type ToolbarAction, type Widths, type Words } from "../../../ui/index.ts"
import { askedOf, fieldsOf, layoutOf } from "../looks.ts"
import { authorLabel, nameAuthor, type AuthorInput } from "../../../shared/author.ts"
import { localDay } from "../../../shared/day.ts"
import { noteTitle as noteNameOf } from "../../../shared/path.ts"
import { stayedInTrash } from "../../../shared/tasks.ts"
import { BoardCache, sameDeleted, sameRefs } from "../cache.ts"
import { ACCOUNT_CHANGED, assertAuthorStays } from "../many.ts"
import { boardRows, lazyTally, type BoardRows } from "../rows/rows.ts"
import { knownIn, sharedNames, sourceOf, Tasks, type Item } from "../tasks.ts"
import { placeBeyond, placed, placeOf, type Place } from "../belongs.ts"
import { awayNote, noteFiles, type NoteFiles } from "../notes.ts"
import { builtins, viewOf } from "../views.ts"
import { isCredited, proofOf, recordProofOf, type ProofSource } from "../../../shared/record-credit.ts"
import type { ProofStamp } from "../../../shared/record-proof.ts"
import { titled } from "./belongs.ts"
import { Opened, type Back } from "./opened.ts"

export type Row = ItemRow<Item>
export type EditField = "due" | "start" | "estimate" | "priority" | "project" | "assignees" | "acceptor" | "parent" | "tags"
type RevisionOf = (key: TaskKey) => Revision
export type Came = "done" | "changed" | "refused"
export type Guest = Contributed<LayoutData, Draw>
export type Around = Pick<Screens, "again" | "lines" | "pressed" | "stay" | "noticeSurface"> & { readonly notes?: Pick<Screens["notes"], "show"> }
export type BoardInput = { readonly start?: string; readonly view?: BoardView; readonly person?: string }

const CHIPS: Readonly<Record<string, Chip>> = taskKind.chips
export const pair = (name: Name): Words => [name.zh, name.en]
const words = {
  undo: ["撤销", "Undo"], undone: ["已撤销", "Undone"], notBack: ["没有撤销：{why}", "Nothing taken back: {why}"], some: ["有些内容", "Some of it"],
  kept: ["已撤销；{fields}之后又被改过，没有动", "Undone; {fields}: changed since then and left as it is"], nothingBack: ["没有撤销：{fields}之后又被改过", "Nothing taken back: {fields} has been changed since"],
  changed: ["“{title}”刚被改过，这次没有动它，请再看一眼", "{title} has just been changed, so nothing was done; look at it again"], gone: ["“{title}”已不在这里", "{title} is no longer here"], hidden: ["找不到它了。它可能已经删除，或者你看不到它。", "This can’t be found any more. It may have been deleted, or you may not be able to see it."],
  awayProject: ["已删除的项目", "A deleted project"],
  came: ["“{title}”：{says}", "{title}: {says}"], saved: ["“{title}”已修改", "{title} is changed"], restored: ["“{title}”已恢复", "{title} is back"], restoredWith: ["“{title}”已恢复，连同 {n} 个子任务", "{title} is back, with {n} of its subtasks"],
  restoredLeft: ["“{title}”已恢复；{left}留在回收站", "{title} is back; {left} stayed in the trash"], restoredWithLeft: ["“{title}”已恢复，连同 {n} 个子任务；{left}留在回收站", "{title} is back, with {n} of its subtasks; {left} stayed in the trash"],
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
  /** What the program around the board does for other modules that show something on it. */
  readonly ui: Around
  readonly opened: Opened
  readonly view: State<BoardView>
  readonly name: Live<Words>
  /** The project, note or folder that the title says. */
  readonly at: Live<Place>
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
  /** What the register of files says; a new one when a note was moved, renamed or deleted. */
  readonly notes: Live<NoteFiles>
  /** On a phone the acts of a row open with the row, and the rest waits under More. */
  readonly phone: Live<boolean>
  readonly slim: Live<boolean>
  readonly widths: State<Widths>
  readonly deleted = state<{ readonly all: number; readonly places: ReadonlyMap<string, DeletedPlace> }>({ all: 0, places: new Map() })
  readonly loadFailed = state<Words | null>(null)
  readonly inboxWaiting = state(0)
  readonly commentCounts = state<ReadonlyMap<Key, number>>(new Map())
  /** The rows that are chosen, by their IDs, to be changed in one act. */
  readonly chosen = state<ReadonlySet<string>>(new Set())
  readonly trash = state(0)
  readonly inTrash = state<{ readonly tasks: readonly InTrash[]; readonly more: string | null } | null>(null)
  readonly #projects = state<readonly Project[] | null>(null)
  readonly #sharedNames: Live<string>
  readonly #rights = state(0)
  readonly #identity = state<IdentityReads | undefined>(undefined)
  readonly #identityTick = state(0)
  #proof = new WeakMap<Item, RecordProof>()
  #proofIdentity: ProofSource | undefined
  #proofTick = -1
  readonly #device: string
  /** Sends what a person does, with the press by which he did it. */
  readonly send: Send

  readonly #moving = new Map<string, Promise<unknown>>()
  #watchStops: (() => void)[] = []
  #watch: () => void = () => {}
  #inboxOn = false
  #stopInbox: (() => void) | undefined
  #now = new WeakMap<Item, ItemNow | null>()
  #cameFromToday = false
  #last: { readonly key: string; readonly back: Back } | null = null

  constructor(surface: Surface<Screen, Stay>, device: string, ui: Around, cache?: BoardCache, input?: BoardInput | null) {
    this.surface = surface
    this.#device = device
    this.ui = ui
    this.send = sends(surface.stay, event => surface.screen.pressed(event))
    const { stay, life, ground, screen } = surface, { host, clock } = ground
    this.stay = stay
    const initialInput = input === null ? undefined : (input ?? (screen.input as BoardInput | undefined))
    const opened = this.opened = new Opened(stay, life, this.send, device, initialInput, screen, () => this.#identity.value)
    this.view = opened.view
    const guests = derived(() => (this.guests.value ?? []).map(one => one.data))
    this.phone = derived(() => host.hands.value.form === "phone")
    const narrow = state(false)
    if (typeof life.size === "function" && screen.el && typeof (screen.el as Element).nodeType === "number") {
      life.size(screen.el, ({ width }) => {
        if (width <= 0) return
        const size = parseFloat(ground.win.peek().getComputedStyle(screen.el).fontSize) || 14
        narrow.value = Math.floor(width / size * 10) / 10 < 34
      })
    }
    this.slim = derived(() => this.phone.value || narrow.value)
    this.layout = derived(() => opened.today.value ? "today" : layoutOf(this.view.value, guests.value))
    this.guest = derived(() => this.guests.value?.find(one => one.data.layout === this.layout.value))
    this.at = derived(() => opened.today.value ? {} : placeBeyond(this.view.value, opened.saved.value && viewOf(opened.saved.value)))
    this.name = derived(() => {
      const row = opened.saved.value
      if (opened.today.value) return pair(layouts.today)
      const view = row ? asWritten(row.name) : pair(builtins(stay.workspace.kind).find(one => one.start === opened.start.value)!.name)
      return titled(this, view, opened.start.value === "all")
    })
    const shared = cache && cache.canUse(stay.by) ? cache : undefined, ties = shared ? shared.ties : new TieSources(stay), changed = state(0)
    this.notes = derived(() => { changed.value; this.#rights.value; return shared ? shared.notes : noteFiles(ties.register, stay) })
    life.effect(() => { screen.title(this.name.value[host.language.value === "zh" ? 0 : 1]) })
    let sizes = "", sized: Widths = {}
    this.widths = state(sized)
    life.effect(() => { sizes = `board/${stay.me}/${opened.start.value}/columns`; const kept = host.keep.read(sizes); this.widths.value = sized = isWidths(kept) ? kept : {} })
    life.effect(() => { const now = this.widths.value; if (now !== sized) host.keep.write(sizes, sized = now) })
    this.today = state(localDay(clock.now()))
    let stopComments: (() => void) | undefined
    life.own(stay.items(detailParts, all => {
      stopComments?.()
      stopComments = undefined
      const comments = all.find(one => one.id === "comments")
      if (!comments) { this.commentCounts.value = new Map(); return }
      const watch = (code: { readonly counts?: (stay: Stay, show: (counts: ReadonlyMap<Key, number>) => void) => () => void } | undefined) => {
        if (!code?.counts || life.ended) return
        stopComments = code.counts(stay, counts => { this.commentCounts.value = counts })
      }
      if (comments.code) watch(comments.code)
      else void comments.load().then(watch).catch(() => {})
    }))
    life.own(() => { stopComments?.() })

    let seen = true
    const late = new Map<State<never>, unknown>()
    const show = <T>(box: State<T>, value: T) => { if (seen) box.value = value; else late.set(box as unknown as State<never>, value) }
    life.seen(screen.el, now => {
      seen = now
      if (!now) return
      for (const [box, value] of late) box.value = value as never
      late.clear()
    })
    const actorKey = `${stay.workspace.kind}|${stay.me}|${stay.by?.agent?.id ?? ""}`
    const cachedDeleted = shared?.deleted(actorKey)
    if (cachedDeleted) this.deleted.value = cachedDeleted
    const clearFail = () => { if (this.loadFailed.peek()) this.loadFailed.value = null }
    const watchInbox = () => {
      this.#stopInbox?.()
      this.#stopInbox = undefined
      if (!this.#inboxOn) { this.inboxWaiting.value = 0; return }
      this.#stopInbox = stay.answer(inboxCountWaiting, {}, ({ count }) => show(this.inboxWaiting, count), () => show(this.inboxWaiting, 0))
    }
    shared?.attach()
    this.#watch = () => {
      for (const stop of this.#watchStops) stop()
      this.#watchStops = [
        stay.items(boardLayouts, all => { this.guests.value = all.filter(one => one.data.of.includes(taskKind.of)) }),
        stay.live(taskRecords, {}, rows => { this.#now = new WeakMap(); clearFail(); show(this.rows, rows) }),
        stay.live(projectRecords, {}, rows => { this.#now = new WeakMap(); clearFail(); show(this.#projects, rows) }),
        stay.answer(deletedPlaces, {}, ({ all, places }) => {
          const next = { all, places: new Map(places.map(one => [one.key, one])) }
          shared?.rememberDeleted(actorKey, next)
          const current = this.deleted.peek()
          if (current.all !== next.all || !sameDeleted(current.places, next.places)) show(this.deleted, next)
        }, () => {}),
        stay.items(itemPages, all => { this.#now = new WeakMap(); this.code.value = all.find(one => one.data.kind === taskKind.of)?.code }),
      ]
      if (this.#inboxOn) watchInbox()
    }
    this.#watch()
    if (!shared) stay.on(rereading, () => this.refreshNow())
    if (typeof stay.modules === "function") {
      life.own(stay.modules(all => {
        const on = all.some(one => one.of.id === inboxModule.id && one.state === "running")
        if (on === this.#inboxOn) return
        this.#inboxOn = on
        watchInbox()
      }))
    }
    life.own(() => { this.#stopInbox?.(); this.#stopInbox = undefined; for (const stop of this.#watchStops) stop(); this.#watchStops = [] })
    life.effect(() => {
      const limit = this.trash.value
      if (limit) return stay.answer(listDeleted, { limit }, found => { this.inTrash.value = found })
      this.inTrash.value = null
    })
    life.own(stay.rights(() => { this.#now = new WeakMap(); shared?.bumpRights(); show(this.#rights, this.#rights.peek() + 1) }))
    if (typeof stay.items === "function") {
      life.own(watchPoint(stay, identityReads, code => { this.#identity.value = code }).dispose)
    }
    if (typeof stay.on === "function") {
      stay.on(identityChanged, () => {
        if (life.ended) return
        shared?.bumpRights()
        this.#identityTick.value += 1
        this.#proof = new WeakMap()
        if (this.chosen.peek().size > 0) this.chosen.value = new Set()
      })
    }
    if (shared) {
      life.own(shared.onRefresh(() => { this.refreshNow() }))
    }

    const day = () => { this.today.value = localDay(clock.now()) }
    const alarm = () => { day(); life.after(untilMidnight(clock.now()), alarm) }
    alarm()
    life.effect(() => life.on(ground.win.value, "focus", day))

    life.own(shared ? shared.onTies(() => show(changed, changed.peek() + 1)) : ties.watch(stay, () => show(changed, changed.peek() + 1)))
    let before: Tasks | undefined, beforeKey = "", beforeProjects: readonly Project[] | null = null, beforeDeleted: ReadonlyMap<string, DeletedPlace> | undefined, beforeIdentity: ProofSource | undefined
    this.tasks = derived(() => {
      const rights = this.#rights.value
      const tiesTick = changed.value
      const rawProjects = this.#projects.value
      const rows = this.rows.value
      const identity = this.#identity.value, identityTick = this.#identityTick.value
      if (!rows) return null
      const deleted = this.deleted.value.places
      const asking = { look: stay, me: stay.me, device, workspace: stay.workspace.kind, today: this.today.value, ties, deleted, identity }
      if (shared && rawProjects) return before = shared.tasks(rows, rawProjects, asking, before)
      const key = `${asking.workspace}|${asking.me}|${asking.device}|${asking.today}|${rights}|${tiesTick}|${identityTick}`
      const reuse = before && beforeKey === key && beforeIdentity === identity && sameRefs(beforeProjects, rawProjects) && sameDeleted(beforeDeleted, deleted)
      beforeKey = key
      beforeProjects = rawProjects
      beforeDeleted = deleted
      beforeIdentity = identity
      return before = reuse ? before!.next(rows, asking) : new Tasks(rows, asking, before)
    })
    let named: readonly Project[] = []
    this.projects = derived(() => {
      const currentTasks = this.tasks.value, raw = this.#projects.value
      if (shared && currentTasks && raw) return named = shared.projects(currentTasks, raw, host.language.value)
      const used = (raw ?? []).some(one => one.archived) ? new Set(currentTasks?.items.map(item => item.project)) : undefined
      const now = (raw ?? []).filter(one => !one.archived || used?.has(one.key)).sort((a, b) => a.name.localeCompare(b.name, host.language.value))
      return now.length === named.length && now.every((one, at) => one === named[at]) ? named : named = now
    })
    this.known = derived(() => {
      const currentTasks = this.tasks.value
      if (!currentTasks) return []
      return shared ? shared.known(currentTasks, stay.me, stay.workspace.kind) : knownIn(currentTasks.items, stay.me, stay.workspace.kind)
    })
    this.#sharedNames = derived(() => {
      const currentTasks = this.tasks.value
      if (!currentTasks) return ""
      const agents: Assignee[] = []
      for (const item of currentTasks.items) {
        if (!item.row.assignees.some(one => one.to === "agent")) continue
        for (const one of item.assignees) if (one.to === "agent") agents.push(one)
      }
      return [...sharedNames(agents)].sort().join("\n")
    })
    this.source = derived(() => {
      const language = host.language.value, currentTasks = this.tasks.value, projects = this.projects.value, code = this.code.value
      void this.#identity.value
      void this.#identityTick.value
      const naming = {
        say: (name: Name) => name[language],
        person: (one: Assignee) => this.person(one),
        personOf: (id: string) => this.personOf(id),
        notes: this.notes.value,
        items: currentTasks?.items ?? [],
        projects,
        known: () => this.known.value,
      }
      const ask = { me: stay.me, today: this.today.value, workspace: stay.workspace.kind }
      return shared && currentTasks ? shared.source(currentTasks, projects, language, ask, code, naming) : sourceOf(naming, ask)
    })
    this.asked = derived(() => askedOf(opened.today.value ? { layout: "today" } : this.view.value, guests.value, this.notes.value, this.at.value))
    let fields: readonly BoardField[] = []
    this.fields = derived(() => { const now = fieldsOf(opened.today.value ? { layout: "today" } : this.view.value, stay.workspace.kind, this.people, guests.value, this.at.value); return same(now, fields) ? fields : fields = now })
    let drawn: BoardRows<Item> | undefined
    this.shown = derived(() => {
      const raw = this.#projects.value, currentTasks = this.tasks.value
      if (!raw || !currentTasks) return null
      return drawn = shared ? shared.shown(currentTasks, this.source.value, this.asked.value, drawn) : boardRows(currentTasks.items, this.source.value, this.asked.value, drawn)
    })
    this.counts = derived(() => {
      const currentTasks = this.tasks.value, base = ["status", "when", "project", "priority", "assignees", "tags"], group = this.asked.value.group
      const chipSpecs = Object.fromEntries(this.chips().map(([id, chip]) => [id, chip.filters] as const))
      const view = askedOf(this.view.value, guests.value, this.notes.value, this.at.value)
      const ask = { chips: chipSpecs, fields: group && !base.includes(group) ? [...base, group] : base }
      if (!currentTasks) return lazyTally([], this.source.value, view, ask)
      return shared ? shared.counts(currentTasks, this.source.value, view, ask) : lazyTally(currentTasks.items, this.source.value, view, ask)
    })

    stay.on(showing, ({ item, open }) => {
      if (life.ended) return
      const row = !open && this.shown.peek()?.rows.find(row => row.kind === "item" && !row.context && row.id === item)
      if (row) screen.el.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(row.key)}"]`)?.focus({ preventScroll: true })
    })

  }

  place(_layout?: string) { return `${this.opened.visit ? "visit:" : ""}board/${this.stay.me}/${this.opened.start.value}` }
  actor(): string {
    return this.stay.by?.person ?? this.stay.me
  }
  refreshNow() {
    this.#now = new WeakMap()
    this.loadFailed.value = null
    this.#watch()
  }
  retry() {
    this.loadFailed.value = null
    this.#watch()
  }
  showNote(path: string): boolean {
    const show = this.ui.notes?.show
    if (!show) return false
    void show(path)
    return true
  }
  openInbox() {
    if (!this.#inboxOn) return
    return this.stay.call(openInboxOp, {})
  }
  get alone() { return this.stay.workspace.kind === "solo" }
  get people() {
    if (!this.alone) return true
    const current = this.tasks.value
    if (!current) return false
    return current.items.some(item => item.row.assignees.some(one => one.to === "agent") && item.assignees.some(one => one.to === "agent"))
  }
  chips() { return Object.entries(CHIPS).filter(([, chip]) => !(this.alone && chip.for)) }
  author(input: AuthorInput) {
    void this.#identityTick.value
    const nameOf = typeof this.stay.nameOf === "function" ? (id: string) => this.stay.nameOf(id) : undefined
    return nameAuthor(input, {
      me: this.stay.me,
      workspace: this.stay.workspace.kind,
      device: this.#device,
      identity: this.#identity.value,
      nameOf,
    })
  }
  proofOf(item: Item): RecordProof {
    const identity = this.#identity.value, tick = this.#identityTick.value
    if (this.#proofIdentity !== identity || this.#proofTick !== tick) {
      this.#proof = new WeakMap()
      this.#proofIdentity = identity
      this.#proofTick = tick
    }
    let found = this.#proof.get(item)
    if (!found) this.#proof.set(item, found = recordProofOf(this.stay, taskRecords, item.key, { workspace: this.stay.workspace.kind, identity }))
    return found
  }
  stampProof(stamp: ProofStamp | null | undefined, isPrivate: boolean): RecordProof {
    void this.#identityTick.value
    return proofOf(stamp, { workspace: this.stay.workspace.kind, private: isPrivate, identity: this.#identity.value })
  }
  credits(stamp: ProofStamp | null | undefined, isPrivate: boolean): boolean {
    void this.#identityTick.value
    return isCredited(stamp, { workspace: this.stay.workspace.kind, private: isPrivate, identity: this.#identity.value })
  }
  authorWords(input: AuthorInput): Words {
    return authorLabel(this.author(input))
  }
  person(one: Assignee): string {
    const lang = this.surface.ground.host.language.value === "zh" ? 0 : 1
    if (one.to === "agent") {
      const named = this.author({ person: one.person, agent: one.agent })
      const name = named.name[lang]
      return this.#sharedNames.value.split("\n").includes(one.agent) ? `${name} (${this.personOf(one.person)})` : name
    }
    return this.personOf(one.person)
  }
  personOf(id: string) {
    const lang = this.surface.ground.host.language.value === "zh" ? 0 : 1
    return this.author({ person: id }).name[lang]
  }
  /** What a note is called, by its key or by the path of one that has none. */
  fileName(note: string) { const path = this.notes.value.pathOf(note); return path === null ? awayNote[this.surface.ground.host.language.value] : noteNameOf(path) }
  projectName(key: string): Words {
    const found = this.#projects.value?.find(one => one.key === key)
    return found ? asWritten(found.name) : words.awayProject
  }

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
  /** Narrows the board to a project, a note or a folder, and to nothing else of that kind; without any it shows all of them. */
  narrow(place: Place) {
    this.#leaveToday()
    this.view.value = placed(this.view.peek(), place)
  }
  /** Takes off what was typed and filtered; the place that the title says stays. */
  clear() {
    this.#cameFromToday = false
    const { search: _, filters: __, ...view } = this.view.peek()
    this.view.value = placed(view, this.at.peek())
  }
  clearFilters() { this.set({ filters: undefined }) }
  resetDisplay() { this.set({ density: undefined, group: undefined, swimlane: undefined, order: undefined, fields: undefined, levels: undefined, done: undefined, showCanceled: undefined, showArchived: undefined, checkboxes: undefined }) }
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
      const call = step.act({ words: "", along: step.along?.items ?? [] })
      return this.stay.may(call.by, call.input).yes
    })
  }
  mayField(item: Item, field: EditField): boolean {
    const now = this.now(item)
    if (now?.fate !== "here" || now.mayNot === "every" || now.mayNot.includes(field)) return false
    const write = taskItem.fields[field]!.write as (seen: { readonly key: TaskKey; readonly title: string; readonly revision: Revision }, change: unknown) => Act
    const value = field === "assignees" || field === "tags" ? {} : field === "project" ? item.project : field === "acceptor" ? item.acceptor : field === "parent" ? item.parent : item.row[field]
    const call = write({ key: item.key, title: item.title, revision: item.row.$.revision }, value)
    return this.stay.may(call.by, call.input).yes
  }

  from(key: string, event: Event): From {
    const { ground, screen: { el }, life } = this.surface
    return { at: el.querySelector(`[data-id="${ground.win.peek().CSS.escape(key)}"]`) ?? el, ground, life, event }
  }

  open(item: Pick<Item, "key">, besideOrAt?: boolean | string) {
    const keys = this.trash.peek() ? this.inTrash.peek()?.tasks.map(one => one.key) ?? [] : this.shown.peek()?.rows.flatMap(row => row.kind === "item" && !row.context ? [row.item.key] : []) ?? []
    return this.stay.call(openItem, { item: item.key, among: amongOf(keys, item.key), ...(typeof besideOrAt === "boolean" ? { beside: besideOrAt } : besideOrAt ? { at: besideOrAt } : {}) })
  }
  /** Why the board cannot write right now, or null when writes are allowed. */
  readOnlyReason(): Words | null {
    this.#rights.value
    const may = this.stay.may(createTask, { title: "x" })
    return may.yes ? null : pair(may.says)
  }
  /** The one list of board-level menu lines (export, fetch, scan scope) that any head menu can draw without naming other modules. */
  menu(): readonly MenuLine[] {
    return this.ui.lines("board", { items: this.shown.value?.rows.flatMap(row => row.kind === "item" && !row.context ? [row.id] : []) ?? [] })
  }
  offeredAt(at: string): readonly MenuLine[] {
    return this.ui.lines(at)
  }
  /** What they offer for a task and for any item, under the signs of a row as in the dialog. */
  offeredFor(item: Item): readonly ToolbarAction[] {
    return [...this.ui.lines(taskKind.of, { id: item.key }), ...this.ui.lines("item", { item: item.key }).filter(line => !(item.row.$.private && line.id === copyLinkMenu.id))].map(({ id, label, icon, section, blocked, onPress }) => ({ id, label, icon: icon ?? "chevron-right", onPress, ...section === "danger" && { tone: "danger" as const }, ...blocked && { blocked } }))
  }
  copyLink(input: { readonly start?: string; readonly view?: BoardView }, event?: Event) {
    return this.send({ by: copyViewLink, input }, event)
  }
  /** What is known already, such as from the heading where it is begun, stands on the empty page. */
  async create(known: Readonly<Record<string, unknown>> = {}) {
    return this.stay.call(openNew, { by: taskItem.creates!.by.id, with: { ...await this.here(), ...known } as Json })
  }
  /** What a task has that is begun where the board stands: its project, or the note that it is about, which gets its key now if it had none. */
  async here(): Promise<{ readonly project?: ProjectKey; readonly files?: readonly FileKey[] }> {
    const { project, note } = placeOf(this.view.peek()), notes = this.notes.peek()
    const file = note === undefined ? undefined : notes.is(note) === "unregistered" ? (await this.stay.call(ensureFile, { path: note })).out.file : notes.keyOf(note) as FileKey
    return { ...project && { project }, ...file && { files: [file] } }
  }

  mayRestore(row: InTrash): boolean {
    this.#rights.value
    return row.may && this.stay.may(restoreTask, { tasks: [row.key, ...row.along.map(one => one.key)] }).yes
  }

  restore({ key, title, revision, along, stays }: InTrash, event: Event): Promise<Came> {
    const startedAs = this.actor()
    const back = act(restoreTask, { tasks: [key, ...along.map(one => one.key)] }, [revision, ...along.map(one => one.revision)]), n = along.length, keys = [key, ...along.map(one => one.key)]
    if (keys.some(one => this.#moving.has(one)) || this.stay.fate(taskRecords, key) !== "deleted") return Promise.resolve("refused")
    const left = stays.length ? pair(stayedInTrash(stays).names) : null
    const said = left ? () => n ? fill(words.restoredWithLeft, { title, n, left }) : fill(words.restoredLeft, { title, left }) : () => n ? fill(words.restoredWith, { title, n }) : fill(words.restored, { title })
    return this.#during(keys, this.#send({ key, title }, back, event, said, undefined, undefined, startedAs).then(came => {
      if (came === "changed") toast(this.surface.ground, { key, text: fill(words.changed, { title }), tone: "warn" })
      return came
    }))
  }
  /** A change that a layout of another module asks for. */
  async does({ key, title }: { readonly key: string; readonly title: string }, what: Act, says: Name, event: unknown): Promise<boolean> {
    const startedAs = this.actor()
    const came = await this.#during([key], this.#send({ key: key as TaskKey, title }, what, event as Event | undefined, () => pair(says), undefined, undefined, startedAs))
    if (came === "changed") toast(this.surface.ground, { key, text: fill(words.changed, { title }), tone: "warn" })
    return came === "done"
  }
  async #during(keys: readonly string[], run: Promise<Came>): Promise<Came> {
    for (const key of keys) this.#moving.set(key, run)
    try { return await run } finally { for (const key of keys) if (this.#moving.get(key) === run) this.#moving.delete(key) }
  }
  async act(item: Item, make: (revision: RevisionOf) => Act, event: Event | undefined, said: (row: Task | undefined) => Words, { asks = false, holds, after, detail }: { readonly asks?: boolean; readonly holds?: (row: Task) => boolean; readonly after?: () => void; readonly detail?: Words | undefined } = {}): Promise<Came> {
    const startedAs = this.actor(), tasks = this.tasks.peek(), before = this.#moving.get(item.key), { ground } = this.surface, about = { key: item.key, tone: "warn" as const }
    const drawn: RevisionOf = key => (tasks?.byKey.get(key) ?? item).row.$.revision, now: RevisionOf = key => this.stay.get(taskRecords, key)?.$.revision ?? drawn(key)
    return this.#during([item.key], (async (): Promise<Came> => {
      await before
      if (!this.alone && this.actor() !== startedAs) {
        toast(ground, { ...about, text: pair(ACCOUNT_CHANGED) })
        return "refused"
      }
      for (;;) {
        const row = this.stay.get(taskRecords, item.key)
        if (!row) { toast(ground, { ...about, text: this.stay.fate(taskRecords, item.key) === "deleted" ? fill(words.gone, { title: item.title }) : words.hidden }); return "refused" }
        const came = holds?.(row) === false ? "changed" : await this.#send(item, make(before || holds ? now : drawn), event, said, after, detail, startedAs)
        if (came !== "changed") return came
        const next = this.stay.get(taskRecords, item.key)
        if (next && holds?.(next) && next.$.revision !== row.$.revision) continue
        if (!asks) toast(ground, { ...about, text: fill(words.changed, { title: item.title }) })
        return came
      }
    })())
  }
  /** Takes a step at once, with everything that goes along. What came of it stands in one line, beside the way back. */
  take(item: Item, step: Step, event: Event | undefined, { words: said = "", asks = false }: { readonly words?: string; readonly asks?: boolean } = {}) {
    const { title } = step.item, along = step.along?.items ?? []
    const names = step.id === "finish" || step.id === "accept" ? along.map(one => one.title) : []
    const detail: Words | undefined = names.length ? [names.join("、"), names.join(", ")] : undefined
    return this.act({ ...item, title }, () => step.act({ words: said, along }), event, () => fill(words.came, { title, says: pair(cameOf(step)) }), { asks, detail })
  }
  async #send(item: Pick<Item, "key" | "title">, what: Act, event: Event | undefined, said: (row: Task | undefined) => Words, after?: () => void, detail?: Words, startedAs?: string): Promise<Came> {
    const { ground } = this.surface, { key } = item
    try {
      if (startedAs !== undefined) assertAuthorStays(startedAs, this.actor(), this.stay.workspace.kind)
      const { act } = await this.send(what, event)
      if (!act) return "done"
      this.did(key, said(this.stay.get(taskRecords, item.key)), { act, ...after && { after } }, detail)
      return "done"
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (error.code === "changed") return "changed"
      toast(ground, { key, text: pair(error.says), tone: "warn" })
      return "refused"
    }
  }
  /** Says what has been done, and keeps the way back for the message and for Mod+Z; both are spent together. */
  did(key: string, text: Words, back: Back, detail?: Words) {
    const last = this.#last = { key, back }
    toast(this.surface.ground, { key, text, detail, action: { label: words.undo, onPress: (from: From) => this.undo(from.event, last) } })
  }
  async undo(event: Event, which = this.#last) {
    if (!which) return
    if (which === this.#last) this.#last = null
    const { key, back } = which, say = (text: Words, tone?: "warn") => toast(this.surface.ground, { key, text, ...tone && { tone } })
    try {
      if ("run" in back) await back.run(event)
      else {
        const { out: { undone, kept } } = await this.send({ by: undo, input: { act: back.act } }, event)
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
    return this.act(item, revision => write({ key: item.key, title: item.title, revision: revision(item.key) }, change), event, this.isChanged(item), { ...asks && { asks }, holds })
  }
  changedStamp(key: TaskKey, name: EditField) { return this.stay.wrote(taskRecords, key, name) }
  isChanged(item: Item) { return (): Words => fill(words.saved, { title: item.title }) }
  changedBy(key: TaskKey, name: EditField) { return this.stay.wrote(taskRecords, key, name)?.by }
  isNow(item: Item) { return (row: Task | undefined): Words => fill(words.came, { title: row?.title ?? item.title, says: pair(statuses[row?.status ?? item.row.status] ?? taskKind.fields.status.none) }) }
}
