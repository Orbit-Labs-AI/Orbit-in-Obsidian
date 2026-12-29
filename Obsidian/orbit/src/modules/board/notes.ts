import { openBoard, type Name } from "../../contracts/board.ts"
import type { FileKey, FileRegister, FileState } from "../../contracts/document.ts"
import { Refusal, type Files, type Look } from "../../kernel/index.ts"
import { noteTitle as noteNameOf } from "../../shared/path.ts"
import type { Place } from "./belongs.ts"

/** Notes as one person or one run may see them, from the register alone. A note that nothing refers to has no key yet; until then its path stands for it. */
export interface NoteFiles {
  /** The one key of a note, also where two devices had given it one each, or where only its path is known. */
  keyOf(note: string): string
  /** Null for what this device doesn't know or may not say. */
  pathOf(note: string): string | null
  is(note: string): FileState["is"] | "unregistered"
  /** Whether everybody may know of this note or folder. What isn't certain isn't shared. */
  isShared(noteOrFolder: string, folder?: boolean): boolean
}

const isKey = (note: string): note is FileKey => note.startsWith("file:")

export function noteFiles(register: FileRegister | undefined, eye: Look): NoteFiles {
  const keyOf = (note: string) => !register ? note : isKey(note) ? register.canonical(note, eye) : register.keyOf(note, eye) ?? note
  const stateOf = (note: string) => { const key = keyOf(note); return register && isKey(key) ? register.about(key, eye) : null }
  const pathOf = (note: string) => { const state = stateOf(note); return state ? state.is === "unknown" ? null : state.path : isKey(note) ? null : note }
  return {
    keyOf, pathOf,
    is: note => stateOf(note)?.is ?? (isKey(note) ? "unknown" : "unregistered"),
    isShared: (note, folder) => {
      const path = pathOf(note)
      return path !== null && register?.privacy(path, eye) === "shared" && (!folder || register.privacy(path + "/index.md", eye) === "shared")
    },
  }
}

/** What a path of the vault stands for: a note, also one that was deleted, or a folder. Whoever may not know of it is told what he would be told if it weren't there. */
export function placeAt(asked: string, notes: NoteFiles, eye: Pick<Look, "readPrivate">, vault: Pick<Files, "get"> | undefined): Place {
  const path = asked.replace(/^\/+|\/+$/gu, "")
  if (!path) return {}
  if (eye.readPrivate() || notes.isShared(path)) {
    const found = vault?.get(path)
    if (found?.folder) return { folder: path }
    if (found || notes.is(path) !== "unregistered") return { note: notes.keyOf(path) }
  }
  throw new Refusal("no-note", openBoard.refuses!["no-note"]!)
}

export const awayNote: Name = { zh: "不在这台设备上的笔记", en: "a note that isn’t on this device" }

/** What people call these notes. Where two would be called the same, each says its folder as well. */
export function calledOf(notes: Iterable<string>, files: Pick<NoteFiles, "pathOf">, away: string): ReadonlyMap<string, string> {
  const all = [...notes].map(note => { const path = files.pathOf(note); return { note, path, name: path === null ? away : noteNameOf(path) } }), times = new Map<string, number>()
  for (const { name } of all) times.set(name, (times.get(name) ?? 0) + 1)
  return new Map(all.map(({ note, path, name }) => [note, times.get(name)! > 1 && path?.includes("/") ? `${name} (${path.slice(0, path.lastIndexOf("/"))})` : name]))
}
