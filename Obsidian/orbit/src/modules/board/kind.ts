import { boardLimits, kinds, layouts, listBoard, taskKind, type BoardAnswer, type BoardView, type Chip, type Field, type Filter, type FilterContext, type Head, type ItemRow, type KindCode, type KindData, type KindRow, type Layout, type Name, type RowSource, type Value } from "../../contracts/board.ts"
import { items as itemPages, openItem, openNew, type ItemData } from "../../contracts/detail.ts"
import { countWaiting as inboxCountWaiting, openInbox } from "../../contracts/inbox.ts"
import { Refusal, type Item as Contributed, type Json, type Look, type Screen, type Stay } from "../../kernel/index.ts"
import { localDay } from "../../shared/day.ts"
import { asWritten, columns, component, derived, EmptyState, h, list, LoadingState, Page, PlainField, s, sentence, state, StateMark, table, type Child, type Entries, type Fact, type Group, type Lane, type Life, type Line, type Screens, type Sort, type Surface, type Words } from "../../ui/index.ts"
import { Toggle } from "./view/find.ts"
import { boardRows, tally } from "./rows/rows.ts"
import { startOf, type Saved, type ViewContext } from "./views.ts"

export interface KindEntry {
  readonly data: KindData
  readonly code: KindCode
}

const pair = (name: Name): Words => [name.zh, name.en]
const fold = (words: string) => words.normalize("NFKC").toLowerCase()
const words = {
  tasks: ["任务", "Tasks"],
  inbox: ["收件箱", "Inbox"],
  search: ["搜索", "Search"],
  layout: ["布局", "Layout"],
  empty: ["这里还没有条目", "Nothing here yet"],
  fits: ["没有符合条件的条目", "No matching items"],
  clear: ["全部清除", "Clear all"],
  older: ["显示较早结束的", "Show older closed"],
  archived: ["显示已归档的", "Show archived"],
  create: ["新建", "New"],
  missing: ["无法显示这一类条目", "This kind is not available"],
  backTasks: ["回到任务", "Back to tasks"],
  viewGone: ["找不到这个视图，可能已被删除。", "This view could not be found. It may have been deleted."],
  showAll: ["查看全部", "Show all"],
} as const satisfies Record<string, Words>

export function scopedStay(surface: Surface<Screen, Stay>, life: Life, around?: Pick<Screens, "stay">): Stay {
  if (!around || typeof around.stay !== "function") return surface.stay
  const end = new AbortController()
  const parent = surface.stay.signal
  const signal = parent ? AbortSignal.any([parent, end.signal]) : end.signal
  try {
    const child = around.stay(signal)
    if (child.by?.person !== surface.stay.by?.person || child.by?.agent?.id !== surface.stay.by?.agent?.id) {
      end.abort()
      return surface.stay
    }
    life.own(() => { end.abort() })
    return child
  } catch {
    end.abort()
    return surface.stay
  }
}
const SIGNS: Readonly<Record<string, string>> = { list: "list", table: "table", columns: "square-kanban" }

export function askedOfKind(data: KindData, view: BoardView, workspace: "solo" | "team"): BoardView {
  const offered = Object.keys(data.views) as Exclude<Layout, "today">[]
  const raw = view.layout && offered.includes(view.layout as Exclude<Layout, "today">) ? (view.layout as Exclude<Layout, "today">) : (offered[0] ?? "list")
  const base = data.views[raw] ?? { layout: raw }
  const merged: BoardView = { ...base, ...view, layout: raw }
  if (workspace === "team") return merged
  const teamOnly = (field: string) => data.fields[field]?.for === "team"
  const filters: Record<string, Filter> = {}
  for (const [k, v] of Object.entries(merged.filters ?? {})) if (!teamOnly(k)) filters[k] = v
  const { filters: _drop, ...rest } = merged
  return {
    ...rest,
    ...(typeof merged.group === "string" && teamOnly(merged.group) ? { group: null } : {}),
    ...(merged.fields ? { fields: merged.fields.filter(f => !teamOnly(f)) } : {}),
    ...(merged.order ? { order: merged.order.filter(o => !teamOnly(o.field)) } : {}),
    ...(Object.keys(filters).length ? { filters } : {}),
  }
}

export function rowSourceOfKind(
  data: KindData,
  code: KindCode,
  look: Look,
  ctx: { readonly me: string; readonly today: string; readonly workspace: "solo" | "team"; readonly say: (name: Name) => string },
): RowSource<KindRow> {
  const fields: Record<string, Field<KindRow>> = {}
  for (const [name, meta] of Object.entries(data.fields)) {
    if (ctx.workspace === "solo" && meta.for === "team") continue
    const values = code.values?.(name, look)
    const noneName = ctx.workspace === "solo" && meta.noneAlone ? meta.noneAlone : meta.none
    fields[name] = {
      read: row => row.values[name],
      ...(values?.length ? { values } : {}),
      ...(noneName ? { none: ctx.say(noneName) } : {}),
    }
  }
  const context: FilterContext = { me: ctx.me, today: ctx.today, weekStartsOn: 1 }
  return {
    id: row => row.key,
    parent: row => row.parent ?? null,
    context,
    fields,
    ...(data.states ? { states: data.states } : {}),
    ...(data.finished ? { finished: data.finished } : {}),
    match(row, query) {
      const hay = fold(row.title + " " + (row.search ?? ""))
      return fold(query).split(/\s+/u).filter(Boolean).every(term => hay.includes(term))
    },
  }
}

export function resolveKindView(
  look: Look,
  context: ViewContext,
  data: KindData,
  requested?: { readonly start?: string | undefined; readonly view?: BoardView | undefined },
): { readonly start: string; readonly view: BoardView; readonly asked: BoardView; readonly saved?: Saved } | null {
  const begun = startOf(look, context, requested ?? {}, data.of, data)
  if (!begun) return null
  return {
    start: begun.start,
    view: begun.view,
    asked: askedOfKind(data, begun.view, context.workspace),
    ...(begun.saved ? { saved: begun.saved } : {}),
  }
}

export function listKindBoardRows(
  eye: Look,
  context: ViewContext & { readonly say: (name: Name) => string; readonly now: number },
  entry: KindEntry,
  input: { readonly start?: string | undefined; readonly view?: BoardView | undefined; readonly limit?: number | undefined; readonly after?: string | undefined },
): BoardAnswer {
  const today = localDay(context.now)
  const resolved = resolveKindView(eye, context, entry.data, { start: input.start, view: input.view })
  if (!resolved) throw new Refusal("no-view", listBoard.refuses!["no-view"]!)
  const asked = resolved.asked
  const items = entry.code.rows(eye, today)
  const source = rowSourceOfKind(entry.data, entry.code, eye, { me: eye.by.person, today, workspace: context.workspace, say: context.say })
  const { rows, count, all, done, sums, hidden: { done: hiddenDone, canceled, archived, search, filters }, issues } = boardRows(items, source, asked)
  const picked: BoardAnswer["rows"][number][] = []
  let head: Head | null = null, seen = input.after === undefined, left = input.limit ?? boardLimits.page, more: string | null = null
  for (const row of rows) {
    if (row.kind !== "item") { head = row; continue }
    if (row.context) continue
    if (!seen) { seen = row.key === input.after; continue }
    if (!left) { more = picked.at(-1)!.key; break }
    if (head) { picked.push(head as BoardAnswer["rows"][number]); head = null }
    picked.push({ kind: "item", key: row.key, id: row.id, group: row.group, level: row.level, path: row.path, item: itemPayload(row.item) })
    left -= 1
  }
  if (!seen) throw new Refusal("no-place", listBoard.refuses!["no-place"]!)
  return { rows: picked, count, all, done, sums, hidden: { done: hiddenDone, canceled, archived, search, filters }, issues: issues.slice(0, 100), more }
}

function valueToJson(value: Value | readonly Value[] | undefined): Json {
  if (value === undefined) return null
  if (Array.isArray(value)) return [...value]
  return value as Value
}

function itemPayload(item: KindRow): Json {
  const out: Record<string, Json> = { key: item.key, title: item.title, revision: item.revision }
  for (const [k, v] of Object.entries(item.values)) out[k] = valueToJson(v)
  return out
}

function formatValue(value: Value | readonly Value[] | undefined, labels?: ReadonlyMap<Value, string>): string {
  if (value === undefined || value === null) return ""
  if (Array.isArray(value)) return (value as readonly Value[]).map(one => formatValue(one, labels)).filter(Boolean).join(", ")
  const scalar = value as Value
  const mapped = labels?.get(scalar)
  return mapped !== undefined ? mapped : String(scalar)
}

export function kindSwitchLines(
  current: string,
  registered: readonly { readonly data: KindData; readonly openCount?: number | undefined }[],
  inboxCount: number,
  onSelectKind: (of: string) => void,
  onOpenInbox?: (() => void) | undefined,
): Line[] {
  const out: Line[] = []
  const add = (id: string, label: Words, icon: string, note: Words | undefined, onPress: () => void) => {
    out.push({ id, label, icon, section: "open", order: out.length + 1, ...(note ? { note } : {}), onPress })
  }
  if (current !== "task") add("board.kind.task", words.tasks, "square-kanban", undefined, () => onSelectKind("task"))
  for (const { data, openCount } of registered) {
    const note: Words | undefined = openCount !== undefined && openCount > 0 ? [String(openCount), String(openCount)] : undefined
    add("board.kind." + data.of, pair(data.name), current === data.of ? "check" : data.icon, note, () => onSelectKind(data.of))
  }
  if (onOpenInbox && inboxCount > 0) {
    add("board.kind.inbox", words.inbox, "inbox", [String(inboxCount), String(inboxCount)], onOpenInbox)
  }
  return out
}

type KRow = ItemRow<KindRow>

export interface KindInitial {
  readonly start?: string | undefined
  readonly view?: BoardView | undefined
}

export const KindBoard = component({
  id: "board-kind-page", name: ["分类看板", "Kind board"],
  purpose: ["用看板的列表、表格和分列展示决策、审阅或其他条目。", "Shows decisions, reviews or other kinds in board list, table and columns layouts."],
  props: {
    of: s.text(),
    surface: s.own<Surface<Screen, Stay>>(),
    device: s.optional(s.text()),
    initial: s.optional(s.own<KindInitial | null>()),
    around: s.optional(s.own<Pick<Screens, "stay">>()),
    now: s.optional(s.own<() => number>()),
    onSelectKind: s.optional(s.own<(of: string) => void>()),
  },
  words, role: "region", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { surface, device = "", initial, around, now } = ui.props.peek(), life = ui.life
  const stay = scopedStay(surface, life, around)
  const screenIn = surface.screen.input as { readonly of?: string; readonly start?: string; readonly view?: BoardView } | undefined
  const screenMatches = screenIn !== undefined && (screenIn.of === undefined || screenIn.of === ui.props.peek().of)
  const requested: KindInitial | undefined = initial === null
    ? undefined
    : initial ?? (screenMatches && (screenIn.start !== undefined || screenIn.view !== undefined)
      ? { ...(screenIn.start !== undefined ? { start: screenIn.start } : {}), ...(screenIn.view !== undefined ? { view: screenIn.view } : {}) }
      : undefined)
  const loaded = state<readonly { readonly data: KindData; readonly code: KindCode }[]>([])
  const itemInfo = state<ReadonlyMap<string, ItemData>>(new Map())
  const tick = state(0)
  const baseView = state<BoardView>({})
  const viewTitle = state<string | null>(null)
  const missingView = state(false)
  const layout = state<string>("list")
  const search = state("")
  const chipOn = state<string | null>(null)
  const doneOverride = state<BoardView["done"] | undefined>(undefined)
  const archivedOverride = state<boolean | undefined>(undefined)
  const quickTitle = state("")
  const inboxCount = state(0)
  let stopWatch: (() => void) | undefined
  let initializedFor: string | null = null

  life.own(stay.items(kinds, all => {
    const next: { readonly data: KindData; readonly code: KindCode }[] = []
    let pending = 0
    const publish = () => { if (!life.ended) loaded.value = [...next] }
    for (const item of all) {
      if (item.code) next.push({ data: item.data, code: item.code })
      else {
        pending += 1
        void item.load().then(code => { if (!life.ended) { next.push({ data: item.data, code }); publish() } }).catch(() => {})
      }
    }
    if (pending === 0 || next.length > 0) publish()
  }))
  life.own(stay.items(itemPages, all => {
    itemInfo.value = new Map(all.map(one => [one.data.kind, one.data]))
  }))
  const stopInbox = stay.answer(inboxCountWaiting, {}, ({ count }) => { inboxCount.value = count }, () => { inboxCount.value = 0 })
  life.own(stopInbox)

  const active = derived(() => loaded.value.find(one => one.data.of === ui.props.value.of) ?? null)
  life.effect(() => {
    stopWatch?.()
    stopWatch = undefined
    const cur = active.value
    if (!cur) return
    const firstLayout = Object.keys(cur.data.views)[0] ?? "list"
    if (initializedFor !== cur.data.of) {
      initializedFor = cur.data.of
      const resolved = resolveKindView(stay, { workspace: stay.workspace.kind, me: stay.me, device }, cur.data, requested)
      if (!resolved) {
        missingView.value = true
        baseView.value = {}
        viewTitle.value = null
        layout.value = firstLayout
        search.value = ""
        chipOn.value = null
        doneOverride.value = undefined
        archivedOverride.value = undefined
      } else {
        missingView.value = false
        baseView.value = resolved.view
        viewTitle.value = resolved.saved?.name ?? null
        layout.value = resolved.asked.layout && resolved.asked.layout in cur.data.views ? resolved.asked.layout : firstLayout
        search.value = resolved.asked.search ?? ""
        chipOn.value = null
        doneOverride.value = undefined
        archivedOverride.value = undefined
      }
    } else if (!(layout.peek() in cur.data.views)) {
      layout.value = firstLayout
    }
    stopWatch = cur.code.watch(stay, () => { tick.value += 1 })
  })
  life.effect(() => {
    const entry = active.value
    const title = missingView.value
      ? (entry ? pair(entry.data.name) : words.tasks)
      : viewTitle.value ? asWritten(viewTitle.value) : entry ? pair(entry.data.name) : words.tasks
    surface.screen.title(title[surface.ground.host.language.value === "zh" ? 0 : 1])
  })
  life.own(() => { stopWatch?.() })

  const sort = state<Sort>(null)
  const order = state<readonly string[]>([])

  return ({ of: _of, onSelectKind }) => {
    tick.value
    const entry = active.value
    const allKinds = loaded.value
    const switchTo = (target: string) => {
      if (onSelectKind) onSelectKind(target)
    }
    if (!entry) {
      return h(Page, { title: words.tasks }, loaded.value.length === 0 ? h(LoadingState, { shape: "rows", count: 6, delay: 150 }) : h(EmptyState, { reason: words.missing, ...(onSelectKind ? { primary: { label: words.backTasks, onPress: () => onSelectKind("task") } } : {}) }))
    }
    const { data, code } = entry
    const workspace = stay.workspace.kind
    const today = localDay(now ? now() : surface.ground.clock.now() || Date.now())
    const turns = () => kindSwitchLines(
      data.of,
      allKinds.map(one => ({ data: one.data, openCount: one.code.rows(stay, today).length })),
      inboxCount.value,
      switchTo,
      () => { void stay.call(openInbox, {}) },
    )
    if (missingView.value) {
      const firstLayout = Object.keys(data.views)[0] ?? "list"
      return h(Page, { title: pair(data.name), turns }, h(EmptyState, {
        reason: words.viewGone,
        primary: {
          label: words.showAll,
          onPress: () => {
            missingView.value = false
            baseView.value = {}
            viewTitle.value = null
            layout.value = firstLayout
            search.value = ""
            chipOn.value = null
            doneOverride.value = undefined
            archivedOverride.value = undefined
          },
        },
      }))
    }
    const say = (name: Name) => ui.say(pair(name))
    const chip = chipOn.value ? data.chips[chipOn.value] : undefined
    const { search: _dropSearch, filters: baseFilters, done: baseDone, showArchived: baseArchived, ...baseRest } = baseView.value
    const mergedFilters: Record<string, Filter> = {
      ...(baseFilters ?? {}),
      ...(chip ? chip.filters : {}),
    }
    const effectiveDone = doneOverride.value !== undefined ? doneOverride.value : baseDone
    const effectiveArchived = archivedOverride.value !== undefined ? archivedOverride.value : baseArchived
    const view: BoardView = {
      ...baseRest,
      layout: layout.value,
      ...(search.value.trim() ? { search: search.value.trim() } : {}),
      ...(Object.keys(mergedFilters).length ? { filters: mergedFilters } : {}),
      ...(effectiveDone !== undefined ? { done: effectiveDone } : {}),
      ...(effectiveArchived !== undefined ? { showArchived: effectiveArchived } : {}),
    }
    const asked = askedOfKind(data, view, workspace)
    const rawItems = code.rows(stay, today)
    const source = rowSourceOfKind(data, code, stay, { me: stay.me, today, workspace, say })
    const shown = boardRows(rawItems, source, asked)
    const visibleChips = Object.entries(data.chips).filter(([, c]) => workspace === "team" || c.for !== "team")
    const tallies = tally(rawItems, source, asked, { chips: Object.fromEntries(visibleChips.map(([id, c]) => [id, c.filters])) })
    const itemRows = shown.rows.filter((r): r is KRow => r.kind === "item" && !r.context)
    const fieldsList = (asked.fields ?? []).filter(f => f in data.fields && (workspace === "team" || data.fields[f]?.for !== "team"))
    const labelMaps = new Map(fieldsList.map(f => [f, new Map((source.fields[f]?.values ?? []).map(v => [v.value, v.label]))]))
    const facts: readonly Fact<KRow>[] = fieldsList.map(id => ({
      id,
      name: pair(data.fields[id]!.name),
      width: data.fields[id]!.width ?? 120,
      draw: row => {
        const text = formatValue(row.item.values[id], labelMaps.get(id))
        return text ? sentence(asWritten(text), {}) : null
      },
    }))
    const groups: readonly Group[] = shown.groups.filter(g => !g.empty).map(g => ({
      id: String(g.value ?? ""),
      name: asWritten(g.label),
      more: asWritten(String(g.count)),
    }))
    const entries: Entries<KRow> = {
      label: pair(data.name),
      place: "board/kind/" + data.of + "/" + asked.layout,
      rows: itemRows,
      empty: h(EmptyState, { reason: search.value || chipOn.value || Object.keys(mergedFilters).length ? words.fits : words.empty, ...(search.value || chipOn.value || Object.keys(mergedFilters).length ? { kind: "filtered" as const, exits: [{ label: words.clear, onPress: () => { search.value = ""; chipOn.value = null; const { filters: _f, search: _s, ...keep } = baseView.peek(); baseView.value = keep } }] } : {}) }),
      facts,
      id: row => row.key,
      name: row => row.item.title,
      sign: row => row.item.mark ? h(StateMark, { state: row.item.mark, words: "none" }) : null,
      onOpen: row => stay.call(openItem, { item: row.item.key }),
      ...(asked.group ? { group: row => String(row.group ?? ""), groups } : {}),
    }
    const layoutOptions = (Object.keys(data.views) as Exclude<Layout, "today">[]).map(id => ({ id, label: pair(layouts[id]), icon: SIGNS[id] ?? "list" }))
    const creates = itemInfo.value.get(data.of)?.creates
    const counts = visibleChips.map(([id, c]) =>
      h(Toggle, { key: id, label: pair(c.name), count: tallies.chips[id] ?? 0, tone: c.tone, on: derived(() => chipOn.value === id), press: () => { chipOn.value = chipOn.peek() === id ? null : id } }))
    const more = (): Line[] => {
      const lines: Line[] = []
      if (data.states?.done) lines.push({ id: "kind.older", label: words.older, checked: asked.done === "all", section: "change", order: 1, onPress: () => { doneOverride.value = asked.done === "all" ? 0 : "all" } })
      if (data.states?.archived) lines.push({ id: "kind.archived", label: words.archived, checked: Boolean(asked.showArchived), section: "change", order: 2, onPress: () => { archivedOverride.value = !asked.showArchived } })
      return lines
    }
    const quickCreate = workspace === "solo" && data.of === "decision" && creates
      ? h(PlainField, {
          key: "quick-choice",
          label: pair(creates.name),
          placeholder: pair(creates.asks),
          value: quickTitle,
          kind: "words",
          clears: true,
          onCommit: async (typed: string) => {
            const trimmed = typed.trim()
            if (!trimmed) return
            const field = creates.needs[0] ?? "question"
            const action = creates.act({ [field]: trimmed } as never)
            await stay.call(action.by, action.input)
          },
        })
      : null
    const body: Child = asked.layout === "table"
      ? table<KRow>({ ...entries, sort, order })
      : asked.layout === "columns"
        ? columns<KRow>({ ...entries, lanes: groups.map((g): Lane => ({ id: g.id, name: g.name })), lane: row => String(row.group ?? "") })
        : list<KRow>(entries)
    return h(Page, {
      title: viewTitle.value ? asWritten(viewTitle.value) : pair(data.name),
      turns,
      wide: asked.layout === "columns",
      find: { label: words.search, value: search },
      ...(layoutOptions.length > 1 ? { views: { label: words.layout, value: layout, options: layoutOptions } } : {}),
      ...(creates ? { act: { label: pair(creates.name), icon: "plus", tone: "main", onPress: () => stay.call(openNew, { by: creates.by.id }) } } : {}),
      ...(counts.length ? { counts } : {}),
      more,
    }, quickCreate, body)
  }
})

export const drawKindBoard = (surface: Surface<Screen, Stay>, of: string, onSelectKind?: (of: string) => void, device?: string, initial?: KindInitial | null, now?: () => number) => () => h(KindBoard, { of, surface, ...(device ? { device } : {}), ...(initial !== undefined ? { initial } : {}), ...(now ? { now } : {}), ...(onSelectKind ? { onSelectKind } : {}) })
