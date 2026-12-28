import { readFileSync } from "node:fs"
import { parse } from "../../../src/shared/markdown/parser.ts"

export const fixture = new URL("./worker.json", import.meta.url)
export const examples = JSON.parse(readFileSync(fixture, "utf8"))

const types = {
  properties: "yaml",
  quote: "blockquote",
  formula: "math",
  rule: "thematicBreak",
  footnote: "footnoteDefinition",
  linkDefinition: "definition",
}

export const differences = [
  {
    reason:
      "Obsidian 1.16.2 renders the nested list inside its parent but drops its parent in listItems when the parent resumes after the list. Keep the rendered hierarchy.",
    matches: (item, expected) =>
      expected &&
      item[1] !== null &&
      expected[1] === null &&
      item[0] === expected[0] &&
      item[2] === expected[2] &&
      item[3] === expected[3],
  },
]

export function actual(text, expected, report) {
  const tree = parse(text)
  const id = (block) =>
    tree
      .marks(block)
      .filter((mark) => mark.kind === "id")
      .at(-1)?.value ?? null
  const items = [],
    headings = [],
    sections = []
  for (const block of tree.blocks()) {
    const { parent, line, endLine } = tree.locate(block)
    if (!parent) {
      sections.push([types[block.kind] ?? block.kind, line, endLine, id(block)])
      if (block.kind === "heading") headings.push([line, block.level])
    }
    if (block.kind === "item") {
      const outer = tree.locate(parent).parent
      const item = [line, outer?.kind === "item" ? tree.locate(outer).line : null, block.checkbox, id(block)]
      if (expected && outer?.kind === "item" && outer.children.at(-1) !== parent) {
        const answer = expected.items[items.length]
        const difference = differences.find((d) => d.matches(item, answer))
        if (difference) {
          report(difference.reason)
          item[1] = null
        }
      }
      items.push(item)
    }
  }
  return { sections, items, headings }
}
