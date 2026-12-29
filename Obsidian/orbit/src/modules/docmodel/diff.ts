import type { Change } from "../../shared/markdown/tree.ts"
import { FileText } from "../../shared/markdown/text.ts"

export function minimalChange(before: string, after: string): Change {
  let head = 0, tail = 0
  while (head < before.length && head < after.length && before.charCodeAt(head) === after.charCodeAt(head)) head++
  while (tail < before.length - head && tail < after.length - head && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++
  const low = (code: number) => (code & 0xfc00) === 0xdc00
  if (head && low(before.charCodeAt(head))) head--
  if (tail && low(before.charCodeAt(before.length - tail))) tail--
  return { from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) }
}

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
  const push = (aStart: number, aEnd: number, bStart: number, bEnd: number) => {
    const aFrom = a.offsets[aStart]!, was = before.slice(aFrom, a.offsets[aEnd]!), now = after.slice(b.offsets[bStart]!, b.offsets[bEnd]!)
    if (was === now) return
    const { from, to, insert } = minimalChange(was, now)
    out.push({ from: aFrom + from, to: aFrom + to, insert })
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
export function fileWith(raw: string, was: string, changes: readonly Change[], text: string): string | null {
  const file = new FileText(raw), next = file.text === was ? file.with(changes) : file.with(diffChanges(file.text, text))
  return new FileText(next).text === text ? next : null
}
