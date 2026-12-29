import { strict as assert } from "node:assert"
import { test } from "node:test"
import { boardRows, type RowView } from "../../../../src/modules/board/rows/rows.ts"
import type { RowSource } from "../../../../src/contracts/board.ts"

test("10,000 things, five levels, two groupings: one edited leaf replaces only its own row", { tags: ["board.long-lists"] }, t => {
  const items = Array.from({ length: 10_000 }, (_, i) => ({
    id: String(i), parent: i % 5 ? String(i - 1) : null, title: "周报 " + i,
    project: "p" + (Math.floor(i / 5) % 7), status: i % 11 ? "todo" : "waiting", estimate: i % 7,
  }))
  const source: RowSource<typeof items[number]> = {
    id: item => item.id, parent: item => item.parent,
    fields: {
      project: { read: item => item.project },
      status: { read: item => item.status },
      estimate: { read: item => item.estimate, sum: true },
    },
  }
  const view: RowView = {
    group: "project", swimlane: "status", order: [{ field: "estimate" }], filters: { estimate: { from: 0 } },
  }
  const start = performance.now()
  const first = boardRows(items, source, view)
  const elapsed = performance.now() - start
  assert.equal(first.count, 10_000)
  assert.equal(first.cells.length, 14)
  assert.equal(Math.max(...first.cells.flatMap(cell => cell.rows.map(row => row.level))), 4)
  const edited = items.slice()
  edited[edited.length - 1] = { ...items.at(-1)!, title: "周报修订" }
  const edit = performance.now()
  const next = boardRows(edited, source, view, first)
  const update = performance.now() - edit
  const changed = next.rows.filter((r, i) => r !== first.rows[i])
  assert.equal(changed.length, 1)
  assert.ok(changed[0]?.kind === "item" && changed[0].id === "9999")
  t.diagnostic(`Cold ${elapsed.toFixed(2)} ms, edit ${update.toFixed(2)} ms, reused ${next.rows.length - changed.length}/${next.rows.length}`)
})
