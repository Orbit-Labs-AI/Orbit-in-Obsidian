import assert from "node:assert/strict"
import { test } from "node:test"
import { apply, merge } from "../../../src/shared/merge/index.ts"

test("merging a note with YAML comments in frontmatter preserves existing and newly added comments", () => {
  const base = "---\ntitle: Spec\n# keep this comment\ntags: [a]\n---\nBody 1\n"
  const ours = "---\ntitle: Spec\n# keep this comment\ntags: [a, b]\n---\nBody 1\n"
  const theirs = "---\ntitle: Spec\n# keep this comment\ntags: [a]\n---\nBody 1\nBody 2\n"
  const kept = merge("note", { base, ours, theirs })
  assert.ok(kept.text.includes("# keep this comment"), kept.text)
  assert.equal(kept.clashes.length, 0)

  const added = merge("note", {
    base: "---\ntitle: Spec\ntags: [a]\n---\nBody\n",
    ours: "---\ntitle: Spec\n# author note\ntags: [a]\n---\nBody\n",
    theirs: "---\ntitle: Spec\ntags: [a, b]\n---\nBody\n",
  })
  assert.ok(
    added.text.includes("# author note") || added.clashes.some(c => c.ours.includes("# author note")),
    added.text
  )
})

test("replaying a clean merge across display formulas, untagged fences and code braces keeps both edits", () => {
  const cases = [
    {
      kind: "note" as const,
      base: "Prose A\n\n$$\nx = 1\n$$\n",
      ours: "Prose B\n\n$$\nx = 1\n$$\n",
      theirs: "Prose A\n\n$$\nx = 2\n$$\n",
    },
    {
      kind: "note" as const,
      base: "Prose A\n\n```\nlet x = 1;\n```\n",
      ours: "Prose B\n\n```\nlet x = 1;\n```\n",
      theirs: "Prose A\n\n```\nlet x = 2;\n```\n",
    },
    {
      kind: "lines" as const,
      base: "function f() {\n  return 1;\n}\nconst y = 1;\n",
      ours: "function f() {\n  return 2;\n}\nconst y = 1;\n",
      theirs: "function f() {\n  return 1;\n}\nconst y = 2;\n",
    },
  ]
  for (const c of cases) {
    const joined = merge(c.kind, { base: c.base, ours: c.ours, theirs: c.theirs })
    assert.equal(joined.clashes.length, 0)
    assert.equal(merge(c.kind, { base: c.base, ours: joined.text, theirs: c.ours }).text, joined.text)
    assert.equal(merge(c.kind, { base: c.base, ours: joined.text, theirs: c.theirs }).text, joined.text)
  }
})

test("replaying a clean merge where one side inserted above a blank line and the other edited below keeps both", () => {
  const base = "Keep\n\nTarget old\n"
  const ours = "Keep\nAdded\n\nTarget old\n"
  const theirs = "Keep\n\nTarget new\n"
  const joined = merge("note", { base, ours, theirs })
  assert.equal(joined.text, "Keep\nAdded\n\nTarget new\n")
  assert.equal(merge("note", { base, ours: joined.text, theirs: ours }).text, joined.text)
  assert.equal(merge("note", { base, ours: joined.text, theirs }).text, joined.text)
})

test("replaying a JSON or canvas merge after concurrent deletions and reorders keeps stable key and node order", () => {
  const baseJson = JSON.stringify({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 })
  const oursJson = JSON.stringify({ a: 1, e: 50, d: 4, c: 3, b: 2 })
  const theirsJson = JSON.stringify({ c: 30, d: 4, e: 5, f: 6, g: 7 })
  const rJson = merge("json", { base: baseJson, ours: oursJson, theirs: theirsJson })
  assert.equal(merge("json", { base: baseJson, ours: rJson.text, theirs: oursJson }).text, rJson.text)
  assert.equal(merge("json", { base: baseJson, ours: rJson.text, theirs: theirsJson }).text, rJson.text)

  const mk = (ids: string[], edit?: [string, string]) =>
    JSON.stringify({ nodes: ids.map(id => ({ id, text: edit?.[0] === id ? edit[1] : id })), edges: [] })
  const baseCanvas = mk(["a", "b", "c", "d", "e", "f", "g"])
  const oursCanvas = mk(["a", "e", "d", "c", "b"], ["e", "E"])
  const theirsCanvas = mk(["c", "d", "e", "f", "g"], ["c", "C"])
  const rCanvas = merge("canvas", { base: baseCanvas, ours: oursCanvas, theirs: theirsCanvas })
  assert.equal(merge("canvas", { base: baseCanvas, ours: rCanvas.text, theirs: oursCanvas }).text, rCanvas.text)
  assert.equal(merge("canvas", { base: baseCanvas, ours: rCanvas.text, theirs: theirsCanvas }).text, rCanvas.text)
})

test("replaying a merge with mixed CRLF/LF or trailing newline styles never flips bytes back", () => {
  const crlf = merge("note", { base: "a\nb\n", ours: "z\nb\n", theirs: "a\r\nc\r\n" })
  assert.equal(merge("note", { base: "a\nb\n", ours: crlf.text, theirs: "z\nb\n" }).text, crlf.text)
  assert.equal(merge("note", { base: "a\nb\n", ours: crlf.text, theirs: "a\r\nc\r\n" }).text, crlf.text)

  const nl = merge("json", { base: '{"a":1,"b":2}', ours: '{"a":2,"b":2}', theirs: '{"a":1,"b":3}\n' })
  assert.equal(merge("json", { base: '{"a":1,"b":2}', ours: nl.text, theirs: '{"a":2,"b":2}' }).text, nl.text)
  assert.equal(merge("json", { base: '{"a":1,"b":2}', ours: nl.text, theirs: '{"a":1,"b":3}\n' }).text, nl.text)
})

test("two clashes within 64 characters of each other can both be settled in sequence via apply", () => {
  const base = "- [ ] Task A1\n- [ ] Keep\n- [ ] Task C1\n"
  const ours = "- [ ] Task A2\n- [ ] Keep\n- [ ] Task C2\n"
  const theirs = "- [ ] Task A3\n- [ ] Keep\n- [ ] Task C3\n"
  const joined = merge("note", { base, ours, theirs })
  assert.equal(joined.clashes.length, 2)
  const afterFirst = apply(joined.text, joined.clashes[0]!, "theirs")
  assert.notEqual(afterFirst, null)
  const afterSecond = apply(afterFirst!, joined.clashes[1]!, "theirs")
  assert.notEqual(afterSecond, null)
  assert.equal(afterSecond, theirs)
})

test("a single-word edit in a realistic Markdown note does not scale steps linearly with note size", () => {
  const row = "This paragraph belongs to this note and ends here.\n"
  const mid = "Our draft is due Monday before lunch.\n"
  const header = "---\ntitle: Spec\ntags: [core]\n---\n\nUse `merge()` to join notes.\n\n"
  const make = (size: number) => {
    const half = Math.floor((size - header.length - mid.length) / row.length / 2)
    return header + row.repeat(half) + mid + row.repeat(half)
  }
  const small = make(20_000)
  const large = make(200_000)
  const rSmall = merge("note", { base: small, ours: small.replace("Monday", "Friday"), theirs: small.replace("Monday", "Tuesday") })
  const rLarge = merge("note", { base: large, ours: large.replace("Monday", "Friday"), theirs: large.replace("Monday", "Tuesday") })
  assert.ok(rLarge.steps < rSmall.steps * 3, `steps grew from ${rSmall.steps} to ${rLarge.steps}`)
})

test("a 1.5 MB note with 1000 disjoint edits per side finishes cleanly and preserves all edits", () => {
  const lines: string[] = []
  let bytes = 0
  let i = 0
  while (bytes < 1_500_000) {
    const line = `Paragraph ${i}: TeamHub note about module ${i % 40} and milestone ${i % 12}.\n`
    lines.push(line)
    bytes += line.length
    i++
  }
  const base = lines.join("")
  const oLines = [...lines]
  const tLines = [...lines]
  const stride = Math.floor(lines.length / 1000)
  for (let k = 0; k < 1000; k++) {
    const idxO = k * stride
    const idxT = Math.min(lines.length - 1, idxO + Math.floor(stride / 2))
    oLines[idxO] = oLines[idxO]!.replace("module", "component")
    tLines[idxT] = tLines[idxT]!.replace("milestone", "release")
  }
  const result = merge("note", { base, ours: oLines.join(""), theirs: tLines.join("") })
  assert.equal(result.clashes.length, 0)
  assert.equal((result.text.match(/component/g) ?? []).length, 1000)
  assert.equal((result.text.match(/release/g) ?? []).length, 1000)
})
