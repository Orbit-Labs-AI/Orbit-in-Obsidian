import assert from "node:assert/strict"
import { history, undo, undoDepth } from "@codemirror/commands"
import { ChangeSet, EditorState, Transaction } from "@codemirror/state"
import type { TransactionSpec } from "@codemirror/state"
import type { By, Origin, PageNow, PageWork, Pages } from "../../../src/kernel/index.ts"
import { diffChanges } from "../../../src/modules/docmodel/diff.ts"
import { Notes } from "../../../src/modules/docmodel/notes.ts"
import type { Guard, Intent } from "../../../src/modules/docmodel/types.ts"
import { Written } from "../../../src/platform/pages/withdraw.ts"
import { FileText } from "../../../src/shared/markdown/text.ts"
import type { Change } from "../../../src/shared/markdown/tree.ts"
import { noteLayer } from "../../../src/ui/note-layer/index.ts"

export class Crash extends Error {}
export type Moment = "read" | "kept" | "decided" | "replaced"
export const AGENT = { person: "p1", agent: { id: "ao" } } as unknown as By
export const PATH = "Delta.md"

/** An editor without a window: CodeMirror's state and its real history. */
export class TestPane {
  state: EditorState
  composing = false
  readonly #pages: MemoryPages
  readonly path: string
  #written: Written | undefined
  #isWriting = false
  constructor(pages: MemoryPages, path: string, text: string) {
    this.#pages = pages
    this.path = path
    this.state = EditorState.create({ doc: text, extensions: [history(), noteLayer, EditorState.allowMultipleSelections.of(true)] })
  }
  get text() { return this.state.doc.toString() }
  get steps() { return undoDepth(this.state) }
  #take(tr: Transaction) {
    this.state = tr.state
    if (tr.docChanged) this.#written?.add(tr, this.#isWriting)
  }
  /** What a turn writes into it is known, until the next one. */
  write<T>(work: () => T): T {
    this.#written = new Written(this.state)
    this.#isWriting = true
    try { return work() } finally { this.#isWriting = false }
  }
  withdraw() {
    const steps = this.#written!.withdraw(this.state)!
    this.#written = undefined
    for (const tr of steps) this.#take(tr)
  }
  dispatch(spec: TransactionSpec) {
    this.#take(this.state.update(spec))
    if (spec.userEvent === "orbit.write") this.#pages.wrote(spec.changes as readonly Change[])
  }
  type(changes: Change | readonly Change[], more: TransactionSpec = {}) {
    this.dispatch({ changes, userEvent: "input.type", ...more })
    this.#pages.wasTyped(this)
  }
  undo() { undo({ state: this.state, dispatch: (tr: Transaction) => { this.#take(tr); if (tr.docChanged) this.#pages.wasTyped(this) } }) }
}

/**
 * Open and closed notes as the host promises them. What comes from the disk enters an editor as the difference of two texts,
 * and what is typed in one editor enters the others that way: nobody hands over the edit that really happened.
 */
export class MemoryPages implements Pages {
  readonly files = new Map<string, string>()
  readonly intents = new Map<string, Intent>()
  meanwhile: (moment: Moment, path: string) => void = () => {}
  /** An editor has taken what Orbit wrote. */
  wrote: (changes: readonly Change[]) => void = () => {}
  origins: Origin[] = []
  readonly #open = new Map<string, TestPane[]>()
  readonly #base = new Map<string, string>()
  readonly #queue = new Map<string, Promise<unknown>>()

  panes(path: string): readonly TestPane[] { return this.#open.get(path) ?? [] }
  open(path: string) {
    const raw = this.files.get(path)!, others = this.panes(path)
    if (!others.length) this.#base.set(path, raw)
    const pane = new TestPane(this, path, others[0]?.text ?? new FileText(raw).text)
    this.#open.set(path, [...others, pane])
    return pane
  }
  close(pane: TestPane) {
    this.save(pane.path)
    const left = this.panes(pane.path).filter(other => other !== pane)
    this.#open.set(pane.path, left)
    if (!left.length) this.#base.delete(pane.path)
  }
  wasTyped(pane: TestPane) {
    const others = this.panes(pane.path).filter(other => other !== pane)
    this.#open.set(pane.path, [pane, ...others])
    for (const other of others) this.#show(other, pane.text)
  }
  #show(pane: TestPane, text: string) {
    const changes = diffChanges(pane.text, text)
    if (changes.length) pane.dispatch({ changes, userEvent: "orbit.sync", annotations: Transaction.addToHistory.of(false) })
  }

  /** Joins what the disk and the editors have each changed since they were equal. false: both changed the same place. */
  #join(path: string): boolean {
    const raw = this.files.get(path), panes = this.panes(path), base = this.#base.get(path)
    if (raw === undefined || !panes.length || raw === base) return true
    const saved = new FileText(raw).text
    if (saved === panes[0]!.text) { this.#base.set(path, raw); return true }
    const was = new FileText(base!).text, theirs = diffChanges(was, saved), ours = diffChanges(was, panes[0]!.text)
    if (theirs.some(a => ours.some(b => !(a.to <= b.from || b.to <= a.from) || (a.from === a.to && b.from === b.to && a.from === b.from)))) return false
    const mine = ChangeSet.of(ours, was.length), joined = ChangeSet.of(theirs, was.length).map(mine).apply(panes[0]!.state.doc).toString()
    for (const pane of panes) this.#show(pane, joined)
    this.#base.set(path, raw)
    return true
  }
  save(path: string) {
    const pane = this.panes(path)[0]
    if (!pane || !this.files.has(path) || !this.#join(path)) return
    const raw = this.files.get(path)!, file = new FileText(raw), changes = diffChanges(file.text, pane.text)
    if (!changes.length) return
    this.files.set(path, file.with(changes))
    this.#base.set(path, this.files.get(path)!)
  }
  /** Another device or program replaces the file. */
  outside(path: string, text: string) {
    const file = new FileText(this.files.get(path)!), changes = diffChanges(file.text, text)
    if (changes.length) this.files.set(path, file.with(changes))
    this.#join(path)
  }

  turn<T>(path: string, origin: Origin, work: (now: PageNow) => PageWork<T>, signal: AbortSignal): Promise<T | null> {
    this.origins.push(origin)
    const mine: Promise<T | null> = (this.#queue.get(path) ?? Promise.resolve()).then(() => this.#turn(path, work, signal))
    this.#queue.set(path, mine.catch(() => {}))
    return mine
  }
  async #turn<T>(path: string, work: (now: PageNow) => PageWork<T>, signal: AbortSignal): Promise<T | null> {
    for (;;) {
      if (signal.aborted || !this.files.has(path)) return null
      if (this.panes(path).some(({ composing }) => composing)) { await new Promise(resolve => setTimeout(resolve, 1)); continue }
      this.meanwhile("read", path)
      await null
      if (signal.aborted || !this.files.has(path) || !this.#join(path)) return null
      const raw = this.files.get(path)!, panes = this.panes(path), file = new FileText(raw)
      const before = panes[0]?.text ?? "", now = { path, raw: panes[0] ? file.with(diffChanges(file.text, before)) : raw, panes }
      const { write, then, check } = panes.reduceRight((work, pane) => () => pane.write(work), () => work(now))()
      if (write === null) return then(true)
      this.meanwhile("decided", path)
      await null
      if (signal.aborted) {
        for (const pane of panes) pane.withdraw()
        return null
      }
      const found = this.files.get(path)
      if (found === undefined) return null
      if (found !== raw) { if (panes.length) return then(false); continue }
      try { check?.() } catch (error) {
        for (const pane of panes) pane.withdraw()
        throw error
      }
      this.files.set(path, write)
      if (panes.length) this.#base.set(path, write)
      this.meanwhile("replaced", path)
      return then(true)
    }
  }
}

export function notesOn(pages: MemoryPages, { guards = [], stop = new AbortController() }: { guards?: readonly Guard[]; stop?: AbortController } = {}) {
  return new Notes({
    pages, signal: stop.signal, guards: () => guards, exists: path => pages.files.has(path), disk: async path => pages.files.get(path)!,
    lost: "It has no home.", soon: (_, run) => queueMicrotask(run), mount: () => { throw new Error("There is no window here.") },
    intents: { get: key => pages.intents.get(key), async set(key, intent) { pages.meanwhile("kept", intent.path); await null; pages.intents.set(key, intent) }, async drop(key) { await null; pages.intents.delete(key) } },
  })
}
export async function reading(notes: Notes, path = PATH) {
  const now = await notes.now(path, AGENT)
  assert.ok(now.ok, JSON.stringify(now))
  return now
}
