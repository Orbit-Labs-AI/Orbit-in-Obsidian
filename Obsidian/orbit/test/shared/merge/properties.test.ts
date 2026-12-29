import assert from "node:assert/strict"
import { test } from "node:test"
import { apply, merge } from "../../../src/shared/merge/index.ts"

function join(base: string, ours: string, theirs: string) {
  const result = merge("note", { base, ours, theirs })
  assert.ok(result.text === merge("note", { base, ours: theirs, theirs: ours }).text)
  return result
}

const page = (field: string) => "---\n" + field + "\n---\n\nBody\n"

test("a duplicate key asks about properties, leaving independent edits in both paragraphs", () => {
  const base = page("team: blue") + "\nNext\n"
  const ours = base.replace("blue", "blue\nteam: gold").replace("Body", "Mine")
  const theirs = base.replace("blue", "red").replace("Next", "Yours")
  const { text, clashes } = join(base, ours, theirs)
  assert.equal(clashes.length, 1)
  assert.equal(clashes[0]!.kind, "frontmatter")
  assert.ok(!clashes[0]!.quote.includes("Mine"))
  for (const [side, version] of [["ours", ours], ["theirs", theirs]] as const) {
    assert.equal(apply(text, clashes[0]!, side), version.replace("Body", "Mine").replace("Next", "Yours"))
  }
})

for (const [what, base, ours, theirs] of [
  ["status", "status: open", "status: local", "status: remote"],
  ["aliases", "aliases: []", 'aliases: ["Wang, Mei"]', 'aliases: ["Wang, Lin"]'],
  ["different parts of a name", 'aliases: ["Wang, Mei"]', 'aliases: ["Wang, Lin"]', 'aliases: ["Chen, Mei"]'],
  ["invalid day", "updated: 2025-02-25", "updated: 2025-02-28", "updated: 2025-02-29"],
  ["invalid UTC time", "updated: 2024-02-28", "updated: 2024-02-29T12:10:00Z", "updated: 2024-02-29T88:99:00Z"],
  ["not a timestamp", "updated: waiting", "updated: accepted", "updated: refused"],
  ["list block scalar", "sources: |\n  James", "sources: |\n  Diana", "sources: |\n  Nancy"]
] as const) test("properties keep both choices intact: " + what, () => {
  const { text, clashes } = join(page(base), page(ours), page(theirs))
  assert.equal(clashes.length, 1)
  assert.equal(clashes[0]!.kind, "frontmatter")
  assert.equal(apply(text, clashes[0]!, "ours"), page(ours))
  assert.equal(apply(text, clashes[0]!, "theirs"), page(theirs))
})

test("UTC times compare by instant on leap day, including milliseconds", () => {
  const result = join(page("updated: 2024-02-28"), page("updated: 2024-02-29T12:00:00Z"), page("updated: 2024-02-29T12:00:00.025Z"))
  assert.equal(result.text, page("updated: 2024-02-29T12:00:00.025Z"))
  assert.deepEqual(result.clashes, [])
})

test("plain tag lists combine both additions and retain a following comment", () => {
  for (const [one, local, remote, comment] of [
    ["one", "local", "remote", ""],
    ["fish", "fin", "tuna", "\n# Meeting at noon"]
  ] as const) {
    const result = join(page(`tags: [${one}]`), page(`tags: [${one}, ${local}]` + comment), page(`tags: [${one}, ${remote}]`))
    assert.equal(result.text, page(`tags: [${one}, ${local}, ${remote}]` + comment))
    assert.deepEqual(result.clashes, [])
  }
})

test("a quoted Reviewer property still lets a request for changes beat a concurrent approval", () => {
  for (const [reviewers, waiting] of [
    ['["Ada"]', "待 Ada 审阅"],
    ['["Ada", "Bob"]', "待 Ada、Bob 审阅"],
    ["['Ada', 'Bob']", "待 Ada、Bob 审阅"],
    ['\n  - "Ada"\n  - "Bob"', "待 Ada、Bob 审阅"],
  ] as const) {
    const note = (type: string, words: string) =>
      `---\nReviewer: ${reviewers}\n---\n> [!${type}|orbit-review-12345678-1234-4321-8321-123456789abc] Agent 撰写 · ${words}\n\nBody\n`
    const req = note("danger", waiting)
    const yes = note("success", "Ada 已审阅通过")
    const no = note("warning", "Ada 要求修改")
    const result = join(req, yes, no)
    assert.equal(result.text, no)
    assert.deepEqual(result.clashes, [])
  }
})
