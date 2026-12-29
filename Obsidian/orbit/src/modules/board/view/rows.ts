import { taskKind, todayParts, type BoardField, type BoardView, type Head, type Name, type TodayPart } from "../../../contracts/board.ts"
import { statuses, type Status } from "../../../contracts/task.ts"
import { daysBetween } from "../../../shared/day.ts"
import { closed } from "../../../shared/tasks.ts"
import { asWritten, Button, counted, derived, fill, formatDay, h, Path, sentence, StateMark, type Child, type Entries, type Fact, type Group, type Lane, type Live, type Step, type Words } from "../../../ui/index.ts"
import { archived, lateIn, whenOf, type Item } from "../tasks.ts"
import { actionsOf, dueWord, mark, priorityWord, stateWord, whoWord } from "./change.ts"
import { namesOf, pair, type Board, type Row } from "./board.ts"

const MANY = 200, SEVEN = 7
const words = {
  tasks: ["任务", "Tasks"], none: ["没有任务", "No tasks"], about: ["进展", "Progress"],
  late: ["逾期 {n} 天", "{n} days overdue"], lateOne: ["逾期 1 天", "1 day overdue"],
  waits: ["等“{title}”完成", "Waits for {title}"], more: ["等“{title}”和另外 {n} 项完成", "Waits for {title} and {n} more"], start: ["{day}起可以做", "Can begin on {day}"], away: ["等的内容还没到这台设备", "Waits for something that isn’t here yet"], circle: ["在互相等待，请选择", "They wait for each other; choose"],
  broken: ["{fields}读不出来，请打开查看", "{fields} can’t be read; open the task"], twice: ["{fields}在两台设备上改得不同，请打开选择", "{fields}: changed differently on two devices; open the task and choose"],
  accept: ["等 {person} 验收", "Waits for {person} to accept"], mine: ["等你验收", "Waits for you to accept"], acceptUnknown: ["等待验收，验收人未知", "Waits for acceptance; acceptor unknown"], again: ["验收后又改过，等你再看", "Changed since it was accepted; look again"],
  progress: ["{all} 项中完成 {done} 项", "{done} of {all} done"], progressLate: ["{all} 项中完成 {done} 项，逾期 {late} 项", "{done} of {all} done, {late} overdue"], lateIn: ["逾期 {n}", "{n} overdue"],
  goneAbove: ["上级任务“{title}”已删除", "Its parent “{title}” was deleted"],
  all: ["在列表中查看全部 {n} 项", "See all {n} in the list"],
} as const satisfies Record<string, Words>

const NEAR = 7, FAR = 180
export function dayWords(day: string, today: string): Words {
  const away = daysBetween(today, day), at = new Date(`${day}T12:00:00`), year = Math.abs(away) > FAR && day.slice(0, 4) !== today.slice(0, 4)
  if (Math.abs(away) < 2) return [formatDay(day, "zh", { base: today }), formatDay(day, "en", { base: today })]
  const say = (locale: string) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...away > 0 && away < NEAR && { weekday: "short" }, ...year && { year: "numeric" } }).format(at)
  return [say("zh-CN"), say("en")]
}

const LONG = 60, short = (title: string) => title.length > LONG ? `${title.slice(0, LONG).trimEnd()}…` : title

export function lineOf(board: Board, item: Item): { readonly state: "in-review" | "waiting" | "ready" | "failed"; readonly label: Words } | null {
  const torn = (is: "unreadable" | "other-value") => item.row.$.open.flatMap(one => one.is === is ? [one.field.split("/", 1)[0]!] : []), broken = torn("unreadable"), twice = torn("other-value")
  if (broken.length || twice.length) return { state: "failed", label: fill(broken.length ? words.broken : words.twice, { fields: namesOf(broken.length ? broken : twice) }) }
  if (item.acceptance === "again") return { state: "in-review", label: words.again }
  if (item.status === "in-review") return { state: "in-review", label: board.alone || item.acceptor === board.stay.me ? words.mine : item.acceptor ? fill(words.accept, { person: board.personOf(item.acceptor) }) : words.acceptUnknown }
  const on = item.waiting.filter(one => one.on === "prerequisite"), first = on[0], [other] = item.waiting
  if (first?.on === "prerequisite") return { state: "waiting", label: on.length > 1 ? fill(words.more, { title: short(first.title), n: on.length - 1 }) : fill(words.waits, { title: short(first.title) }) }
  if (!other) return null
  return { state: "waiting", label: other.on === "start" ? fill(words.start, { day: dayWords(other.day, board.today.value) }) : other.on === "circle" ? words.circle : words.away }
}

export function dueOf(item: Item, today: string): { readonly said: Words | undefined; readonly late: boolean } {
  if (!item.due) return { said: undefined, late: false }
  const late = item.overdue ? daysBetween(item.due, today) : 0
  return { said: !late ? dayWords(item.due, today) : late === 1 ? words.lateOne : fill(words.late, { n: late }), late: late > 0 }
}

export class Rows {
  readonly board: Board
  readonly facts: Live<readonly Fact<Row>[]>
  readonly cards: Live<readonly Fact<Row>[]>
  readonly #about: Fact<Row>
  readonly projects: Live<readonly Group[]>
  constructor(board: Board) {
    this.board = board
    this.projects = derived(() => board.projects.value.map(one => ({ id: one.key as string, name: asWritten(one.name) })))
    const fact = (id: string, name: Name | Words, width: number, draw: (item: Item) => Child, more: Partial<Fact<Row>> = {}): Fact<Row> => ({ id, name: "zh" in name ? pair(name) : name, width, draw: row => draw(row.item), ...more })
    const { fields } = taskKind
    this.#about = fact("about", words.about, 230, item => { const line = lineOf(board, item); return line ? h(StateMark, line) : item.goneAbove !== null && !closed(item.row) && sentence(fill(words.goneAbove, { title: short(item.goneAbove) }), {}, "side") })
    this.facts = derived(() => [
      fact("priority", fields.priority.name, 72, item => priorityWord(board, item)),
      ...board.people ? [fact("who", board.alone ? fields.assignees.alone : fields.assignees.name, 120, item => whoWord(board, item))] : [],
      fact("status", fields.status.name, board.surface.ground.host.language.value === "zh" ? 92 : 150, item => stateWord(board, item)),
      fact("due", fields.due.name, 124, item => { const { said, late } = dueOf(item, board.today.value); return dueWord(board, item, said, late) }, { end: true }),
    ])
    this.cards = derived(() => {
      const all = this.facts.value, find = (id: string) => all.find(one => one.id === id)!, person = all.find(one => one.id === "who"), priority = find("priority")
      return [this.#about, person ? { ...person, draw: row => { const who = person.draw(row) as Child, first = priority.draw(row) as Child; return who && first ? sentence(["{who} · {first}", "{who} · {first}"], { who, first }, "side") : who || first } } : priority, find("due")]
    })
  }

  id = (row: Row) => row.key
  name = (row: Row) => row.item.title
  sign = (row: Row) => mark(row.item)
  done = (row: Row) => row.item.status === "done" || row.item.status === "canceled"
  open = (row: Row) => this.board.open(row.item)
  actions = (row: Row) => actionsOf(this.board, row)
  group = (row: Row) => String(row.group ?? "")

  #place(item: Item, project: Item["project"]): Child {
    const { board } = this, name = project && board.projects.value.find(one => one.key === project)?.name
    const steps: Step[] = [
      ...project && name ? [{ id: project, name: asWritten(name) }] : [],
      ...item.path.map(one => ({ id: one.key, name: asWritten(one.title), onOpen: () => { const found = board.tasks.peek()?.byKey.get(one.key); if (found) void board.open(found) } })),
    ]
    return steps.length > 0 && h(Path, { steps })
  }
  about = (row: Row) => this.#about.draw(row)
  under = (row: Row) => this.#place(row.item, null)
  whole = (row: Row) => this.#place(row.item, row.item.project)
  project = (row: Row) => String(row.item.project ?? "")

  #noneOf(field: string | null | undefined): Words {
    const meta = field && field in taskKind.fields ? taskKind.fields[field as BoardField] : undefined
    if (meta && this.board.alone && "noneAlone" in meta) return pair(meta.noneAlone)
    if (meta && "none" in meta) return pair(meta.none)
    return pair(taskKind.fields.project.none)
  }

  entries(rows: readonly Row[], view: BoardView, empty: Child, facts?: readonly Fact<Row>[]): Entries<Row> {
    const { board } = this, today = view.layout === "today", cell = (row: Row, id: string) => view.layout === "columns" ? id : `${String(row.group)}\n${id}`, keys = new Map(rows.map(row => [cell(row, row.id), row.key]))
    const hasProject = !today && (view.group === "project" || board.fields.value.includes("project")), levels = view.levels !== false
    return {
      label: words.tasks, place: `board/${board.stay.me}/all/${view.layout}`, rows, empty, facts: facts ?? (view.layout === "columns" ? this.cards.value : this.facts.value), ...(view.layout !== "columns" && view.layout !== "table") && { more: this.about }, id: this.id, name: this.name, sign: this.sign, done: today ? undefined : this.done, actions: this.actions, onOpen: this.open,
      ...levels && { parent: row => row.item.parent && keys.get(cell(row, row.item.parent)) || (row.item.parent || !hasProject && row.item.project ? "\naway" : null) },
      belongs: hasProject ? this.under : this.whole,
      ...view.group && { group: this.group, groups: today ? this.parts(rows) : this.heads(board.shown.value?.groups ?? [], rows) },
    }
  }

  heads(groups: readonly Head[], rows: readonly Row[] = []): readonly Group[] {
    const { board } = this, by = board.asked.value.group ?? "project", late = new Map(board.counts.value.values[by]?.map(one => [one.value, one.overdue])), { search, filters } = board.view.value
    const folds = !search && !filters && (board.shown.value?.count ?? 0) > MANY, mine = new Set(folds ? rows.filter(row => row.item.concerns.includes(board.stay.me) && (row.item.overdue || row.item.status === "in-progress")).map(row => row.group) : [])
    return groups.filter(head => !head.empty).map(head => {
      const { all, done } = head, overdue = late.get(head.value) ?? 0, name: Words = head.value === null ? this.#noneOf(by) : asWritten(head.label)
      return { id: String(head.value ?? ""), name, more: overdue ? fill(words.progressLate, { all, done, late: overdue }) : fill(words.progress, { all, done }), folded: folds && !mine.has(head.value) }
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
    return this.items().filter(row => { const n = (seen.get(row.group) ?? 0) + 1; seen.set(row.group, n); return row.group === "for-me" || n <= SEVEN })
  }
  items(): readonly Row[] { return this.board.shown.value?.rows.filter((row): row is Row => row.kind === "item" && !row.context) ?? [] }

  lanes(): readonly Lane[] {
    const by = this.board.asked.value.group ?? "status"
    if (by === "status") {
      const items = this.items().map(row => row.item), late = lateIn(items), lanes = Object.entries(statuses).map(([id, name]): Lane => {
        const n = late.get(id as Status) ?? 0
        return { id, name: pair(name), sign: h(StateMark, { state: id as Status, words: "none" }), folded: id === "done" || id === "canceled", ...n > 0 && { more: fill(words.lateIn, { n }) } }
      })
      return items.some(item => item.status === "archived") ? [...lanes, { id: "archived", name: pair(archived) }] : lanes
    }
    const late = new Map(this.board.counts.value.values[by]?.map(one => [one.value, one.overdue]))
    return (this.board.shown.value?.groups ?? []).map((head): Lane => {
      const n = late.get(head.value) ?? 0
      return { id: String(head.value ?? ""), name: head.value === null ? this.#noneOf(by) : asWritten(head.label), folded: head.empty, ...n > 0 && { more: fill(words.lateIn, { n }) } }
    })
  }
  lane = (row: Row) => (this.board.asked.peek().group ?? "status") === "status" ? row.item.status : String(row.group ?? "")
  part = (row: Row) => whenOf(row.item, this.board.today.peek())
}
export const whens: readonly Group[] = [
  { id: "overdue", name: ["逾期", "Overdue"] }, { id: "week", name: ["7 天内", "Within 7 days"] }, { id: "later", name: ["以后", "Later"] }, { id: "none", name: ["没有日期", "No date"] },
  { id: "just", name: ["最近 7 天", "In the last 7 days"] }, { id: "before", name: ["更早", "Earlier"] },
]
