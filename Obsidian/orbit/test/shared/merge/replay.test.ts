import { test } from "node:test"
import assert from "node:assert/strict"
import { merge } from "../../../src/shared/merge/index.ts"

test("an edit before the tag list cannot flip the order of concurrent additions on replay", () => {
  const base = "---\nx: 0\ntags: [a]\n---\n"
  const ours = base.replace("[a]", "[a, z]"), theirs = base.replace("[a]", "[a, c]").replace("0", "1")
  const { text } = merge("note", { base, ours, theirs })
  for (const side of [ours, theirs]) assert.equal(merge("note", { base, ours: text, theirs: side }).text, text)
})

test("changing a delimiter is an edit, even next to a changed line", () => {
  const base = "A\n---\nB\n"
  for (const separator of ["***\n", "👩‍💻\n", ""]) {
    const result = merge("note", { base, ours: base.replace("---\n", separator), theirs: base.replace("B", "C") })
    assert.equal(result.text, "A\n" + separator + "C\n")
  }
})

test("a new line beside a disputed heading stays in the draft and in both retries", () => {
  const base = "Note 0 before\n## Module 1 before\n- 子项 2 before\n"
  const ours = "Note 0 local\n## Module 1 local\n- 子项 2 before\n"
  const theirs = "Note 0 before\n插入 2 1\n## Module 1 remote\n- 子项 2 before\n"
  const { text, clashes } = merge("note", { base, ours, theirs })
  assert.deepEqual(clashes.map(c => c.quote), ["## Module 1 local\n"])
  for (const side of [ours, theirs]) {
    const again = merge("note", { base, ours: text, theirs: side })
    assert.equal(again.text.match(/插入 2 1/g)?.length, 1)
    assert.ok(!again.clashes.some(c => c.reason === "unsafe" || c.quote.includes("子项")))
    assert.ok([again.text, ...again.clashes.map(c => c.ours)].some(s => s.includes("Note 0 local")))
  }
  for (const phrase of ["Note 0 local", "插入", "Module 1 remote", "Module 1 local"]) {
    assert.ok([text, ...clashes.flatMap(c => [c.ours, c.theirs])].some(s => s.includes(phrase)))
  }
})

for (const kind of ["note", "text", "lines", "json", "canvas"] as const) test(kind + ": replay after edits, insertions, deletions and formatting", t => {
  const seed = 24073
  t.diagnostic("seed " + seed)
  let state = seed
  const next = (n: number) => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) >>> 8) % n
  const structured = kind === "json" || kind === "canvas"
  const failures: string[] = []
  for (let trial = 0; trial < 500; trial++) {
    const size = next(7) + 4
    const keys = Array.from({ length: size }, (_, i) => "行" + i)
    const separator = ["", "}", "---", "%%", "| :- |", "$$", "```", ""][next(8)]!
    const rows = [0, 1, 2].map(side => {
      const result = keys.map((key): [string, string] => [key, "before"])
      if (side) {
        const i = next(size)
        if (structured || next(5) < 3) result[i]![1] = side === 1 ? "after" : "edited"
        else if (next(2)) result.splice(i, 1)
        else result.splice(i + 1, 0, ["new" + side, "added"])
        if (structured) {
          result.splice(next(size), next(3))
          if (next(2)) result.reverse()
          if (next(2)) result.splice(next(result.length), 0, ["new" + side, "added"])
        }
      }
      return { result, indent: next(2) * 2, final: next(4) > 0, eol: next(4) ? "\n" : "\r\n" }
    })
    function replay(omit: Set<string>) {
      const [base, ours, theirs] = rows.map(({ result, indent, final, eol }) => {
        const fields = result.filter(([key]) => !omit.has(key))
        const value = kind === "canvas" ? { nodes: fields.map(([id, text]) => ({ id, text })), edges: [] } : Object.fromEntries(fields)
        const lines = fields.map(([key, text]) => key + " " + text).join("\n" + separator + "\n")
        const body = structured ? JSON.stringify(value, null, indent) : lines
        return (body + (final ? "\n" : "")).replaceAll("\n", eol)
      }) as [string, string, string]
      const joined = merge(kind, { base, ours, theirs })
      if (!omit.size) assert.ok(!joined.clashes.some(c => c.reason === "unsafe"), "whole file held on trial " + trial)
      for (const side of [ours, theirs]) {
        const again = merge(kind, { base, ours: joined.text, theirs: side })
        if (again.text !== joined.text) return { trial, base, ours, theirs, joined: joined.text, side, again: again.text }
      }
    }
    const omit = new Set<string>()
    let error = replay(omit)
    if (!error) continue
    if (failures.length < 2) {
      for (const key of keys) {
        omit.add(key)
        const smaller = replay(omit)
        if (smaller) error = smaller
        else omit.delete(key)
      }
      failures.push(JSON.stringify(error))
    } else failures.push("")
  }
  assert.equal(failures.length, 0, "seed " + seed + " failed: " + failures.length + "\n" + failures.slice(0, 2).join("\n"))
})
