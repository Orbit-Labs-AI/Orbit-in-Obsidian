import { priorities, promoteCheckbox, type Assignee } from "../../../contracts/task.ts"
import { checkboxes, listCheckboxes, updateCheckbox } from "../../../contracts/task-notes.ts"
import { act } from "../../../contracts/detail.ts"
import type { FileKey } from "../../../contracts/document.ts"
import { filesChanged, Refusal, rereading, type ActId } from "../../../kernel/index.ts"
import {
  asWritten, Button, Checkbox, component, counted, dateSlip, derived, Disclosure, fill, h, list, LoadingState, Native, PickerList, popover, s, sentence, state, toast,
  type Fact, type From, type Group, type Life, type Live, type State, type ToolbarAction, type Words,
} from "../../../ui/index.ts"
import { boxesOf, countOf, notesAt, rowsOf, shownOf, tickOf, withNote, type Box, type BoxRow } from "../boxes.ts"
import { placeOf } from "../belongs.ts"
import { awayNote, calledOf } from "../notes.ts"
import type { Item } from "../tasks.ts"
import { pair, type Board } from "./board.ts"
import { narrowedOf } from "./find.ts"
import { dayWords } from "./words.ts"

const words = {
  label: ["笔记中的复选框", "Checkboxes in notes"], all: ["{notes}中有{boxes}", "{boxes} in {notes}"], some: ["已读的{notes}中有{boxes}", "{boxes} in {notes} so far"], none: ["这里的笔记中没有要显示的复选框", "No checkboxes to show in the notes here"],
  reading: ["正在读取笔记", "Reading notes"], again: ["重试", "Try again"], open: ["打开这篇笔记", "Open the note"], repeats: ["重复项请在笔记中勾选", "Tick a repeating one in its note"],
  day: ["安排日期，变成任务", "Make it a task with a due date"], who: ["交给别人，变成任务", "Make it a task for somebody"], agent: ["交给 Agent，变成任务", "Make it a task for an agent"], due: ["截止日期", "Due date"], names: ["负责人", "Assignee"], agents: ["Agent", "Agent"],
  ticked: ["已勾选“{title}”", "{title} is ticked"], unticked: ["已取消勾选“{title}”", "{title} is no longer ticked"], made: ["“{title}”现在是任务", "{title} is a task now"], moved: ["这一行刚被改过，请再看一眼", "This line has just been changed; look at it again"],
} as const satisfies Record<string, Words>
const KEY = "board.boxes"

/** Reads the checkboxes of notes page by page, and only while somebody looks; it knows how far it has come. */
export class BoxReading {
  readonly board: Board
  readonly boxes = state<readonly Box[]>([])
  readonly far = state<{ readonly read: number; readonly notes: number } | null>(null)
  readonly more = state(true)
  readonly failed = state<Words | null>(null)
  readonly rows: Live<readonly BoxRow[]>
  /** Whether there is anything to read here; a filter for what only tasks have leaves no checkbox. */
  readonly offered: Live<boolean>
  readonly #asked: Live<string>
  readonly #ticked = state<ReadonlySet<string>>(new Set())
  readonly #stale = new Set<string>()
  #after: string | number | null = null
  #turn = 0
  #reading: Promise<void> | null = null
  #seen = false

  constructor(board: Board, life: Life) {
    this.board = board
    const place = derived(() => placeOf(board.view.value))
    this.offered = derived(() => {
      const { value: layout } = board.layout, { value: view } = board.view, note = place.value.note
      return (layout === "list" || layout === "table") && boxesOf(view, board.stay.workspace.kind) !== "none" && !Object.keys(view.filters ?? {}).some(field => !["project", "files", "folder"].includes(field)) && (note === undefined || board.notes.value.keyOf(note).startsWith("file:"))
    })
    this.#asked = derived(() => JSON.stringify([boxesOf(board.view.value, board.stay.workspace.kind) === "marked", place.value.note === undefined ? null : board.notes.value.keyOf(place.value.note)]))
    const numbered = derived(() => rowsOf(this.boxes.value)), isAt = derived(() => {
      const about = new Map<string, Set<string | null>>(), files = board.source.value.fields["files"]!
      if (place.value.project !== undefined) for (const item of board.tasks.value?.items ?? []) for (const file of files.read(item as Item) as readonly string[]) about.set(file, (about.get(file) ?? new Set()).add(item.project))
      return notesAt(place.value, { notes: board.notes.value, projects: board.projects.value, about: file => about.get(file) })
    })
    this.rows = derived(() => shownOf(numbered.value, this.#ticked.value, isAt.value, board.view.value.search))
    life.effect(() => { void this.#asked.value; this.begin() })
    board.stay.on(rereading, () => this.begin())
    board.stay.on(filesChanged, ({ files }) => { void this.changed(files.map(one => one.path)) })
  }

  begin() {
    this.#turn += 1
    this.#after = null
    this.#stale.clear()
    this.boxes.value = []
    this.far.value = null
    this.failed.value = null
    this.more.value = true
    this.#ticked.value = new Set()
  }
  look(seen: boolean) {
    this.#seen = seen
    if (seen) void this.freshen()
  }

  #askedNow(): readonly [boolean, FileKey | null] { return JSON.parse(this.#asked.peek()) as [boolean, FileKey | null] }
  /** Whether this note has been read already; the others come by themselves, as they are then. */
  #has(file: string): boolean {
    const [, only] = this.#askedNow()
    if (!file.startsWith("file:") || !this.far.peek()) return false
    return only ? file === only : typeof this.#after !== "string" || file < this.#after.split("/", 1)[0]!
  }

  next(): Promise<void> {
    if (this.#reading || !this.more.peek()) return this.#reading ?? Promise.resolve()
    return this.#reading = this.#page().finally(() => { this.#reading = null })
  }
  async #page() {
    const turn = this.#turn, [marked, file] = this.#askedNow(), after = this.#after, { stay } = this.board
    try {
      const found = file ? await this.#note(file, marked) : (await stay.call(listCheckboxes, { ...marked && { marked }, ...typeof after === "string" && { after } })).out
      if (turn !== this.#turn) return
      const { rows, more, read, notes } = Array.isArray(found) ? { rows: found as readonly Box[], more: null, read: 1, notes: 1 } : found as { rows: readonly Box[]; more: string | null; read: number; notes: number }
      this.#after = more
      this.boxes.value = [...this.boxes.peek(), ...rows]
      this.far.value = { read, notes }
      this.more.value = more !== null
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (turn !== this.#turn) return
      if (error.code === "changed" && after !== null) return this.begin()
      this.failed.value = pair(error.says)
    }
  }
  async #note(file: FileKey, marked: boolean): Promise<readonly Box[]> {
    const all: Box[] = []
    for (let after: number | null = 0; after !== null;) {
      const { out }: { readonly out: { readonly rows: readonly Omit<Box, "file">[]; readonly more: number | null } } = await this.board.stay.call(checkboxes, { file, ...marked && { marked }, ...after > 0 && { after } })
      all.push(...out.rows.map(row => ({ file, ...row })))
      after = out.more
    }
    return all
  }
  /** What was written elsewhere is read again, at once or when somebody looks. */
  async changed(paths: readonly string[]) {
    for (const path of paths) { const file = this.board.notes.peek().keyOf(path); if (this.#has(file)) this.#stale.add(file) }
    if (this.#seen) await this.freshen()
  }
  async freshen() {
    for (const file of [...this.#stale]) { this.#stale.delete(file); await this.again(file as FileKey) }
  }
  async again(file: FileKey) {
    const turn = this.#turn, [marked] = this.#askedNow()
    let now: readonly Box[] = []
    try { now = await this.#note(file, marked) } catch (error) { if (!(error instanceof Refusal)) throw error }
    if (turn === this.#turn) this.boxes.value = withNote(this.boxes.peek(), file, now)
  }

  async tick({ id, box }: BoxRow, ticked: boolean, event?: Event) {
    this.#ticked.value = new Set([...this.#ticked.peek(), tickOf(box)])
    if (!await this.#write(box, ticked, event)) return
    const back = async (event: Event) => {
      const line = this.boxes.peek().find(one => tickOf(one) === tickOf(box) && one.ticked === ticked)
      if (!line) throw new Refusal("changed", { zh: words.moved[0], en: words.moved[1] })
      await this.board.send(act(updateCheckbox, { file: line.file, at: line.at, ticked: !ticked }, []), event)
      await this.again(line.file)
    }
    this.board.did(id, fill(ticked ? words.ticked : words.unticked, { title: box.title }), { run: back })
  }
  async #write({ file, at }: Box, ticked: boolean, event?: Event) {
    try { await this.board.send(act(updateCheckbox, { file, at, ticked }, []), event); return true } catch (error) { return this.#refused(error) } finally { await this.again(file) }
  }
  /** A day or a name makes a task of it; the line in the note stays and gets the mark of the task. */
  async make({ id, box }: BoxRow, given: { readonly due?: string; readonly assignees?: readonly Assignee[] }, event?: Event) {
    const { file, at, title } = box
    try {
      const { out } = await this.board.send(act(promoteCheckbox, { file, at, ...given } as never, []), event) as { readonly out: { readonly undo: ActId } }
      this.board.did(id, fill(words.made, { title }), { act: out.undo, after: () => { void this.again(file) } })
    } catch (error) { this.#refused(error) } finally { await this.again(file) }
  }
  #refused(error: unknown): false {
    if (!(error instanceof Refusal)) throw error
    toast(this.board.surface.ground, { key: KEY, text: pair(error.says), tone: "warn" })
    return false
  }
}

const Tick = component({
  id: "board-box", name: ["笔记中的复选框", "Checkbox of a note"], purpose: ["勾选或取消勾选笔记中的这一行。", "Ticks this line of a note, or takes the tick off."],
  props: { row: s.own<BoxRow>(), tick: s.own<(next: boolean) => void>() }, words, role: "none", keys: [], states: { rest: ["未勾选", "Not ticked"], ticked: ["已勾选", "Ticked"] },
}, ui => {
  const on: State<boolean> = state(ui.props.peek().row.box.ticked)
  ui.life.effect(() => { on.value = ui.props.value.row.box.ticked })
  return ({ row: { box }, tick }) => h(Checkbox, { label: asWritten(box.title), words: "hidden", checked: on, ...box.repeats && { blocked: words.repeats }, onChange: (next: boolean) => tick(next) })
})

const BoxList = component({
  id: "board-boxes-list", name: ["复选框列表", "List of checkboxes"], purpose: ["按笔记列出复选框，看到末尾时才继续读取。", "The checkboxes by note; it reads on only when its end comes into sight."],
  props: { reading: s.own<BoxReading>() }, words, role: "none", keys: [], states: { rest: ["读完了", "All read"], reading: ["正在读取", "Reading"], empty: ["没有复选框", "None"], failed: ["没有读到", "Not read"] },
}, ui => {
  const { reading } = ui.props.peek(), { board } = reading, sight = state(false), open = (file: string) => { const path = board.notes.peek().pathOf(file); if (path !== null) board.showNote(path) }
  const end = (element: HTMLElement, life: Life) => {
    life.seen(element, seen => { sight.value = seen })
    life.own(() => { sight.value = false })
  }
  ui.life.effect(() => {
    void reading.far.value
    if (sight.value && reading.more.value && !reading.failed.value) ui.life.frame(() => ui.life.frame(() => { if (sight.peek()) void reading.next() }))
  })
  reading.look(true)
  ui.life.own(() => reading.look(false))

  const nameOf = (name: string) => board.alone ? board.person({ to: "agent", person: board.stay.me, agent: name } as Assignee) : board.personOf(`gh-${name}`)
  const facts: readonly Fact<BoxRow>[] = [
    { id: "names", name: board.alone ? words.agents : words.names, width: 132, draw: ({ box }) => box.names.length ? asWritten(box.names.map(nameOf).join(", ")) : null },
    { id: "due", name: words.due, width: 124, end: true, draw: ({ box }) => box.due ? sentence(dayWords(box.due, board.today.value), {}) : null },
  ]
  const day = (row: BoxRow) => popover({ title: words.day, head: "heard", draw: close => dateSlip({ label: words.due, value: row.box.due ?? "", today: board.today.peek(), onClose: why => { if (why !== "done") close() }, onCommit: due => { close(); if (due) void reading.make(row, { due }) } }) })
  const who = (row: BoxRow) => popover({ title: board.alone ? words.agent : words.who, head: "heard", draw: close => {
    const choices = board.code.peek()?.choices("assignees", null, board.stay) ?? []
    return h(PickerList, { spec: {
      label: board.alone ? words.agents : words.names, options: () => choices.map((one, at) => ({ id: String(at), label: asWritten(one.title) })), kind: "generic", workspace: board.alone ? "personal" : "team", wakeableOnly: false, multiple: false, query: state(""), showSearch: true, inline: false, selectedIds: () => [], onClose: close,
      onSelect: (option, event) => { close(); void reading.make(row, { assignees: [choices[Number(option.id)]!.value as Assignee] }, event) },
    } })
  } })
  const at = (row: BoxRow, opens: ReturnType<typeof popover>) => ({ event }: From) => opens(board.from(row.id, event))
  const own = {
    label: words.label, place: KEY, facts, empty: words.none, id: (row: BoxRow) => row.id, name: (row: BoxRow) => row.box.title, done: (row: BoxRow) => row.box.ticked, onOpen: (row: BoxRow) => open(row.box.file),
    sign: (row: BoxRow) => h(Tick, { row, tick: next => { void reading.tick(row, next) } }),
    after: ({ box }: BoxRow) => box.priority === "none" ? null : pair(priorities[box.priority]),
    more: ({ box }: BoxRow) => box.repeats ? words.repeats : null,
    actions: (row: BoxRow): readonly ToolbarAction[] => row.box.ticked ? [] : [
      { id: "open", icon: "file-text", label: words.open, onPress: () => open(row.box.file) },
      { id: "due", icon: "calendar", label: words.day, onPress: at(row, day(row)) },
      { id: "assignees", icon: "user", label: board.alone ? words.agent : words.who, onPress: at(row, who(row)) },
    ],
  }
  return () => {
    const { value: rows } = reading.rows, { value: failed } = reading.failed, { value: more } = reading.more, { value: far } = reading.far, files = [...new Set(rows.map(row => row.box.file))]
    const called = calledOf(files, board.notes.value, awayNote[board.surface.ground.host.language.value])
    const groups: readonly Group[] = files.map(file => ({ id: file, name: asWritten(called.get(file)!), adds: false, actions: [{ id: "open-note", icon: "file-text", label: words.open, onPress: () => open(file) }] }))
    return [
      (rows.length > 0 || !more && !failed) && list<BoxRow>({ ...own, rows, ...files.length > 1 && { group: (row: BoxRow) => row.box.file, groups } }),
      failed ? sentence(["{why} {again}", "{why} {again}"], { why: failed, again: h(Button, { label: words.again, onPress: () => reading.begin() }) })
        : more && [h(LoadingState, { key: "far", kind: "line", label: words.reading, ...far && far.notes > 0 && { done: far.read, total: far.notes } }), h(Native, { key: "end", mount: end })],
    ]
  }
})

export const BoxFold = component({
  id: "board-boxes", name: ["笔记中的复选框", "Checkboxes in notes"], purpose: ["列表下面的一行，说出笔记中有多少复选框；打开后才读取。", "One line below the list that says how many checkboxes there are in notes; nothing is read before it is opened."],
  props: { reading: s.own<BoxReading>() }, words, role: "none", keys: [], states: { rest: ["收起", "Folded"], open: ["打开", "Open"] },
}, () => ({ reading }) => {
  if (!reading.offered.value) return null
  const { boxes, notes } = countOf(reading.rows.value), far = reading.far.value, many = { boxes: counted(boxes, "个复选框", "checkbox", "checkboxes"), notes: counted(notes, "篇笔记", "note", "notes") }
  return h(Disclosure, { label: words.label, place: KEY, folds: [{ id: "boxes", says: far && boxes ? fill(reading.more.value ? words.some : words.all, many) : words.label, draw: () => h(BoxList, { reading }) }] })
})
