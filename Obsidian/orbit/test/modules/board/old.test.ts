import { deepStrictEqual, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardView } from "../../../src/contracts/board.ts"
import { importDev23Views } from "../../../src/modules/board/old.ts"
import { unsupportedIn } from "../../../src/modules/board/views.ts"

test("dev.23 views are read one at a time: a bad record takes no other with it, and what this version can't show yet stays in the view", { tags: ["board.shared-views"] }, () => {
  const { migrated, failed } = importDev23Views([
    { name: "Weekly board", layout: "board", groupBy: "assignee", sortBy: "due", filters: { status: "todo\nin-progress", query: "print" }, showDone: true },
    null,
    { name: "Broken filters", filters: "not-an-object" },
    { name: "Future canvas", layout: "canvas", swimlane: "priority", checkboxes: "marked", density: "compact", groupBy: "project" },
  ])
  deepStrictEqual(failed.map(one => one.index), [1, 2])
  const [weekly, canvas] = migrated.map(one => one.view)
  deepStrictEqual([migrated[0]!.name, weekly!.layout, weekly!.group, weekly!.search, weekly!.done], ["Weekly board", "columns", "assignees", "print", "all"])
  deepStrictEqual([migrated[1]!.name, canvas!.layout, canvas!.swimlane, canvas!.checkboxes, canvas!.density], ["Future canvas", "canvas", "priority", "marked", "compact"])
  for (const view of [weekly, canvas]) strictEqual(boardView.check(view).ok, true)
  deepStrictEqual(unsupportedIn(canvas!).map(one => one.en), ["canvas layout", "swimlanes", "note checkboxes"])
})
