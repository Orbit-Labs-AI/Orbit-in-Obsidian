import { test } from "node:test"
import { equal } from "node:assert/strict"
import { merge } from "../../../src/shared/merge/index.ts"

function joined(base: string, a: string, b: string, expected: string) {
  for (const [ours, theirs] of [[a, b], [b, a]] as const) {
    const result = merge("note", { base, ours, theirs })
    equal(result.clashes.length, 0)
    equal(result.text, expected)
  }
}

const cases = [
  ["an item added to a list stays in it when somebody writes a paragraph below", "- Rent\n- Travel\n", "- New laptops\n", "\nRejected:\n\n- Coffee machine\n"],
  ["a row added to a table stays in it when somebody writes a remark below", "| A | B |\n| --- | --- |\n| 1 | 2 |\n", "| 3 | 4 |\n", "\nAll without tax.\n"],
  ["a third step stays in its numbered list when somebody adds code below", "1. Ask\n2. Sign\n", "3. Send\n", "\n```ts\nrun()\n```\n"],
] as const

for (const [name, block, line, below] of cases) test(name, () => {
  const base = "# Page\n\nWords.\n\n" + block
  joined(base, base + line, base + below, base + line + below)
})

test("a list addition and the next paragraph both survive in either order", () => {
  joined("- a\n", "- a\n- b\n", "- a\n\nLater.\n", "- a\n- b\n\nLater.\n")
})

test("an item inserted at the top of a list stays below a new introduction", () => {
  const head = "# Page\n\nIntro.\n\n", list = "- Old item\n", item = "- Another item\n", intro = "New terms.\n\n"
  joined(head + list, head + item + list, head + intro + list, head + intro + item + list)
})

test("deleting a block keeps the blank line between its new neighbour and the unchanged next piece", () => {
  const head = "# Page\n\nOpening words.\n\n", add = "New words here.\n\n"
  for (const middle of ["Old middle.\n\n", "- one point here\n- two points here\n\n", "| A | B |\n| --- | --- |\n| 1 | 2 |\n\n"]) {
    for (const tail of ["The end.\n", "## After\n"]) {
      joined(head + middle + tail, head + tail, head + add + middle + tail, head + add + tail)
    }
  }
})
