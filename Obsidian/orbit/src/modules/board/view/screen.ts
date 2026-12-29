import { layouts } from "../../../contracts/board.ts"
import { createTask } from "../../../contracts/task.ts"
import type { Screen, Stay } from "../../../kernel/index.ts"
import {
  AlertBar, Button, columns, component, derived, EmptyState, fill, find, FootLine, h, list, LoadingState, Page, PlainField, s, Segmented, sentence, state, type Child, type From, type Surface, type Words,
} from "../../../ui/index.ts"
import { Board, pair, type Row } from "./board.ts"
import { edit, finishing, steps } from "./change.ts"
import { display, wordsOfDisplay } from "./display.ts"
import { controls, filters, inEffect, wordsOfFilter } from "./find.ts"
import { GuestLayout } from "./guest.ts"
import { Rows, whens } from "./rows.ts"
import { BoardTable } from "./table.ts"
import { Trash, TrashFoot, words as trashWords, TRASH_STEP } from "./trash.ts"
import { unsupportedLine, ViewHeading, ViewNews } from "./views.ts"

const words = {
  all: ["全部任务", "All tasks"], search: ["搜索任务", "Search tasks"], create: ["新建任务", "New task"], layout: ["布局", "Layout"], tasks: ["任务", "Tasks"],
  first: ["写下第一项任务，按回车", "Write the first task and press Enter"], firstLabel: ["第一项任务", "The first task"], nothing: ["今天没有要处理的事", "Nothing for today"], fits: ["没有符合的任务", "No task fits"], clear: ["全部清除", "Clear all"],
  backlog: ["另有 {n} 项待规划", "{n} more in the backlog"], open: ["看全部任务", "See all tasks"],
  shown: ["共 {n} 项", "{n} shown"], hiding: ["共 {n} 项，未显示：{parts}", "{n} shown, not shown: {parts}"], done: ["{n} 项已完成", "{n} done"], canceled: ["{n} 项已取消", "{n} canceled"], away: ["{n} 项已归档", "{n} archived"], filtered: ["{n} 项被筛选掉", "{n} left out by filters"], searched: ["{n} 项不含“{words}”", "{n} without “{words}”"],
  showDone: ["显示已完成的", "Show finished ones"], hideDone: ["隐藏已完成的", "Hide finished ones"], showCanceled: ["显示已取消的", "Show canceled ones"], hideCanceled: ["隐藏已取消的", "Hide canceled ones"], showArchived: ["显示已归档的", "Show archived ones"], hideArchived: ["隐藏已归档的", "Hide archived ones"], today: ["{n} 项在今天的页面上", "{n} on today’s page"],
  circle: ["“{a}”和“{b}”互相放到了对方下面，请打开其中一项，选择它属于哪里。", "{a} and {b} were each put below the other. Open one of them and choose where it belongs."],
  selfCircle: ["“{a}”被放到了自己下面，请打开它选择它属于哪里。", "{a} was put below itself. Open it and choose where it belongs."],
  doubleId: ["“{title}”有两份重复编号，请打开核对。", "{title} appears twice with the same ID. Open it to check."],
  missingParent: ["“{title}”的上级任务不在这台设备上。", "The parent of {title} isn’t on this device."],
  choose: ["打开“{title}”", "Open {title}"],
} as const satisfies Record<string, Words>

const KEYS: Readonly<Record<string, "due" | "assignees" | "project">> = { d: "due", a: "assignees", p: "project" }

const First = component({
  id: "board-first", name: ["第一项任务", "The first task"], purpose: ["还没有任务时，写一行就能新建。", "Where there are no tasks yet, one line makes the first."],
  props: { board: s.own<Board>() }, words, role: "group", keys: [{ press: "Enter", does: ["新建", "Makes it"] }], states: { rest: ["空着", "Empty"] },
}, ui => {
  const title = state("")
  return ({ board }) => h(PlainField, { label: words.firstLabel, placeholder: words.first, value: title, kind: "words", clears: true, onCommit: async (typed: string) => {
    if (typed.trim()) await board.stay.call(createTask, { title: typed.trim() })
  } })
})

const Shown = component({
  id: "board-shown", name: ["看板的内容", "What the board shows"], purpose: ["今天、列表或分列，用的是同一批任务。", "Today, the list or the columns, of the same tasks."],
  props: { board: s.own<Board>(), rows: s.own<Rows>() }, words, role: "none", keys: [], states: { rest: ["列表", "The list"], loading: ["正在读取", "Loading"], empty: ["没有任务", "No tasks"] },
}, ui => {
  const { board, rows } = ui.props.peek()
  const today = derived(() => rows.today()), items = derived(() => rows.items()), given = derived(() => rows.entries(items.value, board.asked.value, null))
  const means = (row: Row, lane: string) => board.means(row.item, lane)
  const move = (row: Row, lane: string, event: Event) => { const going = board.move(row.item, lane, event); return going === "ask" ? finishing(board, row.item)(board.from(row.key, event)) : going }
  const nothing = (): Child => board.tasks.value!.items.length === 0 ? h(First, { board })
    : board.layout.value === "today" ? h(EmptyState, { reason: words.nothing, primary: { label: words.open, onPress: () => board.show("list") } })
    : h(EmptyState, { reason: words.fits, kind: "filtered", primary: { label: words.clear, onPress: () => board.clear() } })
  return () => {
    const { value: shown } = board.shown, layout = board.layout.value, view = board.asked.value
    if (!shown || !board.code.value || !board.guests.value) return h(LoadingState, { shape: layout === "columns" ? "cards" : "rows", count: 8 })
    const drawn = layout === "today" ? today.value : items.value
    if (!drawn.length) return nothing()
    const guest = board.guest.value
    if (guest) return h(GuestLayout, { key: guest.id, board, guest, rows: given })
    const entries = rows.entries(drawn, view, null)
    if (layout === "table") return h(BoardTable, { key: entries.place, board, entries })
    if (layout !== "columns") { const own = { ...entries, key: entries.place }; return list<Row>(own) }
    const by = view.group ?? "status"
    return columns<Row>({ ...entries, lanes: rows.lanes(), lane: rows.lane, by, part: rows.part, parts: whens, ...by !== "project" && { group: rows.project, groups: rows.projects.value }, widths: board.widths, means, onMove: move })
  }
})

const Foot = component({
  id: "board-foot", name: ["看板的最后一行", "Last line of the board"], purpose: ["说明显示了多少，没有显示的是什么，怎样看到。", "Says how much is shown, what isn’t, and how to see it."],
  props: { board: s.own<Board>() }, words, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, () => ({ board }) => {
  const shown = board.shown.value, today = board.layout.value === "today", { hidden } = shown ?? {}, view = board.view.value, later = board.tasks.value?.items.reduce((sum, item) => sum + Number(item.today === "later"), 0) ?? 0
  const extra = !today && unsupportedLine(board), guest = board.guest.value, closed = !guest || guest.data.takes.includes("closed"), lists = !!guest || board.layout.value === "list" || board.layout.value === "table"
  if (!shown || !hidden) return h(FootLine, {}, extra)
  const { all } = board.deleted.value, trash = all > 0 && h(Button, { key: "trash", icon: "trash-2", label: fill(trashWords.deleted, { n: all }), onPress: () => { board.trash.value = TRASH_STEP } })
  if (!board.tasks.value!.items.length) return h(FootLine, {}, [trash, extra])
  if (today) return h(FootLine, {}, [sentence(fill(words.today, { n: shown.count }), {}), later > 0 && h(Button, { label: fill(words.backlog, { n: later }), onPress: () => board.all("later") }), trash, extra])
  const left = Object.values(hidden.filters).reduce((sum, n) => sum + n, 0)
  const parts = [hidden.done && fill(words.done, { n: hidden.done }), hidden.canceled && fill(words.canceled, { n: hidden.canceled }), hidden.archived && fill(words.away, { n: hidden.archived }), left && fill(words.filtered, { n: left }), hidden.search && fill(words.searched, { n: hidden.search, words: view.search ?? "" })].filter(one => typeof one === "object")
  return h(FootLine, {}, [
    sentence(parts.length ? fill(words.hiding, { n: shown.count, parts: [parts.map(one => one[0]).join("，"), parts.map(one => one[1]).join(", ")] }) : fill(words.shown, { n: shown.count }), {}),
    closed && (hidden.done > 0 ? h(Button, { label: words.showDone, onPress: () => board.set({ done: "all" }) }) : lists && view.done === "all" && h(Button, { label: words.hideDone, onPress: () => board.set({ done: undefined }) })),
    closed && (hidden.canceled > 0 ? h(Button, { label: words.showCanceled, onPress: () => board.set({ showCanceled: true }) }) : lists && view.showCanceled && h(Button, { label: words.hideCanceled, onPress: () => board.set({ showCanceled: undefined }) })),
    closed && (hidden.archived > 0 ? h(Button, { label: words.showArchived, onPress: () => board.set({ showArchived: true }) }) : view.showArchived && h(Button, { label: words.hideArchived, onPress: () => board.set({ showArchived: undefined }) })),
    trash,
    (view.search !== undefined || view.filters !== undefined) && h(Button, { label: words.clear, onPress: () => board.clear() }),
    extra,
  ])
})

const Faults = component({
  id: "board-faults", name: ["需要处理的数据", "What needs attention"], purpose: ["列出互相嵌套、编号重复或上级缺失的任务，并给出处理入口。", "Lists cycles, duplicate IDs and missing parents, with a way out for each."],
  props: { board: s.own<Board>() }, words, role: "none", keys: [], states: { rest: ["有一处", "One of them"] },
}, () => ({ board }) => {
  const tasks = board.tasks.value, bars: Child[] = [], seen = new Set<string>()
  if (!tasks) return null
  for (const item of tasks.items) {
    if (!item.circle.length) continue
    const key = [...item.circle].sort().join("\n")
    if (seen.has(key)) continue
    seen.add(key)
    const other = item.circle.length > 1 ? tasks.byKey.get(item.circle.find(id => id !== item.key)!) : undefined
    const text = other ? fill(words.circle, { a: item.title, b: other.title }) : fill(words.selfCircle, { a: item.title })
    bars.push(h(AlertBar, { key: `circle:${key}`, tone: "warn", text, exits: [{ label: fill(words.choose, { title: item.title }), onPress: () => board.open(item) }] }))
  }
  for (const issue of board.shown.value?.issues ?? []) {
    if (issue.kind !== "duplicate-id" && issue.kind !== "missing-parent" && issue.kind !== "ambiguous-parent") continue
    const key = `${issue.kind}:${issue.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const item = tasks.byKey.get(issue.id)
    if (!item) continue
    const text = issue.kind === "duplicate-id" ? fill(words.doubleId, { title: item.title }) : fill(words.missingParent, { title: item.title })
    bars.push(h(AlertBar, { key, tone: "warn", text, exits: [{ label: fill(words.choose, { title: item.title }), onPress: () => board.open(item) }] }))
  }
  return bars.length ? bars : null
})

const BoardPage = component({
  id: "board-page", name: ["看板", "Board"], purpose: ["今天要做什么，全部工作在哪里、归谁、等什么。", "What to do today, and where all the work stands, whose it is and what it waits for."],
  props: { board: s.own<Board>() }, words, role: "region",
  keys: [
    { press: "/", does: ["搜索", "Search"] }, { press: "f", does: ["筛选", "Filter"] }, { press: "n", does: ["新建任务", "New task"] }, { press: "s", does: ["改变这项任务的状态", "Changes the state of the task"] }, { press: "d", does: ["改变截止日期", "Changes the due date"] },
    { press: "a", does: ["改变负责人", "Changes the assignee"] }, { press: "p", does: ["移到项目", "Moves it to a project"] }, { press: "Mod+Z", does: ["撤销刚才的改动", "Takes back the last change"] }, { press: "Escape", does: ["从回收站回到任务", "From the trash back to the tasks"] },
  ],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { board } = ui.props.peek(), { ground, life } = board.surface, rows = new Rows(board), typed = state(board.view.peek().search ?? ""), layout = state<string>(board.layout.peek())
  life.effect(() => { layout.value = board.layout.value })
  life.effect(() => { if (layout.value !== board.layout.peek()) board.show(layout.value) })
  life.effect(() => { const search = board.view.value.search ?? ""; if (search.trim() !== typed.peek().trim()) typed.value = search })
  life.effect(() => { if (typed.value.trim() !== (board.view.peek().search ?? "").trim()) board.search(typed.value) })

  const { el } = board.surface.screen, { chips, faces } = controls(board)
  life.on(el, "keydown", event => {
    const at = event.target as HTMLElement, mod = event.metaKey || event.ctrlKey
    if (event.isComposing || event.defaultPrevented || at.closest("input, textarea, [contenteditable='true']")) return
    const from: From = { at, ground, life, event }, take = () => { event.preventDefault(); event.stopPropagation() }
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z") { take(); void board.undo(event); return }
    if (mod || event.altKey) return
    if (board.trash.peek()) { if (event.key === "Escape") { take(); board.trash.value = 0 } return }
    if (event.key === "/") { take(); find(el); return }
    if (event.key === "f") { take(); filters(board)({ ...from, at: el.querySelector(".orbit-page-tools") ?? at }); return }
    const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"], item = id && rows.items().find(row => row.key === id)?.item
    if (event.key === "n") { take(); void board.create({ project: item ? item.project : undefined }); return }
    if (!item) return
    const opens = event.key === "s" ? (board.stepsOf(item).some(step => !step.destroys) ? steps(board, item) : undefined) : KEYS[event.key] && (event.key !== "a" || board.people) && board.mayField(item, KEYS[event.key]!) ? edit(board, item, KEYS[event.key]!) : undefined
    if (opens) { take(); opens(from) }
  })

  const options = derived(() => {
    const guests = (board.guests.value ?? []).filter(({ data }) => !data.level || data.layout === board.layout.value).map(({ data }) => [data.layout, data.name] as const)
    return [...Object.entries(layouts), ...guests].map(([id, name]) => ({ id, label: pair(name) }))
  })
  const date = derived((): Words => { const day = new Date(`${board.today.value}T12:00:00`), at = (locale: string) => new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", weekday: "long" }).format(day); return [at("zh-CN"), at("en")] })
  return () => {
    if (board.trash.value) return h(Page, { title: trashWords.title, tools: h(Button, { label: trashWords.back, icon: "arrow-left", onPress: () => { board.trash.value = 0 } }), foot: h(TrashFoot, { board }) }, h(Trash, { board }))
    const today = board.layout.value === "today", some = (board.tasks.value?.items.length ?? 0) > 0, found = some && !today ? [...chips(), ...inEffect(board)] : [], who = some ? faces() : undefined
    return h(Page, {
      title: board.name.value,
      heading: h(ViewHeading, { board }),
      ...today && { beside: date.value },
      says: h(ViewNews, { board }),
      ...some && { find: { label: words.search, value: typed } },
      tools: [
        some && h(Button, { label: wordsOfFilter, icon: "list-filter", onPress: filters(board) }),
        some && !today && h(Button, { label: wordsOfDisplay, icon: "sliders-horizontal", onPress: display(board) }),
        h(Button, { label: words.create, icon: "plus", tone: "main", onPress: () => board.create() }),
      ],
      controls: some ? [h(Segmented, { label: words.layout, value: layout, options: options.value }), !today && found.length > 0 && found] : [],
      ...who && { gathers: who },
      foot: h(Foot, { board }),
    }, h(Faults, { board }), h(Shown, { board, rows }))
  }
})

export const draw = (surface: Surface<Screen, Stay>, ...given: ConstructorParameters<typeof Board> extends [unknown, ...infer More] ? More : never) => {
  const board = new Board(surface, ...given)
  return () => h(BoardPage, { board })
}
