import type { Inline, Span } from "./tree.ts"
import type { Entry, Work } from "./source.ts"

export interface InlineContent {
  parts: Inline[]
  literals: Span[]
  plain: string
}

export function codeEnds(text: string): Map<number, number> {
  const ends = new Map<number, number>(),
    previous = new Map<number, number>()
  for (const run of text.matchAll(/\\[\s\S]|`+/g)) {
    if (run[0][0] !== "`") continue
    const width = run[0].length
    const start = previous.get(width)
    if (start !== undefined) ends.set(start, run.index! + width)
    previous.set(width, run.index!)
  }
  return ends
}

function pairs(text: string, work: Work) {
  const ends = codeEnds(text)
  const last = new Map<string, number>()
  for (const token of text.matchAll(/\\[\s\S]|\$\$?|%%|<!--|-->/g)) {
    const mark = token[0]
    if (mark[0] === "\\") continue
    const open = last.get(mark === "-->" ? "<!--" : mark)
    if (open !== undefined && mark !== "<!--") ends.set(open, token.index! + mark.length)
    if (mark !== "<!--" && mark !== "-->") last.set(mark, token.index!)
    else if (mark === "<!--" && !last.has(mark)) last.set(mark, token.index!)
    else if (mark === "-->") last.delete("<!--")
  }
  const square: number[] = [],
    round: number[] = []
  for (let i = 0; i < text.length; i++) {
    work.steps++
    const c = text[i]
    if (c === "\\") {
      i++
      continue
    }
    const end = ends.get(i)
    if (end) {
      i = end - 1
      continue
    }
    if (c === "[") square.push(i)
    if (c === "(") round.push(i)
    if (c === "]" && square.length) ends.set(square.pop()!, i + 1)
    if (c === ")" && round.length) ends.set(round.pop()!, i + 1)
  }
  return ends
}

export function destination(raw: string): { address: string; title: string | null } | null {
  const match = /^(?:<([^<>\r\n]*)>|([^\s<>]*))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))?$/.exec(raw.trim())
  if (!match) return null
  return { address: match[1] ?? match[2]!, title: match[3] ?? match[4] ?? match[5] ?? null }
}

const tag = /#((?:[a-zA-Z\d_/-]|[^\x00-\x7f\u2000-\u206f\s])+)/uy
const url = /(?:https?:\/\/|mailto:|obsidian:\/\/|ftp:\/\/|www\.)[^\s<>\[\]"`]+/iy
const delimiters = /\*\*?|__?|==|~~/y
const punctuation = /[.,!?:;，。；：！？]/
const word = /[\p{L}\p{N}_]/u

function addressEnd(text: string, i: number): number {
  url.lastIndex = i
  if (!url.test(text)) return i
  let end = url.lastIndex
  let balance = 0
  for (let j = i; j < end; j++) {
    if (text[j] === "(") balance++
    if (text[j] === ")") balance--
  }
  while (end > i) {
    const last = text[end - 1]!
    if (last === ")" && balance < 0) balance++
    else if (!punctuation.test(last)) break
    end--
  }
  return end
}

function wiki(value: string) {
  const pipe = value.indexOf("|")
  const path = (pipe < 0 ? value : value.slice(0, pipe).replace(/\\$/, "")).trim()
  const alias = pipe < 0 ? null : value.slice(pipe + 1)
  const hash = path.indexOf("#")
  const target = hash < 0 ? path : path.slice(0, hash)
  const part = hash < 0 ? null : path.slice(hash + 1)
  const block = part?.startsWith("^") ? part.slice(1) : null
  return { target, heading: block === null ? part : null, block, alias }
}

export const trailingId = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/

export function readInline(
  text: string,
  base: number,
  work: Work,
  defined: (id: string) => boolean,
  entry: Entry,
): InlineContent {
  const parts: Inline[] = [],
    literals: Span[] = []
  if (!entry.skips && !/[\\`$%<\[\]#*_~=^]|:\/\/|www\.|mailto:/i.test(text)) return { parts, literals, plain: text }
  const ends = pairs(text, work)
  const opened = new Map<string, number>()
  const replace = new Map<number, { end: number; value: string }>()
  const span = (i: number, end: number) => ({ from: base + i, to: base + end })
  const hide = (i: number, end: number, value = "") => replace.set(i, { end, value })
  if (entry.block.kind === "paragraph" && entry.skips) {
    for (const skip of entry.skips) hide(skip.from - entry.from, skip.to - entry.from, "\n")
  }
  const id = trailingId.exec(text)
  if (id) hide(id.index, text.length)
  const lastBracket = text.lastIndexOf("]")
  for (let i = 0; i < text.length;) {
    work.steps++
    const c = text[i]!
    if (c === "\\" && i + 1 < text.length) {
      hide(i, i + 1)
      i += 2
      continue
    }
    if (c === "`" || c === "$" || text.startsWith("%%", i) || text.startsWith("<!--", i)) {
      const kind = c === "`" ? "code" : c === "$" ? "formula" : "comment"
      let j = i + 1
      if (c === "`") while (text[j] === "`") j++
      if (c === "$" && text[j] === "$") j++
      const end = ends.get(i) ?? (kind === "comment" ? text.length : 0)
      if (end > i) {
        parts.push({ kind, ...span(i, end) })
        literals.push(span(i, end))
        hide(i, end, kind === "comment" ? "" : text.slice(j, end - (j - i)))
        i = end
      } else i = j
      continue
    }
    if (c === "[" || ((c === "!" || c === "^") && text[i + 1] === "[")) {
      const embed = c === "!"
      const start = c === "[" ? i : i + 1
      const after = ends.get(start)
      if (!after || start >= lastBracket) {
        i = start + 1
        continue
      }
      let end = after
      if (c === "^" || text[start + 1] === "^") {
        const label = text.slice(start + (c === "^" ? 1 : 2), after - 1)
        parts.push({ kind: "footnote", label, inline: c === "^", ...span(i, end) })
        hide(i, end, label)
      } else if (text[start + 1] === "[" && ends.get(start + 1) === after - 1) {
        const raw = text.slice(start + 2, after - 2)
        const link = wiki(raw)
        parts.push({ kind: "wikilink", embed, ...link, ...span(i, end) })
        const pipe = raw.indexOf("|")
        literals.push(span(start + 2, pipe < 0 ? after - 2 : start + 2 + pipe))
        hide(i, end, link.alias ?? raw)
      } else if (text[after] === "(" && ends.has(after)) {
        end = ends.get(after)!
        work.steps += end - after
        const value = destination(text.slice(after + 1, end - 1))
        if (!value) {
          i = end
          continue
        }
        const label = text.slice(start + 1, after - 1)
        parts.push({ kind: "link", embed, label, ...value, ...span(i, end) })
        literals.push(span(after + 1, end - 1))
        hide(i, end, label)
      } else {
        const full = text[after] === "[" && ends.has(after)
        const nested = text.indexOf("[", start + 1)
        if (!full && ((nested >= 0 && nested < after) || after - start > 1001)) {
          i = start + 1
          continue
        }
        const label = text.slice(start + 1, after - 1)
        if (!full && !defined(label)) {
          i = start + 1
          continue
        }
        if (full) end = ends.get(after)!
        const reference = full && end > after + 2 ? text.slice(after + 1, end - 1) : label
        parts.push({ kind: "reference", embed, label, reference, ...span(i, end) })
        if (full) literals.push(span(after + 1, end - 1))
        hide(i, end, label)
      }
      i = end
      continue
    }
    if (c === "#" && (!i || /[\s\[*_~]/.test(text[i - 1]!) || parts.at(-1)?.to === base + i)) {
      tag.lastIndex = i
      const match = tag.exec(text)
      if (match && /[^0-9]/.test(match[1]!)) {
        parts.push({ kind: "tag", name: match[1]!, ...span(i, tag.lastIndex) })
        i = tag.lastIndex
        continue
      }
    }
    if (/[hfowm]/i.test(c) && !word.test(text[i - 1] ?? "")) {
      const end = addressEnd(text, i)
      if (end > i) {
        parts.push({ kind: "address", address: text.slice(i, end), ...span(i, end) })
        literals.push(span(i, end))
        i = end
        continue
      }
    }
    if ("*_~=".includes(c)) {
      delimiters.lastIndex = i
      const mark = delimiters.exec(text)?.[0]
      if (mark && !(c === "_" && word.test(text[i - 1] ?? "") && word.test(text[i + mark.length] ?? ""))) {
        const start = opened.get(mark),
          end = i + mark.length
        if (start !== undefined && start + mark.length < i && !/\s/.test(text[i - 1]!)) {
          if (mark === "==") parts.push({ kind: "highlight", ...span(start, end) })
          else
            parts.push({
              kind: "emphasis",
              style: mark === "~~" ? "strike" : mark.length === 2 ? "bold" : "italic",
              ...span(start, end),
            })
          hide(start, start + mark.length)
          hide(i, end)
          opened.delete(mark)
        } else if (!/\s/.test(text[end] ?? "")) opened.set(mark, i)
        i = end
        continue
      }
    }
    i++
  }
  const pieces = []
  let start = 0
  for (let i = 0; i < text.length && replace.size;) {
    const sub = replace.get(i)
    if (!sub) {
      i++
      continue
    }
    pieces.push(text.slice(start, i), sub.value)
    i = start = sub.end
  }
  pieces.push(text.slice(start))
  return { parts, literals, plain: pieces.join("") }
}
