import { vaultPathInput } from "../../shared/path.ts";
import { getBlocks, patchNote } from "../../contracts/docmodel.ts"
import type { ManagedNotes, ManagedWork, NoteText } from "../../contracts/docmodel.ts"
import { pages, Refusal } from "../../kernel/index.ts"
import type { Caller, Files, May } from "../../kernel/index.ts"
import type { Version } from "../../shared/markdown/place.ts"
import type { MarkdownTree } from "../../shared/markdown/tree.ts"
import { asWritten } from "./notes.ts"
import type { Notes } from "./notes.ts"
import { FileText } from "../../shared/markdown/text.ts"
import { unix } from "./patch.ts"
import { WHOLE_NOTE } from "./prove.ts"
import type { ResolvedNote } from "./reading.ts"
import type { Edit, Patched } from "./types.ts"
import { refuse } from "./words.ts"

/** Asked at every turn that hands out a text or writes one. What was allowed a moment ago is no permission. */
export function mustBeAllowed(may: May, { signal }: Pick<Caller, "signal">) {
  if (!may.yes) throw new Refusal(may.code, may.says)
  if (signal.aborted) throw refuse([{ edit: 0, why: "stopped" }], null, "write")
}
export function answered(path: string, answer: Patched) {
  if (!answer.ok) throw refuse(answer.refused, answer.version, "write")
  return asWritten(path, answer)
}
/** As the host names the file, so that the right is asked for the note that is made. */
const canonical = (path: string) => vaultPathInput(path).normalize("NFC")
const inFull = (path: string, tree: MarkdownTree, version: Version): NoteText => ({
  path, version, text: tree.text,
  headings: tree.roots.flatMap(root => { if (root.kind !== "heading") return []; const { from, to } = tree.section(root); return [{ level: root.level, title: root.title, from, to }] }),
})

export interface House {
  readonly notes: Notes | undefined
  noteAt(file: string, turn: Caller): Promise<ResolvedNote>
  /** The regions of all modules are at hand afterwards. */
  writable(file: string, turn: Caller, isNew?: boolean): Promise<ResolvedNote & { mayWrite(path?: string): string | null }>
  keyFor(turn: Caller, module: string, key: string | undefined): string | undefined
  filesFor(turn: Caller): Files
}

/** The notes for one module, as long as `isHeld`. */
export function doorFor(module: string, house: House, isHeld: () => boolean): ManagedNotes {
  function mayRead(file: string, turn: Caller): Notes {
    if (!isHeld() || !house.notes) throw new Refusal("off", pages.missing)
    mustBeAllowed(turn.may(getBlocks, { file }), turn)
    return house.notes
  }
  function mayWork<Input>(file: string, { operation, input, turn }: ManagedWork<Input>): Notes {
    if (!operation.id.startsWith(`${module}.`)) throw new Refusal("not-allowed", { en: `"${operation.id}" is no operation of "${module}".`, zh: `“${operation.id}”不是“${module}”的操作。` })
    mustBeAllowed(turn.may(operation, input, "permission"), turn)
    return mayRead(file, turn)
  }
  const mayPatch = <Input>(file: string, { turn }: ManagedWork<Input>, edits: readonly Edit[], since?: Version) => mustBeAllowed(turn.may(patchNote, { file, edits: [...edits], ...(since && { since }) }), turn)
  const nameOf = <Input>({ operation, input }: ManagedWork<Input>) => JSON.stringify([operation.id, input])

  return {
    async read({ file, snapshot }, turn) {
      mayRead(file, turn)
      const { path, check } = await house.noteAt(file, turn)
      const now = await mayRead(path, turn).now(path, turn.by, check)
      check()
      mayRead(path, turn)
      if (!now.ok) throw refuse(now.refused, now.version, "read")
      const note = inFull(path, now.tree, now.version)
      if (!snapshot) return note
      const raw = await house.filesFor(turn).read(path)
      check()
      mayRead(path, turn)
      if (new FileText(raw).text !== note.text) throw refuse([{ edit: 0, why: "changed" }], now.version, "read")
      return { ...note, raw }
    },
    async write({ file, key, undo, rawBack, make, dryRun, confirm }, work) {
      mayWork(file, work)
      const { turn } = work, { path, check, mayWrite } = await house.writable(file, turn)
      const result = await mayWork(path, work).write({
        path, check: mayWrite, by: turn.by, key: house.keyFor(turn, module, key), module, undo, rawBack, dryRun, work: nameOf(work), life: turn.signal,
        ask: () => { mayWork(path, work); confirm?.() },
        askFor: (edits, since) => mayPatch(path, work, edits, since),
        make: (tree, version) => make(inFull(path, tree, version)).map(({ from, to, insert }) => ({ from, to, insert: unix(insert) })),
      })
      check()
      return { ...answered(path, result), ...(result.ok && result.rawBack && { rawBack: result.rawBack }) }
    },
    async create({ path: asked, key, text: given, raw }, work) {
      const text = unix(given), path = canonical(asked), { turn } = work
      const ask = () => { const notes = mayWork(path, work); mayPatch(path, work, [{ do: "insert", at: WHOLE_NOTE, where: "end", text }]); return notes }
      ask()
      if (!/[^/]\.md$/i.test(path)) throw new Refusal("invalid", { en: `The path of a note ends in .md: "${asked}".`, zh: `笔记的路径以 .md 结尾：“${asked}”。` })
      const { check, mayWrite } = await house.writable(path, turn, true)
      const result = await ask().create({ path, check: mayWrite, by: turn.by, key: house.keyFor(turn, module, key), module, work: nameOf(work), text, raw, put: (path, text) => { mayWrite(); ask(); return house.filesFor(turn).write(path, null, text) } })
      check()
      return answered(path, result)
    },
  }
}
