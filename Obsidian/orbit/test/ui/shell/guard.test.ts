import assert from "node:assert/strict"
import test from "node:test"
import { guardBlock } from "../../../src/ui/shell/reading.ts"

test("a throw or rejection while setting up a note block is reported once and the next block still runs", { tags: ["docmodel.render-guard"] }, async () => {
  const rendered: string[] = [], failures: unknown[] = []
  const draw = (text: string) => {
    if (text === "throw") throw new Error("first")
    if (text === "reject") return Promise.reject(new Error("second"))
    rendered.push(text)
  }
  const render = guardBlock(draw, error => { failures.push(error) })
  for (const block of ["before", "throw", "middle", "reject", "after"]) await render(block)
  assert.deepEqual(rendered, ["before", "middle", "after"])
  assert.deepEqual(failures.map(error => (error as Error).message), ["first", "second"])
})
