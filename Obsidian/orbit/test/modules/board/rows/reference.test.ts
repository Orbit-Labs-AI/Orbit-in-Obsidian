import { strict as assert } from "node:assert"
import { test } from "node:test"
import { boardRows } from "../../../../src/modules/board/rows/rows.ts"
import type { BoardSource, BoardView } from "../../../../src/modules/board/rows/types.ts"

interface Thing {
  id: string
  parent: string | null
  project: string
  status: string
  estimate: number
  waiting: boolean
}

const source: BoardSource<Thing> = {
  id: t => t.id, parent: t => t.parent,
  states: { done: { status: ["done"] } },
  fields: {
    project: { read: t => t.project }, status: { read: t => t.status },
    estimate: { read: t => t.estimate, sum: true }, waiting: { read: t => t.waiting },
  },
}

function reference(items: Thing[], waiting: boolean, levels: boolean, descending: boolean, limit: number) {
  const sorted = items.slice().sort((a, b) => (descending ? -1 : 1) * (a.estimate - b.estimate) || (a.id < b.id ? -1 : 1))
  const candidates = sorted.filter(t => !waiting || t.waiting)
  const done = candidates.filter(t => t.status === "done")
  const matches = candidates.filter(t => t.status !== "done" || done.indexOf(t) < limit)

  function path(t: Thing): string[] {
    const parent = items.find(other => other.id === t.parent)
    return parent ? [...path(parent), parent.id] : []
  }
  function branch(parent: string | null): Thing[] {
    return sorted.filter(t => t.parent === parent).flatMap(t => [t, ...branch(t.id)])
  }
  const ordered = levels ? branch(null) : sorted
  const cells = []
  for (const project of [...new Set(items.map(t => t.project))].sort()) {
    for (const status of [...new Set(items.map(t => t.status))].sort()) {
      const counted = matches.filter(t => t.project === project && t.status === status)
      if (!counted.length) continue
      const rows = ordered.filter(t => counted.includes(t) || (levels && counted.some(other => path(other).includes(t.id))))
      cells.push({
        project, status, count: counted.length, estimate: counted.reduce((sum, t) => sum + t.estimate, 0),
        rows: rows.map(t => [t.id, !counted.includes(t), levels ? path(t).length : 0, path(t)]),
        cards: rows.filter(t => counted.includes(t)).map(t => t.id),
      })
    }
  }
  return { cells, hiddenDone: Math.max(0, done.length - limit), hiddenWaiting: items.length - candidates.length }
}

test("Seeded workspaces agree with checking each possible cell and tracing every matching thing up to its root", () => {
  let seed = 12345
  const draw = (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 4294967296 * size)
  }
  for (let workspace = 0; workspace < 180; workspace++) {
    const items: Thing[] = Array.from({ length: 1 + draw(34) }, (_, i) => ({
      id: String(i), parent: i && draw(4) ? String(draw(i)) : null, project: "p" + draw(3),
      status: ["done", "todo", "review"][draw(3)]!, estimate: draw(8), waiting: !!draw(2),
    }))
    const waiting = !!draw(2)
    const levels = !!draw(2)
    const descending = !!draw(2)
    const done = draw(6)
    const view: BoardView = {
      version: 1, group: "project", swimlane: "status", done, levels,
      filters: waiting ? { waiting: [true] } : {}, order: [{ field: "estimate", direction: descending ? "desc" : "asc" }],
    }
    const result = boardRows(items.slice().reverse(), source, view)
    const cells = result.cells.map(cell => ({
      project: cell.group, status: cell.swimlane, count: cell.count, estimate: cell.sums.estimate,
      rows: cell.rows.map(row => [row.id, row.context, row.level, row.path]),
      cards: cell.cards.flatMap(card => [card.row.id, ...card.parts.map(row => row.id)]),
    }))
    const expected = reference(items, waiting, levels, descending, done)
    assert.deepEqual({ cells, hiddenDone: result.hidden.done, hiddenWaiting: result.hidden.filters.waiting ?? 0 }, expected, "workspace " + workspace)
  }
})
