import { openBoard } from "../../contracts/board.ts"
import { fileRegister, type FileKey, type FileRegister, type FileState } from "../../contracts/document.ts"
import { Refusal, type Files, type Look, type Stop, type Watch } from "../../kernel/index.ts"
import type { Place } from "./belongs.ts"

/** Notes as one person or one run may see them, from the register alone. A note that nothing refers to has no key yet; until then its path stands for it. */
export interface NoteFiles {
  /** The one key of a note, also where two devices had given it one each, or where only its path is known. */
  keyOf(note: string): string
  /** Null for what this device doesn't know or may not say. */
  pathOf(note: string): string | null
  is(note: string): FileState["is"] | "unregistered"
  /** Who may know of this path; "unknown" also where this reader may not even learn that it is there. */
  privacy(path: string): ReturnType<FileRegister["privacy"]>
}

const isKey = (note: string): note is FileKey => note.startsWith("file:")

function reading(register: FileRegister | undefined, eye: Look): NoteFiles {
  const keyOf = (note: string) => !register ? note : isKey(note) ? register.canonical(note, eye) : register.keyOf(note, eye) ?? note
  const stateOf = (note: string) => { const key = keyOf(note); return register && isKey(key) ? register.about(key, eye) : null }
  return {
    keyOf,
    pathOf: note => { const state = stateOf(note); return state ? state.is === "unknown" ? null : state.path : isKey(note) ? null : note },
    is: note => stateOf(note)?.is ?? (isKey(note) ? "unknown" : "unregistered"),
    privacy: path => register?.privacy(path, eye) ?? "unknown",
  }
}

/** What a path of the vault stands for: a note, also one that was deleted, or a folder. Whoever may not know of it is told what he would be told if it weren't there. */
export function placeAt(asked: string, notes: NoteFiles, eye: Pick<Look, "readPrivate">, vault: Pick<Files, "get"> | undefined): Place {
  const path = asked.replace(/^\/+|\/+$/gu, "")
  if (!path) return {}
  if (eye.readPrivate() || notes.privacy(path) === "shared") {
    const found = vault?.get(path)
    if (found?.folder) return { folder: path }
    if (found || notes.is(path) !== "unregistered") return { note: notes.keyOf(path) }
  }
  throw new Refusal("no-note", openBoard.refuses!["no-note"]!)
}

/** The register of files. Whoever listens gets a new reading each time that it has changed, so what was worked out from one can be kept as long as it is the same. */
export class Notes {
  readonly ready: Promise<void>
  /** As the person at this window sees them. */
  now: NoteFiles
  readonly #watch: Watch
  readonly #heard = new Set<() => void>()
  #register: FileRegister | undefined

  constructor(watch: Watch) {
    this.#watch = watch
    this.now = reading(undefined, watch)
    const { promise, resolve } = Promise.withResolvers<void>()
    this.ready = promise
    let stop: Stop | undefined
    const take = (register: FileRegister | undefined) => {
      stop?.()
      this.#register = register
      stop = register?.watch(this.#turn)
      this.#turn()
      resolve()
    }
    watch.items(fileRegister, ([item]) => {
      if (!item || item.code) return take(item?.code)
      void item.load().then(code => { if (!watch.signal.aborted) take(code) }, () => take(undefined))
    })
    watch.signal.addEventListener("abort", () => { stop?.(); this.#heard.clear(); resolve() }, { once: true })
  }

  /** As the caller of an operation may see them. */
  async for(eye: Look): Promise<NoteFiles> {
    await this.ready
    return reading(this.#register, eye)
  }
  hear(run: () => void): Stop {
    this.#heard.add(run)
    return () => { this.#heard.delete(run) }
  }
  readonly #turn = () => {
    this.now = reading(this.#register, this.#watch)
    for (const run of this.#heard) run()
  }
}
