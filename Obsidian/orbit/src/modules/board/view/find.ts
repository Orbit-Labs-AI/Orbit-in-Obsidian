import { taskKind, type Chip } from "../../../contracts/board.ts"
import { asWritten, component, derived, FilterChip, h, popover, PropertyList, s, state, type Live, type Opens, type Words } from "../../../ui/index.ts"
import { valueOf } from "../tasks.ts"
import { pair, type Board } from "./board.ts"

const words = { filter: ["筛选", "Filter"] } as const satisfies Record<string, Words>
const NAMES = { status: taskKind.fields.status.name, project: taskKind.fields.project.name, priority: taskKind.fields.priority.name, assignees: taskKind.fields.assignees.name } as const
type Asked = keyof typeof NAMES
const CLOSED = new Set<unknown>(["done", "canceled", "archived"])
const nameOf = (board: Board, field: Asked): Words => pair(field === "assignees" && board.alone ? taskKind.fields.assignees.alone : NAMES[field])

const Toggle = component({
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
  const open = new Map(board.counts.value.values["assignees"]?.map(one => [one.value, one.open])), FACES = 8
  return board.known.value.map(one => ({ one, id: valueOf(one), n: open.get(valueOf(one)) ?? 0 })).filter(({ id, n }) => n > 0 || board.has("assignees", id)).sort((a, b) => b.n - a.n).slice(0, FACES).map(({ one, id, n }) =>
    h(Toggle, { key: id, label: asWritten(board.person(one)), count: n, tone: one.to === "agent" ? "ai" : undefined, on: derived(() => board.has("assignees", id)), press: () => board.toggle("assignees", id) }))
}

export function inEffect(board: Board) {
  const known = board.chips().filter(([, chip]) => board.isOn(chip)).flatMap(([, chip]) => Object.keys(chip.filters)), { filters = {} } = board.view.value, { fields } = board.source.value
  return Object.entries(filters).filter(([field]) => !known.includes(field) && field !== "assignees").map(([field, filter]) => {
    const chosen = Array.isArray(filter) ? filter.map(value => value === null ? fields[field]?.none ?? "–" : fields[field]?.values?.find(one => one.value === value)?.label ?? String(typeof value === "object" ? value.ref : value)) : []
    const name = pair(taskKind.fields[field as keyof typeof taskKind.fields]?.name ?? { zh: field, en: field })
    return h(FilterChip, { key: field, label: chosen.length ? [`${name[0]}：${chosen.join("、")}`, `${name[1]}: ${chosen.join(", ")}`] : name, onRemove: () => board.filter(field, undefined) })
  })
}

const Filters = component({
  id: "board-filters", name: ["筛选条件", "Conditions"], purpose: ["每个字段的值和数量，按一下筛选。", "The values of each field with their numbers; a press filters."],
  props: { board: s.own<Board>() }, words, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, () => ({ board }) => h(PropertyList, { label: words.filter, properties: (Object.keys(NAMES) as Asked[]).filter(field => field !== "assignees" || board.people).map(field => ({
  id: field, name: nameOf(board, field),
  draw: (board.counts.value.values[field] ?? []).filter(one => one.open > 0 || board.has(field, one.value as string | null) || CLOSED.has(one.value)).map(one => h(Toggle, {
    key: String(one.value), label: asWritten(one.label), count: CLOSED.has(one.value) ? undefined : one.open, on: derived(() => board.has(field, one.value as string | null)), press: () => board.toggle(field, one.value as string | null),
  })),
})) }))
export const filters = (board: Board): Opens => popover({ title: words.filter, draw: () => h(Filters, { board }) })
export const wordsOfFilter = words.filter
