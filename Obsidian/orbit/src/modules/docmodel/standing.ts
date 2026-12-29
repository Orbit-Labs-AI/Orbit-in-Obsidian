import type { Step } from "../../shared/markdown/place.ts"
import type { Change, Span } from "../../shared/markdown/tree.ts"

export interface Doc { readonly length: number; sliceString(from: number, to?: number): string }
export const asDoc = (text: string): Doc => ({ length: text.length, sliceString: (from, to) => text.slice(from, to) })

const TEXTS = 10_000
/** Words that have to stand at their place letter by letter, or that must not come back to the place where they were taken out. */
interface Part extends Span { readonly words: string; readonly isGone: boolean }

/** What a write has done to the words of a note. Blank space around them doesn't count; around what was taken out it belongs to the place. */
function partsOf(before: string, changes: readonly Change[], now: string): Part[] {
  let shift = 0
  return changes.flatMap(({ from, to, insert }): Part[] => {
    const start = from + shift, end = start + insert.length, words = insert.trim(), gone = before.slice(from, to).trim(), at = start + insert.indexOf(words)
    shift += insert.length - (to - from)
    if (words) return [{ from: at, to: at + words.length, words, isGone: false }]
    return gone ? [{ from: now.slice(0, start).trimEnd().length, to: now.length - now.slice(end).trimStart().length, words: gone, isGone: true }] : []
  })
}

/** What was written at the edge of words doesn't belong to them; at a place where words were taken out it does. */
function after(part: Part, step: Step): Part {
  if (!part.isGone) return { ...part, from: step.mapPos(part.from, 1), to: step.mapPos(part.to, -1) }
  let from = step.mapPos(part.from, -1), to = step.mapPos(part.to, 1)
  step.iterChanges((a, b, start, end) => { if (a <= part.to && b >= part.from) { from = Math.min(from, start); to = Math.max(to, end) } })
  return { ...part, from, to }
}

/**
 * A write that went into an open note and isn't known to be in the file yet, followed through every edit that is seen.
 * The file has it once it reads as one of the texts in which the write stood whole. What only looks like it proves nothing.
 */
export class Standing {
  #parts: readonly Part[]
  readonly #texts: Doc[] = []
  #isFollowed: boolean
  constructor(before: string, changes: readonly Change[], now: string) {
    this.#parts = partsOf(before, changes, now)
    this.#isFollowed = this.#parts.length > 0
    this.#see(asDoc(now))
  }
  #see(doc: Doc) {
    if (this.#texts.length >= TEXTS || this.#parts.some(({ from, to, words, isGone }) => isGone && doc.sliceString(from, to).includes(words))) this.lose()
    if (this.isWhole(doc)) this.#texts.push(doc)
  }
  /** One edit that was seen, and the text after it. */
  step(step: Step, doc: Doc) {
    if (!this.#isFollowed) return
    this.#parts = this.#parts.map(part => after(part, step))
    this.#see(doc)
  }
  /** The text has changed and nobody saw how, or what was taken out has come back. */
  lose() { this.#isFollowed = false }
  /** Whether it stands whole in the text of this moment. */
  isWhole(doc: Doc): boolean { return this.#isFollowed && this.#parts.every(({ from, to, words, isGone }) => isGone || (to - from === words.length && doc.sliceString(from, to) === words)) }
  isIn(file: string): boolean { return this.#texts.some(doc => doc.length === file.length && doc.sliceString(0) === file) }
}
