import { openItem } from "../../../contracts/detail.ts"
import { todayParts, type BoardView, type Head, type TodayPart } from "../../../contracts/board.ts"
import { repeatWords } from "../../../shared/days/repeat.ts"
import { privateBadge } from "../../../shared/private.ts"
import { asWritten, Button, Chip, DEEPEST, needsUnprovenSign, ProofMark, Tooltip, sentence, counted, derived, fill, h, Path, StateMark, type Child, type Entries, type Fact, type From, type Group, type Live, type Moves, type Step, type Words } from "../../../ui/index.ts"
import { begunIn } from "../begin.ts"
import { isProject, loadsOf, type Load } from "../belongs.ts"
import type { Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"
import { actionsOf, mark } from "./change.ts"
import { about, factsOf } from "./fields.ts"
import { movesOf } from "./moving.ts"
import { noneOf } from "./words.ts"

const MANY = 200, SEVEN = 7
const words = {
  openProject: ["打开项目", "Open project"], children: ["{all} 个子任务，完成 {done} 个", "{all} subtasks, {done} done"], child: ["1 个子任务，完成 {done} 个", "1 subtask, {done} done"], comments: ["评论", "Comments"],
  tasks: ["任务", "Tasks"], move: ["移到…", "Move to…"], chooseSeveral: ["选择多项", "Choose several"], canceled: ["已取消 {count} 项", "{count} canceled"],
  progress: ["{all} 项中完成 {done} 项", "{done} of {all} done"], progressLate: ["{all} 项中完成 {done} 项，逾期 {late} 项", "{done} of {all} done, {late} overdue"],
  all: ["在列表中查看全部 {n} 项", "See all {n} in the list"],
} as const satisfies Record<string, Words>

export class Rows {
  readonly board: Board
  readonly facts: Live<readonly Fact<Row>[]>
  readonly late: Live<ReadonlyMap<unknown, number>>
  readonly #projectTotals: Live<ReadonlyMap<string | null, Load>>
  readonly #aboutNotes: Live<ReadonlyMap<string, Load>>
  readonly projects: Live<readonly Group[]>
  readonly moves: Moves<Row>
  constructor(board: Board) {
    this.board = board
    this.moves = movesOf(board)
    this.projects = derived(() => board.projects.value.map(one => ({ id: one.key as string, name: asWritten(one.name) })))
    this.#aboutNotes = derived(() => loadsOf(board.tasks.value?.items ?? [], item => board.source.value.fields["files"]!.read(item) as readonly string[]))
    this.facts = derived(() => factsOf(board, board.fields.value, board.layout.value))
    this.#projectTotals = derived(() => loadsOf(board.tasks?.value?.items ?? [], item => [item.project]))
    this.late = derived(() => {
      const found = new Map<unknown, number>()
      if (board.asked.value.group === "project") {
        for (const [key, { overdue }] of this.#projectTotals.value) if (overdue > 0) found.set(key, overdue)
        return found
      }
      for (const { group, item } of this.items()) if (item.overdue) found.set(group, (found.get(group) ?? 0) + 1)
      return found
    })
  }

  id = (row: Row) => row.key
  name = (row: Row) => row.item.title
  sign = (row: Row) => mark(row.item)
  after = ({ item }: Row) => {
    const { repeat, due } = item.row, priv = !this.board.alone && Boolean(item.row.$.private)
    const { all, done } = item.subtasks, told = fill(all === 1 ? words.child : words.children, item.subtasks)
    const progress = all > 0 && h(Tooltip, { key: "subtasks", says: told }, h(Chip, { icon: "list-checks", label: told, count: done, of: all, words: "hidden" }))
    const layout = this.board.layout.value, fields = this.board.fields.value, comments = this.board.commentCounts.value.get(item.key) ?? 0
    const askedShown = fields.includes("askedBy") && (layout === "list" || this.board.asked.value.group !== "askedBy") && !this.board.alone
    const proof = this.board.proofOf(item), sign = !askedShown && needsUnprovenSign(proof) ? h(ProofMark, { key: "proof", proof, mode: "icon" }) : null
    const waits = (layout === "list" || layout === "today") && !fields.includes("waits") && about(this.board, item, false)
    const holds = this.#holds(item)
    if (!repeat && !waits && !comments && !priv && !holds && !sign) return progress
    const parts: Child[] = []
    if (priv) parts.push(h(Tooltip, { key: "private", says: privateBadge }, h(Chip, { icon: "lock", label: privateBadge, words: "hidden" })))
    if (sign) parts.push(sign)
    if (progress) parts.push(progress)
    if (comments > 0) parts.push(h(Chip, { key: "comments", icon: "message-square", label: words.comments, count: comments, words: "hidden" }))
    if (repeat) {
      const label: Words = [repeatWords(repeat, "zh", due), repeatWords(repeat, "en", due)]
      parts.push(h(Tooltip, { key: "repeat", says: label }, h(Chip, { icon: "repeat", label, words: "hidden" })))
    }
    if (holds) parts.push(holds)
    if (waits) parts.push(waits)
    return parts.length === 1 ? parts[0] : parts
  }
  /** A note that is a task as a whole says how many open tasks there are besides, and leads to them. */
  #holds({ row: { home } }: Item) {
    if (home?.as !== "note") return null
    const note = this.board.notes.value.keyOf(home.file), load = this.#aboutNotes.value.get(note), n = load ? load.all - load.done - 1 : 0
    return n > 0 && h(Button, { key: "holds", label: counted(n, "项任务在其中", "task in it", "tasks in it"), onPress: () => this.board.narrow({ note }) })
  }
  done = (row: Row) => row.item.status === "canceled" ? words.canceled : row.item.status === "done"
  open = (row: Row, beside = false) => this.board.open(row.item, beside)
  actions = (row: Row) => {
    const actions = actionsOf(this.board, row)
    const today = this.board.layout.peek() === "today", win = this.board.surface.ground.win.peek()
    const finger = typeof win.matchMedia === "function" && win.matchMedia("(hover: none)").matches
    if (row.item.status === "archived" || today && !(this.board.phone.peek() || finger) || actions.length === 1) return actions
    const chooseAction = {
      id: "choose-several",
      icon: "check-check",
      label: words.chooseSeveral,
      onPress: () => {
        const next = new Set(this.board.chosen.peek())
        next.add(row.key)
        this.board.chosen.value = next
      },
    }
    return [actions[0]!, ...today ? [] : [{ id: "move", icon: "arrow-right", label: words.move, onPress: ({ event }: From) => this.moves.onMenu!(row, event) }], chooseAction, ...actions.slice(1)]
  }
  defaults = (group: string) => {
    const field = this.board.asked.peek().group
    return field ? begunIn([{ field, value: group || null }], field === "assignees" ? this.board.known.peek() : []) : null
  }
  add = (group: string) => {
    const known = this.defaults(group)
    if (known) return this.board.create(known)
  }
  group = (row: Row) => String(row.group ?? "")

  /** The way down to a task: whatever of it neither its heading, a column nor the row above it says. */
  belongs = ({ item, level }: Row, apart: boolean): Child => {
    const { board } = this, { layout, group, levels } = board.asked.value, own = apart || levels === false, named = layout === "columns" || isProject(board.at.value) || layout !== "today" && (group === "project" || board.fields.value.includes("project"))
    const project = !named && (own || item.project !== (item.path.at(-1)?.project ?? null)) ? board.projects.value.find(one => one.key === item.project) : undefined
    const slim = board.slim?.value ?? board.phone?.value, deepest = slim ? DEEPEST.slim : DEEPEST.wide
    const clamped = !own && (layout === "list" || layout === "table") && level > deepest
    const ancestors = own ? item.path : clamped ? item.path.slice(-1) : []
    const steps: Step[] = [
      ...project ? [{ id: project.key, name: asWritten(project.name) }] : [],
      ...ancestors.map(one => ({ id: one.key, name: asWritten(one.title), ...!board.phone?.value && { onOpen: (beside: boolean) => { const found = board.tasks.peek()?.byKey.get(one.key); if (found) void board.open(found, beside) } } })),
    ]
    return steps.length > 0 && h(Path, { steps, ...(clamped || slim) && { most: 1 }, line: layout !== "columns" })
  }
  about = (row: Row) => about(this.board, row.item)
  project = (row: Row) => String(row.item.project ?? "")

  entries(rows: readonly Row[], view: BoardView, empty: Child): Entries<Row> {
    const { board } = this, { layout } = view, today = layout === "today", cell = (row: Row, id: string) => layout === "columns" ? id : `${String(row.group)}\n${id}`, keys = new Map(rows.map(row => [cell(row, row.id), row.key]))
    return {
      label: words.tasks, place: board.place(layout ?? "list"), rows, empty, facts: this.facts.value, ...layout === "columns" && !board.fields.value.includes("waits") && { more: this.about }, id: this.id, name: this.name, sign: this.sign, done: today ? undefined : this.done, ...(board.phone.value ? { menu: this.actions } : { actions: this.actions }), onOpen: this.open, after: this.after, dense: view.density === "compact", ...!today && { moves: this.moves, onAdd: this.add },
      ...view.levels !== false && { parent: row => row.item.parent && (keys.get(cell(row, row.item.parent)) ?? "\naway") },
      belongs: this.belongs,
      ...view.group && { group: this.group, groups: today ? this.parts(rows) : this.heads(board.shown.value?.groups ?? [], rows) },
    }
  }

  heads(groups: readonly Head[], rows: readonly Row[] = []): readonly Group[] {
    const { board } = this, by = board.asked.value.group ?? "project", late = this.late.value, { search, filters } = board.view.value
    const projectTotals = by === "project" ? this.#projectTotals.value : null
    const folds = !search && !filters && (board.shown.value?.count ?? 0) > MANY, mine = new Set<unknown>()
    if (folds) for (const row of rows) {
      if (mine.has(row.group)) continue
      if (!row.item.overdue && row.item.status !== "in-progress") continue
      if (row.item.concerns.includes(board.stay.me)) mine.add(row.group)
    }
    return groups.filter(head => !head.empty).map(head => {
      const own = projectTotals?.get(head.value as string | null), all = own?.all ?? head.all, done = own?.done ?? head.done, overdue = own?.overdue ?? late.get(head.value) ?? 0, name: Words = head.value === null ? noneOf(this.board, by) : asWritten(head.label)
      const id = String(head.value ?? ""), project = by === "project" && board.projects.value.find(one => one.key === id)
      return { id, name, ...(board.phone.value || !this.defaults(id)) && { adds: false as const },
        ...project && !board.phone.value && { actions: [{ id: "open-project", label: words.openProject, icon: "external-link", onPress: () => board.stay.call(openItem, { item: project.key }) }] },
        more: overdue ? fill(words.progressLate, { all, done, late: overdue }) : fill(words.progress, { all, done }), folded: folds && !mine.has(head.value) }
    })
  }

  parts(rows: readonly Row[]): readonly Group[] {
    return Object.entries(todayParts).map(([id, name]) => ({ id, name: pair(name), ...this.#more(id as TodayPart, rows) }))
  }
  #more(part: TodayPart, rows: readonly Row[]) {
    const all = this.board.shown.value?.groups.find(head => head.value === part)?.count ?? 0, shown = rows.reduce((sum, row) => sum + Number(row.group === part), 0)
    return { more: all > shown ? h(Button, { label: fill(words.all, { n: all }), onPress: () => this.board.all(part) }) : counted(all, "项", "task", "tasks") }
  }
  today(): readonly Row[] {
    const seen = new Map<unknown, number>()
    return this.items().filter(row => { const n = (seen.get(row.group) ?? 0) + 1; seen.set(row.group, n); return n <= SEVEN })
  }
  items(): readonly Row[] { return this.board.shown.value?.rows.filter((row): row is Row => row.kind === "item" && !row.context) ?? [] }
}
