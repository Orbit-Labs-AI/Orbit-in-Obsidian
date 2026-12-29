import { parse } from "./parser.ts"
import type { Shift, Step } from "./place.ts"
import type { Change, Span } from "./tree.ts"

interface Piece { readonly from: number; readonly to: number; readonly size: number; readonly insert?: string }

/** Changes that all count from the same text, in order. It maps a position as CodeMirror does. */
export class Edits implements Step {
  readonly #pieces: readonly Piece[]
  #inverted: Edits | undefined
  constructor(pieces: readonly Piece[]) { this.#pieces = pieces }
  static of(changes: readonly Change[]): Edits { return new Edits(changes.map(({ from, to, insert }) => ({ from, to, size: insert.length, insert }))) }

  mapPos(at: number, side = -1): number {
    let shift = 0
    for (const { from, to, size } of this.#pieces) {
      if (from > at) break
      if (to > at || (to === at && side < 0 && from === to)) return from + shift + (at === from || side < 0 ? 0 : size)
      shift += size - (to - from)
    }
    return at + shift
  }
  iterChanges(each: Parameters<Step["iterChanges"]>[0]) {
    let shift = 0
    for (const { from, to, size, insert = "" } of this.#pieces) { each(from, to, from + shift, from + shift + size, insert); shift += size - (to - from) }
  }
  get invertedDesc(): Shift {
    if (this.#inverted) return this.#inverted
    let shift = 0
    const inverted = new Edits(this.#pieces.map(({ from, to, size }) => {
      const start = from + shift
      shift += size - (to - from)
      return { from: start, to: start + size, size: to - from }
    }))
    inverted.#inverted = this
    return (this.#inverted = inverted)
  }
}

/** More than this is never only marks. */
const LONG = 2_000, WORD = /[\p{L}\p{N}]/u
/** Whether a text has words: the marks of a list, a heading or a quote, fences, tags and an `^id` are none. */
function says(text: string): boolean {
  if (text.length > LONG) return true
  const tree = parse(text)
  return [...tree.blocks()].some(block => WORD.test((block.kind === "comment" || block.kind === "html" ? tree.source(block) : tree.plainText(block)).replace(/<[^<>]*>/g, "")))
}

/** A passage after a step; null if the step left none of its words. What is written at its edges doesn't belong to it. */
export function outlast(step: Step, { from, to, text }: Span & { readonly text: string }): (Span & { readonly text: string }) | null {
  let kept = "", next = "", at = from
  step.iterChanges((start, end, _start, _end, insert) => {
    if (end < from || start > to || (start === end && (start === from || start === to))) return
    const stays = text.slice(at - from, Math.max(at, start) - from)
    kept += stays
    next += stays + (start >= from && end <= to ? insert.toString() : "")
    at = Math.max(at, end)
  }, true)
  const rest = text.slice(at - from)
  kept += rest
  return kept === text || (says(text) ? says(kept) : kept.trim()) ? { from: step.mapPos(from, 1), to: step.mapPos(to, -1), text: next + rest } : null
}
