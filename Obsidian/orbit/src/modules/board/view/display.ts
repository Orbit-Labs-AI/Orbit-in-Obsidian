import { taskKind, type BoardField, type LayoutData } from "../../../contracts/board.ts"
import { ActionRow, Advanced, Button, component, derived, fill, h, popover, PropertyList, s, state, Switch, UnfoldingAction, type Live, type Opens, type Option, type Property, type Words } from "../../../ui/index.ts"
import { canUse, orderBy } from "../looks.ts"
import { pair, type Board } from "./board.ts"
import { Toggle } from "./find.ts"
import { fieldLabel } from "./words.ts"

const words = {
  display: ["显示", "Display"], group: ["分组", "Group by"], noGroup: ["不分组", "None"], order: ["排序", "Order by"],
  asc: ["升序，按一下改为降序", "Ascending; press for descending"], desc: ["降序，按一下改为升序", "Descending; press for ascending"],
  levels: ["子任务缩进", "Subtask levels"], done: ["显示已完成的", "Show finished ones"], canceled: ["显示已取消的", "Show canceled ones"], archived: ["显示已归档的", "Show archived ones"],
  fields: ["显示字段", "Fields"], addField: ["添加字段", "Add field"],
  up: ["上移", "Move up"], down: ["下移", "Move down"], hide: ["隐藏", "Hide"], first: ["已在最前", "Already first"], last: ["已在最后", "Already last"],
  moreTeam: ["开始日期、预计用时、提出人和时间", "Start date, estimate, asked by and timestamps"],
  moreSolo: ["开始日期、预计用时和时间", "Start date, estimate and timestamps"],
  advanced: ["高级", "Advanced"], offered: ["对现在显示的任务", "For the tasks that are shown"], layout: ["布局", "Layout"], layouts: ["布局：{names}", "Layout: {names}"],
  swimlane: ["泳道", "Swimlane"], noSwimlane: ["无泳道", "None"],
  compact: ["紧凑行距", "Compact rows"],
  reset: ["恢复默认", "Reset display"],
} as const satisfies Record<string, Words>

const inOneSentence = (parts: readonly Words[]): Words => [parts.map(one => one[0]).join("；"), parts.map(one => one[1]).join("; ")]
const ALL_FIELDS = Object.keys(taskKind.fields) as readonly BoardField[]

const OptionSwitch = component({
  id: "board-display-switch", name: ["显示开关", "Display switch"], purpose: ["立即切换一项显示设置。", "Toggles a board display option at once."],
  props: { label: s.words(), on: s.own<Live<boolean>>(), change: s.own<(next: boolean) => void>() }, words: {}, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const on = state(ui.props.peek().on.peek())
  ui.life.effect(() => { on.value = ui.props.value.on.value })
  return ({ label, change }) => h(Switch, { label, on, onChange: next => { change(next) } })
})

const Display = component({
  id: "board-display", name: ["显示选项", "Display options"], purpose: ["选择分组、排序、显示字段以及已完成、已取消、已归档和层级。", "Chooses grouping, order, fields, levels, and whether finished, canceled and archived tasks show."],
  props: { board: s.own<Board>() }, words, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { board } = ui.props.peek()
  const group = state<string>(board.asked.peek().group ?? "")
  const swimlane = state<string>(board.asked.peek().swimlane ?? "")
  const orderField = state<string>(board.asked.peek().order?.[0]?.field ?? "due")
  ui.life.effect(() => { const next = board.asked.value.group ?? ""; if (next !== group.peek()) group.value = next })
  ui.life.effect(() => { const next = group.value, current = board.asked.peek().group ?? ""; if (next !== current) board.set({ group: next === "" ? null : next }) })
  ui.life.effect(() => { const next = board.asked.value.swimlane ?? ""; if (next !== swimlane.peek()) swimlane.value = next })
  ui.life.effect(() => { const next = swimlane.value, current = board.asked.peek().swimlane ?? ""; if (next !== current) board.set({ swimlane: next === "" ? null : next }) })
  ui.life.effect(() => { const next = board.asked.value.order?.[0]?.field ?? "due"; if (next !== orderField.peek()) orderField.value = next })
  ui.life.effect(() => {
    const next = orderField.value
    if (next !== (board.asked.peek().order?.[0]?.field ?? "due")) board.set({ order: orderBy(next, false) })
  })

  const compact = derived(() => board.asked.value.density === "compact")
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
  const fieldToggle = (id: BoardField) => h(Toggle, { key: id, label: fieldLabel(board, id), on: derived(() => board.fields.value.includes(id)), press: () => toggleField(id) })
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
    const orderOptions: readonly Option[] = ALL_FIELDS.filter(field => canUse(field, "order", workspace, people) && (!("rare" in taskKind.fields[field]) || field === primary?.field || board.fields.value.includes(field))).map(field => ({ id: field, label: fieldLabel(board, field) }))
    const arrange: readonly Property[] = [
      { id: "group", name: words.group, value: groupOptions.find(one => one.id === group.value)?.label ?? words.noGroup, change: { options: groupOptions, value: group } },
      {
        id: "order", name: words.order, value: orderOptions.find(one => one.id === orderField.value)?.label, change: { options: orderOptions, value: orderField },
        ...(!manual && { action: { id: "direction", icon: dir === "desc" ? "arrow-down" : "arrow-up", label: dir === "desc" ? words.desc : words.asc, onPress: () => { board.set({ order: orderBy(orderField.peek(), dir !== "desc") }) } } }),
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
      ...commonOff.length ? [{ id: "add", name: words.addField, draw: commonOff.map(fieldToggle) }] : [],
    ]
    const customized = view.density !== undefined || view.group !== undefined || view.swimlane !== undefined || view.order !== undefined || view.fields !== undefined || view.levels !== undefined || view.done !== undefined || view.showCanceled !== undefined || view.showArchived !== undefined

    const guest = board.guest.value?.data, takes = (what: LayoutData["takes"][number]) => !guest || guest.takes.includes(what), arranged = arrange.filter(one => takes(one.id === "group" ? "group" : "order"))
    const others = (board.guests.value ?? []).map(one => one.data).filter(one => one.level === "advanced"), rareFields = takes("fields") ? rare : [], offered = board.offered()
    const swimlaneOptions: readonly Option[] = layout === "columns"
      ? [
          { id: "", label: words.noSwimlane },
          ...ALL_FIELDS.filter(field => field !== (asked.group ?? "status") && canUse(field, "group", workspace, people)).map(field => ({ id: field, label: fieldLabel(board, field) })),
        ]
      : []
    const swimlaneOn = layout === "columns" && Boolean(asked.swimlane && asked.swimlane !== (asked.group ?? "status"))
    const seldom: readonly Property[] = [
      ...swimlaneOptions.length > 1 ? [{ id: "swimlane", name: words.swimlane, value: swimlaneOptions.find(one => one.id === swimlane.value)?.label ?? words.noSwimlane, change: { options: swimlaneOptions, value: swimlane } }] : [],
      ...rareFields.length ? [{ id: "fields", name: words.fields, draw: rareFields.map(fieldToggle) }] : [],
      ...others.length ? [{ id: "layouts", name: words.layout, draw: others.map(({ layout, name }) => h(Toggle, { key: layout, label: pair(name), on: derived(() => board.layout.value === layout), press: () => board.show(board.layout.peek() === layout ? "list" : layout) })) }] : [],
    ]
    return [
      arranged.length > 0 && h(PropertyList, { label: words.display, properties: arranged }),
      takes("levels") && h(OptionSwitch, { label: words.levels, on: levelsOn, change: next => board.set({ levels: next }) }),
      takes("closed") && [
        h(OptionSwitch, { label: words.done, on: doneOn, change: next => board.set({ done: next ? "all" : 0 }) }),
        h(OptionSwitch, { label: words.canceled, on: canceledOn, change: next => board.set({ showCanceled: next }) }),
        h(OptionSwitch, { label: words.archived, on: archivedOn, change: next => board.set({ showArchived: next }) }),
      ],
      takes("fields") && h(PropertyList, { label: words.fields, properties: shownFields }),
      h(Advanced, {
        holds: inOneSentence([
          ...guest ? [] : [words.compact],
          ...swimlaneOptions.length > 1 ? [words.swimlane] : [],
          ...rareFields.length ? [board.alone ? words.moreSolo : words.moreTeam] : [],
          ...others.length ? [fill(words.layouts, { names: [others.map(one => one.name.zh).join("、"), others.map(one => one.name.en).join(", ")] })] : [],
          ...offered.map(one => one.label),
        ]),
        changed: (rareFields.length && rareOn.length) + Number(guest?.level === "advanced") + Number(compact.value) + Number(swimlaneOn), place: "board/display/rare",
        onReset: () => {
          if (guest?.level === "advanced") board.show("list")
          if (compact.peek()) board.set({ density: undefined })
          if (swimlaneOn) board.set({ swimlane: undefined })
          if (rareOn.length) board.set({ fields: board.fields.peek().filter(id => !("rare" in taskKind.fields[id])) })
        },
      }, [
        !guest && h(OptionSwitch, { key: "compact", label: words.compact, on: compact, change: next => board.set({ density: next ? "compact" : "comfortable" }) }),
        seldom.length > 0 && h(PropertyList, { key: "seldom", label: words.advanced, properties: seldom }),
        offered.length > 0 && h(ActionRow, { key: "offered", label: words.offered }, offered.map(({ id, icon, label, blocked, onPress }) => h(Button, { key: id, ...icon && { icon }, ...blocked && { blocked }, label, onPress }))),
      ]),
      customized && h(Button, { label: words.reset, onPress: () => board.resetDisplay() }),
    ]
  }
})

export const display = (board: Board): Opens => popover({ title: words.display, draw: () => h(Display, { board }) })
export const wordsOfDisplay = words.display
