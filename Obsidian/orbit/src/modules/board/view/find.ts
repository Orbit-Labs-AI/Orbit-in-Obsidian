import { taskKind, type BoardField, type Chip, type Filter } from "../../../contracts/board.ts"
import { asWritten, component, derived, FilterChip, h, popover, PropertyList, s, state, type Live, type Opens, type Words } from "../../../ui/index.ts"
import { valueOf } from "../tasks.ts"
import { pair, type Board } from "./board.ts"
import { fieldLabel } from "./words.ts"

const words = { filter: ["筛选", "Filter"], missing: ["不在这台设备上", "not on this device"], any: ["不限", "any"], yes: ["是", "yes"], no: ["否", "no"] } as const satisfies Record<string, Words>
const NAMED: Readonly<Record<string, Words>> = { me: ["我", "me"], "my-agents": ["我的 Agent", "my agents"], today: ["今天", "today"], note: ["这篇笔记", "this note"] }
const ASKED = ["status", "project", "priority", "assignees"] as const
export const Toggle = component({
  id: "board-toggle", name: ["筛选条件", "Condition"], purpose: ["按一下只看符合的任务，再按一下取消。", "A press shows only what fits, a second one takes that back."],
  props: { label: s.words(), count: s.optional(s.number()), on: s.own<Live<boolean>>(), press: s.own<() => void>(), tone: s.optional(s.own<Chip["tone"]>()) }, words: {}, role: "button", keys: [], states: { rest: ["平时", "At rest"], on: ["正在筛选", "On"] },
}, ui => {
  const on = state(ui.props.peek().on.peek())
  ui.life.effect(() => { on.value = ui.props.value.on.value })
  ui.life.effect(() => { if (on.value !== ui.props.peek().on.peek()) ui.props.peek().press() })
  return ({ label, count, tone }) => h(FilterChip, { label, count, on, tone: tone ?? "ink" })
})

export function chips(board: Board) {
  const { chips: counts } = board.counts.value
  return board.chips().filter(([id, chip]) => (counts[id] ?? 0) > 0 || board.isOn(chip)).map(([id, chip]) =>
    h(Toggle, { key: id, label: pair(chip.name), count: counts[id] ?? 0, tone: chip.tone, on: derived(() => board.isOn(chip)), press: () => board.press(chip) }))
}

export function faces(board: Board) {
  if (!board.people) return []
  const shows = new Map(board.counts.value.values["assignees"]?.map(one => [one.value, one.count])), FACES = 8
  return board.known.value.map(one => ({ one, id: valueOf(one), n: shows.get(valueOf(one)) ?? 0 })).filter(({ id, n }) => n > 0 || board.has("assignees", id)).sort((a, b) => b.n - a.n).slice(0, FACES).map(({ one, id, n }) =>
    h(Toggle, { key: id, label: asWritten(board.person(one)), count: n, tone: one.to === "agent" ? "ai" : undefined, on: derived(() => board.has("assignees", id)), press: () => board.only("assignees", id) }))
}

export function inEffect(board: Board) {
  const known = board.chips().filter(([, chip]) => board.isOn(chip)).flatMap(([, chip]) => Object.keys(chip.filters)), { filters = {} } = board.view.value
  return Object.entries(filters).filter(([field]) => !known.includes(field) && field !== "assignees").map(([field, filter]) =>
    h(FilterChip, { key: field, label: filterWords(board, field, filter), onRemove: () => board.filter(field, undefined) }))
}
/** A filter in words, such as "Priority: High"; a value that this device doesn't know is said to be missing, never shown as its ID. */
export function filterWords(board: Board, field: string, filter: Filter | undefined): Words {
  const source = board.source.value.fields[field], meta = field in taskKind.fields ? pair(taskKind.fields[field as BoardField].name) : asWritten(field)
  const said = (value: unknown): Words => {
    if (value === null) return source?.none ? asWritten(source.none) : words.missing
    if (typeof value === "object") return "ref" in value! ? NAMED[value.ref as keyof typeof NAMED] ?? words.missing : words.missing
    if (typeof value === "boolean") return value ? words.yes : words.no
    const label = source?.values?.find(one => one.value === value)?.label
    return label !== undefined ? asWritten(label) : typeof value === "string" && value.includes(":") ? words.missing : asWritten(String(value))
  }
  const chosen = filter === undefined ? [words.any] : Array.isArray(filter) ? filter.map(said) : []
  return chosen.length ? [`${meta[0]}：${chosen.map(one => one[0]).join("、")}`, `${meta[1]}: ${chosen.map(one => one[1]).join(", ")}`] : meta
}

const Filters = component({
  id: "board-filters", name: ["筛选条件", "Conditions"], purpose: ["每个字段的值和数量，按一下筛选。", "The values of each field with their numbers; a press filters."],
  props: { board: s.own<Board>() }, words, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, () => ({ board }) => h(PropertyList, { label: words.filter, properties: ASKED.filter(field => field !== "assignees" || board.people).map(field => ({
  id: field, name: fieldLabel(board, field),
  draw: (board.counts.value.values[field] ?? []).filter(one => one.count > 0 || board.has(field, one.value as string | null)).map(one => h(Toggle, {
    key: String(one.value), label: asWritten(one.label), count: one.count, on: derived(() => board.has(field, one.value as string | null)), press: () => board.toggle(field, one.value as string | null),
  })),
})) }))
export const filters = (board: Board): Opens => popover({ title: words.filter, draw: () => h(Filters, { board }) })
export const wordsOfFilter = words.filter
