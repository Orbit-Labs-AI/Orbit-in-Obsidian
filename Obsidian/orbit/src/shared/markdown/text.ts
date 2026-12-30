import type { Change } from "./tree.ts"

/** Text of others stays text: nothing in it becomes a mark, a link, a tag or a template. */
export const plainMarkdown = (text: string): string => text
  .replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ")
  .replace(/[\\`*[\]<#|$^]|={2,}|~{2,}|%{2,}|\{{2,}|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, marks => marks.replace(/./g, "\\$&"))
  .replace(/&(?=#?\w+;)/g, "\\&")
  .replace(/^(\s*)(?:([-+>])|(\d+)([.)]))(?=\s|$)/, "$1$3\\$2$4")
  .replace(/\b(https?|ftp|file|mailto|obsidian|javascript|data):/giu, "$1\\:")
  .replace(/\b(www)\./giu, "$1\\.")

declare const raw: unique symbol
export interface RawOffset { readonly [raw]: true }

function isWellFormed(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if ((code & 0xf800) !== 0xd800) continue
    if (code >= 0xdc00 || i + 1 >= text.length || (text.charCodeAt(i + 1) & 0xfc00) !== 0xdc00) return false
    i++
  }
  return true
}

export const splitsCharacter = (text: string, at: number) =>
  at > 0 && at < text.length && (text.charCodeAt(at - 1) & 0xfc00) === 0xd800 && (text.charCodeAt(at) & 0xfc00) === 0xdc00

/** True when every change has valid non-splitting bounds in `text` and well-formed UTF-16 inserted text. */
export function areSafeChanges(text: string, changes: readonly Change[]): boolean {
  let prev = 0
  for (const { from, to, insert } of changes) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < prev || to < from || to > text.length) return false
    if (splitsCharacter(text, from) || splitsCharacter(text, to) || !isWellFormed(insert)) return false
    prev = to
  }
  return true
}

/** The bytes of a file as a string, and the text that the editor makes of it: LF, no byte order mark. */
export class FileText {
  readonly raw: string
  readonly text: string
  readonly #mark: number
  /** Offsets in the text of the line ends that are CR LF in the file. */
  readonly #pairs: number[] = []

  constructor(file: string) {
    this.raw = file
    this.#mark = file.startsWith("\uFEFF") ? 1 : 0
    this.text = file.slice(this.#mark).replace(/\r\n?/g, "\n")
    if (this.text.length < file.length - this.#mark)
      for (let at = file.indexOf("\r\n"); at >= 0; at = file.indexOf("\r\n", at + 2)) this.#pairs.push(at - this.#mark - this.#pairs.length)
  }

  #check(at: number) {
    if (!Number.isInteger(at) || at < 0 || at > this.text.length) throw new RangeError(`Offset ${at} is outside the text.`)
    if (splitsCharacter(this.text, at)) throw new RangeError(`Offset ${at} lies inside a character.`)
  }

  #pairsBefore(at: number) {
    let low = 0, high = this.#pairs.length
    while (low < high) { const mid = (low + high) >>> 1; if (this.#pairs[mid]! < at) low = mid + 1; else high = mid }
    return low
  }

  #raw(at: number) { return at + this.#mark + this.#pairsBefore(at) }

  toRaw(at: number): RawOffset {
    this.#check(at)
    return this.#raw(at) as unknown as RawOffset
  }

  /** Inside CR LF or before the byte order mark there is no offset in the text: the next one counts. */
  toText(at: RawOffset): number {
    const wanted = at as unknown as number
    let low = 0, high = this.text.length
    while (low < high) { const mid = (low + high) >>> 1; if (this.#raw(mid) < wanted) low = mid + 1; else high = mid }
    this.#check(low)
    return low
  }

  #lineEndAt(at: number) {
    const next = this.text.indexOf("\n", at), end = next < 0 ? this.text.lastIndexOf("\n", at - 1) : next
    if (end < 0) return "\n"
    const from = this.#raw(end)
    return this.raw[from] !== "\r" ? "\n" : this.raw[from + 1] === "\n" ? "\r\n" : "\r"
  }

  /** The file with these changes of the text (sorted, apart from each other); every other byte stays. */
  with(changes: readonly Change[], ends: "local" | "original" = "local"): string {
    let out = "", done = 0
    /** A lone CR that comes to stand before a LF would become one line end with it. */
    const add = (piece: string, inserted = false) => {
      if (out.endsWith("\r") && piece.startsWith("\n")) out = inserted ? out + "\r" : out.slice(0, -1) + "\n"
      out += piece
    }
    for (const { from, to, insert } of changes) {
      this.#check(from)
      this.#check(to)
      if (to < from) throw new RangeError(`Offset ${to} precedes ${from}.`)
      if (!isWellFormed(insert)) throw new RangeError("Inserted text contains a lone surrogate.")
      const end = ends === "local" && insert.includes("\n") ? this.#lineEndAt(from) : "\n"
      add(this.raw.slice(done, this.#raw(from)))
      add(end === "\n" ? insert : insert.replaceAll("\n", end), true)
      done = this.#raw(to)
    }
    add(this.raw.slice(done))
    return out
  }

  inverse(changes: readonly Change[]): Change[] {
    let shift = 0
    return changes.map(({ from, to, insert }) => {
      const start = from + shift, end = start + insert.replaceAll("\r\n", "\n").length
      shift = end - to
      return { from: start, to: end, insert: this.raw.slice(this.#raw(from), this.#raw(to)) }
    })
  }
}

const undone = new WeakMap<object, readonly Change[]>()

export function rememberUndo(doc: object, back: readonly Change[]) {
  undone.set(doc, back)
}

export function originalBytes(doc: object, raw: string, wanted: string): string | null {
  const back = undone.get(doc)
  if (!back) return null
  const file = new FileText(raw)
  if (!areSafeChanges(file.text, back)) return null
  const restored = file.with(back, "original")
  return new FileText(restored).text === wanted ? restored : null
}

export function apply(text: string, changes: readonly Change[]): string {
  let out = "", done = 0
  for (const { from, to, insert } of changes) { out += text.slice(done, from) + insert; done = to }
  return out + text.slice(done)
}
