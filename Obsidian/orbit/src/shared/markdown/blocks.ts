import { codeEnds, destination } from "./inline.ts"
import { Entry, Input, Interior, cut, end, quoteContinuation } from "./source.ts"
import type { Line, Lines, Work } from "./source.ts"
import type { Alignment } from "./tree.ts"

const blank = /^[ \t]*$/
const lead = /^(?: {1,3}\t[ \t]*| {0,3})/
const heading = /^(?: {0,3}| {1,3}\t[ \t]*)(#{1,6})(?:[ \t]+|$)/
const underline = /^(=+|-+)$/
const quote = /^(?: {0,3}| {1,3}\t[ \t]*)> ?/
const callout = /^\[!([^\]\s]+)\]([+-]?)(?:[ \t]+|$)/
const item = /^( {0,3}| {1,3}\t[ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/
const checkbox = /^\[([^\]])\](?:[ \t]+|$)/
const fence = /^(?: {0,3}| {1,3}\t[ \t]*)(`{3,}|~{3,})(.*)$/
const closingFence = /^ {0,3}(?:`{3,}|~{3,})[ \t]*$/
const footnote = /^(?: {0,3}| {1,3}\t[ \t]*)\[\^([^\]\s]+)\]:[ \t]*/
const definition = /^(?: {0,3}| {1,3}\t[ \t]*)\[([^\]\r\n]+)\]:[ \t]*(.*)$/
const codeIndent = /^(?: {4}|\t)/
const htmlStart =
  /^(?: {0,3}| {1,3}\t[ \t]*)<(?:!--|\?|!\[CDATA\[|![A-Z]|\/?(?:address|article|aside|base|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|nav|noframes|ol|optgroup|option|p|param|pre|script|section|source|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$))/i
const htmlTag = /^(?: {0,3}| {1,3}\t[ \t]*)<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?>[ \t]*$/
export const standalone = /^\s*\^[A-Za-z0-9-]+\s*$/

function trimHeading(raw: string): { start: number; title: string } {
  let start = 0,
    end = raw.length
  while (start < end && (raw[start] === " " || raw[start] === "\t")) start++
  while (end > start && (raw[end - 1] === " " || raw[end - 1] === "\t")) end--
  while (end > start && raw[end - 1] === "#") {
    let k = end
    while (k > start && raw[k - 1] === "#") k--
    if (k === start) {
      end = start
      break
    }
    if (raw[k - 1] === " " || raw[k - 1] === "\t") {
      while (k > start && (raw[k - 1] === " " || raw[k - 1] === "\t")) k--
      end = k
    } else break
  }
  return { start, title: raw.slice(start, end) }
}

function openingFence(text: string): RegExpExecArray | null {
  const match = fence.exec(text)
  return match && !(match[1]![0] === "`" && match[2]!.includes("`")) ? match : null
}

function display(text: string): { kind: "formula" | "comment"; count: number } | null {
  const match = /^ {0,3}(\${2,}|%%)/.exec(text)
  if (!match) return null
  const token = match[1]!
  const ch = token[0]!
  return text.includes(ch, match[0].length) ? null : { kind: ch === "$" ? "formula" : "comment", count: token.length }
}

function thematic(row: Line, work: Work) {
  if (!/^(?: {0,3}| {1,3}\t[ \t]*)([-*_])(?: *\1){2}/.test(row.text)) return false
  if (row.ruleFrom === undefined) {
    let symbol = "",
      i = row.text.length
    while (i) {
      work.steps++
      const c = row.text[i - 1]!
      if (c !== " ") {
        if (symbol && c !== symbol) break
        symbol = c
      }
      i--
    }
    row.ruleFrom = row.from + i
  }
  return row.from + lead.exec(row.text)![0].length >= row.ruleFrom
}

function interrupts(row: Line, context: "item" | "paragraph" | "quote", work: Work, hasNext: boolean): boolean {
  const text = row.text
  if (blank.test(text)) return true
  if (codeIndent.test(text)) {
    if (context === "quote") return true
    if (context !== "item") return false
    const skip = text[0] === "\t" ? 1 : 4
    const rest: Line = { from: row.from + skip, line: row.line, text: text.slice(skip) }
    const t = rest.text
    if (!/^[#>~`%*+_\d-]/.test(t)) return false
    if (item.test(t) || heading.test(t) || !!openingFence(t) || display(t)?.kind === "comment") return true
    return t[0] === "_" && thematic(rest, work)
  }
  if (context === "paragraph" && /^ {1,3}\t/.test(text)) return false
  if (!/^(?: {0,3}| {1,3}\t[ \t]*)[#>~`%$*+_\d<-]/.test(text)) return false
  if (quote.test(text)) return context !== "item"
  const bullet = item.exec(text)
  if (bullet && (context === "item" || bullet[2]!.length === 1 || Number.parseInt(bullet[2]!) === 1)) return true
  const d = display(text)?.kind ?? null
  if (context === "item") return heading.test(text) || thematic(row, work) || !!openingFence(text) || d === "comment"
  return (
    heading.test(text) ||
    thematic(row, work) ||
    !!openingFence(text) ||
    d === "comment" ||
    (d === "formula" && hasNext) ||
    htmlStart.test(text)
  )
}

function indent(text: string, stop = Infinity, initial = 0) {
  let i = 0,
    width = initial
  while (i < text.length && width < stop) {
    if (text[i] === " ") width++
    else if (text[i] === "\t") width += 4 - (width % 4)
    else break
    i++
  }
  return { count: i, width }
}

function cells(row: Line): Line[] {
  const { text } = row,
    result: Line[] = []
  const codes = text.includes("`") ? codeEnds(text) : null
  const left = text.length - text.trimStart().length
  const right = text.trimEnd().length
  let start = text[left] === "|" ? left + 1 : left
  const add = (stop: number) => {
    const raw = text.slice(start, stop)
    result.push({ from: row.from + start + raw.length - raw.trimStart().length, text: raw.trim(), line: row.line })
  }
  for (let i = start; i < right; i++) {
    if (text[i] === "\\") i++
    else if (text[i] === "`" && codes?.has(i)) i = codes.get(i)! - 1
    else if (text[i] === "|") {
      add(i)
      start = i + 1
    }
  }
  if (start < right) add(right)
  return result
}

function alignment(rule: Line): Alignment[] | null {
  if (!rule.text.includes("|") || !/^[ \t|:-]+$/.test(rule.text)) return null
  const result: Alignment[] = []
  for (const { text } of cells(rule)) {
    if (!/^:?-+:?$/.test(text)) return null
    result.push(text.startsWith(":") ? (text.endsWith(":") ? "center" : "left") : text.endsWith(":") ? "right" : null)
  }
  return result.length ? result : null
}

function table(input: Lines, start: number, align: Alignment[], work: Work) {
  const first = input.at(start)!
  const left = first.text.trimStart().startsWith("|")
  let last = start + 1
  for (
    let next;
    (next = input.at(last + 1)) && next.text.includes("|") && next.text.trimStart().startsWith("|") === left;
  )
    last++
  const result = new Entry({ kind: "table", align }, first, input.at(last)!, input, start, work)
  for (let i = start; i <= last; i++) {
    if (i === start + 1) continue
    const line = input.at(i)!
    const row = new Entry({ kind: "row", header: i === start }, line, line, input, i, work)
    for (const cell of cells(line)) row.append(new Entry({ kind: "cell" }, cell, cell, input, i, work))
    if (i === start && row.children.length !== align.length) result.problem = "table-width"
    result.append(row)
  }
  return result
}

type Job = { input: Interior; parent: Entry }

function quotation(input: Lines, start: number, jobs: Job[], work: Work) {
  const layers: {
    first: Line
    bodyFrom: number
    prefix: string
    inside: string
    header: RegExpExecArray | null
    rows: Line[]
    last: number
  }[] = []
  let first = input.at(start)!,
    prefix = input.prefix
  for (let mark; (mark = quote.exec(first.text));) {
    work.steps++
    const body = cut(first, mark[0].length)
    const header = callout.exec(body.text)
    const inside = prefix + mark[0]
    layers.push({ first, bodyFrom: body.from, prefix, inside, header, rows: [], last: start })
    if (header) break
    prefix = inside
    first = body
  }
  if (!layers.at(-1)!.header) layers.at(-1)!.rows.push(first)
  let depth = layers.length,
    last = start
  for (let next; (next = input.at(last + 1));) {
    work.steps++
    let markers = 0
    while (markers < depth) {
      const mark = quoteContinuation.exec(next.text)
      if (!mark) break
      next = cut(next, mark[0].length)
      markers++
      work.steps++
    }
    if (markers < depth && interrupts(next, "quote", work, !!input.at(last + 2))) {
      while (depth > markers) layers[--depth]!.last = last
      if (!depth) break
    }
    layers[depth - 1]!.rows.push(next)
    last++
  }
  while (depth) layers[--depth]!.last = last
  let root: Entry | undefined, outer: Entry | undefined
  for (const layer of layers) {
    work.steps++
    const { header, rows } = layer
    const parent: Entry = new Entry(
      header
        ? {
            kind: "callout",
            type: header[1]!.toLowerCase(),
            title: header.input.slice(header[0].length).trim(),
            fold: (header[2] || null) as "+" | "-" | null,
          }
        : { kind: "quote" },
      layer.first,
      input.at(layer.last)!,
      input,
      start,
      work,
      outer,
    )
    if (header) parent.titleOffset = layer.bodyFrom - layer.first.from + header[0].length
    parent.prefix = layer.prefix
    outer?.append(parent)
    root ??= parent
    outer = parent
    if (rows.length) jobs.push({ input: new Interior(layer.inside, rows), parent })
  }
  return root!
}

function list(input: Lines, start: number, firstMarker: RegExpExecArray, jobs: Job[], work: Work) {
  const first = input.at(start)!
  const delimiter = firstMarker[2]!.at(-1)
  const ordered = firstMarker[2]!.length > 1
  const children: Entry[] = []
  let i = start,
    last = start
  let match: RegExpExecArray | null = firstMarker
  let extraCut = 0
  while (match && match[2]!.at(-1) === delimiter && !thematic(input.at(i)!, work)) {
    const head = input.at(i)!
    const marker = match[2]!
    const leadCols = match[1]!.includes("\t") ? indent(match[1]!).width : match[1]!.length
    const labelWidth = (extraCut ? 4 : 0) + leadCols + marker.length
    const padding = indent(match[3]!, Infinity, labelWidth).width - labelWidth
    const width = labelWidth + (padding && padding <= 4 ? padding : 1)
    const body = cut(head, extraCut + (padding > 4 ? match[1]!.length + marker.length + 1 : match[0].length))
    const box = checkbox.exec(body.text)
    const inherited = i === 0 && input instanceof Interior && input.lazyTail
    const rows = inherited ? input.rows : []
    rows[0] = box ? cut(body, box[0].length) : body
    let continuation: string | undefined
    let lazy = true
    let minPos = Infinity
    let j = i + rows.length
    last = j - 1
    for (let row; (row = input.at(j)); j++) {
      work.steps++
      if (blank.test(row.text)) {
        lazy = false
        rows.push(cut(row, row.text.length))
        continue
      }
      const pad = indent(row.text, width)
      const marker4 =
        pad.width === 4 && pad.width < width && /^(?:[-*+]|\d+[.)])\S/.test(row.text.slice(pad.count))
      if (
        pad.width < width &&
        !marker4 &&
        (last + 1 < j || interrupts(row, "item", work, !!input.at(j + 1))) &&
        !/^ {0,3}\d+[.)]\S/.test(row.text)
      )
        break
      if (pad.width > 1) lazy = false
      if (pad.width > 0) {
        const w = pad.width < width ? pad.width : width === 3 && delimiter === "." ? indent(row.text, 4).width : width
        if (w < minPos) minPos = w
      }
      if (pad.width >= width) continuation ??= row.text.slice(0, pad.count)
      rows.push(cut(row, pad.width < width && !marker4 ? 0 : pad.count))
      last = j
    }
    rows.length = last - i + 1
    const strip =
      rows.length > 1 && minPos < Infinity
        ? minPos < width
          ? minPos
          : delimiter === "." && width === 3 && minPos >= 4
            ? 4
            : width
        : width
    if (strip !== width) {
      continuation = undefined
      for (let k = 1; k < rows.length; k++) {
        const raw = input.at(i + k)!
        if (blank.test(raw.text)) continue
        const pad = indent(raw.text, strip)
        if (pad.width >= strip) continuation ??= raw.text.slice(0, pad.count)
        rows[k] = cut(raw, pad.width < strip ? 0 : pad.count)
      }
    }
    const parent = new Entry(
      { kind: "item", marker, number: ordered ? Number.parseInt(marker) : null, checkbox: box?.[1] ?? null },
      head,
      input.at(last)!,
      input,
      i,
      work,
    )
    children.push(parent)
    const inside = new Interior(input.prefix + (continuation ?? " ".repeat(width)), rows)
    if (lazy && rows.length > 1) inside.lazyTail = parent
    jobs.push({ input: inside, parent })
    i = j
    const row = input.at(i)
    extraCut = 0
    match = row ? item.exec(row.text) : null
    if (!match && row && width > 4 && codeIndent.test(row.text) && indent(row.text, width).width < width) {
      const skip = row.text[0] === "\t" ? 1 : 4
      const shifted = item.exec(row.text.slice(skip))
      if (shifted && shifted[2]!.at(-1) === delimiter) {
        match = shifted
        extraCut = skip
      }
    }
  }
  const result = new Entry({ kind: "list", ordered }, first, input.at(last)!, input, start, work)
  for (const child of children) result.append(child)
  return result
}

function note(input: Lines, start: number, match: RegExpExecArray, jobs: Job[], work: Work) {
  const first = input.at(start)!
  const rows = [cut(first, match[0].length)]
  let last = start
  for (let i = start + 1, row; (row = input.at(i)); i++) {
    const pad = indent(row.text, 4)
    if (blank.test(row.text)) {
      rows.push(cut(row, row.text.length))
      continue
    }
    if (
      pad.width < 4 &&
      (last < i - 1 || footnote.test(row.text) || interrupts(row, "paragraph", work, !!input.at(i + 1)))
    )
      break
    rows.push(cut(row, pad.count))
    last = i
  }
  rows.length = last - start + 1
  const parent = new Entry({ kind: "footnote", label: match[1]! }, first, input.at(last)!, input, start, work)
  jobs.push({ input: new Interior(input.prefix + "    ", rows), parent })
  return parent
}

function block(input: Lines, start: number, jobs: Job[], work: Work): Entry {
  const first = input.at(start)!
  const text = first.text
  const make = (kind: "paragraph" | "rule" | "properties" | "formula" | "comment" | "html", last = start) =>
    new Entry({ kind }, first, input.at(last)!, input, start, work)
  if (first.line === 0 && input instanceof Input && text === "---") {
    for (let i = 1, next; (next = input.at(i)); i++) if (/^---[ \t]*$/.test(next.text)) return make("properties", i)
  }
  if (codeIndent.test(text)) {
    let last = start
    for (let i = start + 1, next; (next = input.at(i)); i++) {
      if (blank.test(next.text)) continue
      if (!codeIndent.test(next.text)) break
      last = i
    }
    return new Entry({ kind: "code", fence: null, info: "", closed: true }, first, input.at(last)!, input, start, work)
  }
  const h = heading.exec(text)
  if (h) {
    const trimmed = trimHeading(text.slice(h[0].length))
    const entry = new Entry(
      {
        kind: "heading",
        level: h[1]!.length,
        title: trimmed.title,
        setext: false,
      },
      first,
      first,
      input,
      start,
      work,
    )
    entry.titleOffset = h[0].length + trimmed.start
    return entry
  }
  if (thematic(first, work)) return make("rule")
  if (quote.test(text)) return quotation(input, start, jobs, work)
  const marker = item.exec(text)
  if (marker) return list(input, start, marker, jobs, work)
  const open = openingFence(text)
  if (open) {
    const token = open[1]!
    let last = start,
      closed = false
    for (let next; (next = input.at(last + 1));) {
      last++
      if (!closingFence.test(next.text)) continue
      const close = next.text.trim()
      if (close[0] === token[0] && close.length >= token.length) {
        closed = true
        break
      }
    }
    const entry = new Entry(
      { kind: "code", fence: token, info: open[2]!.trim(), closed },
      first,
      input.at(last)!,
      input,
      start,
      work,
    )
    if (!closed) entry.problem = "unclosed-fence"
    return entry
  }
  const opener = display(text)
  if (opener && (opener.kind === "comment" || input.at(start + 1))) {
    const { kind, count } = opener
    let last = start,
      closed = false
    for (let next; (next = input.at(last + 1));) {
      last++
      if (kind === "comment") {
        if (next.text.includes("%%")) {
          closed = true
          break
        }
      } else {
        let stop = next.text.length
        while (stop > 0 && next.text[stop - 1] === " ") stop--
        let dollars = stop
        while (dollars > 0 && next.text[dollars - 1] === "$") dollars--
        if (stop - dollars >= count && next.text.indexOf("$") === dollars) {
          closed = true
          break
        }
      }
    }
    const entry = make(kind, last)
    if (closed && kind === "comment") {
      const row = input.at(last)!
      entry.to = row.from + row.text.indexOf("%%") + 2
    }
    if (!closed) entry.problem = kind === "formula" ? "unclosed-formula" : "unclosed-comment"
    return entry
  }
  if (htmlStart.test(text) || htmlTag.test(text)) {
    const trimmed = text.slice(lead.exec(text)![0].length)
    const raw = /^<(pre|script|style|textarea)\b/i.exec(trimmed)
    const until = raw
      ? "</" + raw[1]!.toLowerCase() + ">"
      : trimmed.startsWith("<!--")
        ? "-->"
        : trimmed.startsWith("<?")
          ? "?>"
          : trimmed.startsWith("<![CDATA[")
            ? "]]>"
            : null
    let last = start
    while (!until || !input.at(last)!.text.toLowerCase().includes(until)) {
      const next = input.at(last + 1)
      if (!next || (!until && blank.test(next.text))) break
      last++
    }
    return make("html", last)
  }
  const fn = footnote.exec(text)
  if (fn) return note(input, start, fn, jobs, work)
  const link = definition.exec(text)
  if (link) {
    let raw = link[2]!,
      last = start
    while (blank.test(raw) && input.at(last + 1)) raw = input.at(++last)!.text.trim()
    const dest = raw && destination(raw)
    if (dest) {
      if (dest.title === null) {
        const next = input.at(last + 1)?.text.trim()
        const title = next && /^(?:"([^"]*)"|'([^']*)'|\(([^()]*)\))$/.exec(next)
        if (title) {
          dest.title = title[1] ?? title[2] ?? title[3]!
          last++
        }
      }
      return new Entry({ kind: "linkDefinition", label: link[1]!, ...dest }, first, input.at(last)!, input, start, work)
    }
  }
  const second = input.at(start + 1)
  if (!second) return make("paragraph")
  if (underline.test(second.text)) {
    const entry = new Entry(
      { kind: "heading", level: second.text[0] === "=" ? 1 : 2, title: text.trim(), setext: true },
      first,
      second,
      input,
      start,
      work,
    )
    entry.titleOffset = text.length - text.trimStart().length
    return entry
  }
  if (text.includes("|") && text.trimStart().startsWith("|") === second.text.trimStart().startsWith("|")) {
    const align = alignment(second)
    if (align) return table(input, start, align, work)
  }
  let last = start
  for (let next; (next = input.at(last + 1)) && !interrupts(next, "paragraph", work, !!input.at(last + 2));) last++
  return make("paragraph", last)
}

type Stop = (line: Line) => boolean

export function scan(text: string, from: number, line: number, work: Work, stop?: Stop): Entry[] {
  const input = new Input(text, from, line, work)
  const roots: Entry[] = [],
    jobs: Job[] = []
  function read(input: Lines, parent?: Entry) {
    for (let i = 0, row; (row = input.at(i));) {
      work.steps++
      if (blank.test(row.text)) {
        i++
        continue
      }
      if (!parent && stop?.(row)) break
      const entry = block(input, i, jobs, work)
      i += entry.endLine - entry.line + 1
      if (entry.block.kind === "comment") {
        const tail = input.at(i - 1)!
        if (entry.to < end(tail)) input.rows[--i] = cut(tail, entry.to - tail.from)
      }
      if (parent) parent.append(entry)
      else if (!(
        roots.length &&
        entry.block.kind === "paragraph" &&
        entry.line === entry.endLine &&
        standalone.test(row.text)
      ))
        roots.push(entry)
    }
  }
  read(input)
  while (jobs.length) {
    const job = jobs.pop()!
    read(job.input, job.parent)
  }
  return roots
}
