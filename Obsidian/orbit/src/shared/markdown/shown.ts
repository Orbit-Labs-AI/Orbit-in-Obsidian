import type { MarkdownTree, Span } from "./tree.ts"

/** Which characters of a drawn section stand where in the note. Offsets of the drawing count its text nodes one after the other. */
export interface Drawn {
  /** The words of the note that stand between two places of the drawing; null where nothing of it is from the note. */
  toSource(from: number, to: number): Span | null
  /** The part of the drawing that shows this span of the note; null where it is drawn without words, such as a picture or a formula. */
  toDrawn(from: number, to: number): Span | null
}

const SURE = 4
const FAR = 400
const space = /\s/

const solid = (text: string, spans: Iterable<Span>): number[] => {
  const at: number[] = []
  for (const { from, to } of spans) for (let i = from; i < to; i++) if (!space.test(text[i]!)) at.push(i)
  return at
}

const firstFrom = (values: readonly number[], wanted: number): number => {
  let low = 0, high = values.length
  while (low < high) { const mid = (low + high) >>> 1; if (values[mid]! < wanted) low = mid + 1; else high = mid }
  return low
}

/**
 * The drawing shows the words of the source in the same order. It leaves some out (a formula has no words) and adds some of its own (the title of a callout, the number of a footnote).
 * So both are walked together; where they part, the nearest place counts at which the next characters agree again.
 */
export function drawnFrom(tree: MarkdownTree, section: Span, drawing: string): Drawn {
  const { text } = tree, source = solid(text, [...tree.blocks(section.from, section.to)].flatMap(block => [...tree.shown(block)]).filter(({ from, to }) => from >= section.from && to <= section.to))
  const drawn = solid(drawing, [{ from: 0, to: drawing.length }]), inSource: number[] = [], inDrawing: number[] = []
  const agree = (a: number, b: number) => {
    const most = Math.min(SURE, source.length - a, drawn.length - b)
    if (most <= 0) return false
    for (let n = 0; n < most; n++) if (text[source[a + n]!] !== drawing[drawn[b + n]!]) return false
    return true
  }
  const meet = (a: number, b: number): readonly [number, number] | null => {
    const most = Math.min(FAR, source.length - a + drawn.length - b)
    for (let sum = 1; sum <= most; sum++) for (let skipped = 0; skipped <= sum; skipped++) if (agree(a + sum - skipped, b + skipped)) return [a + sum - skipped, b + skipped]
    return null
  }
  for (let a = 0, b = 0; a < source.length && b < drawn.length;) {
    if (text[source[a]!] === drawing[drawn[b]!]) { inSource.push(source[a++]!); inDrawing.push(drawn[b++]!); continue }
    const next = meet(a, b)
    if (!next) break
    ;[a, b] = next
  }
  const across = (one: readonly number[], other: readonly number[]) => (from: number, to: number): Span | null => {
    const first = firstFrom(one, from), last = firstFrom(one, to) - 1
    return last < first ? null : { from: other[first]!, to: other[last]! + 1 }
  }
  return { toSource: across(inDrawing, inSource), toDrawn: across(inSource, inDrawing) }
}

/** The words of one paragraph, heading, item, cell or code block, letter by letter: without spaces, without what marks them up, and with one FORMULA for each formula. */
export interface Words {
  readonly text: string
  /** Where each of these letters begins and ends in the source. */
  readonly from: readonly number[]
  readonly to: readonly number[]
}

export const FORMULA = "\uFFFC"
/** Marks words up, or is drawn in another way than it is written: "Page#Part" as "Page > Part". Counts neither in the source nor in the drawing. */
const MARKUP = /[\s*_~=`\\#<>[\]|&]/
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/gi

const markup = new RegExp(MARKUP, "g")

export const isLetter = (text: string, at: number): boolean => !MARKUP.test(text[at]!)
export const letters = (text: string): string => text.replace(markup, "")

export function wordsOf(tree: MarkdownTree): readonly Words[] {
  const { text } = tree, all: Words[] = []
  for (const block of tree.blocks()) {
    const spans = tree.shown(block)
    if (!spans.length) continue
    const start = spans[0]!.from, literal = block.kind === "code" || block.kind === "formula"
    /** Stands among the words and isn't drawn as these words. */
    const others: (Span & { readonly kind?: string })[] = literal ? [] : [
      ...tree.inline(block).filter(part => part.kind === "formula" || part.kind === "footnote" || ("embed" in part && part.embed)),
      ...tree.literals(block).filter(({ from }) => text[from] === "<"),
      ...Array.from(text.slice(start, spans.at(-1)!.to).matchAll(ENTITY), ({ index, 0: { length } }) => ({ from: start + index, to: start + index + length })),
    ].sort((a, b) => a.from - b.from)
    if (block.kind === "formula") others.push({ kind: "formula", ...spans[0]! })
    const from: number[] = [], to: number[] = []
    let words = "", next = 0
    const say = (letter: string, start: number, end: number) => { words += letter; from.push(start); to.push(end) }
    for (const span of spans) for (let at = span.from; at < span.to; at++) {
      while (next < others.length && others[next]!.to <= at) next++
      const other = others[next]
      if (other && other.from <= at) {
        if (other.kind === "formula") say(FORMULA, other.from, other.to)
        at = other.to - 1
      } else if (isLetter(text, at)) say(text[at]!, at, at + 1)
    }
    if (words) all.push({ text: words, from, to })
  }
  return all
}

/** Which letters of these words stand in the span, from the first to before the last. */
export const lettersIn = ({ from, to }: Words, span: Span): Span => ({ from: firstFrom(to, span.from + 1), to: firstFrom(from, span.to) })
