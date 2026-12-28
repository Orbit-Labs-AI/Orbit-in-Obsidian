import type { Block, MarkdownTree } from "./tree.ts"

export interface Table { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] }
export interface Tables {
  tableOf(tree: MarkdownTree, table: Block): Table | null
  rowFor(table: Table, values: Readonly<Record<string, string>>): string
}

/** What a table says, cell by cell as people read it. */
export function tableOf(tree: MarkdownTree, table: Block): Table | null {
  if (table.kind !== "table") return null
  const [head = [], ...rows] = table.children.map(row => row.children.map(cell => tree.plainText(cell)))
  return { columns: head, rows }
}

/** Trimmed header text of a cell's column, or empty when outside the header. */
export function columnName(tree: MarkdownTree, cell: Block): string {
  const { parent: row, index } = tree.locate(cell)
  const table = row?.kind === "row" ? tree.locate(row).parent : null
  const head = table?.kind === "table" && table.children[0]?.kind === "row" ? table.children[0].children[index] : undefined
  return head ? tree.plainText(head).trim() : ""
}

/** Unique header name of a cell's column; null when the name is empty or repeated in the header. */
export function columnOf(tree: MarkdownTree, cell: Block): string | null {
  const name = columnName(tree, cell), row = tree.locate(cell).parent
  return name && row && columnIndices(tree, row, name).length === 1 ? name : null
}

/** Every header column index matching `name` in `row`'s table. */
export function columnIndices(tree: MarkdownTree, row: Block, name: string): readonly number[] {
  if (row.kind !== "row" || !name) return []
  const table = tree.locate(row).parent, header = table?.kind === "table" ? table.children[0] : undefined
  if (!header || header.kind !== "row") return []
  const indices: number[] = []
  header.children.forEach((cell, i) => { if (tree.plainText(cell).trim() === name) indices.push(i) })
  return indices
}

export type CellLookup =
  | { readonly state: "ok"; readonly cell: Block }
  | { readonly state: "duplicate"; readonly cells: readonly Block[] }
  | { readonly state: "missing" }

/** Looks up a cell in `row` by column name alone. Missing or duplicate column names are refused. */
export function cellByColumn(tree: MarkdownTree, row: Block, name: string): CellLookup {
  const indices = columnIndices(tree, row, name)
  if (!indices.length) return { state: "missing" }
  if (indices.length > 1) return { state: "duplicate", cells: indices.map(i => row.children[i]).filter((c): c is Block => c !== undefined) }
  const cell = row.children[indices[0]!]
  return cell ? { state: "ok", cell } : { state: "missing" }
}

/** One line for the end of a table: values by the name of their column, missing ones empty, unknown or duplicate ones an error. */
export function rowFor({ columns }: Table, values: Readonly<Record<string, string>>): string {
  const names = columns.map(name => name.trim())
  for (const name of Object.keys(values)) {
    const count = name ? names.filter(col => col === name).length : 0
    if (count === 0) throw new Error(`The table has no column "${name}".`)
    if (count > 1) throw new Error(`The table has more than one column "${name}".`)
  }
  return `| ${names.map(name => (values[name] ?? "").trim().replace(/\s*\n\s*/g, "<br>").replace(/\\*\|/g, bars => (bars.length % 2 ? `${bars.slice(0, -1)}\\|` : bars))).join(" | ")} |`
}
