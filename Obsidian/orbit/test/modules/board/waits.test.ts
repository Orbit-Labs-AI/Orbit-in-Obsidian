import { deepStrictEqual } from "node:assert/strict"
import { test } from "node:test"
import type { Item } from "../../../src/modules/board/tasks.ts"
import type { Board, Row } from "../../../src/modules/board/view/board.ts"
import { about } from "../../../src/modules/board/view/fields.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { mount } from "../../../src/ui/mount.ts"
import type { Child } from "../../../src/ui/index.ts"
import { domHost } from "../../ui/dom-host.ts"

const boardOn = (layout: string) => ({ alone: true, layout: { value: layout }, commentCounts: { value: new Map() }, fields: { value: [] }, today: { value: "2026-12-30" }, proofOf: () => ({ state: "proven", device: null, deviceName: null, signer: null, person: null }) }) as unknown as Board
const item = { key: "task:one", status: "todo", waiting: [{ on: "start", day: "2027-01-04" }], subtasks: { all: 0, done: 0 }, row: { repeat: null, due: null, $: { open: [] } } } as unknown as Item
const says = (draw: () => Child) => {
  const env = domHost()
  ;(env.host.language as { value: "zh" | "en" }).value = "zh"
  const root = env.win.document.createElement("div")
  env.win.document.body.append(root)
  const mounted = mount(env.host, root, draw), said = root.textContent
  mounted.end()
  env.dispose()
  return said
}

test("the reason for waiting in the list and in Today says the date without the day of the week", () => {
  const after = (layout: string) => says(() => new Rows(boardOn(layout)).after({ item } as Row) as Child)
  deepStrictEqual(after("list"), "1月4日起可以做")
  deepStrictEqual(after("today"), "1月4日起可以做")
  deepStrictEqual(says(() => about(boardOn("list"), item)), "1月4日周一起可以做", "the waits column has room for the day of the week")
})
