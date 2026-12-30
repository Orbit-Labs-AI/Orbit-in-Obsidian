import { taskKind, type BoardField, type ShownField } from "../../../contracts/board.ts"
import { localDay } from "../../../shared/day.ts"
import { closed } from "../../../shared/tasks.ts"
import { asWritten, dayWords, EditableWord, fill, h, needsUnprovenSign, PriorityMark, ProofMark, sentence, StateMark, type Child, type Fact, type Words } from "../../../ui/index.ts"
import type { Item } from "../tasks.ts"
import type { Board, EditField, Row } from "./board.ts"
import { slipOf, stateWord } from "./change.ts"
import { dueOf, fieldLabel, lineOf, noneOf, short, wordsOf } from "./words.ts"

const words = { subtasks: ["{done}/{all}", "{done}/{all}"], goneAbove: ["上级任务“{title}”已删除", "Its parent “{title}” was deleted"] } as const satisfies Record<string, Words>
const list = (names: readonly string[]): Words | undefined => names.length ? [names.join("、"), names.join(", ")] : undefined
const written = (name: string | null | undefined) => name ? asWritten(name) : undefined

/** What a field says of a task, for every layout; without words it is empty. */
const says = {
  due: (board, item) => dueOf(item, board.today.value).said,
  start: (board, { row }) => wordsOf("start", row.start, board.today.value),
  estimate: (board, { row }) => wordsOf("estimate", row.estimate, board.today.value),
  priority: (board, { row }) => wordsOf("priority", row.priority, board.today.value),
  project: (board, item) => written(item.project && board.projects.value.find(one => one.key === item.project)?.name),
  assignees: (board, item) => list(item.assignees.filter(one => !board.alone || one.to === "agent").map(one => board.person(one))),
  acceptor: (board, item) => written(item.acceptor && board.personOf(item.acceptor)),
  askedBy: (board, item) => written(item.askedBy && board.personOf(item.askedBy)),
  parents: (_, item) => written(item.path.at(-1)?.title),
  tags: (_, { row }) => list(row.tags),
  files: (board, item) => list((board.source.value.fields["files"]!.read(item) as readonly string[]).map(note => board.fileName(note))),
  subtasks: (_, item) => item.subtasks.all > 0 ? fill(words.subtasks, item.subtasks) : undefined,
  created: (board, item) => item.created ? dayWords(localDay(item.created), board.today.value) : undefined,
  changed: (board, item) => item.changed ? dayWords(localDay(item.changed), board.today.value) : undefined,
  finished: (board, item) => item.finished ? dayWords(localDay(item.finished), board.today.value) : undefined,
} as const satisfies Partial<Record<BoardField, (board: Board, item: Item) => Words | undefined>>
const EDITS: Partial<Record<BoardField, EditField>> = { due: "due", start: "start", estimate: "estimate", priority: "priority", project: "project", assignees: "assignees", acceptor: "acceptor", parents: "parent", tags: "tags" }
const AT_END = new Set<BoardField>(["due", "start", "estimate", "subtasks", "created", "changed", "finished"])

export function about(board: Board, item: Item, weekday = true): Child {
  const line = lineOf(board, item, weekday)
  return line ? h(StateMark, line) : item.goneAbove !== null && !closed(item.row) && sentence(fill(words.goneAbove, { title: short(item.goneAbove) }), {}, "side")
}

function cell(board: Board, item: Item, field: BoardField, dense: boolean): Child {
  if (field === "status") return stateWord(board, item)
  if (field === "waits") return about(board, item)
  if (field === "askedBy") {
    const value = says.askedBy(board, item), proof = board.proofOf(item)
    if (!needsUnprovenSign(proof)) return value && sentence(value, {})
    return sentence(["{value}{sign}", "{value}{sign}"], { value: value ?? noneOf(board, "askedBy"), sign: h(ProofMark, { key: "proof", proof, mode: "icon" }) })
  }
  const value = field === "due" ? dueOf(item, board.today.value, dense).said : field in says ? says[field as keyof typeof says](board, item) : undefined, edits = EDITS[field]
  /** Nothing points at a word there, so an empty one is left out instead of waiting unseen; it can be set in the task. */
  if (!value && board.phone.value) return null
  if (!value && !dense && (field === "priority" || field === "assignees" && board.alone)) return null
  const priority = field === "priority" && item.row.priority !== "none" ? item.row.priority : undefined
  if (!edits || (field === "due" && closed(item.row)) || !board.mayField(item, edits)) return priority ? h(PriorityMark, { priority, label: value }) : value && sentence(value, {})
  const tone = field === "due" && item.overdue ? "crit" : field === "priority" && item.row.priority === "urgent" ? "warn" : "ink"
  return h(EditableWord, { name: fieldLabel(board, field), ...value && { value }, missing: noneOf(board, field), ...priority && { sign: h(PriorityMark, { priority, words: "none" }) }, tone, change: { slip: slipOf(board, item, edits) } })
}

/** The fields that a view shows, in its order; a card says who does it and how urgent it is in one place. */
export function factsOf(board: Board, fields: readonly BoardField[], layout: string): readonly Fact<Row>[] {
  /* What the groups say already stands in no column. */
  const grouped = board.asked.value.group, facts = fields.filter(id => layout === "list" || id !== grouped).map((id): Fact<Row> => ({ id, name: fieldLabel(board, id), width: (taskKind.fields[id] as ShownField).width ?? 0, draw: row => cell(board, row.item, id, layout === "table"), ...AT_END.has(id) && { end: true }, below: ({ item }) => {
    if (id === "status") return item.status === "todo" ? "omit" : "spare"
    if (id === "assignees" && !item.assignees.length) return "omit"
    return id === "due" && !item.due && !closed(item.row) ? "omit" : undefined
  } }))
  const who = facts.find(one => one.id === "assignees"), urgent = facts.find(one => one.id === "priority")
  if (layout !== "columns" || !who || !urgent) return facts
  const both: Fact<Row> = { ...who, draw: row => { const first = who.draw(row) as Child, second = urgent.draw(row) as Child; return first && second ? sentence(["{first}\u2003{second}", "{first}\u2003{second}"], { first, second }, "side") : first || second } }
  return facts.filter(one => one !== urgent).map(one => one === who ? both : one)
}
