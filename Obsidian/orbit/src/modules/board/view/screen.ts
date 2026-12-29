import { kinds, layouts, refreshBoard, type BoardView, type KindData } from "../../../contracts/board.ts"
import { createTask } from "../../../contracts/task.ts"
import type { Screen, Stay } from "../../../kernel/index.ts"
import {
  component, derived, EmptyState, FailedState, fill, find, h, list, LoadingState, Page, PlainField, s, state, type Child, type From, type Line, type State, type Surface, type Words,
} from "../../../ui/index.ts"
import type { BoardCache } from "../cache.ts"
import { KindBoard, kindSwitchLines, scopedStay, type KindInitial } from "../kind.ts"
import { placeLines } from "./belongs.ts"
import { Board, pair, type Around, type Row } from "./board.ts"
import { fieldsOfPlace } from "../belongs.ts"
import { BoxFold, BoxReading } from "./boxes.ts"
import { edit, steps } from "./change.ts"
import { ChosenBar } from "./chosen.ts"
import { closedLines, displayTool } from "./display.ts"
import { Faults } from "./faults.ts"
import { filters, narrowing, wordsOfFilter } from "./find.ts"
import { additionally, Foot } from "./foot.ts"
import { GuestLayout } from "./guest.ts"
import { Lanes } from "./lanes.ts"
import { Rows } from "./rows.ts"
import { BoardTable } from "./table.ts"
import { Trash, TrashFoot, TRASH_STEP, words as trashWords } from "./trash.ts"
import { phoneInboxLine, viewBeside, viewsLines, ViewNews } from "./views.ts"

const words = {
  all: ["全部任务", "All tasks"], search: ["搜索任务", "Search tasks"], create: ["新建任务", "New task"], layout: ["布局", "Layout"], tasks: ["任务", "Tasks"],
  first: ["写下第一项任务，按回车", "Write the first task and press Enter"], firstLabel: ["第一项任务", "The first task"], nothing: ["今天没有要处理的事", "Nothing for today"], fits: ["没有符合的任务", "No task fits"], closed: ["没有未完成的任务", "No task is open"], none: ["这里还没有任务", "No task here yet"], clear: ["全部清除", "Clear all"],
  open: ["看全部任务", "See all tasks"], retry: ["重试", "Try again"],
  showDone: ["显示已完成的", "Show finished ones"], showCanceled: ["显示已取消的", "Show canceled ones"], showArchived: ["显示已归档的", "Show archived ones"],
} as const satisfies Record<string, Words>

const SIGNS: Readonly<Record<string, string>> = { today: "sun", list: "list", table: "table", columns: "square-kanban" }
const KEYS: Readonly<Record<string, "due" | "assignees" | "project">> = { d: "due", a: "assignees", p: "project" }

const First = component({
  id: "board-first", name: ["第一项任务", "The first task"], purpose: ["还没有任务时，写一行就能新建。", "Where there are no tasks yet, one line makes the first."],
  props: { board: s.own<Board>() }, words, role: "group", keys: [{ press: "Enter", does: ["新建", "Makes it"] }], states: { rest: ["空着", "Empty"] },
}, ui => {
  const title = state("")
  return ({ board }) => h(PlainField, { label: words.firstLabel, placeholder: words.first, value: title, kind: "words", clears: true, onCommit: async (typed: string) => {
    if (typed.trim()) await board.stay.call(createTask, { title: typed.trim(), ...await board.here() })
  } })
})

const Shown = component({
  id: "board-shown", name: ["看板的内容", "What the board shows"], purpose: ["今天、列表或分列，用的是同一批任务。", "Today, the list or the columns, of the same tasks."],
  props: { board: s.own<Board>(), rows: s.own<Rows>(), timedOut: s.own<State<boolean>>() }, words, role: "none", keys: [], states: { rest: ["列表", "The list"], loading: ["正在读取", "Loading"], empty: ["没有任务", "No tasks"] },
}, ui => {
  const { board, rows, timedOut } = ui.props.peek()
  const today = derived(() => rows.today()), items = derived(() => rows.items()), given = derived(() => rows.entries(items.value, board.asked.value, null))
  const lanes = new Lanes(rows)
  const nothing = (): Child => board.tasks.value!.items.length === 0 ? h(First, { board })
    : board.layout.value === "today" ? h(EmptyState, { reason: words.nothing, exits: [{ label: words.open, onPress: () => board.show("list") }] })
    : board.view.value.search || Object.keys(board.view.value.filters ?? {}).some(field => !fieldsOfPlace(board.at.value).includes(field)) ? h(EmptyState, { reason: words.fits, kind: "filtered", exits: [{ label: words.clear, onPress: () => board.clear() }] })
    : !Object.values(board.shown.value!.hidden).some(n => typeof n === "number" && n > 0) ? h(EmptyState, { reason: words.none })
    : h(EmptyState, { reason: words.closed, exits: [board.shown.value!.hidden.done ? { label: words.showDone, onPress: () => board.set({ done: "all" }) } : board.shown.value!.hidden.canceled ? { label: words.showCanceled, onPress: () => board.set({ showCanceled: true }) } : { label: words.showArchived, onPress: () => board.set({ showArchived: true }) }] })
  return () => {
    const { value: shown } = board.shown, layout = board.layout.value, view = board.asked.value, failed = board.loadFailed.value
    if (failed) return h(FailedState, { cause: failed, retry: { label: words.retry, onPress: () => board.retry() } })
    if (!shown || !board.code.value || !board.guests.value) return h(LoadingState, { shape: layout === "columns" ? "cards" : "rows", count: 8, delay: 150, onRetry: () => { timedOut.value = false; board.retry() }, onTimeout: () => { timedOut.value = true } })
    const drawn = layout === "today" ? today.value : items.value
    if (!drawn.length) return nothing()
    const guest = board.guest.value
    if (guest) return h(GuestLayout, { key: guest.id, board, guest, rows: given })
    const entries = rows.entries(drawn, view, null)
    if (layout === "table") return h(BoardTable, { key: entries.place, board, entries })
    if (layout === "columns") return lanes.draw(entries)
    const own = { ...entries, key: entries.place, chosen: board.chosen }
    return list<Row>(own)
  }
})

const BoardPage = component({
  id: "board-page", name: ["看板", "Board"], purpose: ["今天要做什么，全部工作在哪里、归谁、等什么。", "What to do today, and where all the work stands, whose it is and what it waits for."],
  props: {
    surface: s.own<Surface<Screen, Stay>>(),
    device: s.text(),
    around: s.own<Around>(),
    cache: s.optional(s.own<BoardCache>()),
    keepInput: s.preset(s.flag(), true),
    onSelectKind: s.optional(s.own<(of: string) => void>()),
  }, words, role: "region",
  keys: [
    { press: "/", does: ["搜索", "Search"] }, { press: "f", does: ["筛选", "Filter"] }, { press: "n", does: ["新建任务", "New task"] }, { press: "s", does: ["改变这项任务的状态", "Changes the state of the task"] }, { press: "d", does: ["改变截止日期", "Changes the due date"] },
    { press: "a", does: ["修改负责人", "Changes the assignee"] }, { press: "p", does: ["移到项目", "Moves it to a project"] }, { press: "Mod+Z", does: ["撤销刚才的修改", "Undoes the last change"] }, { press: "Escape", does: ["从回收站回到任务", "Returns from trash to tasks"] },
  ],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { surface, device, around, cache, keepInput, onSelectKind } = ui.props.peek(), life = ui.life
  const stay = scopedStay(surface, life, around)
  const board = new Board({ ...surface, stay, life }, device, around, cache, keepInput ? undefined : null)
  const { ground } = board.surface, rows = new Rows(board), boxes = new BoxReading(board, life), typed = state(board.view.peek().search ?? ""), layout = state<string>(board.layout.peek()), timedOut = state(false)
  const otherKinds = state<readonly KindData[]>([])
  life.effect(() => { if (board.shown.value && board.code.value && board.guests.value && timedOut.peek()) timedOut.value = false })
  life.own(board.stay.items(kinds, all => { otherKinds.value = all.map(one => one.data) }))
  life.effect(() => { layout.value = board.layout.value })
  life.effect(() => { if (layout.value !== board.layout.peek()) board.show(layout.value) })
  let toldLayout: string | undefined
  life.effect(() => {
    const now = board.layout.value
    if (now === toldLayout) return
    const before = toldLayout
    toldLayout = now
    if (before === "graph") around.noticeSurface?.("layout", "graph", false)
    if (now === "graph") around.noticeSurface?.("layout", "graph", true)
  })
  life.own(() => { if (toldLayout === "graph") around.noticeSurface?.("layout", "graph", false) })
  life.effect(() => { const search = board.view.value.search ?? ""; if (search.trim() !== typed.peek().trim()) typed.value = search })
  life.effect(() => { if (typed.value.trim() !== (board.view.peek().search ?? "").trim()) board.search(typed.value) })

  const { el } = board.surface.screen, counts = narrowing(board)
  life.on(el, "keydown", event => {
    const at = event.target as HTMLElement, mod = event.metaKey || event.ctrlKey
    if (event.isComposing || event.defaultPrevented || at.closest("input, textarea, [contenteditable='true']")) return
    const from: From = { at, ground, life, event }, take = () => { event.preventDefault(); event.stopPropagation() }
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z") { take(); void board.undo(event); return }
    if (mod || event.altKey) return
    if (board.trash.peek()) { if (event.key === "Escape") { take(); board.trash.value = 0 } return }
    if (event.key === "/") { take(); find(el); return }
    if (event.key === "f") { take(); filters(board)({ ...from, at: [...el.querySelectorAll<HTMLElement>("[data-tool='board.filter'] > button, .orbit-page-more > button")].find(one => one.getClientRects().length) ?? at }); return }
    const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"], item = id && rows.items().find(row => row.key === id)?.item
    if (event.key === "n") { take(); void board.create(item && item.project ? { project: item.project } : {}); return }
    if (!item) return
    const opens = event.key === "s" ? (board.stepsOf(item).some(step => !step.destroys) ? steps(board, item) : undefined) : KEYS[event.key] && (event.key !== "a" || board.people) && board.mayField(item, KEYS[event.key]!) ? edit(board, item, KEYS[event.key]!) : undefined
    if (opens) { take(); opens(from) }
  })

  const options = derived(() => {
    const guests = (board.guests.value ?? []).filter(({ data }) => !data.level || data.layout === board.layout.value).map(({ data }) => [data.layout, data.name] as const)
    return [...Object.entries(layouts), ...guests].map(([id, name]) => ({ id, label: pair(name), icon: SIGNS[id] ?? "workflow" }))
  })
  const date = derived((): Words => { const day = new Date(`${board.today.value}T12:00:00`), at = (locale: string) => new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", weekday: "long" }).format(day); return [at("zh-CN"), at("en")] })
  return () => {
    if (board.trash.value) return h(Page, { title: trashWords.title, act: { label: trashWords.back, icon: "arrow-left", onPress: () => { board.trash.value = 0 } }, foot: h(TrashFoot, { board }) }, h(Trash, { board }))
    const today = board.layout.value === "today", some = (board.tasks.value?.items.length ?? 0) > 0
    const { all } = board.deleted.value, filter = { id: "board.filter", label: wordsOfFilter, icon: "list-filter", keys: "f", onPress: filters(board) }
    const phoneInbox = phoneInboxLine(board)
    const more = () => {
      const more: Line[] = []
      if (phoneInbox) more.push(phoneInbox)
      if (some) {
        more.push(...today ? [{ ...filter, section: "change" as const }] : closedLines(board))
        const extra = (board.phone.value || board.layout.value === "table") && additionally(board)
        if (extra) more.push({ id: "board.extra", ...extra })
        more.push(...board.menu().filter(line => line.id !== "board.refresh-menu").map((line): Line => ({ ...line, section: "share" })))
      }
      more.push(...placeLines(board), { id: refreshBoard.id, label: pair(refreshBoard.name), icon: "refresh-cw", section: "other", onPress: () => board.stay.call(refreshBoard, {}) })
      if (all) more.push({ id: "board.trash", label: fill(trashWords.deleted, { n: all }), icon: "trash-2", onPress: () => { board.trash.value = TRASH_STEP } })
      return more
    }
    const name = board.name.value, display = displayTool(board), beside = today ? date.value : viewBeside(board)
    return h(Page, {
      title: name, ...beside && { beside },
      turns: () => [
        ...viewsLines(board),
        ...(onSelectKind && otherKinds.value.length ? kindSwitchLines("task", otherKinds.value.map(data => ({ data })), board.inboxWaiting.value, onSelectKind, () => board.openInbox()) : []),
      ],
      news: h(ViewNews, { board }),
      wide: !today && (board.layout.value === "columns" || board.guest.value != null),
      ...some && { tools: today ? [] : [filter, ...display ? [display] : []], find: { label: words.search, value: typed }, views: { label: words.layout, value: layout, options: options.value } },
      ...!board.loadFailed.value && !timedOut.value && { act: { label: words.create, icon: "plus", tone: "main", onPress: () => board.create() } },
      ...some && !today && { counts: counts() }, more,
      foot: board.chosen.value.size > 0 ? h(ChosenBar, { board, rows }) : h(Foot, { board }),
    }, h(Faults, { board }), h(Shown, { board, rows, timedOut }), h(BoxFold, { reading: boxes }))
  }
})

export const draw = (surface: Surface<Screen, Stay>, device: string, ui: Around, cache?: BoardCache, now?: () => number) => {
  const rawInput = surface.screen.input as { readonly of?: string; readonly start?: string; readonly view?: BoardView; readonly person?: string } | undefined
  const initialOf = rawInput?.of ?? "task"
  const activeKind = state<string>(initialOf)
  const switched = state(false)
  const initialKind: KindInitial | undefined = initialOf !== "task" && (rawInput?.start !== undefined || rawInput?.view !== undefined)
    ? { ...(rawInput.start !== undefined ? { start: rawInput.start } : {}), ...(rawInput.view !== undefined ? { view: rawInput.view } : {}) }
    : undefined
  const onSelectKind = (next: string) => {
    if (next === activeKind.peek()) return
    switched.value = true
    activeKind.value = next
  }
  return () => {
    const keepInitial = !switched.value && activeKind.value === initialOf
    return activeKind.value === "task"
      ? h(BoardPage, { key: "kind:task", surface, device, around: ui, ...(cache ? { cache } : {}), keepInput: keepInitial, onSelectKind })
      : h(KindBoard, {
          key: `kind:${activeKind.value}`,
          of: activeKind.value,
          surface,
          device,
          around: ui,
          ...(now ? { now } : {}),
          initial: keepInitial ? (initialKind ?? null) : null,
          onSelectKind,
        })
  }
}
