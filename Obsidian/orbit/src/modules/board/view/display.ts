import { taskKind, type BoardField, type Order } from "../../../contracts/board.ts"
import { Advanced, Button, component, derived, FilterChip, h, popover, PropertyList, s, state, Switch, UnfoldingAction, type Live, type Opens, type Option, type Property, type Words } from "../../../ui/index.ts"
import { canUse } from "../looks.ts"
import type { Board } from "./board.ts"
import { fieldLabel } from "./table.ts"

const words = {
  display: ["显示", "Display"], group: ["分组", "Group by"], noGroup: ["不分组", "None"], order: ["排序", "Order by"],
  asc: ["升序，按一下改为降序", "Ascending; press for descending"], desc: ["降序，按一下改为升序", "Descending; press for ascending"],
  levels: ["子任务缩进", "Subtask levels"], done: ["显示已完成的", "Show finished ones"], canceled: ["显示已取消的", "Show canceled ones"], archived: ["显示已归档的", "Show archived ones"],
  fields: ["显示字段", "Fields"], addField: ["添加字段", "Add field"],
  up: ["上移", "Move up"], down: ["下移", "Move down"], hide: ["隐藏", "Hide"], first: ["已在最前", "Already first"], last: ["已在最后", "Already last"],
  moreTeam: ["开始日期、预计用时、提出人和时间", "Start date, estimate, asked by and timestamps"],
  moreSolo: ["开始日期、预计用时和时间", "Start date, estimate and timestamps"],
  reset: ["恢复默认", "Reset display"],
} as const satisfies Record<string, Words>

const ALL_FIELDS = Object.keys(taskKind.fields) as readonly BoardField[]

const OptionSwitch = component({
  id: "board-display-switch", name: ["显示开关", "Display switch"], purpose: ["立即切换一项显示设置。", "Toggles a board display option at once."],
  props: { label: s.words(), on: s.own<Live<boolean>>(), change: s.own<(next: boolean) => void>() }, words: {}, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const on = state(ui.props.peek().on.peek())
  ui.life.effect(() => { on.value = ui.props.value.on.value })
  return ({ label, change }) => h(Switch, { label, on, onChange: next => { change(next) } })
})

const FieldChip = component({
  id: "board-field-chip", name: ["字段开关", "Field toggle"], purpose: ["按一下显示或隐藏这个字段。", "Shows or hides a field at a press."],
  props: { label: s.words(), on: s.own<Live<boolean>>(), press: s.own<() => void>() }, words: {}, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const on = state(ui.props.peek().on.peek())
  ui.life.effect(() => { on.value = ui.props.value.on.value })
  ui.life.effect(() => { if (on.value !== ui.props.peek().on.peek()) ui.props.peek().press() })
  return ({ label }) => h(FilterChip, { label, on })
})

const Display = component({
  id: "board-display", name: ["显示选项", "Display options"], purpose: ["选择分组、排序、显示字段以及已完成、已取消、已归档和层级。", "Chooses grouping, order, fields, levels, and whether finished, canceled and archived tasks show."],
  props: { board: s.own<Board>() }, words, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { board } = ui.props.peek()
  const group = state<string>(board.asked.peek().group ?? "")
  const orderField = state<string>(board.asked.peek().order?.[0]?.field ?? "due")
  ui.life.effect(() => { const next = board.asked.value.group ?? ""; if (next !== group.peek()) group.value = next })
  ui.life.effect(() => { const next = group.value, current = board.asked.peek().group ?? ""; if (next !== current) board.set({ group: next === "" ? null : next }) })
  ui.life.effect(() => { const next = board.asked.value.order?.[0]?.field ?? "due"; if (next !== orderField.peek()) orderField.value = next })
  ui.life.effect(() => {
    const next = orderField.value, first = board.asked.peek().order?.[0]
    if (next === (first?.field ?? "due")) return
    const order: readonly Order[] = next === "rank" ? [{ field: "rank" }] : [{ field: next, direction: "asc" }, { field: "rank" }]
    board.set({ order })
  })

  const levelsOn = derived(() => board.asked.value.levels !== false)
  const doneOn = derived(() => board.asked.value.done === "all" || (typeof board.asked.value.done === "number" && board.asked.value.done > 0))
  const canceledOn = derived(() => !!board.asked.value.showCanceled)
  const archivedOn = derived(() => !!board.asked.value.showArchived)

  const toggleField = (id: BoardField) => {
    const current = [...board.fields.peek()], at = current.indexOf(id)
    if (at >= 0) current.splice(at, 1)
    else current.push(id)
    board.set({ fields: current })
  }
  const moveField = (id: BoardField, delta: -1 | 1) => {
    const current = [...board.fields.peek()], at = current.indexOf(id), to = at + delta
    if (at < 0 || to < 0 || to >= current.length) return
    current.splice(at, 1)
    current.splice(to, 0, id)
    board.set({ fields: current })
  }

  return () => {
    const workspace = board.stay.workspace.kind, people = board.people, layout = board.layout.value, asked = board.asked.value, view = board.view.value
    const primary = asked.order?.[0], dir = primary?.direction ?? "asc", manual = primary?.field === "rank"
    const groupOptions: readonly Option[] = [
      ...layout === "columns" ? [] : [{ id: "", label: words.noGroup }],
      ...ALL_FIELDS.filter(field => canUse(field, "group", workspace, people)).map(field => ({ id: field, label: fieldLabel(board, field) })),
    ]
    const orderOptions: readonly Option[] = ALL_FIELDS.filter(field => canUse(field, "order", workspace, people)).map(field => ({ id: field, label: fieldLabel(board, field) }))
    const arrange: readonly Property[] = [
      { id: "group", name: words.group, value: groupOptions.find(one => one.id === group.value)?.label ?? words.noGroup, change: { options: groupOptions, value: group } },
      {
        id: "order", name: words.order, value: orderOptions.find(one => one.id === orderField.value)?.label, change: { options: orderOptions, value: orderField },
        ...(!manual && { action: { id: "direction", icon: dir === "desc" ? "arrow-down" : "arrow-up", label: dir === "desc" ? words.desc : words.asc, onPress: () => { board.set({ order: [{ field: orderField.peek(), direction: dir === "desc" ? "asc" : "desc" }, { field: "rank" }] }) } } }),
      },
    ]

    const active = board.fields.value
    const columnFields = ALL_FIELDS.filter(field => canUse(field, "column", workspace, people))
    const commonOff = columnFields.filter(field => !("rare" in taskKind.fields[field]) && !active.includes(field))
    const rare = columnFields.filter(field => "rare" in taskKind.fields[field])
    const rareOn = rare.filter(field => active.includes(field))
    const shownFields: readonly Property[] = [
      ...active.map((id, at): Property => ({
        id, name: fieldLabel(board, id),
        draw: [
          h(UnfoldingAction, { key: "up", icon: "arrow-up", label: words.up, words: "icon", blocked: at === 0 ? words.first : undefined, onPress: () => moveField(id, -1) }),
          h(UnfoldingAction, { key: "down", icon: "arrow-down", label: words.down, words: "icon", blocked: at === active.length - 1 ? words.last : undefined, onPress: () => moveField(id, 1) }),
          h(UnfoldingAction, { key: "hide", icon: "x", label: words.hide, words: "icon", onPress: () => toggleField(id) }),
        ],
      })),
      ...commonOff.length ? [{ id: "add", name: words.addField, draw: commonOff.map(id => h(FieldChip, { key: id, label: fieldLabel(board, id), on: derived(() => board.fields.value.includes(id)), press: () => toggleField(id) })) }] : [],
    ]
    const customized = view.group !== undefined || view.order !== undefined || view.fields !== undefined || view.levels !== undefined || view.done !== undefined || view.showCanceled !== undefined || view.showArchived !== undefined

    return [
      h(PropertyList, { label: words.display, properties: arrange }),
      h(OptionSwitch, { label: words.levels, on: levelsOn, change: next => board.set({ levels: next }) }),
      h(OptionSwitch, { label: words.done, on: doneOn, change: next => board.set({ done: next ? "all" : 0 }) }),
      h(OptionSwitch, { label: words.canceled, on: canceledOn, change: next => board.set({ showCanceled: next }) }),
      h(OptionSwitch, { label: words.archived, on: archivedOn, change: next => board.set({ showArchived: next }) }),
      h(PropertyList, { label: words.fields, properties: shownFields }),
      h(Advanced, {
        holds: board.alone ? words.moreSolo : words.moreTeam, changed: rareOn.length, place: "board/display/rare",
        onReset: () => { board.set({ fields: board.fields.peek().filter(id => !("rare" in taskKind.fields[id])) }) },
      }, rare.map(id => h(FieldChip, { key: id, label: fieldLabel(board, id), on: derived(() => board.fields.value.includes(id)), press: () => toggleField(id) }))),
      customized && h(Button, { label: words.reset, onPress: () => board.resetDisplay() }),
    ]
  }
})

export const display = (board: Board): Opens => popover({ title: words.display, draw: () => h(Display, { board }) })
export const wordsOfDisplay = words.display
