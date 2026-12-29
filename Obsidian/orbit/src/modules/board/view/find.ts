import { taskKind, type BoardField, type Chip, type Filter } from "../../../contracts/board.ts"
import { asWritten, Button, component, derived, FilterChip, h, popover, PropertyList, s, state, type Child, type Live, type Opens, type Words } from "../../../ui/index.ts"
import { fieldsOfPlace } from "../belongs.ts"
import { valueOf } from "../tasks.ts"
import { pair, type Board } from "./board.ts"
import { fieldLabel } from "./words.ts"

const words = { filter: ["筛选", "Filter"], quick: ["快捷筛选", "Quick filters"], people: ["只看", "Only"], clear: ["全部清除", "Clear all"], missing: ["不在这台设备上", "not on this device"], any: ["不限", "any"], yes: ["是", "yes"], no: ["否", "no"] } as const satisfies Record<string, Words>
const NAMED: Readonly<Record<string, Words>> = { me: ["我", "me"], "my-agents": ["我的 Agent", "my agents"], today: ["今天", "today"], note: ["这篇笔记", "this note"] }
const ASKED = ["status", "project", "priority", "assignees"] as const
export const Toggle = component({
  id: "board-toggle", name: ["筛选条件", "Condition"], purpose: ["按一下只看符合的任务，再按一下取消。", "A press shows only what fits, a second one takes that back."],
  props: { label: s.words(), count: s.optional(s.number()), digits: s.optional(s.number()), on: s.own<Live<boolean>>(), press: s.own<() => void>(), tone: s.optional(s.own<Chip["tone"]>()) }, words: {}, role: "button", keys: [], states: { rest: ["平时", "At rest"], on: ["正在筛选", "On"] },
}, ui => {
  const on = state(ui.props.peek().on.peek())
  ui.life.effect(() => { on.value = ui.props.value.on.value })
  ui.life.effect(() => { if (on.value !== ui.props.peek().on.peek()) ui.props.peek().press() })
  return ({ label, count, digits, tone }) => h(FilterChip, { label, count, digits, on, tone: tone ?? "ink" })
})

function conditions(board: Board) {
  const { chips: counts } = board.counts.value
  const chips = board.chips().filter(([id, chip]) => counts[id] || board.isOn(chip)).map(([id, chip]) =>
    h(Toggle, { key: id, label: pair(chip.name), count: counts[id] ?? 0, tone: chip.tone, on: derived(() => board.isOn(chip)), press: () => board.press(chip) }))
  const anyone = new Map(board.known.value.map(one => [valueOf(one), one]))
  const faces = !board.people ? [] : (board.counts.value.values["assignees"] ?? []).flatMap(({ value, count }) => {
    const person = typeof value === "string" && anyone.get(value)
    if (!person || typeof value !== "string" || !count && !board.has("assignees", value)) return []
    return [h(Toggle, { key: value, label: asWritten(board.person(person)), count, tone: person.to === "agent" ? "ai" : undefined,
      on: derived(() => board.has("assignees", value)), press: () => board.only("assignees", value) })]
  })
  return [
    ...chips.length ? [{ id: "quick", name: words.quick, draw: chips }] : [],
    ...faces.length ? [{ id: "people", name: words.people, draw: faces }] : [],
  ]
}

/** What presses stands beside the views; every other count is a quick condition in the filter. */
const PRESSING: ReadonlySet<string> = new Set(["overdue", "accept", "waiting", "agents"])

type Counted = { readonly id: string; readonly count: number; readonly on: boolean }
/** While somebody types in the search, the line stands still: what stood there stays, in its order and with room for its number. Only what is chosen meanwhile joins it, so that no filter works unseen. */
function standing(board: Board) {
  let place = "", held: ReadonlyMap<string, number> = new Map()
  return (now: readonly Counted[]): readonly (readonly [id: string, digits: number])[] => {
    const at = `${board.opened.start.value}/${board.layout.value}`, still = board.view.value.search && at === place
    held = new Map([...still ? held : [], ...now.filter(({ id, on }) => !still || on && !held.has(id)).map(({ id, count }) => [id, String(count).length] as const)])
    place = at
    return [...held]
  }
}

/** What narrows the board, at the right of its views: first what is in effect and has no number there, to be taken back with a press, then the words with their numbers. */
export function narrowing(board: Board): () => Child {
  const stand = standing(board)
  return () => {
    const { chips: counts } = board.counts.value, all = new Map(board.chips()), { filters = {} } = board.view.value
    const told = new Set(board.chips().filter(([, chip]) => board.isOn(chip)).flatMap(([, chip]) => Object.keys(chip.filters)))
    for (const field of fieldsOfPlace(board.at.value)) told.add(field)
    const effects = Object.entries(filters).filter(([field]) => !told.has(field)).map(([field, filter]) => h(FilterChip, { key: field, label: filterWords(board, field, filter), onRemove: () => board.filter(field, undefined) }))
    const numbers = stand([...all].map(([id, chip]) => ({ id, count: counts[id] ?? 0, on: board.isOn(chip) })).filter(({ id, count, on }) => on || count > 0 && PRESSING.has(id))).flatMap(([id, digits]) => {
      const chip = all.get(id)
      return chip ? [h(Toggle, { key: id, label: pair(chip.name), count: counts[id] ?? 0, digits, tone: chip.tone === "crit" ? "crit" : undefined, on: derived(() => board.isOn(chip)), press: () => board.press(chip) })] : []
    })
    return [...effects, ...numbers]
  }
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
}, () => ({ board }) => [h(PropertyList, { label: words.filter, properties: [...conditions(board), ...ASKED.filter(field => field !== "assignees" || board.people).map(field => ({
  id: field, name: fieldLabel(board, field),
  draw: (board.counts.value.values[field] ?? []).filter(one => one.count > 0 || board.has(field, one.value as string | null)).map(one => h(Toggle, {
    key: String(one.value), label: asWritten(one.label), count: one.count, on: derived(() => board.has(field, one.value as string | null)), press: () => board.toggle(field, one.value as string | null),
  })),
}))] }), (board.view.value.filters || board.view.value.search) && h(Button, { label: words.clear, icon: "x", onPress: () => board.clear() })])
export const filters = (board: Board): Opens => popover({ title: words.filter, draw: () => h(Filters, { board }) })
export const wordsOfFilter = words.filter
