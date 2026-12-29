import { tagName } from "./inline.ts"
import { parse } from "./parser.ts"

const written = new RegExp("(?<![^\\s\"'`(,:!-])#(" + tagName + ")", "gu"), word = new RegExp(tagName, "gu")
const mayAsk = /(?:```|~~~)[ \t]*(?:base|dataview|dataviewjs|query|tasks)\b/i, asks = /^(?:base|dataview|dataviewjs|query|tasks)\b/i

/** Every word of a query may be the name of a tag: `hasTag("sea")`, `tag:sea` and `#sea` ask for the same. */
export const tagsInQuery = (query: string): readonly string[] => query.match(word) ?? []

/** The tags that a text speaks of, in code and in queries too. More than those it has: whoever removes a tag wants to know who would miss it. */
export function tagsNamed(text: string): readonly string[] {
  const names = [...text.matchAll(written)].map(found => found[1]!)
  if (mayAsk.test(text)) {
    const tree = parse(text)
    for (const block of tree.blocks()) if (block.kind === "code" && asks.test(block.info.trim())) names.push(...tagsInQuery(tree.source(block)))
  }
  return names
}
