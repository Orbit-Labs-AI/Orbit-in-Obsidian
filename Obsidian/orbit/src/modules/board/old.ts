import { boardView, viewFields, type BoardView } from "../../contracts/board.ts"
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
