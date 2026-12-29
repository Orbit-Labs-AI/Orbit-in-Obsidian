import { test } from "node:test"
import assert from "node:assert/strict"
import { apply, merge, type Kind, type Versions } from "../../../src/shared/merge/index.ts"

const compare = process.env.MERGE_COMPARE ? (await import("./compare.ts")).compare : undefined

function check(kind: Kind, input: Versions) {
  const { base, ours, theirs } = input
  assert.ok(base !== null)
  const join = (a: string, b: string) => merge(kind, { base, ours: a, theirs: b })
  for (const [a, b, expected] of [[base, theirs, theirs], [ours, base, ours], [ours, ours, ours]] as const) {
    const result = join(a, b)
    assert.equal(result.text, expected)
    assert.deepEqual(result.clashes, [])
  }
  const result = join(ours, theirs)
  compare?.(kind, input, result)
  assert.equal(result.text, join(theirs, ours).text)
  for (const side of [ours, theirs]) assert.equal(join(result.text, side).text, result.text)
  const all = [result.text, ...result.clashes.flatMap(c => [c.ours, c.theirs])].join("\n")
  const words = (s: string) => new Set(s.match(/[\p{L}\d]+/gu))
  const given = words([base, ours, theirs].join("\n"))
  for (const word of words(all)) assert.ok(given.has(word), "invented: " + word)
  for (const word of given) if (!words(base).has(word)) assert.ok(words(all).has(word), "missing: " + word)
  assert.ok(!result.text.includes("remove"), "deletion was undone")
}

const kinds = ["note", "text", "lines", "json", "canvas"] as const
for (const kind of kinds) test(kind + ": identity, convergence, conservation and replay", t => {
  const seed = Number(process.env.ORBIT_SEED ?? 24031)
  t.diagnostic("seed " + seed)
  let state = seed
  const next = (n: number) => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n
  type Row = [string, string, string, string]
  const triple = (rows: Row[]) => {
    const write = (s: 1 | 2 | 3) => {
      const entries = rows.filter(row => row[s]).map(row => [row[0], row[s]] as const)
      if (kind === "json") return JSON.stringify(Object.fromEntries(entries))
      if (kind === "canvas") return JSON.stringify({ nodes: entries.map(([id, text]) => ({ id, text })), edges: [] })
      return entries.map(([id, value]) => id + " " + value + "\n").join("")
    }
    return { base: write(1), ours: write(2), theirs: write(3) }
  }
  for (let n = 0; n < 600; n++) {
    const rows: Row[] = []
    for (let i = next(10) + 3; i > 0; i--) {
      const word = ["提交", "ship", "核对", "review"][next(4)]! + next(200)
      const action = next(9)
      rows.push(["row" + i, action === 0 ? "remove" : word, action === 0 ? "" : action <= 3 ? "早" + i : word,
        action === 0 ? "remove" : action >= 3 && action < 7 ? "late" + i : word])
      rows.push(["gap" + i, "same", "same", "same"])
    }
    try { check(kind, triple(rows)) }
    catch (error) {
      for (let i = rows.length - 1; i >= 0; i--) {
        const smaller = rows.filter((_, j) => i !== j)
        try { check(kind, triple(smaller)) } catch { rows.splice(i, 1) }
      }
      assert.fail("seed " + seed + " trial " + n + " shrunk: " + JSON.stringify(triple(rows)) + "\n" + error)
    }
  }
})

test("an unknown or unrelated ancestor cannot turn two saves into two sentences", () => {
  for (const base of [null, "A different page."]) {
    const result = merge("note", { base, ours: "We ship", theirs: "We ship on Friday." })
    assert.equal(result.origin, base === null ? "missing" : "unrelated")
    assert.equal(result.text, "We ship on Friday.")
  }
  const unknown = merge("note", { base: null, ours: "yes", theirs: "no" })
  assert.equal(unknown.clashes[0]?.reason, "missing")
})

test("the quoted text follows edits above; a changed or ambiguous target is not overwritten", () => {
  const { text, clashes } = merge("note", { base: "Start\n要点 周五\nEnd", ours: "Start\n要点 周四\nEnd", theirs: "Start\n要点 周三\nEnd" })
  const clash = JSON.parse(JSON.stringify(clashes[0]))
  const side = clash.quote === clash.ours ? "theirs" : "ours"
  assert.equal(apply("Intro\n" + text, clash, side), "Intro\nStart\n" + clash[side] + "End")
  assert.equal(apply(text.replace(clash.quote, "edited\n"), clash, side), null)
  assert.equal(apply(text + "\n" + text, clash, side), null)
})

test("a canvas choice follows its node, not its old index, and does not reset a later edit", () => {
  const make = (value: string) => JSON.stringify({nodes: [{ id: "one", text: value }], edges: []})
  const { text, clashes } = merge("canvas", { base: make("A"), ours: make("B"), theirs: make("C") })
  const doc = JSON.parse(text)
  doc.nodes.unshift({ id: "other", text: "B" })
  const chosen = apply(JSON.stringify(doc), clashes[0]!, "theirs")
  assert.ok(chosen)
  assert.deepEqual(JSON.parse(chosen).nodes.map((n: { text: string }) => n.text), ["B", "C"])
  assert.equal(apply(make("fourth"), clashes[0]!, "ours"), null)
})

test("formulas, code and a date remain atomic; independent changes in a callout and properties survive", () => {
  for (const mark of ["$$", "~~~"]) {
    const base = [mark, "old + middle + old", mark].join("\n")
    assert.equal(merge("note", { base, ours: base.replace("old", "one"), theirs: base.replace("old\n", "two\n") }).clashes.length, 1)
  }
  const base = "---\ntags: [a]\n---\n> [!note]\n> 截止 2026-12-01。\n"
  const result = merge("note", { base, ours: base.replace("[a]", "[a, b]").replace("12-01", "12-13"),
    theirs: base.replace("[a]", "[a, c]").replace("12-01", "12-02") })
  assert.match(result.text, /tags: \[a, [bc], [bc]\]/)
  assert.equal(result.clashes.length, 1)
  assert.doesNotMatch(result.text, /12-23/)
})
