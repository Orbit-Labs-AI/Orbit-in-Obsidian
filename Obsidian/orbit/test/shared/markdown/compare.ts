import { readFileSync } from "node:fs"
import { parse } from "../../../src/shared/markdown/parser.ts"

import type { Block } from "../../../src/shared/markdown/tree.ts"

export interface Projection {
  sections: [string, number, number, string | null][]
  items: [number, number | null, string | null, string | null][]
  headings: [number, number, string][]
  links: [number, string][]
  embeds: [number, string][]
  tags: [number, string][]
}

export const fixture = new URL("./worker.json", import.meta.url)
export const examples: (Projection & { name: string; text: string })[] = JSON.parse(readFileSync(fixture, "utf8"))

const types: Partial<Record<Block["kind"], string>> = {
  properties: "yaml",
  quote: "blockquote",
  formula: "math",
  rule: "thematicBreak",
  footnote: "footnoteDefinition",
  linkDefinition: "definition",
}

export const differences = {
  parent:
    "Obsidian 1.16.2 renders the nested list inside its parent but drops its parent in listItems when the parent resumes after the list. Keep the rendered hierarchy.",
  comment: "The metadata cache indexes links, tags and IDs in %% comments. They are not visible or actionable in Orbit.",
}

export function compareNote(text: string, oracle: Projection, report: (reason: string) => void) {
  const tree = parse(text)
  const id = (block: Block) => {
    const marks = tree.marks(block).filter((mark) => mark.kind === "id")
    return (block.kind === "item" ? marks[0] : marks.at(-1))?.value ?? null
  }
  const actual: Projection = { sections: [], items: [], headings: [], links: [], embeds: [], tags: [] }
  const expected = { ...oracle, sections: oracle.sections.slice(), items: oracle.items.slice() }
  const hiddenId = (block: Block, value: string) => {
    const { from, to } = tree.locate(block)
    const token = "^" + value
    const at = text.lastIndexOf(token, to)
    if (at < from || at + token.length > to) return false
    const owner = tree.blockAt(at)
    return owner?.kind === "comment"
  }
  for (const block of tree.blocks()) {
    const { parent, line, endLine } = tree.locate(block)
    if (!parent) {
      const index = actual.sections.length
      let actualId = id(block)
      const oracleSection = expected.sections[index]
      if (!actualId && oracleSection?.[3] && hiddenId(block, oracleSection[3])) {
        report(differences.comment)
        expected.sections[index] = [oracleSection[0], oracleSection[1], oracleSection[2], null]
      }
      actual.sections.push([types[block.kind] ?? block.kind, line, endLine, actualId])
      if (block.kind === "heading") actual.headings.push([line, block.level, block.title])
    }
    if (block.kind === "item") {
      const outer = tree.locate(parent!).parent
      const parentLine = outer?.kind === "item" ? tree.locate(outer).line : null
      const index = actual.items.length
      if (outer?.kind === "item" && outer.children.at(-1) !== parent && expected.items[index]?.[1] === null) {
        report(differences.parent)
        const [line, , task, id] = expected.items[index]!
        expected.items[index] = [line, parentLine, task, id]
      }
      actual.items.push([line, parentLine, block.checkbox, id(block)])
    }
    for (const token of tree.inline(block)) {
      if (token.kind === "tag") actual.tags.push([token.from, "#" + token.name])
      if (token.kind === "wikilink" || (token.kind === "link" && !/^[a-z][a-z0-9+.-]*:/i.test(token.address))) {
        actual[token.embed ? "embeds" : "links"].push([token.from, text.slice(token.from, token.to)])
      }
    }
  }
  for (const key of ["links", "embeds", "tags"] as const) {
    expected[key] = oracle[key].filter(([offset]) => {
      const block = tree.blockAt(offset)
      const hidden =
        block &&
        (block.kind === "comment" ||
          tree
            .inline(block)
            .some((t) => t.kind === "comment" && text.startsWith("%%", t.from) && t.from <= offset && t.to > offset))
      if (hidden) report(differences.comment)
      return !hidden
    })
    expected[key].sort((a, b) => a[0] - b[0])
    actual[key].sort((a, b) => a[0] - b[0])
  }
  return { actual, expected }
}
