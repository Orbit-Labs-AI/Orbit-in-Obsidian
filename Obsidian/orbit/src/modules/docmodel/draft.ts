import type { GrowingAnswer, GrowingRequest, NoteCandidate, NoteRefused, NoteWritten } from "../../contracts/docmodel.ts"
import type { By, Caller, Pane } from "../../kernel/index.ts"
import { parse, reparse } from "../../shared/markdown/parser.ts"
import { follow, hashOf, Moves, placeOf, spanOf } from "../../shared/markdown/place.ts"
import type { Place, Spot, Step, Version } from "../../shared/markdown/place.ts"
import type { MarkdownTree, Span } from "../../shared/markdown/tree.ts"
import { hideGrowing, showGrowing } from "../../ui/note-layer/index.ts"
import type { Edited } from "../../ui/note-layer/index.ts"
import { plan } from "./patch.ts"
import type { Plan, PrepareRaw } from "./patch.ts"
import { asProven, HERE, proveById, proveFollow } from "./prove.ts"
import type { CheckNote, Guard, Refused } from "./types.ts"

export interface DraftRequest extends Omit<GrowingRequest, "file" | "at" | "since"> {
  readonly path: string
  readonly at: Place
  readonly since?: Version | undefined
  readonly by: By
  readonly from?: Caller | undefined
  /** Whether his words may stand in the note, and whether he may still be told of it. */
  readonly check?: CheckNote | undefined
  readonly known?: CheckNote | undefined
}
/** What the notes do for a draft. */
export interface Desk {
  /** What is said when its block is gone. */
  readonly lost: string
  panes(): readonly Pane[]
  candidates(tree: MarkdownTree, place: Place): readonly NoteCandidate[]
  write(text: string): Promise<NoteWritten | NoteRefused>
  left(draft: Draft): void
  /** Its caller may still know the note. */
  isKnown(): boolean
  /** Runs once, soon, however often it is asked for. */
  soon(draw: () => void): void
  mount(box: HTMLElement, blocks: () => readonly string[], grown: () => void): { draw(): void; end(): void }
}

const clamp = ({ from, to }: Span, most: number): Span => { const start = Math.max(0, Math.min(from, most)); return { from: start, to: Math.max(start, Math.min(to, most)) } }

/** One answer that grows beside its block in every editor of the note, and enters the text once, when it is finished. */
export class Draft implements GrowingAnswer {
  readonly key: string
  #state: GrowingAnswer["state"] = "open"
  readonly #where: DraftRequest["where"]
  readonly #desk: Desk
  readonly #hash: string
  readonly #caller: AbortSignal | undefined
  readonly #drawn = new Set<{ draw(): void; end(): void }>()
  #answer = parse("")
  #place: Place
  #spot: Spot | null
  /** Where it is shown, also when its block is gone. */
  #seat: Span
  /** Its block, in the text before the one edit that left none of its words. */
  #left: { readonly tree: MarkdownTree; readonly spot: Spot } | null = null
  #tree: MarkdownTree
  #finishing: Promise<NoteWritten | NoteRefused> | undefined

  constructor({ key, at, where, from }: DraftRequest, tree: MarkdownTree, spot: Spot | null, desk: Desk) {
    this.key = key
    this.#where = where
    this.#desk = desk
    this.#tree = tree
    this.#spot = spot
    this.#place = spot ? placeOf(tree, HERE, spot) : at
    this.#seat = spot ? spanOf(tree, spot) : { from: tree.text.trimEnd().length, to: tree.text.trimEnd().length }
    this.#hash = spot ? hashOf(tree, spot) : ""
    this.#caller = from?.signal
    this.#caller?.addEventListener("abort", this.#stopped)
  }
  readonly #stopped = () => { if (!this.#finishing) this.drop() }
  get text() { return this.#answer.text }
  get isOver() { return this.#state === "written" || this.#state === "dropped" }
  /** How it stands tells something of its note, so whoever may not know that any more is only told that his answer is gone. */
  get state() {
    if (this.isOver || this.#desk.isKnown()) return this.#state
    if (this.#finishing) return "open"
    this.drop()
    return "dropped"
  }
  /** It belongs to the note as a whole, not to a block. */
  get #isAtEnd() { return this.#place === (HERE as string) }

  readonly #mount = (box: HTMLElement, grown: () => void) => {
    const drawn = this.#desk.mount(box, () => this.#answer.roots.map(root => this.#answer.source(root)), grown)
    this.#drawn.add(drawn)
    drawn.draw()
    return () => { this.#drawn.delete(drawn); drawn.end() }
  }
  show(panes = this.#desk.panes()) {
    if (this.isOver) return
    for (const pane of panes) showGrowing(pane, { key: this.key, ...clamp(this.#seat, pane.state.doc.toString().length), where: this.#where === "before" ? "before" : "after", isLost: this.#state === "homeless", lost: this.#desk.lost, mount: this.#mount })
  }

  push(more: string) {
    if (this.isOver || this.#finishing || !more) return
    const end = this.#answer.text.length
    this.#answer = reparse(this.#answer, [{ from: end, to: end, insert: more }])
    this.#desk.soon(() => { for (const drawn of this.#drawn) drawn.draw() })
  }

  /** Home is where every edit led, where its `^id` stands once, or where the undo of exactly the edit that took it away has put it back. What only looks like it may show it, no more. */
  follow(before: MarkdownTree, after: MarkdownTree, moves: Moves<Step>, isExact: boolean, answers: Edited["answers"]) {
    if (this.isOver) return
    this.#tree = after
    if (this.#isAtEnd) { const end = after.text.trimEnd().length; this.#seat = { from: end, to: end }; return }
    const spot = this.#spot, left = this.#left, isOwn = answers.includes(this.#mount)
    const found = spot && isExact ? proveFollow(before, after, spot, moves) : isOwn && left?.tree.text === after.text ? proveFollow(left.tree, after, left.spot, new Moves([])) : proveById(after, this.#place)
    if (found && "at" in found) {
      this.#settle(found.at)
      if (!spot) { this.#state = "open"; this.#left = null; this.show() }
      return
    }
    const shown = spot ? follow(before, after, spot, null) : null
    this.#seat = shown && "at" in shown ? spanOf(after, shown.at) : clamp({ from: Math.min(moves.at(this.#seat.from, 1), moves.at(this.#seat.to, -1)), to: moves.at(this.#seat.to, -1) }, after.text.length)
    if (!spot) return
    this.#left = isOwn ? { tree: before, spot } : null
    this.#spot = null
    this.#state = "homeless"
    this.show()
  }
  #settle(spot: Spot) {
    this.#spot = spot
    this.#seat = spanOf(this.#tree, spot)
    this.#place = placeOf(this.#tree, HERE, spot)
  }

  plan(tree: MarkdownTree, text: string, guards: readonly Guard[], prepareRaw: PrepareRaw): Plan | { readonly refused: readonly Refused[] } {
    if (this.isOver) return { refused: [{ edit: 0, why: "closed" }] }
    const spot = this.#spot
    if (!spot && !this.#isAtEnd) { const candidates = this.#desk.candidates(tree, this.#place); return { refused: [{ edit: 0, why: "homeless", ...(candidates.length && { candidates }) }] } }
    if (!spot) return plan(tree, [{ do: "insert", at: HERE as string as Place, where: "end", text }], () => proveById(tree, this.#place)!, guards, prepareRaw)
    const isSame = this.#where !== "instead" || hashOf(tree, spot) === this.#hash, target = asProven({ state: isSame ? "same" : "edited", at: spot, by: "edits" })
    return plan(tree, [this.#where === "instead" ? { do: "replace", at: this.#place, text } : { do: "insert", at: this.#place, where: this.#where, text }], () => target, guards, prepareRaw)
  }

  /** From here on the end of its caller doesn't take it away any more, unless it is refused. */
  finish(): Promise<NoteWritten | NoteRefused> {
    if (this.#state === "dropped" && !this.#finishing) return Promise.resolve({ version: null, refused: [{ edit: 0, why: "closed" }] })
    const reopen = () => { this.#finishing = undefined; if (this.#caller?.aborted || !this.#desk.isKnown()) this.drop(); else this.show() }
    return this.#finishing ??= this.#desk.write(this.text).then(answer => {
      if ("refused" in answer) reopen()
      else this.#end("written")
      return answer
    }, (error: unknown) => { reopen(); throw error })
  }
  drop() { if (!this.isOver) this.#end("dropped") }
  #end(state: "written" | "dropped") {
    this.#state = state
    this.#spot = null
    this.#caller?.removeEventListener("abort", this.#stopped)
    for (const pane of this.#desk.panes()) hideGrowing(pane, this.key)
    this.#desk.left(this)
  }
}
