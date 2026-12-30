import type { Inline, Span } from "./tree.ts"
import type { Entry, Work } from "./source.ts"

export interface InlineContent {
  parts: Inline[]
  literals: Span[]
  plain: string
  /** Where the characters of `plain` stand in the source. */
  shown: Span[]
}

function escaped(text: string, at: number): boolean {
  let count = 0
  while (at > count && text[at - 1 - count] === "\\") count++
  return (count & 1) === 1
}

export function codeEnds(text: string, mode: "spans" | "candidates" = "spans"): Map<number, number> {
  const ends = new Map<number, number>()
  if (!text.includes("`")) return ends
  const byWidth = new Map<number, number[]>()
  const runs: { index: number; openIndex: number; openWidth: number }[] = []
  for (let i = 0; i < text.length; ) {
    if (text[i] !== "`") {
      i++
      continue
    }
    let j = i + 1
    while (j < text.length && text[j] === "`") j++
    const width = j - i
    let list = byWidth.get(width)
    if (!list) byWidth.set(width, (list = []))
    list.push(i)
    const odd = escaped(text, i)
    runs.push({ index: i, openIndex: odd ? i + 1 : i, openWidth: odd ? width - 1 : width })
    i = j
  }
  const cursor = new Map<number, number>()
  let pos = 0
  for (const run of runs) {
    if (run.openIndex < pos || run.openWidth <= 0) continue
    const list = byWidth.get(run.openWidth)
    if (!list) continue
    let c = cursor.get(run.openWidth) ?? 0
    while (c < list.length && list[c]! <= run.index) c++
    cursor.set(run.openWidth, c)
    if (c < list.length) {
      const end = list[c]! + run.openWidth
      ends.set(run.openIndex, end)
      if (mode === "spans") pos = end
    }
  }
  return ends
}

interface HtmlLimits {
  noDoubleQuote: number
  noSingleQuote: number
}

interface HtmlTag {
  readonly end: number
  readonly name: string
  readonly close: boolean
  readonly selfClosing: boolean
}

interface CodeTag {
  readonly openEnd: number
  readonly closeStart: number
  readonly end: number
}

const isWs = (c: string | undefined): boolean => c === " " || c === "\t" || c === "\n" || c === "\r"
const isAsciiLetter = (c: string | undefined): boolean =>
  c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"))
const isTagNameChar = (c: string | undefined): boolean =>
  isAsciiLetter(c) || (c !== undefined && ((c >= "0" && c <= "9") || c === "-"))
const isAttrStart = (c: string | undefined): boolean => isAsciiLetter(c) || c === "_" || c === ":"
const isAttrChar = (c: string | undefined): boolean =>
  isAttrStart(c) || (c !== undefined && ((c >= "0" && c <= "9") || c === "." || c === "-"))
const isUnquotedAttrChar = (c: string | undefined): boolean =>
  c !== undefined && !isWs(c) && c !== '"' && c !== "'" && c !== "=" && c !== "<" && c !== ">" && c !== "`"

function htmlTagAt(text: string, i: number, limits: HtmlLimits, work: Work): HtmlTag | null {
  const len = text.length
  if (i + 2 >= len || text[i] !== "<") return null
  if (text[i + 1] === "/") {
    if (!isAsciiLetter(text[i + 2])) return null
    let j = i + 3
    while (j < len && isTagNameChar(text[j])) j++
    const name = text.slice(i + 2, j).toLowerCase()
    while (j < len && isWs(text[j])) j++
    if (text[j] !== ">") return null
    work.steps += j - i
    return { end: j + 1, name, close: true, selfClosing: false }
  }
  if (!isAsciiLetter(text[i + 1])) return null
  let j = i + 2
  while (j < len && isTagNameChar(text[j])) j++
  const name = text.slice(i + 1, j).toLowerCase()
  while (j < len) {
    const wsStart = j
    while (j < len && isWs(text[j])) j++
    if (j >= len) return null
    const ch = text[j]
    if (ch === ">") {
      work.steps += j - i
      return { end: j + 1, name, close: false, selfClosing: false }
    }
    if (ch === "/" && text[j + 1] === ">") {
      work.steps += j + 1 - i
      return { end: j + 2, name, close: false, selfClosing: true }
    }
    if (j === wsStart || !isAttrStart(ch)) return null
    j++
    while (j < len && isAttrChar(text[j])) j++
    const afterName = j
    while (j < len && isWs(text[j])) j++
    if (text[j] === "=") {
      j++
      while (j < len && isWs(text[j])) j++
      const q = text[j]
      if (q === '"') {
        if (j >= limits.noDoubleQuote) return null
        const close = text.indexOf('"', j + 1)
        if (close < 0) {
          limits.noDoubleQuote = Math.min(limits.noDoubleQuote, j)
          return null
        }
        j = close + 1
      } else if (q === "'") {
        if (j >= limits.noSingleQuote) return null
        const close = text.indexOf("'", j + 1)
        if (close < 0) {
          limits.noSingleQuote = Math.min(limits.noSingleQuote, j)
          return null
        }
        j = close + 1
      } else {
        const valStart = j
        while (j < len && isUnquotedAttrChar(text[j])) j++
        if (j === valStart) return null
      }
    } else {
      j = afterName
    }
  }
  return null
}

interface InlineSpans {
  readonly code: ReadonlyMap<number, number>
  readonly formulas: ReadonlyMap<number, number>
  readonly comments: ReadonlyMap<number, number>
  readonly brackets: ReadonlyMap<number, number>
  readonly codeTags: ReadonlyMap<number, CodeTag>
  readonly htmlTags: ReadonlyMap<number, number>
  wikiEnd(start: number): number
  linkAfter(after: number):
    | { kind: "link"; end: number; value: ReturnType<typeof destination> }
    | { kind: "reference"; end: number; reference: string | null }
}

export function spansIn(text: string, work: Work = { steps: 0, blocks: 0, characters: 0 }): InlineSpans {
  const code = new Map<number, number>(), formulas = new Map<number, number>(), comments = new Map<number, number>()
  const brackets = new Map<number, number>()
  const codeTags = new Map<number, CodeTag>()
  const htmlTags = new Map<number, number>()
  const btByWidth = new Map<number, number[]>()
  const ddClosers: number[] = []
  const dClosers: number[] = []
  const pctClosers: number[] = []
  const htmlClosers: number[] = []
  const codeClosers: { from: number; to: number }[] = []
  const preClosers: { from: number; to: number }[] = []
  if (/[`$%<]/.test(text)) {
    for (let i = 0; i < text.length; ) {
      const c = text[i]!
      if (c === "`") {
        let j = i + 1
        while (j < text.length && text[j] === "`") j++
        const width = j - i
        let list = btByWidth.get(width)
        if (!list) btByWidth.set(width, (list = []))
        list.push(i)
        i = j
        continue
      }
      if (c === "$") {
        if (!escaped(text, i)) {
          if (text[i + 1] === "$") ddClosers.push(i)
          if (i > 0) {
            const prev = text[i - 1]!
            const next = text[i + 1]
            if (prev !== " " && prev !== "\t" && !(next !== undefined && next >= "0" && next <= "9")) dClosers.push(i)
          }
        }
      } else if (c === "%" && text[i + 1] === "%") {
        pctClosers.push(i)
      } else if (c === "-" && text[i + 1] === "-" && text[i + 2] === ">") {
        htmlClosers.push(i)
      } else if (c === "<" && text[i + 1] === "/") {
        const lower4 = text.slice(i + 2, i + 6).toLowerCase()
        if (lower4 === "code" || lower4.startsWith("pre")) {
          const nameLen = lower4 === "code" ? 4 : 3
          let j = i + 2 + nameLen
          while (j < text.length && isWs(text[j])) j++
          if (text[j] === ">") {
            ;(nameLen === 4 ? codeClosers : preClosers).push({ from: i, to: j + 1 })
            i = j + 1
            continue
          }
        }
      }
      i++
    }
  }
  const btCursor = new Map<number, number>()
  const htmlLimits: HtmlLimits = { noDoubleQuote: Infinity, noSingleQuote: Infinity }
  let ddCursor = 0,
    dCursor = 0,
    pctCursor = 0,
    htmlCursor = 0,
    codeCursor = 0,
    preCursor = 0
  const square: number[] = [],
    round: number[] = []
  for (let i = 0; i < text.length; i++) {
    work.steps++
    const c = text[i]!
    if (c === "\\") {
      i++
      continue
    }
    if (c === "`") {
      let j = i + 1
      while (j < text.length && text[j] === "`") j++
      const width = j - i
      const list = btByWidth.get(width)
      if (list) {
        let cur = btCursor.get(width) ?? 0
        while (cur < list.length && list[cur]! <= i) cur++
        btCursor.set(width, cur)
        if (cur < list.length) {
          const end = list[cur]! + width
          code.set(i, end)
          i = end - 1
          continue
        }
      }
      i = j - 1
      continue
    }
    if (c === "$") {
      if (text[i + 1] === "$") {
        while (ddCursor < ddClosers.length && ddClosers[ddCursor]! < i + 2) ddCursor++
        if (ddCursor < ddClosers.length) {
          const end = ddClosers[ddCursor]! + 2
          formulas.set(i, end)
          i = end - 1
        }
        continue
      }
      const next = text[i + 1]
      if (next !== undefined && next !== " " && next !== "\t") {
        while (dCursor < dClosers.length && dClosers[dCursor]! <= i) dCursor++
        if (dCursor < dClosers.length) {
          const end = dClosers[dCursor]! + 1
          formulas.set(i, end)
          i = end - 1
        }
      }
      continue
    }
    if (c === "%" && text[i + 1] === "%") {
      while (pctCursor < pctClosers.length && pctClosers[pctCursor]! < i + 2) pctCursor++
      if (pctCursor < pctClosers.length) {
        const end = pctClosers[pctCursor]! + 2
        comments.set(i, end)
        i = end - 1
      } else i++
      continue
    }
    if (c === "<") {
      if (text.startsWith("<!--", i)) {
        while (htmlCursor < htmlClosers.length && htmlClosers[htmlCursor]! < i + 4) htmlCursor++
        if (htmlCursor < htmlClosers.length) {
          const end = htmlClosers[htmlCursor]! + 3
          comments.set(i, end)
          i = end - 1
        } else i += 3
        continue
      }
      const tag = htmlTagAt(text, i, htmlLimits, work)
      if (tag) {
        if (!tag.close && !tag.selfClosing && (tag.name === "code" || tag.name === "pre")) {
          const closers = tag.name === "code" ? codeClosers : preClosers
          let cur = tag.name === "code" ? codeCursor : preCursor
          while (cur < closers.length && closers[cur]!.from < tag.end) cur++
          if (tag.name === "code") codeCursor = cur
          else preCursor = cur
          if (cur < closers.length) {
            const closer = closers[cur]!
            codeTags.set(i, { openEnd: tag.end, closeStart: closer.from, end: closer.to })
          }
        }
        htmlTags.set(i, tag.end)
        i = tag.end - 1
        continue
      }
    }
    if (c === "[") square.push(i)
    else if (c === "(") round.push(i)
    else if (c === "]" && square.length) brackets.set(square.pop()!, i + 1)
    else if (c === ")" && round.length) brackets.set(round.pop()!, i + 1)
  }
  let nextWikiClose = -2,
    nextWikiOpen = -2,
    nextNl = -2,
    nextCr = -2
  const wikiEnd = (start: number): number => {
    const content = start + 2
    if (nextWikiClose !== -1 && nextWikiClose < content) nextWikiClose = text.indexOf("]]", content)
    if (nextWikiClose <= content) return 0
    if (nextNl !== -1 && nextNl < content) nextNl = text.indexOf("\n", content)
    if (nextNl !== -1 && nextNl < nextWikiClose) return 0
    if (nextCr !== -1 && nextCr < content) nextCr = text.indexOf("\r", content)
    if (nextCr !== -1 && nextCr < nextWikiClose) return 0
    if (nextWikiOpen !== -1 && nextWikiOpen < content) nextWikiOpen = text.indexOf("[[", content)
    if (nextWikiOpen !== -1 && nextWikiOpen < nextWikiClose) return 0
    return nextWikiClose + 2
  }
  return {
    code, formulas, comments, brackets, codeTags, htmlTags, wikiEnd,
    linkAfter(after) {
      const end = brackets.get(after)
      if (end && text[after] === "(") return { kind: "link", end, value: destination(text.slice(after + 1, end - 1)) }
      const full = end && text[after] === "[" ? end : after
      return { kind: "reference", end: full, reference: full > after + 2 ? text.slice(after + 1, full - 1) : null }
    },
  }
}

export function destination(raw: string): { address: string; title: string | null } | null {
  const match = /^(?:<([^<>\r\n]*)>|([^\s<>]*))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))?$/.exec(raw.trim())
  if (!match) return null
  return { address: match[1] ?? match[2]!, title: match[3] ?? match[4] ?? match[5] ?? null }
}

/** What a tag may consist of, for whoever looks for tags outside of a parsed note too. */
export const tagName = "(?:[a-zA-Z\\d_/-]|[^\\x00-\\x7f\\u2000-\\u206f\\s])+"
function sticky(pattern: RegExp) {
  return (text: string, at: number) => {
    pattern.lastIndex = at
    return pattern.exec(text)
  }
}

const tagAt = sticky(new RegExp(`#(${tagName})`, "uy"))
const urlAt = sticky(/(?:https?:\/\/|mailto:|obsidian:\/\/|ftp:\/\/|www\.)[^\s<>\[\]"`]+/iy)
const delimiterAt = sticky(/\*\*?|__?|==|~~/y)
const punctuation = /[.,!?:;，。；：！？]/
const word = /[\p{L}\p{N}_]/u

function addressEnd(text: string, i: number): number {
  const match = urlAt(text, i)
  if (!match) return i
  let end = i + match[0].length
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

export interface TrailingId {
  value: string
  caret: number
  hideFrom: number
}

export function findTrailingId(text: string, skipEnd = -1): TrailingId | null {
  let end = text.length
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) end--
  let start = end
  while (start > 0 && /[A-Za-z0-9-]/.test(text[start - 1]!)) start--
  if (start === end || start === 0 || text[start - 1] !== "^") return null
  const caret = start - 1
  if (caret > 0 && caret !== skipEnd) {
    const before = text[caret - 1]!
    if (before !== " " && before !== "\t" && before !== "\n" && before !== "\r") return null
  }
  let hideFrom = caret
  while (hideFrom > 0 && (text[hideFrom - 1] === " " || text[hideFrom - 1] === "\t")) hideFrom--
  if (hideFrom > 0 && (text[hideFrom - 1] === "\n" || text[hideFrom - 1] === "\r")) {
    hideFrom--
    if (hideFrom > 0 && text[hideFrom] === "\n" && text[hideFrom - 1] === "\r") hideFrom--
  }
  return { value: text.slice(start, end), caret, hideFrom }
}

export function readInline(
  text: string,
  base: number,
  work: Work,
  defined: (id: string) => boolean,
  entry: Entry,
): InlineContent {
  const parts: Inline[] = [],
    literals: Span[] = []
  if (!entry.skips && !/[\\`$%<\[\]#*_~=^]|:\/\/|www\.|mailto:/i.test(text)) return { parts, literals, plain: text, shown: text ? [{ from: base, to: base + text.length }] : [] }
  const { code, formulas, comments, brackets, codeTags, htmlTags, wikiEnd, linkAfter } = spansIn(text, work)
  const opened = new Map<string, number>()
  const replace = new Map<number, { end: number; value: string }>()
  const jumps = new Map<number, number>()
  const span = (i: number, end: number) => ({ from: base + i, to: base + end })
  const hide = (i: number, end: number, value = "") => replace.set(i, { end, value })
  if (entry.block.kind === "paragraph" && entry.skips) {
    for (const skip of entry.skips) hide(skip.from - entry.from, skip.to - entry.from, "\n")
  }
  const lastSkip = entry.block.kind === "paragraph" ? entry.skips?.at(-1) : undefined
  const skipEnd = lastSkip ? lastSkip.to - entry.from : -1
  const id = findTrailingId(text, skipEnd)
  if (id) {
    let hideAt = id.hideFrom
    if (lastSkip && skipEnd >= hideAt && skipEnd <= id.caret) {
      hideAt = lastSkip.from - entry.from
    }
    hide(hideAt, text.length)
  }
  const lastBracket = text.lastIndexOf("]")
  for (let i = 0; i < text.length;) {
    const c = text[i]!
    const jump = c === "]" ? jumps.get(i) : undefined
    if (jump !== undefined) {
      i = jump
      continue
    }
    work.steps++
    if (c === "\\" && i + 1 < text.length) {
      hide(i, i + 1)
      i += 2
      continue
    }
    if (c === "`" || c === "$" || text.startsWith("%%", i) || text.startsWith("<!--", i)) {
      const kind = c === "`" ? "code" : c === "$" ? "formula" : "comment"
      let j = i + 1
      if (c === "`") while (text[j] === "`") j++
      else if (c === "$" && text[j] === "$") j++
      else if (c === "%") j = i + 2
      else if (c === "<") j = i + 4
      const end = (kind === "code" ? code : kind === "formula" ? formulas : comments).get(i) ?? 0
      if (end > i) {
        parts.push({ kind, ...span(i, end) })
        literals.push(span(i, end))
        hide(i, end, kind === "comment" ? "" : text.slice(j, end - (j - i)))
        i = end
      } else i = c === "$" ? i + 1 : j
      continue
    }
    if (c === "<") {
      const codeTag = codeTags.get(i)
      if (codeTag) {
        literals.push(span(i, codeTag.end))
        i = codeTag.openEnd
        continue
      }
      const tagEnd = htmlTags.get(i)
      if (tagEnd) {
        literals.push(span(i, tagEnd))
        i = tagEnd
        continue
      }
    }
    if (c === "[" || ((c === "!" || c === "^") && text[i + 1] === "[")) {
      const embed = c === "!"
      const start = c === "[" ? i : i + 1
      if (c !== "^" && text[start + 1] === "[") {
        const end = wikiEnd(start)
        if (end) {
          const raw = text.slice(start + 2, end - 2)
          const link = wiki(raw)
          parts.push({ kind: "wikilink", embed, ...link, ...span(i, end) })
          const pipe = raw.indexOf("|")
          literals.push(span(start + 2, pipe < 0 ? end - 2 : start + 2 + pipe))
          hide(i, end, link.alias ?? raw)
          i = end
          continue
        }
      }
      const after = brackets.get(start)
      if (!after || start >= lastBracket) {
        i = start + 1
        continue
      }
      let end = after
      if (c === "^") {
        const label = text.slice(start + 1, after - 1)
        parts.push({ kind: "footnote", label, inline: true, ...span(i, end) })
        hide(i, start + 1)
        hide(after - 1, after)
        i = start + 1
        continue
      }
      const tail = text[start + 1] === "^" ? null : linkAfter(after)
      if (!tail) {
        const label = text.slice(start + 2, after - 1)
        parts.push({ kind: "footnote", label, inline: false, ...span(i, end) })
        hide(i, end, label)
      } else if (tail.kind === "link") {
        end = tail.end
        work.steps += end - after
        const value = tail.value
        if (!value) {
          i = end
          continue
        }
        const label = text.slice(start + 1, after - 1)
        parts.push({ kind: "link", embed, label, ...value, ...span(i, end) })
        literals.push(span(after + 1, end - 1))
        if (!embed) {
          hide(i, start + 1)
          hide(after - 1, end)
          jumps.set(after - 1, end)
          i = start + 1
          continue
        }
        hide(i, end, label)
      } else {
        const full = tail.end !== after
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
        end = tail.end
        const reference = tail.reference ?? label
        parts.push({ kind: "reference", embed, label, reference, ...span(i, end) })
        if (full) literals.push(span(after + 1, end - 1))
        if (!embed) {
          hide(i, start + 1)
          hide(after - 1, end)
          jumps.set(after - 1, end)
          i = start + 1
          continue
        }
        hide(i, end, label)
      }
      i = end
      continue
    }
    if (
      c === "#" &&
      (!i ||
        /[\s\[*_~]/.test(text[i - 1]!) ||
        (text[i - 1] === "=" && text[i - 2] === "=") ||
        parts.at(-1)?.to === base + i)
    ) {
      const match = tagAt(text, i)
      if (match && /[^0-9]/.test(match[1]!)) {
        const end = i + match[0].length
        parts.push({ kind: "tag", name: match[1]!, ...span(i, end) })
        i = end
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
      const mark = delimiterAt(text, i)?.[0]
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
  const pieces = [],
    shown: Span[] = []
  const show = (from: number, to: number) => {
    if (to > from) shown.push(span(from, to))
  }
  let start = 0
  for (let i = 0; i < text.length && replace.size;) {
    const sub = replace.get(i)
    if (!sub) {
      i++
      continue
    }
    pieces.push(text.slice(start, i), sub.value)
    show(start, i)
    const at = sub.value.trim() ? text.lastIndexOf(sub.value, sub.end - sub.value.length) : -1
    if (at >= i) show(at, at + sub.value.length)
    i = start = sub.end
  }
  pieces.push(text.slice(start))
  show(start, text.length)
  return { parts, literals, plain: pieces.join(""), shown }
}
