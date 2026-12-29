import type { OldKind, OldSource } from "../../contracts/old-records.ts"
import { histories, oldAuthor, oldVersions } from "../../shared/old-journal.ts"
import { recordOf } from "./views.ts"
import { boardView, oldViewWriter, viewFields, type BoardView, type views } from "../../contracts/board.ts"
import { migrateView } from "./rows/view.ts"

export interface OldView { readonly index: number; readonly name: string; readonly shared: boolean; readonly owner: string | null; readonly view: BoardView }
export interface UnreadView { readonly index: number; readonly error: string }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** Views as dev.23 kept them, one at a time, so that one that can't be read takes no other with it. */
export function importDev23Views(records: readonly unknown[], { team, device }: { readonly team?: unknown; readonly device?: unknown } = {}): { readonly migrated: readonly OldView[]; readonly failed: readonly UnreadView[] } {
  const migrated: OldView[] = [], failed: UnreadView[] = []
  for (const [index, raw] of records.entries()) {
    try {
      if (!isRecord(raw)) throw new TypeError("Invalid saved board view")
      const old = migrateView({ team, device, saved: raw }, "tasks") as Record<string, unknown>, inner = isRecord(raw.values) ? raw.values : raw, first = <T>(is: (value: unknown) => value is T, ...all: unknown[]) => all.find(is)
      const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "", flag = (value: unknown): value is boolean => typeof value === "boolean"
      const view = Object.fromEntries(viewFields.map(field => [field, field === "layout" && old.layout === "board" ? "columns" : old[field]]).filter(([field, value]) => value !== undefined && boardView.check({ [field as string]: value }).ok))
      migrated.push({ index, name: first(text, inner.name, raw.name)?.trim() ?? `View ${index + 1}`, shared: first(flag, raw.shared, inner.shared) ?? true, owner: first(text, inner.owner, raw.owner) ?? null, view: view as BoardView })
    } catch (error) { failed.push({ index, error: error instanceof Error ? error.message : String(error) }) }
  }
  return { migrated, failed }
}

const unread = { zh: "视图的设置不完整或互相冲突，原始内容已保留。", en: "The view is incomplete or has conflicting settings. Its original data is kept." }

function mapped(view: BoardView, source: OldSource): BoardView {
  const filters = Object.entries(view.filters ?? {}).map(([name, field]) => {
    const member = name === "assignees" || name === "concerns" || name === "member"
    if (!member || !Array.isArray(field)) return [name, field]
    return [name, field.map(value => {
      if (typeof value !== "string") return value
      const [login, agent] = value.split("/")
      const person = source.person(login!)
      return person ? person + (agent ? "/" + agent : "") : value
    })]
  })
  return { ...view, filters: Object.fromEntries(filters) }
}

export const oldViews: OldKind<typeof views> = {
  feature: oldViewWriter.team.feature,
  writer: oldViewWriter,
  accepts: (_, event) => event === "view",
  async *read(source) {
    for (const [id, events] of await histories(source, "view")) {
      const state = oldVersions(events), first = state?.roots[0], last = state?.heads[0]
      const [one] = state ? importDev23Views([state.values]).migrated : []
      if (!first || !last || !state || state.conflicts.size || !one || !one.shared || !id || id.length > 170) {
        yield { remark: { is: "view", path: events[0]!.path, says: unread, id, words: events.map(event => event.text).join("\n") }, unread: true }
        continue
      }
      if (state.values.deleted === true) continue
      yield { key: `view:${id}`, record: {
        from: "team:view", place: first.path, rev: events.length, ...oldAuthor(source, last), made: oldAuthor(source, first),
        values: { ...recordOf(mapped(one.view, source)), name: one.name, of: "task", shared: true },
      } }
    }
  },
}
