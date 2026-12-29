import { strict as assert } from "node:assert"
import { test } from "node:test"
import { compileFilter, isFilter, resolveFilter } from "../../src/shared/filter.ts"
import type { Filter, FilterIssue } from "../../src/shared/filter.ts"

test("A note or a rule keeps me and this note as names, never the identity of the person who saved it", () => {
  const assigned: Filter = [{ ref: "me" }]
  const here: Filter = { not: [{ ref: "note" }] }
  const context = { me: "a", note: "notes/草稿.md" }
  assert.equal(compileFilter(assigned, context)(["a", "b"]), true)
  assert.equal(compileFilter(assigned, { me: "b" })("a"), false)
  assert.equal(compileFilter(here, context)(["notes/草稿.md", "elsewhere"]), false)
  assert.deepEqual(assigned, [{ ref: "me" }])
  const issues: FilterIssue[] = []
  assert.equal(compileFilter(here, {}, issue => issues.push(issue))("anything"), false)
  assert.deepEqual(issues, [{ kind: "unresolved-filter", ref: "note" }])
})

test("Today comes from the reader's calendar; a week can start Sunday; next n days includes today", () => {
  const today = "2024-03-03"
  assert.deepEqual(resolveFilter({ ref: "today" }, { today }), [today])
  assert.deepEqual(resolveFilter({ ref: "this-week" }, { today }), { from: "2024-02-26", to: "2024-03-03" })
  assert.deepEqual(resolveFilter({ ref: "this-week" }, { today, weekStartsOn: 7 }), { from: today, to: "2024-03-09" })
  assert.deepEqual(resolveFilter({ ref: "next-days", days: 2 }, { today }), { from: today, to: "2024-03-04" })
  const earlier = compileFilter({ ref: "before-today" }, { today })
  assert.equal(earlier(today), false)
  assert.equal(earlier("2024-02-29"), true)
  assert.equal(earlier(null), false)
  assert.equal(compileFilter({ ref: "today" }, { today: "2023-02-29" })("2023-02-29"), false)
})

test("A filter accepts only its declared forms, including missing fields, numbers, dates and names", () => {
  for (const filter of [[false, true, 0], [null], [{ ref: "me" }], { not: ["x"] }, { from: "2024-01-01" }, { ref: "next-days", days: 7 }]) {
    assert.ok(isFilter(filter))
  }
  for (const filter of [null, {}, "text", { ref: "eventually" }, { ref: "next-days", days: 0 }, [{ ref: "unknown" }], { from: 1, to: "2" }, { not: "x" }]) {
    assert.equal(isFilter(filter), false)
  }
  for (const missing of [null, undefined, "", []]) assert.ok(compileFilter([null])(missing))
  assert.equal(compileFilter({ from: 3 })(["3", 2]), false)
  assert.equal(compileFilter({ from: 3 })([0, 3]), true)
  assert.equal(compileFilter({ not: ["a"] })(["a", "b"]), false)
  assert.equal(compileFilter([])("any"), false)
  for (const nonFinite of [NaN, Infinity, -Infinity]) {
    assert.equal(compileFilter([null])(nonFinite), true)
    assert.equal(compileFilter({ not: [null] })(nonFinite), false)
    assert.equal(compileFilter({ from: 0 })(nonFinite), false)
    assert.equal(compileFilter({ to: 100 })(nonFinite), false)
  }
})

test("My agents expands at read time; a reader with no agents never sees everyone's work", () => {
  const agents: Filter = [{ ref: "my-agents" }]
  assert.equal(compileFilter(agents, { myAgents: ["assistant", "reviewer"] })("reviewer"), true)
  assert.equal(compileFilter(agents, { myAgents: [] })("stranger"), false)
  assert.equal(compileFilter(agents)("stranger"), false)
  assert.equal(compileFilter({ not: agents }, { myAgents: [] })("stranger"), true)
})

test("Named calendar periods and rolling windows differ across month, leap day and year boundaries", () => {
  const context = { today: "2024-03-01" }
  for (const [term, expected] of [
    [{ ref: "yesterday" }, ["2024-02-29"]],
    [{ ref: "tomorrow" }, ["2024-03-02"]],
    [{ ref: "last-week" }, { from: "2024-02-19", to: "2024-02-25" }],
    [{ ref: "last-month" }, { from: "2024-02-01", to: "2024-02-29" }],
    [{ ref: "next-year" }, { from: "2025-01-01", to: "2025-12-31" }],
    [{ ref: "last-days", days: 30 }, { from: "2024-02-01", to: "2024-03-01" }],
    [{ ref: "next-weeks", weeks: 2 }, { from: "2024-03-01", to: "2024-03-14" }],
    [{ ref: "next-months", months: 2 }, { from: "2024-03-01", to: "2024-04-30" }],
  ] as const) {
    assert.ok(isFilter(term))
    assert.deepEqual(resolveFilter(term, context), expected)
  }
  assert.deepEqual(resolveFilter({ ref: "next-months", months: 1 }, { today: "2024-01-31" }), { from: "2024-01-31", to: "2024-02-28" })
})
