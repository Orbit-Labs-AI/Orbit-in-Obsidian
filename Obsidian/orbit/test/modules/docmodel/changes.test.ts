import assert from "node:assert/strict"
import test from "node:test"
import { blocksChanged, type BlocksChanged } from "../../../src/contracts/docmodel.ts"
import { DELTA, desk, onEngine } from "./desk.ts"

test("one burst in the real page engine announces just the changed block, once, without its text", { tags: ["docmodel.told-once"] }, async t => {
  const one = await desk({ [DELTA]: "First\n\nKeep\n" }), seen: BlocksChanged[] = [], stop = new AbortController()
  t.after(() => { stop.abort(); return one.close() })
  await one.world.finish(one.orbit.part("host").start())
  await one.read({ file: DELTA })
  one.orbit.stay(one.orbit.me, stop.signal).on(blocksChanged, change => { seen.push(change) })
  const { host, open } = onEngine(one), pane = open(DELTA, "main")
  pane.type("!", 5)
  pane.type("?", 6)
  assert.equal(seen.length, 0)
  host.flush()
  await one.world.run()
  assert.equal(host.events.length, 1)
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0]!.changes, [{ is: "changed", was: { kind: "paragraph", index: 0, from: 0, to: 5 }, now: { kind: "paragraph", index: 0, from: 0, to: 7 }, moved: false }])
  assert.doesNotMatch(JSON.stringify(seen), /First|Keep/)
  host.flush()
  await one.world.run()
  assert.equal(seen.length, 1)
})

test("new, gone, moved and edited blocks are distinct; shifting a later block is not a move", { tags: ["docmodel.told-once"] }, async t => {
  const one = await desk(), seen: BlocksChanged[] = [], stop = new AbortController()
  t.after(() => { stop.abort(); return one.close() })
  await one.world.finish(one.orbit.part("host").start())
  await one.read({ file: DELTA })
  one.orbit.stay(one.orbit.me, stop.signal).on(blocksChanged, change => { seen.push(change) })
  const before = "A ^a\n\nB ^b\n\nC ^c\n\nD ^d\n\nE ^e"
  const after = "B ^b\n\nChanged ^c\n\nA ^a\n\nNew ^new\n\nE ^e"
  one.pageChanged({ path: DELTA, before, after, origin: { is: "other" }, saved: true })
  await one.world.run()
  assert.deepEqual(seen.flatMap(s => s.changes.map(b => b.is)).sort(), ["added", "changed", "moved", "removed"])
  assert.ok(seen[0]!.changes.some(c => c.is === "moved" && c.was.index === 0 && c.now.index === 2))
  assert.ok(seen[0]!.changes.some(c => c.is === "changed" && c.was.index === 2 && c.now.index === 1))
  one.pageChanged({ path: DELTA, before: "| A |\n| --- |\n| B |", after: "| A |\n| ---: |\n| B |", origin: { is: "other" }, saved: true })
  await one.world.run()
  assert.deepEqual(seen[1]!.changes.map(c => "now" in c && c.now.index), [0])
})
