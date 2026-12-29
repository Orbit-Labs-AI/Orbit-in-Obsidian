import assert from "node:assert/strict"
import { test } from "node:test"
import { cut } from "../../../src/shared/merge/cut.ts"
import { apply, merge } from "../../../src/shared/merge/index.ts"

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

test("children added under an unchanged item follow their parent", () => {
  const rest = "- beta\n- gamma\n- delta\n"
  joined("- alpha\n" + rest, rest + "- alpha\n", "- alpha\n  - detail\n" + rest, rest + "- alpha\n  - detail\n")
})

test("an intervening edit and a deletion cannot bury a shared sentence on retry", () => {
  const note = (...items: string[]) => items.map(item => "- [ ] " + item + "\n").join("")
  const base = note("Keep.", "Delete.", "A.", "B.")
  const ours = note("Delete.", "Keep.", "A.", "Rewritten."), theirs = note("Keep.", "A.B.")
  let current = ours
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = merge("note", { base, ours: current, theirs })
    assert.ok([result.text, ...result.clashes.flatMap(c => [c.ours, c.theirs])].some(s => s.includes("Keep.")))
    current = result.text
  }
})

test("the moved paragraph takes its replacement lines and its spacing", () => {
  const rest = "Beta.\n\nGamma.\n\nDelta.\n\n"
  const para = "First line.\nSecond line.\n", edit = "First line.\nRevised ending.\n"
  joined(para + "\n" + rest, rest + para, edit + "\n" + rest, rest + edit)
})

test("rewrapping a paragraph does not strand the new continuation at the old position", () => {
  const rest = "Beta.\n\nGamma.\n\nDelta.\n\n"
  const short = "First line.\n", long = "First half.\nSecond half.\n"
  joined(short + "\n" + rest, rest + short, long + "\n" + rest, rest + long)
  joined(long + "\n" + rest, rest + long, short + "\n" + rest, rest + short)
})

test("moving a line across separate pieces does not undo a deletion or strand an edit", () => {
  const rest = Array.from({ length: 150 }, (_, i) => `An untouched anchor at ${i}.\n`).join("")
  const end = "Finish.\n", base = "Start.\n" + rest + end, moved = rest + "Start.\n" + end
  assert.ok(cut([base, moved, rest + end], true, { steps: 0 }).length > 1)
  joined(base, moved, rest + end, rest + end)
  joined(base, moved, "Revised.\n" + rest + end, rest + "Revised.\n" + end)
})

test("adjacent swaps carry edits in either direction", () => {
  joined("A\nB\nC\n", "B\nA\nC\n", "A\nB revised\nC\n", "B revised\nA\nC\n")
  joined("A\nB\nC\n", "B\nA\nC\n", "A\nC\n", "A\nC\n")
  joined("A\nB\nC\n", "B\nA\nC\n", "A\nC\nB\n", "B\nA\nC\n")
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

test("footnotes on different words of one sentence keep their own definitions", () => {
  joined("Blue and green.\n", "Blue[^1] and green.\n\n[^1]: sky\n", "Blue and green[^1].\n\n[^1]: leaf\n",
    "Blue[^2] and green[^1].\n\n[^1]: leaf\n\n[^2]: sky\n")
})

test("a definition inside a code fence is neither a real label nor a rename site", () => {
  const base = "```\n[^1]: literal\n```\n\n"
  joined(base, base + "A[^1]\n\n[^1]: alpha\n", base + "B[^1]\n\n[^1]: beta\n",
    base + "A[^1]\n\n[^1]: alpha\n\nB[^2]\n\n[^2]: beta\n")
})

test("new named footnotes keep distinct references even on the same line", () => {
  joined("Report.\n", "Report.[^ref]\n\n[^ref]: alpha\n", "Report.[^ref]\n\n[^ref]: beta\n",
    "Report.[^ref][^ref-2]\n\n[^ref]: alpha\n\n[^ref-2]: beta\n")
})

const alphabet = "Alpha.\nBeta.\nGamma.\nDelta.\n"
const betaGamma = "Beta.\nGamma.\n"
for (const edit of ["", "Delta revised.\n"]) {
  test("an incoming move next to a " + (edit ? "rewrite" : "deletion") + " is not part of its replacement", () => {
    joined(alphabet, betaGamma + edit + "Alpha.\n", "Delta.\nAlpha.\n" + betaGamma, edit + betaGamma + "Alpha.\n")
  })
}

const middle = "- beta\n- gamma\n- delta\n", parent = "- zeta\n", child = "  - subitem\n", end = "- epsilon\n"
for (const edit of ["", "  - subitem revised\n"]) {
  test("a moved parent receives the child's " + (edit ? "revision" : "deletion") + " before it travels", () => {
    joined(parent + middle + child + end, middle + edit + end + parent, parent + child + middle + end,
      middle + end + parent + edit)
  })
}

for (const [what, child, sibling, parent, tail] of [
  ["heading", "Intro paragraph.\n", "Details paragraph.\n", "# Section\n", "Outro.\n"],
  ["list item", "  - child\n", "  - other\n", "- parent\n", "- tail\n"]
] as const) {
  test("moving a " + what + " above an unchanged child while moving the child under it keeps both once", () => {
    joined(child + sibling + parent + tail, parent + child + sibling + tail, sibling + parent + child + tail,
      parent + child + sibling + tail)
  })
}

const first = "# Section 1\nSee details.", second = "# Section 2\nSee details."
const repeated = first + "\n\n" + second + "\n"
const annotateSecond = first + "\n\n" + second + "[^1]\n\n[^1]: note for section 2\n"
const annotateFirst = (keep: boolean) => first + "[^1]" + (keep ? "\n\n" + second : "") + "\n\n[^1]: note for section 1\n"

test("identical sentences in different sections receive only their own footnotes", () => {
  joined(repeated, annotateFirst(true), annotateSecond,
    first + "[^2]\n\n" + second + "[^1]\n\n[^1]: note for section 2\n\n[^2]: note for section 1\n")
})

test("either choice about a deleted annotated section leaves no dangling footnotes", () => {
  for (const [ours, theirs] of [[annotateFirst(false), annotateSecond], [annotateSecond, annotateFirst(false)]] as const) {
    const result = merge("note", { base: repeated, ours, theirs })
    assert.equal(result.clashes.length, 1)
    const clash = result.clashes[0]!
    assert.ok(clash.ours.includes("See details.") && clash.theirs.includes("See details."))
    for (const side of ["ours", "theirs"] as const) {
      const source = side === "ours" ? ours : theirs
      const expected = source === annotateSecond ? source : source.replaceAll("[^1]", "[^2]")
      assert.equal(apply(result.text, clash, side), expected)
    }
  }
})
