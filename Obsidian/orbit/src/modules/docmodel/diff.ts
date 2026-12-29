import { minimalChange, type Change } from "../../shared/markdown/tree.ts"
import { areSafeChanges, FileText } from "../../shared/markdown/text.ts"

export { minimalChange }

function splitLines(text: string): { readonly lines: string[]; readonly offsets: number[] } {
  const lines: string[] = [], offsets: number[] = []
  let at = 0
  while (at < text.length) {
    offsets.push(at)
    const nl = text.indexOf("\n", at)
    if (nl < 0) { lines.push(text.slice(at)); at = text.length }
    else { lines.push(text.slice(at, nl + 1)); at = nl + 1 }
  }
  offsets.push(text.length)
  return { lines, offsets }
}

/** Leaves out every line that both texts have, so that their line ends in the file stay as they are. */
export function diffChanges(before: string, after: string): Change[] {
  if (before === after) return []
  const a = splitLines(before), b = splitLines(after)
  let head = 0, tail = 0
  while (head < a.lines.length && head < b.lines.length && a.lines[head] === b.lines[head]) head++
  while (tail < a.lines.length - head && tail < b.lines.length - head && a.lines[a.lines.length - 1 - tail] === b.lines[b.lines.length - 1 - tail]) tail++
  const aMid = a.lines.slice(head, a.lines.length - tail), bMid = b.lines.slice(head, b.lines.length - tail)
  const m = aMid.length, n = bMid.length, out: Change[] = []
  const change = (aStart: number, aEnd: number, bStart: number, bEnd: number) => {
    const aFrom = a.offsets[aStart]!, was = before.slice(aFrom, a.offsets[aEnd]!), now = after.slice(b.offsets[bStart]!, b.offsets[bEnd]!)
    if (was === now) return
    const { from, to, insert } = minimalChange(was, now)
    out.push({ from: aFrom + from, to: aFrom + to, insert })
  }
  const push = (aStart: number, aEnd: number, bStart: number, bEnd: number) => {
    if (aEnd - aStart !== bEnd - bStart) return change(aStart, aEnd, bStart, bEnd)
    for (let i = 0; i < aEnd - aStart; i++) change(aStart + i, aStart + i + 1, bStart + i, bStart + i + 1)
  }
  if (!m || !n || m * n > 160_000) { push(head, a.lines.length - tail, head, b.lines.length - tail); return out }
  const longest = new Int32Array((m + 1) * (n + 1)), width = n + 1
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      longest[i * width + j] = aMid[i] === bMid[j] ? longest[(i + 1) * width + (j + 1)]! + 1 : Math.max(longest[(i + 1) * width + j]!, longest[i * width + (j + 1)]!)
  let i = 0, j = 0, hi = 0, hj = 0
  while (i < m && j < n) {
    if (aMid[i] === bMid[j]) {
      if (i > hi || j > hj) push(head + hi, head + i, head + hj, head + j)
      i++; j++; hi = i; hj = j
    } else if (longest[(i + 1) * width + j]! >= longest[i * width + (j + 1)]!) i++
    else j++
  }
  if (m > hi || n > hj) push(head + hi, head + m, head + hj, head + n)
  return out
}

/** The file with these changes, byte for byte the old one everywhere else. null: it would not read as that text. */
export function fileWith(raw: string, was: string, changes: readonly Change[], text: string, undo?: readonly Change[], receipt = false) {
  const file = new FileText(raw)
  if (undo && (file.text !== was || !areSafeChanges(was, undo))) return null
  const exact = file.text !== was ? diffChanges(file.text, text) : undo ?? changes.flatMap(change => {
    const { from, to, insert } = change
    if (from === to || !insert.includes("\n")) return [change]
    return diffChanges(was.slice(from, to), insert).map(part => ({ from: from + part.from, to: from + part.to, insert: part.insert }))
  })
  const next = file.with(exact, undo ? "original" : "local")
  if (new FileText(next).text !== text) return null
  const needsEnds = raw.includes("\r") && exact.some(({ from, to, insert }) => insert.includes("\n") || was.slice(from, to).includes("\n"))
  const back = needsEnds || receipt ? file.inverse(exact) : null
  return { raw: next, ...(needsEnds && back && { undo: back }), ...(receipt && back && { rawBack: back }) }
}
