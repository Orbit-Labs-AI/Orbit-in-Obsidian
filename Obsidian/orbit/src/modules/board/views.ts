import {
  boardView, createView, deleteOwnView, deleteSpaceView, openBoard, ownViews, taskKind, updateView, viewFields, views,
  type BoardView, type BoardViewPatch, type Filter, type Name, type OwnSavedView, type SavedView, type ViewField, type ViewKey,
} from "../../contracts/board.ts"
import { Refusal, type By, type Look, type Stamp, type Tx } from "../../kernel/index.ts"
import { identities } from "../../shared/held.ts"
import { definedView } from "./looks.ts"
import { migrateView } from "./rows/view.ts"

export interface BuiltinView {
  readonly start: "today" | "all" | "mine" | "agents"
  readonly name: Name
  readonly view: BoardView
  readonly for?: "team"
}

export const BUILTINS: readonly BuiltinView[] = [
  { start: "today", name: { zh: "今天", en: "Today" }, view: { layout: "today" } },
  { start: "all", name: { zh: "全部任务", en: "All tasks" }, view: { ...taskKind.views.list } },
  { start: "mine", name: { zh: "我的任务", en: "My tasks" }, view: { ...taskKind.views.list, filters: { concerns: [{ ref: "me" }] } }, for: "team" },
  { start: "agents", name: { zh: "交给了 Agent", en: "With my agents" }, view: { ...taskKind.views.list, filters: { assignees: [{ ref: "my-agents" }] } } },
]

export interface ListedView {
  readonly start: string
  readonly name: string
  readonly of: string
  readonly shared: boolean
  readonly first: boolean
  readonly mine: boolean
  readonly view: BoardView
}

export interface UnsupportedFeature {
  readonly kind: "layout" | "swimlane" | "checkboxes" | "density"
  readonly value: string
  readonly label: Name
}

export interface MigratedDev23View {
  readonly index: number
  readonly name: string
  readonly shared: boolean
  readonly owner: string | null
  readonly view: BoardView
}

export interface FailedDev23View {
  readonly index: number
  readonly error: string
}

export interface ViewContext {
  readonly workspace: "solo" | "team"
  readonly me: string
  readonly device: string
  readonly say: (name: Name) => string
}

const fold = (value: string) => value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (!isRecord(value)) return value
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([k, v]) => [k, canonical(v)])
  return Object.fromEntries(entries)
}

export function normalizeView(view: BoardView): BoardView {
  const out: Record<string, unknown> = {}
  if (view.layout !== undefined) out.layout = view.layout
  if (view.search !== undefined && view.search !== "") out.search = view.search
  if (view.filters !== undefined && Object.keys(view.filters).length > 0) out.filters = view.filters
  if (view.group !== undefined) out.group = view.group
  if (view.swimlane !== undefined && view.swimlane !== null) out.swimlane = view.swimlane
  if (view.order !== undefined && view.order.length > 0) out.order = view.order
  if (view.fields !== undefined && view.fields.length > 0) out.fields = view.fields
  if (view.levels !== undefined) out.levels = view.levels
  if (view.done !== undefined) out.done = view.done
  if (view.showCanceled !== undefined) out.showCanceled = view.showCanceled
  if (view.showArchived !== undefined) out.showArchived = view.showArchived
  if (view.checkboxes !== undefined) out.checkboxes = view.checkboxes
  if (view.density !== undefined) out.density = view.density
  return out as BoardView
}

export function sameView(a: BoardView, b: BoardView): boolean {
  return JSON.stringify(canonical(normalizeView(a))) === JSON.stringify(canonical(normalizeView(b)))
}

export function viewOfRecord(row: Pick<SavedView, "layout" | "search" | "filters" | "group" | "swimlane" | "order" | "fields" | "levels" | "done" | "showCanceled" | "showArchived" | "checkboxes" | "density">): BoardView {
  const out: Record<string, unknown> = {}
  if (row.layout !== null) out.layout = row.layout
  if (row.search !== null && row.search !== "") out.search = row.search
  if (Object.keys(row.filters).length > 0) out.filters = row.filters
  if (row.group !== null) out.group = row.group === "" ? null : row.group
  if (row.swimlane !== null && row.swimlane !== "") out.swimlane = row.swimlane
  if (row.order !== null && row.order.length > 0) out.order = row.order
  if (row.fields.length > 0) out.fields = row.fields
  if (row.levels !== null) out.levels = row.levels
  if (row.done !== null) out.done = row.done
  if (row.showCanceled !== null) out.showCanceled = row.showCanceled
  if (row.showArchived !== null) out.showArchived = row.showArchived
  if (row.checkboxes !== null) out.checkboxes = row.checkboxes
  if (row.density !== null) out.density = row.density
  return out as BoardView
}

function recordValuesOf(view: BoardView) {
  const filters: Record<string, Filter> = {}
  for (const [k, v] of Object.entries(view.filters ?? {})) if (v !== undefined) filters[k] = v
  return {
    layout: view.layout ?? null,
    search: view.search !== undefined && view.search !== "" ? view.search : null,
    filters,
    group: view.group === undefined ? null : view.group === null ? "" : view.group,
    swimlane: view.swimlane ?? null,
    order: view.order ?? null,
    fields: view.fields ? [...new Set(view.fields)] : [],
    levels: view.levels ?? null,
    done: view.done ?? null,
    showCanceled: view.showCanceled ?? null,
    showArchived: view.showArchived ?? null,
    checkboxes: view.checkboxes ?? null,
    density: view.density ?? null,
  }
}

export function patchBetween(saved: BoardView, current: BoardView): { readonly set?: BoardViewPatch; readonly clear?: readonly ViewField[]; readonly drop?: readonly string[] } {
  const a = normalizeView(saved), b = normalizeView(current)
  const set: Record<string, unknown> = {}
  const clear: ViewField[] = []
  const drop: string[] = []
  const scalar = ["layout", "search", "swimlane", "order", "fields", "levels", "done", "showCanceled", "showArchived", "checkboxes", "density"] as const
  for (const field of scalar) {
    if (JSON.stringify(canonical(a[field])) === JSON.stringify(canonical(b[field]))) continue
    set[field] = b[field] === undefined ? null : b[field]
  }
  if (a.group !== b.group) {
    if (b.group === undefined) clear.push("group")
    else set.group = b.group
  }
  const fa = a.filters ?? {}, fb = b.filters ?? {}
  const filterSet: Record<string, Filter> = {}
  for (const key of Object.keys(fa)) if (!(key in fb)) drop.push(key)
  for (const [key, value] of Object.entries(fb)) {
    if (JSON.stringify(canonical(fa[key])) !== JSON.stringify(canonical(value))) filterSet[key] = value
  }
  if (Object.keys(filterSet).length > 0) set.filters = filterSet
  return {
    ...(Object.keys(set).length > 0 && { set: set as BoardViewPatch }),
    ...(clear.length > 0 && { clear }),
    ...(drop.length > 0 && { drop }),
  }
}

const layoutLabels: Readonly<Record<string, Name>> = {
  canvas: { zh: "画布布局", en: "canvas layout" },
  graph: { zh: "关系图布局", en: "graph layout" },
  table: { zh: "表格布局", en: "table layout" },
}

export function unsupportedIn(view: BoardView, availableLayouts: ReadonlySet<string>): readonly UnsupportedFeature[] {
  const out: UnsupportedFeature[] = []
  if (view.layout && !availableLayouts.has(view.layout)) {
    out.push({ kind: "layout", value: view.layout, label: layoutLabels[view.layout] ?? { zh: `布局“${view.layout}”`, en: `"${view.layout}" layout` } })
  }
  if (view.swimlane) out.push({ kind: "swimlane", value: view.swimlane, label: { zh: "泳道", en: "swimlanes" } })
  if (view.checkboxes && view.checkboxes !== "none") out.push({ kind: "checkboxes", value: view.checkboxes, label: { zh: "笔记复选框", en: "note checkboxes" } })
  if (view.density === "compact") out.push({ kind: "density", value: view.density, label: { zh: "紧凑密度", en: "compact density" } })
  return out
}

export function importDev23Views(records: readonly unknown[], options: { readonly team?: unknown; readonly device?: unknown } = {}): { readonly migrated: readonly MigratedDev23View[]; readonly failed: readonly FailedDev23View[] } {
  const migrated: MigratedDev23View[] = [], failed: FailedDev23View[] = []
  for (let index = 0; index < records.length; index++) {
    const raw = records[index]
    try {
      if (!isRecord(raw)) throw new TypeError("Invalid saved board view")
      const converted = migrateView({ team: options.team, device: options.device, saved: raw }, "tasks")
      const inner = isRecord(raw.values) ? raw.values : raw
      const rawName = typeof inner.name === "string" ? inner.name.trim() : typeof raw.name === "string" ? raw.name.trim() : ""
      const name = rawName || `View ${index + 1}`
      const owner = typeof inner.owner === "string" ? inner.owner : typeof raw.owner === "string" ? raw.owner : null
      const shared = typeof raw.shared === "boolean" ? raw.shared : typeof inner.shared === "boolean" ? inner.shared : true
      const candidate: Record<string, unknown> = {}
      const layout = converted.layout === "board" ? "columns" : converted.layout
      const entries: [string, unknown][] = [
        ["layout", layout],
        ["search", converted.search],
        ["filters", converted.filters && Object.keys(converted.filters).length ? converted.filters : undefined],
        ["group", converted.group],
        ["swimlane", converted.swimlane],
        ["order", converted.order],
        ["fields", Array.isArray(converted.fields) && converted.fields.length ? converted.fields : undefined],
        ["levels", converted.levels],
        ["done", converted.done],
        ["showCanceled", converted.showCanceled],
        ["showArchived", converted.showArchived],
        ["checkboxes", converted.checkboxes],
        ["density", converted.density],
      ]
      for (const [k, v] of entries) {
        if (v === undefined) continue
        if (boardView.check({ [k]: v }).ok) candidate[k] = v
      }
      migrated.push({ index, name, shared, owner, view: candidate as BoardView })
    } catch (error) {
      failed.push({ index, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { migrated, failed }
}

const LINK_PREFIX = "obsidian://orbit?"

export function viewLink(input: { readonly of?: string | undefined; readonly start?: string | undefined; readonly view?: BoardView | undefined; readonly item?: string | undefined }): string {
  const params = new URLSearchParams()
  params.set("board", "1")
  if (input.of && input.of !== "task") params.set("of", input.of)
  if (input.start) params.set("start", input.start)
  if (input.view) {
    const clean = normalizeView(input.view)
    if (Object.keys(clean).length > 0) params.set("view", JSON.stringify(clean))
  }
  if (input.item) params.set("item", input.item)
  const link = LINK_PREFIX + params.toString()
  if (link.length > 8_000) throw new Refusal("too-long", { zh: "视图链接过长，无法复制", en: "The view link is too long to copy" })
  return link
}

export function parseViewLink(link: string): { readonly of?: string; readonly start?: string; readonly view?: BoardView; readonly item?: string } | null {
  if (!link.startsWith(LINK_PREFIX)) return null
  let params: URLSearchParams
  try { params = new URLSearchParams(link.slice(LINK_PREFIX.length)) } catch { return null }
  if (params.get("board") !== "1" && !params.has("start") && !params.has("view")) return null
  const out: Record<string, unknown> = {}
  const of = params.get("of"), start = params.get("start"), rawView = params.get("view"), item = params.get("item")
  if (of) out.of = of
  if (start) out.start = start
  if (item) out.item = item
  if (rawView !== null) {
    try { out.view = JSON.parse(rawView) } catch { return null }
  }
  const checked = openBoard.input.check(out)
  if (!checked.ok) return null
  return checked.value as { readonly of?: string; readonly start?: string; readonly view?: BoardView; readonly item?: string }
}

export function builtinViews(workspace: "solo" | "team"): readonly BuiltinView[] {
  return BUILTINS.filter(one => !(workspace === "solo" && one.for === "team"))
}

export function isMaker(row: SavedView, by: By, context: Pick<ViewContext, "workspace" | "me" | "device">): boolean {
  if (context.workspace === "solo") return by.person === context.me
  const who = identities(context.workspace, context.me, context.device)
  return row.$.made.by !== undefined && by.person === who(row.$.made.by.person, row.$.made)
}

export function canEditRecord(row: SavedView | OwnSavedView, by: By, context: Pick<ViewContext, "workspace" | "me" | "device">): boolean {
  if ("owner" in row) return row.owner === by.person
  return isMaker(row, by, context)
}

export function visibleSaved(look: Look, context: Pick<ViewContext, "workspace" | "me" | "device">, of = "task"): { readonly own: readonly (SavedView | OwnSavedView)[]; readonly shared: readonly SavedView[] } {
  const person = look.by.person
  if (context.workspace === "solo") {
    const own = [...look.all(views)].filter(row => row.of === of)
    return { own, shared: [] }
  }
  const ownDevice = [...look.all(ownViews)].filter(row => row.of === of && row.owner === person)
  const ownPrivate = [...look.all(views)].filter(row => row.of === of && row.$.private && isMaker(row, look.by, context))
  const shared = [...look.all(views)].filter(row => row.of === of && !row.$.private && row.shared)
  return { own: [...ownDevice, ...ownPrivate], shared }
}

function compareStamp(a: Stamp | null, b: Stamp | null): number {
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  if (a.n !== b.n) return a.n - b.n
  if (a.at !== b.at) return (a.at ?? "") < (b.at ?? "") ? -1 : 1
  return a.act < b.act ? -1 : a.act > b.act ? 1 : 0
}

export function teamFirstView(look: Look, context: Pick<ViewContext, "workspace" | "me" | "device">, of = "task"): SavedView | undefined {
  if (context.workspace !== "team") return undefined
  const candidates = visibleSaved(look, context, of).shared.filter(row => row.first)
  if (candidates.length <= 1) return candidates[0]
  return [...candidates].sort((a, b) => compareStamp(look.wrote(views, b.view, "first"), look.wrote(views, a.view, "first")) || (a.view < b.view ? -1 : 1))[0]
}

export function findVisibleView(look: Look, context: Pick<ViewContext, "workspace" | "me" | "device">, key: ViewKey, of?: string): { readonly kind: "own"; readonly row: OwnSavedView } | { readonly kind: "space"; readonly row: SavedView } | undefined {
  const inOwn = context.workspace === "team" ? look.get(ownViews, key) : undefined
  if (inOwn && inOwn.owner === look.by.person && (!of || inOwn.of === of)) return { kind: "own", row: inOwn }
  const inSpace = look.get(views, key)
  if (!inSpace || (of && inSpace.of !== of)) return undefined
  if (context.workspace === "solo") return { kind: "space", row: inSpace }
  if (inSpace.$.private) return isMaker(inSpace, look.by, context) ? { kind: "space", row: inSpace } : undefined
  return inSpace.shared ? { kind: "space", row: inSpace } : undefined
}

export function listAllViews(look: Look, context: ViewContext, of = "task"): readonly ListedView[] {
  if (of !== "task") return []
  const builtins: ListedView[] = builtinViews(context.workspace).map(one => ({
    start: one.start, name: context.say(one.name), of, shared: false, first: false, mine: false, view: one.view,
  }))
  const { own, shared } = visibleSaved(look, context, of)
  const firstWinner = teamFirstView(look, context, of)?.view
  const ownListed: ListedView[] = own.map(row => ({
    start: row.view, name: row.name, of: row.of, shared: false, first: false, mine: true, view: viewOfRecord(row),
  }))
  const sharedListed: ListedView[] = shared.map(row => ({
    start: row.view, name: row.name, of: row.of, shared: true, first: row.view === firstWinner, mine: isMaker(row, look.by, context), view: viewOfRecord(row),
  }))
  return [...builtins, ...ownListed, ...sharedListed]
}

export function resolveBoardView(look: Look, context: Pick<ViewContext, "workspace" | "me" | "device">, input: { readonly of?: string | undefined; readonly start?: string | undefined; readonly view?: BoardView | undefined }): { readonly of: string; readonly start: string | null; readonly view: BoardView } {
  const of = input.of ?? "task"
  if (of !== "task") throw new Refusal("no-kind", openBoard.refuses!["no-kind"]!)
  let base: BoardView = {}
  let resolvedStart: string | null = null
  if (input.start !== undefined) {
    const built = builtinViews(context.workspace).find(one => one.start === input.start)
    if (built) {
      base = built.view
      resolvedStart = built.start
    } else if (input.start.startsWith("view:")) {
      const found = findVisibleView(look, context, input.start as ViewKey, of)
      if (!found) throw new Refusal("no-view", openBoard.refuses!["no-view"]!)
      base = viewOfRecord(found.row)
      resolvedStart = found.row.view
    } else {
      throw new Refusal("no-view", openBoard.refuses!["no-view"]!)
    }
  }
  const merged = input.view ? { ...definedView(base), ...definedView(input.view) } : base
  return { of, start: resolvedStart, view: merged }
}

function checkDuplicateName(tx: Tx, context: Pick<ViewContext, "workspace" | "me" | "device">, name: string, of: string, shared: boolean, except?: ViewKey) {
  const wanted = fold(name)
  const { own, shared: sharedList } = visibleSaved(tx, context, of)
  const pool = context.workspace === "solo" ? own : shared ? sharedList : own
  for (const row of pool) {
    if (row.view === except) continue
    if (fold(row.name) === wanted) throw new Refusal("taken", createView.refuses!.taken!)
  }
}

export function createSavedView(tx: Tx, context: Pick<ViewContext, "workspace" | "me" | "device">, input: { readonly name: string; readonly of?: string | undefined; readonly view: BoardView; readonly shared?: boolean | undefined }): { readonly view: ViewKey } {
  const name = input.name.trim()
  if (!name) throw new Refusal("unnamed", createView.refuses!.unnamed!)
  const of = input.of ?? "task"
  if (of !== "task") throw new Refusal("no-kind", openBoard.refuses!["no-kind"]!)
  if (context.workspace === "solo" && input.shared === true) {
    throw new Refusal("not-allowed", { zh: "个人空间没有团队共享视图", en: "A personal workspace has no shared team views" })
  }
  const shared = context.workspace === "team" && Boolean(input.shared)
  checkDuplicateName(tx, context, name, of, shared)
  const baseFields = { name, of, ...recordValuesOf(input.view) }
  if (context.workspace === "team" && !shared) {
    const key = tx.create(ownViews, { ...baseFields, owner: tx.by.person })
    return { view: key }
  }
  const key = tx.create(views, { ...baseFields, shared, first: false })
  return { view: key }
}

function buildRecordPatch(current: SavedView | OwnSavedView, input: { readonly name?: string | undefined; readonly set?: BoardViewPatch | undefined; readonly clear?: readonly ViewField[] | undefined; readonly drop?: readonly string[] | undefined }) {
  const patch: Record<string, unknown> = {}
  const cleared = new Set<ViewField>(input.clear ?? [])
  if (input.name !== undefined) {
    const trimmed = input.name.trim()
    if (!trimmed) throw new Refusal("unnamed", updateView.refuses!.unnamed!)
    patch.name = trimmed
  }
  const set = input.set ?? {}
  const scalar = ["layout", "search", "swimlane", "order", "levels", "done", "showCanceled", "showArchived", "checkboxes", "density"] as const
  for (const field of scalar) {
    if (cleared.has(field)) patch[field] = null
    else if (Object.hasOwn(set, field) && set[field] !== undefined) {
      patch[field] = field === "search" && set[field] === "" ? null : set[field]
    }
  }
  if (cleared.has("group")) {
    patch.group = null
  } else if (Object.hasOwn(set, "group") && set.group !== undefined) {
    patch.group = set.group === null ? "" : set.group
  }
  if (cleared.has("fields") || (Object.hasOwn(set, "fields") && set.fields === null)) {
    if (current.fields.length > 0) patch.fields = { remove: [...current.fields] }
  } else if (Object.hasOwn(set, "fields") && set.fields !== undefined) {
    const wanted = [...new Set(set.fields)]
    const wantedSet = new Set(wanted)
    const remove = current.fields.filter(f => !wantedSet.has(f))
    patch.fields = { add: wanted, ...(remove.length > 0 && { remove }), order: wanted }
  }
  const filterEdits: Record<string, Filter | null> = {}
  const setFilters = set.filters
  if (cleared.has("filters") || setFilters === null) {
    for (const k of Object.keys(current.filters)) filterEdits[k] = null
  } else if (setFilters !== undefined) {
    for (const [k, v] of Object.entries(setFilters)) {
      if (v !== undefined) filterEdits[k] = v
    }
  }
  for (const k of input.drop ?? []) filterEdits[k] = null
  if (Object.keys(filterEdits).length > 0) patch.filters = filterEdits
  return patch
}

export function updateSavedView(tx: Tx, context: Pick<ViewContext, "workspace" | "me" | "device">, input: {
  readonly view: ViewKey
  readonly name?: string | undefined
  readonly set?: BoardViewPatch | undefined
  readonly clear?: readonly ViewField[] | undefined
  readonly drop?: readonly string[] | undefined
  readonly shared?: boolean | undefined
  readonly first?: boolean | undefined
}): { readonly view: ViewKey } {
  const found = findVisibleView(tx, context, input.view)
  if (!found) throw new Refusal("missing", openBoard.refuses!["no-view"]!)
  if (!canEditRecord(found.row, tx.by, context)) {
    throw new Refusal("not-allowed", { zh: "不能修改这个视图，请另存为自己的副本", en: "You cannot change this view; save a copy of your own instead" })
  }
  const currentlyShared = found.kind === "space" && found.row.shared
  if (input.shared !== undefined && input.shared !== currentlyShared) {
    if (context.workspace === "solo") throw new Refusal("not-allowed", { zh: "个人空间没有团队共享视图", en: "A personal workspace has no shared team views" })
    throw new Refusal("scope-fixed", updateView.refuses!["scope-fixed"]!)
  }
  if (input.first === true && (context.workspace === "solo" || !currentlyShared)) {
    throw new Refusal("not-shared", updateView.refuses!["not-shared"]!)
  }
  const patch = buildRecordPatch(found.row, input)
  if (typeof patch.name === "string" && fold(patch.name) !== fold(found.row.name)) {
    checkDuplicateName(tx, context, patch.name, found.row.of, currentlyShared, input.view)
  }
  if (found.kind === "own") {
    if (Object.keys(patch).length > 0) tx.change(ownViews, input.view, patch)
    return { view: input.view }
  }
  if (input.first !== undefined) {
    if (input.first) {
      for (const other of tx.all(views)) {
        if (other.view !== input.view && other.of === found.row.of && other.shared && other.first) {
          tx.change(views, other.view, { first: false })
        }
      }
    }
    patch.first = input.first
  }
  if (Object.keys(patch).length > 0) tx.change(views, input.view, patch)
  return { view: input.view }
}

export function deleteSavedView(tx: Tx, context: Pick<ViewContext, "workspace" | "me" | "device">, input: { readonly view: ViewKey }): { readonly view: ViewKey } {
  const found = findVisibleView(tx, context, input.view)
  if (!found) throw new Refusal("missing", openBoard.refuses!["no-view"]!)
  if (!canEditRecord(found.row, tx.by, context)) {
    throw new Refusal("not-allowed", { zh: "不能删除这个视图", en: "You cannot delete this view" })
  }
  return tx.do(found.kind === "own" ? deleteOwnView : deleteSpaceView, input)
}

export function deleteOwnSavedView(tx: Tx, context: Pick<ViewContext, "workspace" | "me" | "device">, input: { readonly view: ViewKey }): { readonly view: ViewKey } {
  const row = context.workspace === "team" ? tx.get(ownViews, input.view) : undefined
  if (!row || row.owner !== tx.by.person) throw new Refusal("missing", openBoard.refuses!["no-view"]!)
  tx.delete(ownViews, input.view)
  return { view: input.view }
}

export function deleteSpaceSavedView(tx: Tx, context: Pick<ViewContext, "workspace" | "me" | "device">, input: { readonly view: ViewKey }): { readonly view: ViewKey } {
  const row = tx.get(views, input.view)
  if (!row) throw new Refusal("missing", openBoard.refuses!["no-view"]!)
  if (!canEditRecord(row, tx.by, context)) throw new Refusal("not-allowed", { zh: "不能删除这个视图", en: "You cannot delete this view" })
  tx.delete(views, input.view)
  return { view: input.view }
}
