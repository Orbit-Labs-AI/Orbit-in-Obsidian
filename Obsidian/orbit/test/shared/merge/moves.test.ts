import assert from "node:assert/strict"
import { test } from "node:test"
import { merge } from "../../../src/shared/merge/index.ts"

function joined(base: string, a: string, b: string, expected: string) {
  for (const [ours, theirs] of [[a, b], [b, a]] as const) {
    const result = merge("note", { base, ours, theirs })
    assert.equal(result.text, expected)
    assert.deepEqual(result.clashes, [])
  }
}

test("the edit and the new sub-item travel with the moved list item", () => {
  const rest = "- beta\n- gamma\n- delta\n"
  joined("- alpha\n" + rest, rest + "- alpha\n", "- alpha revised\n  - detail\n" + rest,
    rest + "- alpha revised\n  - detail\n")
})

test("the moved paragraph takes its replacement lines and its spacing", () => {
  const rest = "Beta.\n\nGamma.\n\nDelta.\n\n"
  const para = "First line.\nSecond line.\n", edit = "First line.\nRevised ending.\n"
  joined(para + "\n" + rest, rest + para, edit + "\n" + rest, rest + edit)
})

test("moving a line across separate pieces does not undo a deletion or strand an edit", () => {
  const rest = "An untouched line to separate the two changes.\n".repeat(100)
  const end = "Finish.\n", base = "Start.\n" + rest + end, moved = rest + "Start.\n" + end
  joined(base, moved, rest + end, rest + end)
  joined(base, moved, "Revised.\n" + rest + end, rest + "Revised.\n" + end)
})

test("two moves of the same line leave one copy at the earlier destination", () => {
  const head = "One\nTwo\nThree\n", tail = "Four\nFive\nSix\n"
  joined(head + "Moved\n" + tail, "Moved\n" + head + tail, head + tail + "Moved\n", "Moved\n" + head + tail)
})

test("each new definition gets its own label, including every reference but not inline code", () => {
  const base = "Heading\n\n[^2]: reserved\n"
  const a = "Heading\nA[^1]\n\n[^2]: reserved\n[^1]: first\n"
  const b = "Heading\nB[^1] and B[^1] and `[^1]`\n\n[^2]: reserved\n[^1]: second\n"
  joined(base, a, b, "Heading\nA[^1]\nB[^3] and B[^3] and `[^1]`\n\n[^2]: reserved\n[^1]: first\n[^3]: second\n")
})

test("new named footnotes keep distinct references even on the same line", () => {
  joined("Report.\n", "Report.[^ref]\n\n[^ref]: alpha\n", "Report.[^ref]\n\n[^ref]: beta\n",
    "Report.[^ref][^ref-2]\n\n[^ref]: alpha\n[^ref-2]: beta\n")
})
