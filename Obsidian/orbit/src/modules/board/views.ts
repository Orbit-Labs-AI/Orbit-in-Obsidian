import {
  createView, deleteView, layouts, openBoard, ownViews, updateView, viewFields, views,
  type BoardView, type Filter, type Name, type OwnSavedView, type SavedView, type ViewField, type ViewKey,
} from "../../contracts/board.ts"
import { recordAccess, type MayChange } from "../../contracts/access.ts"
import { projects, type ProjectKey } from "../../contracts/project.ts"
import { tasks, type TaskKey } from "../../contracts/task.ts"
import { Refusal, type By, type Look, type Tx } from "../../kernel/index.ts"
import { privateWords } from "../../shared/private.ts"
import { identities } from "../../shared/held.ts"
import { isMakerStamp, type ProofReads } from "./proof.ts"
import { forWorkspace, stripSearch } from "./looks.ts"
import type { NoteFiles } from "./notes.ts"

export interface ViewContext { readonly workspace: "solo" | "team"; readonly me: string; readonly device: string; readonly identity?: ProofReads | null | undefined }
export type Saved = SavedView | OwnSavedView

const LIST = { layout: "list" }
const BUILTINS = {
  today: { name: { zh: "今天", en: "Today" }, icon: "sun", view: { layout: "today" } },
  all: { name: { zh: "全部任务", en: "All tasks" }, icon: "layers", view: LIST },
  mine: { name: { zh: "我的任务", en: "My tasks" }, icon: "user", view: { ...LIST, filters: { concerns: [{ ref: "me" }] } }, for: "team" },
  agents: { name: { zh: "交给了我的 Agent", en: "With my agents" }, icon: "orbit-agent", view: { ...LIST, filters: { assignees: [{ ref: "my-agents" }] } } },
} as const satisfies Readonly<Record<string, { readonly name: Name; readonly icon: string; readonly view: BoardView; readonly for?: "team" }>>
export const builtins = (workspace: "solo" | "team") => Object.entries(BUILTINS).filter(([, one]) => workspace === "team" || !("for" in one)).map(([start, { name, icon, view }]) => ({ start, name, icon, view: view as BoardView }))

/** The record says "" where a view has no groups, since null there means that nobody has chosen. */
export const recordOf = (view: BoardView) => ({ ...Object.fromEntries(viewFields.map(field => [field, view[field] ?? null])), group: view.group === null ? "" : view.group ?? null, filters: view.filters ?? {} })
export const viewOf = (row: Saved): BoardView => ({
  ...LIST,
  ...Object.fromEntries(viewFields.flatMap(field => { const value = row[field]; return value === null || field === "layout" && value === "today" || field === "filters" && !Object.keys(row.filters).length ? [] : [[field, field === "group" && value === "" ? null : value]] })),
})

/** Every choice of a view by itself, a filter as `filters/<field>`, so that two people who change different ones don't meet. */
type Choices = ReadonlyMap<string, unknown>
const FILTER = "filters/"
const choicesOf = ({ filters, ...view }: BoardView): Choices => new Map<string, unknown>([
  ...Object.entries(view).filter(([field, value]) => value !== undefined && value !== "" && !(field === "swimlane" && value === null)),
  ...Object.entries(filters ?? {}).map(([field, filter]) => [FILTER + field, Array.isArray(filter) ? [...filter].sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1) : filter] as const),
])
const withChoices = (view: BoardView, paths: Iterable<string>, from: BoardView): BoardView => {
  const { filters: ours = {}, ...rest } = view, { filters: theirs = {}, ...others } = from, out: Record<string, unknown> = { ...rest }, filters: Record<string, Filter> = { ...ours }
  for (const path of paths) {
    const [into, source, name] = path.startsWith(FILTER) ? [filters, theirs, path.slice(FILTER.length)] : [out, others as Record<string, unknown>, path]
    if (source[name] === undefined) delete into[name]; else (into as Record<string, unknown>)[name] = source[name]
  }
  return { ...out, ...Object.keys(filters).length && { filters } }
}
const text = (value: unknown): string => JSON.stringify(value, (_, one: unknown) => typeof one === "object" && one !== null && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => a < b ? -1 : 1)) : one) ?? ""
export function changedBetween(a: BoardView, b: BoardView): ReadonlySet<string> {
  const one = choicesOf(a), other = choicesOf(b)
  return new Set([...one.keys(), ...other.keys()].filter(path => text(one.get(path)) !== text(other.get(path))))
}
/** My changes since `base`, laid over what the view has become; `clash` is what both of us have changed, each differently. */
export function rebase(base: BoardView, mine: BoardView, now: BoardView): { readonly view: BoardView; readonly clash: ReadonlySet<string> } {
  const own = changedBetween(base, mine), theirs = changedBetween(base, now), apart = changedBetween(mine, now)
  return { view: withChoices(now, own, mine), clash: new Set([...own].filter(path => theirs.has(path) && apart.has(path))) }
}
export const taking = withChoices
export function patchBetween(from: BoardView, to: BoardView): { readonly set?: BoardView; readonly clear?: readonly ViewField[]; readonly drop?: readonly string[] } {
  const paths = [...changedBetween(from, to)], next = choicesOf(to), gone = paths.filter(path => !next.has(path)), set = withChoices({}, paths.filter(path => next.has(path)), to)
  const drop = gone.filter(path => path.startsWith(FILTER)).map(path => path.slice(FILTER.length)), clear = gone.filter(path => !path.startsWith(FILTER)) as ViewField[]
  return { ...Object.keys(set).length && { set }, ...clear.length && { clear }, ...drop.length && { drop } }
}

const MISSING: Readonly<Record<string, Name>> = { canvas: { zh: "白板布局", en: "canvas layout" }, graph: { zh: "依赖图布局", en: "dependency graph layout" }, swimlane: { zh: "泳道", en: "swimlanes" } }
export const unsupportedIn = ({ layout, swimlane }: BoardView, guests: readonly { readonly layout: string }[] = []): readonly Name[] => [
  ...layout && !(layout in layouts) && !guests.some(one => one.layout === layout) ? [MISSING[layout] ?? { zh: `布局“${layout}”`, en: `“${layout}” layout` }] : [],
  ...swimlane && layout !== "columns" ? [MISSING["swimlane"]!] : [],
]

const madeBy = (row: SavedView, by: By, workspace: "solo" | "team", me: string, device: string): boolean =>
  workspace === "solo" ? by.person === me : !!row.$.made.by && by.person === identities(workspace, me, device, { old: true })(row.$.made.by.person, row.$.made)
const isMaker = (row: SavedView, by: By, { workspace, me, device, identity }: ViewContext) =>
  madeBy(row, by, workspace, me, device) && (workspace === "solo" || isMakerStamp(row.$.made, workspace, identity, Boolean(row.$.private)))
const isShared = (row: Saved) => "shared" in row && row.shared
export const mayChange = (row: Saved, by: By, context: ViewContext) => "owner" in row ? row.owner === by.person : isMaker(row, by, context)
export const mayChangeView: MayChange<typeof views> = (change, by) => recordAccess(
  change.is === "create" || madeBy(change.before, by, by.solo ? "solo" : "team", by.person, by.device)
)
export function savedViews(look: Look, context: ViewContext, of = "task", includeOwn = true): { readonly own: readonly Saved[]; readonly shared: readonly SavedView[] } {
  const all = [...look.all(views, includeOwn ? undefined : "shared")].filter(row => row.of === of)
  if (context.workspace === "solo") return { own: all, shared: [] }
  const own = includeOwn
    ? [...[...look.all(ownViews)].filter(row => row.of === of && row.owner === look.by.person), ...all.filter(row => row.$.private && isMaker(row, look.by, context))]
    : []
  return { own, shared: all.filter(row => !row.$.private && row.shared) }
}
export const savedView = (look: Look, context: ViewContext, key: string, of = "task", includeOwn = true): Saved | undefined => {
  const { own, shared } = savedViews(look, context, of, includeOwn)
  return [...own, ...shared].find(row => row.view === key)
}

export function startOf(look: Look, context: ViewContext, { start, view, person }: { readonly start?: string | undefined; readonly view?: BoardView | undefined; readonly person?: string | undefined }, of = "task", kindData?: { readonly name: Name; readonly views: Readonly<Record<string, BoardView>> }): { readonly start: string; readonly view: BoardView; readonly saved?: Saved } | null {
  if (of !== "task") {
    const defStart = of + ":all"
    const id = start ?? defStart
    const saved = id === defStart ? undefined : savedView(look, context, id, of)
    if (id !== defStart && !saved) return null
    const extra = view ? Object.fromEntries(Object.entries(view).filter(([, value]) => value !== undefined)) as BoardView : {}
    void kindData
    return { start: id, view: saved ? { ...viewOf(saved), ...extra } : extra, ...saved && { saved } }
  }
  const member = context.workspace === "team" ? person : undefined
  const raw = start ?? (member ? "all" : view?.layout === "today" ? "today" : "all")
  const id = member && raw === "today" ? "all" : raw
  const built = builtins(context.workspace).find(one => one.start === id), saved = built ? undefined : savedView(look, context, id)
  if (!built && !saved) return null
  const base = { ...built?.view ?? viewOf(saved!), ...view }
  if (!member) return { start: id, view: base, ...saved && { saved } }
  const { assignees: _dropAssignees, ...otherFilters } = base.filters ?? {}
  return {
    start: id,
    view: { ...base, ...base.layout === "today" && { layout: "list" }, filters: { ...otherFilters, concerns: [member] } },
    ...saved && { saved },
  }
}
export function ofTasks(of = "task", known?: ReadonlySet<string>) { if (of !== "task" && !known?.has(of)) throw new Refusal("no-kind", openBoard.refuses!["no-kind"]!) }

function shareableView(look: Look, notes: NoteFiles, view: BoardView | null, omitted: () => void): BoardView | null {
  if (!view?.filters) return view
  const filters: Record<string, Filter> = {}
  for (const [field, entry] of Object.entries(view.filters)) {
    const shared = (value: unknown) => {
      if (typeof value !== "string") return true
      if (field === "files" || field === "folder" || value.startsWith("file:") || /[\\/]|\.md$/i.test(value)) return notes.isShared(value)
      if (value.startsWith("task:")) return look.get(tasks, value as TaskKey)?.$.private === false
      if (value.startsWith("project:")) return look.get(projects, value as ProjectKey)?.$.private === false
      return true
    }
    const choices = Array.isArray(entry) ? entry : "not" in entry ? entry.not : null
    if (choices) {
      const kept = choices.filter(shared)
      if (kept.length !== choices.length) omitted()
      if (kept.length) filters[field] = "not" in entry ? { not: kept } : kept
    } else if (Object.values(entry).every(shared)) filters[field] = entry
    else omitted()
  }
  const { filters: _, ...rest } = view
  return Object.keys(filters).length ? { ...rest, filters } : rest
}

export function viewLinkInput(
  look: Look,
  context: ViewContext & { readonly notes: NoteFiles; readonly omitted: () => void },
  input: { readonly of?: string | undefined; readonly start?: string | undefined; readonly view?: BoardView | undefined },
  known?: ReadonlySet<string>,
): { readonly of?: string; readonly start?: string; readonly view?: BoardView } {
  ofTasks(input.of, known)
  const kind = input.of ?? "task"
  const of = input.of !== undefined ? { of: input.of } : {}
  if (input.start !== undefined) {
    const chosen = savedView(look, context, input.start, kind)
    if (chosen && (chosen.$.private || context.workspace === "team" && !isShared(chosen))) throw new Refusal("private", privateWords.noLink)
  }
  const clean = shareableView(look, context.notes, stripSearch(kind === "task" && input.view ? forWorkspace(input.view, context.workspace) : input.view), context.omitted)
  if (kind === "task" && clean?.layout === "today") return { ...of, start: "today" }
  if (input.start !== undefined) {
    if (!clean) return { ...of, start: input.start }
    const saved = savedView(look, context, input.start, kind)
    if (saved) {
      const savedClean = shareableView(look, context.notes, stripSearch(viewOf(saved)), context.omitted) ?? LIST
      if (changedBetween(savedClean, clean).size === 0) return { ...of, start: input.start }
      const merged = { ...savedClean, ...clean }
      return { ...of, view: kind === "task" ? forWorkspace(merged, context.workspace) : merged }
    }
    const built = kind === "task" ? builtins(context.workspace).find(one => one.start === input.start) : undefined
    if (built) {
      if (changedBetween(built.view, clean).size === 0) return { ...of, start: input.start }
      return { ...of, view: stripSearch(forWorkspace({ ...built.view, ...clean }, context.workspace)) ?? clean }
    }
    return { ...of, start: input.start, view: clean }
  }
  return clean ? { ...of, view: clean } : { ...of, start: kind === "task" ? "all" : kind + ":all" }
}

export function listViewsOf(look: Look, context: ViewContext, say: (name: Name) => string, of = "task", kindData?: { readonly name: Name; readonly views: Readonly<Record<string, BoardView>> }) {
  const { own, shared } = savedViews(look, context, of, look.readPrivate())
  const ownBuiltins = of === "task"
    ? builtins(context.workspace).map(({ start, name, view }) => ({ start, name: say(name), of, shared: false, mine: false, view }))
    : [{ start: of + ":all", name: say(kindData?.name ?? { zh: of, en: of }), of, shared: false, mine: false, view: kindData?.views.list ?? LIST }]
  return [
    ...ownBuiltins,
    ...[...own, ...shared].map(row => ({ start: row.view, name: row.name, of, shared: isShared(row), mine: mayChange(row, look.by, context), view: viewOf(row) })),
  ]
}

const fold = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase()
function named(tx: Tx, context: ViewContext, name: string, shared: boolean, except?: ViewKey, of = "task"): string {
  const trimmed = name.trim(), wanted = fold(trimmed), found = savedViews(tx, context, of)
  if (!trimmed) throw new Refusal("unnamed", createView.refuses!.unnamed!)
  if ((shared ? found.shared : found.own).some(row => row.view !== except && fold(row.name) === wanted) || (of === "task" && Object.values(BUILTINS).some(({ name }) => [name.zh, name.en].some(one => fold(one) === wanted)))) throw new Refusal("taken", createView.refuses!.taken!)
  return trimmed
}

function noPrivate(look: Look, notes: NoteFiles, view: BoardView) {
  shareableView(look, notes, view, () => { throw new Refusal("private", createView.refuses!.private!) })
}

/** Today is a page of its own that is always there; a view saved with it by an older build opens as a list. */
function noToday({ layout }: BoardView) { if (layout === "today") throw new Refusal("today", createView.refuses!.today!) }

export function createSavedView(tx: Tx, context: ViewContext & { readonly notes: NoteFiles }, { name, of, view, shared = false }: { readonly name: string; readonly of?: string | undefined; readonly view: BoardView; readonly shared?: boolean | undefined }, known?: ReadonlySet<string>): { readonly view: ViewKey } {
  ofTasks(of, known)
  noToday(view)
  if (context.workspace === "solo" && shared) throw new Refusal("not-shared", createView.refuses!["not-shared"]!)
  if (shared) noPrivate(tx, context.notes, view)
  const kind = of ?? "task"
  const fields = { ...recordOf(view), name: named(tx, context, name, shared, undefined, kind), of: kind }
  return { view: context.workspace === "team" && !shared ? tx.create(ownViews, { ...fields, owner: tx.by.person }) : tx.create(views, { ...fields, shared }) }
}

function savedViewByKey(look: Look, context: ViewContext, key: ViewKey): Saved | undefined {
  const shared = look.get(views, key)
  if (shared) {
    if (context.workspace === "solo") return shared
    if (shared.$.private) return isMaker(shared, look.by, context) ? shared : undefined
    if (shared.shared) return shared
  }
  if (context.workspace === "team") {
    const own = look.get(ownViews, key)
    if (own && own.owner === look.by.person) return own
  }
  return undefined
}

function changeable(tx: Tx, context: ViewContext, key: ViewKey, operation: typeof updateView | typeof deleteView): Saved {
  const row = savedViewByKey(tx, context, key)
  if (!row) throw new Refusal("missing", operation.refuses!["missing"]!)
  if (!mayChange(row, tx.by, context)) throw new Refusal("not-yours", operation.refuses!["not-yours"]!)
  return row
}
export function updateSavedView(tx: Tx, context: ViewContext & { readonly notes: NoteFiles }, { view: key, name, set = {}, clear = [], drop = [], first }: {
  readonly view: ViewKey; readonly name?: string | undefined; readonly set?: BoardView | undefined; readonly clear?: readonly ViewField[] | undefined; readonly drop?: readonly string[] | undefined; readonly first?: boolean | undefined
}): { readonly view: ViewKey } {
  if (first !== undefined) throw new Refusal("maintainers-only", updateView.refuses!["maintainers-only"]!)
  noToday(set)
  const row = changeable(tx, context, key, updateView), all = recordOf(set) as Record<string, unknown>, gone = clear.includes("filters") ? Object.keys(row.filters) : drop
  if (isShared(row)) noPrivate(tx, context.notes, set)
  const patch = {
    ...Object.fromEntries(viewFields.flatMap(field => field === "filters" ? [] : clear.includes(field) ? [[field, null]] : set[field] !== undefined ? [[field, all[field]]] : [])),
    ...(gone.length || set.filters) && { filters: { ...Object.fromEntries(gone.map(field => [field, null])), ...set.filters } },
    ...name !== undefined && { name: named(tx, context, name, isShared(row), key, row.of) },
  }
  if (Object.keys(patch).length) tx.change("owner" in row ? ownViews : views, key, patch)
  return { view: key }
}
export function deleteSavedView(tx: Tx, context: ViewContext, { view }: { readonly view: ViewKey }, of: typeof views | typeof ownViews): { readonly view: ViewKey } {
  const own = "owner" in changeable(tx, context, view, deleteView)
  if (own !== (of === ownViews)) throw new Refusal("missing", deleteView.refuses!["missing"]!)
  tx.delete(of, view)
  return { view }
}
