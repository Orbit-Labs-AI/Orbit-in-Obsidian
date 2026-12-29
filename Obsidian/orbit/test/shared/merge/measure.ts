import {createRequire} from "node:module"
import {performance} from "node:perf_hooks"
import assert from "node:assert/strict"
import {merge} from "../../../src/shared/merge/index.ts"

const require = createRequire(import.meta.url)
const diff = require("../../../../orbit-core/runtime/diff-keys.js")
let count = 0
const original = diff.diffKeys
diff.diffKeys = (a: string[], b: string[], ...args: unknown[]) => {
  count += a.length + b.length
  return original(a, b, ...args)
}
const sync = require("../../../../orbit-sync/src/merge.js")
diff.diffKeys = original
const row = "This paragraph belongs to this note and ends here.\n"
for (const size of [1024, 20000, 200000, 1500000]) {
  const mid = "Our draft is due Monday before lunch.\n"
  const left = row.repeat(Math.floor((size - mid.length) / row.length / 2))
  const right = row.repeat(Math.floor((size - mid.length - left.length) / row.length))
  const tail = "a".repeat(size - left.length - right.length - mid.length)
  const base = left + mid + right + tail
  const ours = base.replace("Monday", "Friday"), theirs = base.replace("Monday","Tuesday")
  count = 0
  const t0 = performance.now()
  const old = sync.mergeNote(base,ours,theirs)
  const t1 = performance.now()
  const result = merge("note",{base,ours,theirs})
  const t2 = performance.now()
  assert.ok(old.text === result.text)
  assert.equal(result.clashes.length, 1)
  assert.equal(result.clashes[0]?.theirs, mid.replace("Monday","Tuesday"))
  console.log({bytes:base.length,oldSteps:count,steps:result.steps,oldMs:t1-t0,ms:t2-t1})
}
