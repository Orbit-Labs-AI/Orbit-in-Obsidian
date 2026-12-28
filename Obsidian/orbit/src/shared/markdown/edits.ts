import type { Step } from "./place.ts"
import type { Change } from "./tree.ts"

interface Piece { readonly from: number; readonly to: number; readonly size: number }

/** Changes that all count from the same text, in order. It maps a position as CodeMirror does. */
export class Edits implements Step {
  readonly #pieces: readonly Piece[]
  #inverted: Edits | undefined
  constructor(pieces: readonly Piece[]) { this.#pieces = pieces }
  static of(changes: readonly Change[]): Edits { return new Edits(changes.map(({ from, to, insert }) => ({ from, to, size: insert.length }))) }

  mapPos(at: number, side = -1): number {
    let shift = 0
    for (const { from, to, size } of this.#pieces) {
      if (from > at) break
      if (to > at || (to === at && side < 0 && from === to)) return from + shift + (at === from || side < 0 ? 0 : size)
      shift += size - (to - from)
    }
    return at + shift
  }
  get invertedDesc(): Edits {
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
