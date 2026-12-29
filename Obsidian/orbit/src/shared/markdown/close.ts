import { parse } from "./parser.ts"

/** The block that takes in what comes after the text. A formula opens only when something does come. */
function openIn(text: string) {
  const tree = parse(text + "\n\nx"), last = tree.roots.at(-1)!
  const block = tree.issues.find(({ kind }) => kind.startsWith("unclosed"))?.block ?? (last.kind === "html" ? last : null)
  return block && { block, prefix: tree.prefix(block), source: text.slice(tree.locate(block).from) }
}

/**
 * What has to follow a text that was cut off, so that no code block, formula or comment stays open: nothing, or one line with
 * the prefix, the indentation and the length of the opening one. null: that can't be told.
 */
export function closing(text: string): string | null {
  const open = openIn(text)
  if (!open) return ""
  const [, indent = "", mark] = /^([ \t]*)(`{3,}|~{3,}|\$\$|%%|<!--)/.exec(open.source) ?? []
  if (!mark) return null
  const end = (text.endsWith("\n") ? "" : "\n") + open.prefix + indent + (mark === "<!--" ? "-->" : mark)
  return openIn(text + end) ? null : end
}
