import type { BoardView, Filter, Filters } from "../../contracts/board.ts"
import type { ProjectKey } from "../../contracts/project.ts"
import type { Item } from "./tasks.ts"

export interface Load { readonly all: number; readonly done: number; readonly overdue: number }

/** How much there is to do in each project, or about each note. What was canceled or put into the archive doesn't count. */
export function loadsOf<K>(items: Iterable<Item>, keysOf: (item: Item) => Iterable<K>): ReadonlyMap<K, Load> {
  const found = new Map<K, { all: number; done: number; overdue: number }>()
  for (const item of items) {
    if (item.status === "archived" || item.status === "canceled") continue
    for (const key of keysOf(item)) {
      let load = found.get(key)
      if (!load) found.set(key, load = { all: 0, done: 0, overdue: 0 })
      load.all += 1
      if (item.status === "done") load.done += 1
      if (item.overdue) load.overdue += 1
    }
  }
  return found
}

/** One project, one note or one folder to which the board is narrowed; null is what belongs to no project. */
export interface Place { readonly project?: ProjectKey | null; readonly note?: string; readonly folder?: string }
const FIELDS = { project: "project", note: "files", folder: "folder" } as const satisfies Record<keyof Place, string>
const one = (filter: Filter | undefined) => {
  if (!Array.isArray(filter) || filter.length !== 1) return undefined
  const [value] = filter as readonly unknown[]
  return value === null || typeof value === "string" ? value : undefined
}

/** Where the board stands. Several projects at once are a filter like any other, and so is "no note". */
export function placeOf({ filters = {} }: BoardView): Place {
  const project = one(filters[FIELDS.project]), note = one(filters[FIELDS.note]), folder = one(filters[FIELDS.folder])
  return { ...project !== undefined && { project: project as ProjectKey | null }, ...note && { note }, ...folder && { folder } }
}

/** Where the board stands beyond what its view says by itself. */
export function placeBeyond(view: BoardView, kept: BoardView = {}): Place {
  const now = placeOf(view), own = placeOf(kept)
  return now.project === own.project && now.note === own.note && now.folder === own.folder ? {} : now
}
/** One whole project: the title says its name, so nothing below has to. */
export const isProject = ({ project, note, folder }: Place) => project !== undefined && note === undefined && folder === undefined
/** The filters that say this place. */
export const fieldsOfPlace = (place: Place): readonly string[] => Object.keys(place).map(name => FIELDS[name as keyof Place])

/** The view narrowed to this place and to no other; what else it filters stays. */
export function placed({ filters = {}, ...view }: BoardView, { project, note, folder }: Place): BoardView {
  const others = Object.entries(filters).filter(([field]) => !Object.values<string>(FIELDS).includes(field))
  const next: Filters = {
    ...Object.fromEntries(others),
    ...project !== undefined && { [FIELDS.project]: [project] }, ...note !== undefined && { [FIELDS.note]: [note] }, ...folder !== undefined && { [FIELDS.folder]: [folder] },
  }
  return Object.keys(next).length ? { ...view, filters: next } : view
}

/** A press on a project or a note in the list: it is chosen, or, where it was chosen already, the board goes one step back up. A note is chosen within its project. */
export function pressed(now: Place, on: { readonly project: ProjectKey | null } | { readonly note: string }): Place {
  if ("note" in on) return { ...now.project !== undefined && { project: now.project }, ...now.note !== on.note && { note: on.note } }
  return now.project === on.project && now.note === undefined && now.folder === undefined ? {} : on
}

/** All folders in which a note stands, from the one at the top down to its own. */
export function foldersOf(path: string): readonly string[] {
  const steps = path.split("/").slice(0, -1)
  return steps.map((_, at) => steps.slice(0, at + 1).join("/"))
}
