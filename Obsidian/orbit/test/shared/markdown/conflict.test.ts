import assert from "node:assert/strict"
import test from "node:test"
import { conflictsIn } from "../../../src/shared/markdown/conflict.ts"

const pair = "<<<<<<< HEAD\n- [ ] Mine\n=======\n- [x] Theirs\n>>>>>>> origin/main"

test("two and three versions are slices of the actual file, also with BOM and CRLF", { tags: ["docmodel.patch"] }, () => {
  const three = pair.replace("=======", "||||||| base\n- [ ] Earlier\n=======").replaceAll("\n", "\r\n")
  const text = "\uFEFF" + three + "\r\n\r\n" + pair
  const [a, b, extra] = conflictsIn(text)
  assert.ok(a?.base && b && !extra)
  assert.equal(text.slice(a.from, a.to), three + "\r\n")
  assert.equal(text.slice(a.ours.from, a.ours.to), "- [ ] Mine\r\n")
  assert.equal(text.slice(a.base.from, a.base.to), "- [ ] Earlier\r\n")
  assert.equal(text.slice(a.theirs.from, a.theirs.to), "- [x] Theirs\r\n")
  assert.equal(text.slice(b.from, b.to), pair)
  assert.equal(b.base, null)
})

test("setext underlines, quotations and examples are not conflicts, even next to one", { tags: ["docmodel.patch"] }, () => {
  for (const sample of [
    "Project title\n=======\n\n- [ ] Ship it @bob\n", ">>>>>>> a seven-level quote\n",
    "=======\n<<<<<<< ours\n>>>>>>> theirs\n", ">>>>>>> theirs\n=======\n<<<<<<< ours\n",
    "<<<<<<< ours\n=======\n", "~~~md\n" + pair + "\n~~~", "> " + pair.replaceAll("\n", "\n> "),
    "$$\n" + pair + "\n$$", "%%\n" + pair + "\n%%",
  ]) {
    assert.equal(conflictsIn(sample).length, 0, sample)
    assert.equal(conflictsIn(sample + "\n\n" + pair).length, 1, sample)
  }
})

test("a fence opened on one side cannot hide a real merge conflict", { tags: ["docmodel.patch"] }, () => {
  const text = "<<<<<<< HEAD\n~~~js\nours\n=======\ntheirs\n>>>>>>> branch\n"
  const [group] = conflictsIn(text)
  assert.ok(group)
  assert.equal(text.slice(group.theirs.from, group.theirs.to), "theirs\n")
})

test("empty versions still count and a fresh opening supersedes an incomplete one", { tags: ["docmodel.patch"] }, () => {
  const text = "<<<<<<< old\n<<<<<<< A\n=======\n>>>>>>> B\n"
  const [hit] = conflictsIn(text)
  assert.ok(hit)
  assert.equal(hit.from, text.indexOf("<<<<<<< A"))
  assert.equal(hit.ours.from, hit.ours.to)
  assert.equal(hit.theirs.from, hit.theirs.to)
})
