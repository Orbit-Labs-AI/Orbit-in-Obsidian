// Half-open UTF-16 offsets count the original BOM and CR; lines are zero-based and endLine is inclusive.
export interface Span {
  readonly from: number
  readonly to: number
}

export interface Range extends Span {
  readonly line: number
  readonly endLine: number
}

export interface Change extends Span {
  readonly insert: string
}

export function minimalChange(before: string, after: string): Change {
  let head = 0, tail = 0
  while (head < before.length && head < after.length && before.charCodeAt(head) === after.charCodeAt(head)) head++
  while (tail < before.length - head && tail < after.length - head && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++
  const high = (code: number) => (code & 0xfc00) === 0xd800
  const low = (code: number) => (code & 0xfc00) === 0xdc00
  if (head && high(before.charCodeAt(head - 1)) && (low(before.charCodeAt(head)) || low(after.charCodeAt(head)))) head--
  if (tail && low(before.charCodeAt(before.length - tail)) && (high(before.charCodeAt(before.length - tail - 1)) || high(after.charCodeAt(after.length - tail - 1)))) tail--
  return { from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) }
}

export interface Location extends Range {
  readonly own: Range
  readonly parent: Block | null
  readonly index: number
}

export type Alignment = "left" | "center" | "right" | null

export type Heading = Readonly<{
  kind: "heading"
  level: number
  title: string
  setext: boolean
  children: readonly Block[]
}>

export type Block = Heading | Readonly<{ children: readonly Block[] } & (
  | { kind: "properties" | "paragraph" | "quote" | "formula" | "comment" | "html" | "rule" | "cell" }
  | { kind: "list"; ordered: boolean }
  | { kind: "item"; marker: string; number: number | null; checkbox: string | null }
  | { kind: "callout"; type: string; title: string; fold: "+" | "-" | null }
  | { kind: "table"; align: readonly Alignment[] }
  | { kind: "row"; header: boolean }
  | { kind: "code"; fence: string | null; info: string; closed: boolean }
  | { kind: "footnote"; label: string }
  | { kind: "linkDefinition"; label: string; address: string; title: string | null }
)>

export interface Properties extends Range {
  readonly body: Range
  readonly keys: readonly (Range & { readonly key: string })[]
}

export interface Mark extends Range {
  readonly kind: "id" | "orbit-id" | "orbit-task"
  readonly value: string
}

export type Inline = Span & Readonly<
  | { kind: "code" | "formula" | "comment" | "highlight" }
  | { kind: "emphasis"; style: "italic" | "bold" | "strike" }
  | { kind: "tag"; name: string }
  | { kind: "wikilink"; embed: boolean; target: string; heading: string | null; block: string | null; alias: string | null }
  | { kind: "link"; embed: boolean; label: string; address: string; title: string | null }
  | { kind: "address"; address: string }
  | { kind: "reference"; embed: boolean; label: string; reference: string }
  | { kind: "footnote"; label: string; inline: boolean }
>

export interface Issue extends Range {
  readonly block: Block
  readonly kind: "unclosed-fence" | "unclosed-comment" | "unclosed-formula" | "duplicate-id" | "table-width"
}

export interface Piece extends Span {
  readonly block: Block | null
}

export interface MarkdownTree {
  readonly text: string
  readonly roots: readonly Block[]
  readonly properties: Properties | null
  readonly issues: readonly Issue[]
  locate(block: Block): Location
  blockAt(offset: number): Block | null
  blocks(from?: number, to?: number): Iterable<Block>
  section(heading: Heading): Range
  source(block: Block): string
  prefix(block: Block): string
  named(id: string): readonly Block[]
  marks(block: Block): readonly Mark[]
  inline(block: Block): readonly Inline[]
  literals(block: Block): readonly Span[]
  /** Where the words that a reader sees of this block stand, without its children and without what marks them up. */
  shown(block: Block): readonly Span[]
  plainText(block: Block): string
  pieces(): Iterable<Piece>
}
