import { taskKind } from "../../../contracts/board.ts"
import { openItem } from "../../../contracts/detail.ts"
import type { ProjectKey } from "../../../contracts/project.ts"
import { asWritten, fill, menu, type Line, type Words } from "../../../ui/index.ts"
import { loadsOf, placeOf, pressed, type Load, type Place } from "../belongs.ts"
import type { Item } from "../tasks.ts"
import { pair, type Board } from "./board.ts"

const words = {
  about: ["关于 {note}", "About {note}"], gone: ["关于 {note}（已删除）", "About {note} (deleted)"], within: ["{folder} 中的笔记", "Notes in {folder}"], both: ["{view} · {place}", "{view} · {place}"],
  open: ["{n} 项未完成", "{n} open"], late: ["{n} 项未完成，{late} 项逾期", "{n} open, {late} overdue"], deleted: ["已删除", "deleted"],
  openNote: ["打开这篇笔记", "Open the note"], openProject: ["打开项目", "Open project"], archived: ["已归档的项目", "Archived projects"], said: ["{one} · {other}", "{one} · {other}"],
} as const satisfies Record<string, Words>

const last = (path: string) => path.slice(path.lastIndexOf("/") + 1)

function nameOf(board: Board, { project, note, folder }: Place): Words | null {
  if (note !== undefined) return fill(board.notes.value.is(note) === "deleted" ? words.gone : words.about, { note: board.fileName(note) })
  if (folder !== undefined) return fill(words.within, { folder: last(folder) })
  return project === undefined ? null : project === null ? pair(taskKind.fields.project.none) : board.projectName(project)
}

/** What stands at the title: the view, and the project or note to which it is narrowed now. All tasks give way to it. */
export function titled(board: Board, view: Words, all: boolean): Words {
  const name = nameOf(board, board.at.value)
  return !name ? view : all ? name : fill(words.both, { view, place: name })
}

/** What is to be done there; where there is nothing, nothing is said. */
const loadWords = (load: Load | undefined): readonly Words[] => {
  const n = (load?.all ?? 0) - (load?.done ?? 0), late = load?.overdue ?? 0
  return !n ? [] : [late ? fill(words.late, { n, late }) : fill(words.open, { n })]
}
const inOne = (facts: readonly Words[]) => facts.length ? { note: facts.reduce((one, other) => fill(words.said, { one, other })) } : {}

/** The way from the board to the project or the note of which it speaks. */
export function placeLines(board: Board): Line[] {
  const { project, note } = board.opened.today.value ? {} : placeOf(board.view.value), path = note === undefined ? null : board.notes.value.pathOf(note)
  return [
    ...path !== null && board.notes.value.is(note!) !== "deleted" ? [{ id: "board.open-note", label: words.openNote, icon: "file-text", section: "open", onPress: () => board.showNote(path) } as const] : [],
    ...project ? [{ id: "board.open-project", label: words.openProject, icon: "external-link", section: "open", onPress: () => board.stay.call(openItem, { item: project }) } as const] : [],
  ]
}

/** The projects of the board, each with what is to be done, and below the chosen one its notes. */
export function belongsLines(board: Board): Line[] {
  const { value: tasks } = board.tasks
  if (!tasks) return []
  const place = board.opened.today.value ? {} : placeOf(board.view.value), language = board.surface.ground.host.language.value, notesOf = (item: Item) => board.source.value.fields["files"]!.read(item) as readonly string[]
  const loads = loadsOf(tasks.items, item => [item.project]), lines: Line[] = []
  const add = (id: string, label: Words, more: Omit<Line, "id" | "label" | "section" | "order">) => { lines.push({ id: `board.at.${id}`, label, section: "belongs", order: lines.length, ...more }) }

  const noteLines = (items: readonly Item[], level?: 1) => {
    const about = loadsOf(items, notesOf), chosen = place.note === undefined ? undefined : board.notes.value.keyOf(place.note)
    const shown = [...new Set([...chosen === undefined ? [] : [chosen], ...level ? [...about].filter(([, { all, done }]) => all > done).map(([note]) => note) : []])].map(note => ({ note, name: board.fileName(note), path: board.notes.value.pathOf(note) }))
    const names = new Map<string, number>()
    for (const { name } of shown) names.set(name, (names.get(name) ?? 0) + 1)
    for (const { note, name, path } of shown.sort((a, b) => a.name.localeCompare(b.name, language) || (a.path ?? "").localeCompare(b.path ?? "", language))) {
      const facts = [...board.notes.value.is(note) === "deleted" ? [words.deleted] : names.get(name)! > 1 && path?.includes("/") ? [asWritten(path.slice(0, path.lastIndexOf("/")))] : [], ...loadWords(about.get(note))]
      add(`note.${note}`, asWritten(name), { icon: note === chosen ? "check" : "file-text", current: note === chosen, ...level && { level }, ...inOne(facts), onPress: () => board.narrow(pressed(place, { note })) })
    }
  }
  const projectLine = (project: ProjectKey | null): Omit<Line, "id" | "label"> => {
    const chosen = place.project === project
    return { icon: chosen ? "check" : project === null ? "circle-dashed" : "folder", current: chosen, ...inOne(loadWords(loads.get(project))), onPress: () => board.narrow(pressed(place, { project })) }
  }
  const project = (key: ProjectKey | null, name: Words) => {
    add(`project.${key ?? ""}`, name, projectLine(key))
    if (place.project === key) noteLines(tasks.items.filter(item => item.project === key), 1)
  }

  if (place.folder !== undefined) add("folder", nameOf(board, { folder: place.folder })!, { icon: "check", current: true, onPress: () => board.narrow({}) })
  if (place.project === undefined && place.note !== undefined) noteLines(tasks.items)
  for (const one of board.projects.value) if (!one.archived || one.key === place.project) project(one.key, asWritten(one.name))
  if (loads.has(null) && board.projects.value.length || place.project === null) project(null, pair(taskKind.fields.project.none))
  const away = board.projects.value.filter(one => one.archived && one.key !== place.project)
  if (away.length) add("archived", words.archived, { icon: "archive", onPress: menu(() => away.map(one => ({ id: `board.at.project.${one.key}`, label: asWritten(one.name), ...projectLine(one.key) })), { label: words.archived }) })
  return lines
}
