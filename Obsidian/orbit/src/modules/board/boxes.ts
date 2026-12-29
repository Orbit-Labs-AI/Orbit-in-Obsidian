import type { BoardView } from "../../contracts/board.ts"
import type { Project } from "../../contracts/project.ts"
import type { listCheckboxes } from "../../contracts/task-notes.ts"
import type { Of } from "../../kernel/index.ts"
import { Homes } from "../../shared/home.ts"
import type { Place } from "./belongs.ts"
import type { NoteFiles } from "./notes.ts"
import { fold, holdsAll } from "./tasks.ts"

/** A plain checkbox in a note, which is no task. */
export type Box = Of<typeof listCheckboxes.output>["rows"][number]
export interface BoxRow { readonly id: string; readonly box: Box }

/** In a team those that somebody meant to be done are worth a look; alone nobody asked for any. */
export const boxesOf = ({ checkboxes }: BoardView, workspace: "solo" | "team") => checkboxes ?? (workspace === "solo" ? "none" : "marked")

/** Every line under an ID of its own, also where two of a note read the same. */
export function rowsOf(boxes: readonly Box[]): readonly BoxRow[] {
  const seen = new Map<string, number>()
  return boxes.map(box => {
    const id = `${box.file}/${box.at}`, n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    return { id: n ? `${id}/${n}` : id, box }
  })
}

/** The boxes of one note as they are now, in the place where that note stands. */
export function withNote(boxes: readonly Box[], file: string, now: readonly Box[]): readonly Box[] {
  const before = boxes.filter(box => box.file < file), after = boxes.filter(box => box.file > file)
  return [...before, ...now, ...after]
}

/** Whether a note belongs where the board stands: it lies in the folder; or it is of the project, by its folder, by name or because a task of the project is about it. */
export function notesAt({ project, note, folder }: Place, { notes, projects, about }: { readonly notes: NoteFiles; readonly projects: readonly Project[]; readonly about: (file: string) => ReadonlySet<string | null> | undefined }): (file: string) => boolean {
  if (note !== undefined) return file => notes.keyOf(file) === notes.keyOf(note)
  if (folder !== undefined) return file => notes.pathOf(file)?.startsWith(`${folder}/`) ?? false
  if (project === undefined) return () => true
  const homes = new Homes(projects)
  return file => {
    const path = notes.pathOf(file), home = path === null ? null : homes.of(path, [file as Box["file"]]).home, own = about(file)
    return project === null ? home === null && ![...own ?? []].some(one => one !== null) : home === project || own?.has(project) === true
  }
}

/** What is shown: what is open, and what was ticked while one looked; with a search, only what holds the words. */
export function shownOf(rows: readonly BoxRow[], ticked: ReadonlySet<string>, isAt: (file: string) => boolean, search = ""): readonly BoxRow[] {
  const here = new Map<string, boolean>()
  return rows.filter(({ box }) => {
    if (box.ticked && !ticked.has(tickOf(box))) return false
    let at = here.get(box.file)
    if (at === undefined) here.set(box.file, at = isAt(box.file))
    return at && (!search.trim() || holdsAll(fold(box.title), search))
  })
}
/** A line gets another fingerprint with its tick, so it is known by its words. */
export const tickOf = ({ file, position, at }: Pick<Box, "file" | "position" | "at">) => `${file}\n${position}\n${at}`
export const countOf = (rows: readonly BoxRow[]) => { const open = rows.filter(({ box }) => !box.ticked); return { boxes: open.length, notes: new Set(open.map(({ box }) => box.file)).size } }
