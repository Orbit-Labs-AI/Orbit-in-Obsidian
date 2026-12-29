import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, taskKind } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject, projects } from "../../../src/contracts/project.ts"
import { createTask, finishTask, submitTask, tasks, type Task, type TaskKey } from "../../../src/contracts/task.ts"
import { inboxModule } from "../../../src/contracts/inbox.ts"
import type { Module } from "../../../src/kernel/index.ts"
import { clearSelfParents, collectFaults } from "../../../src/modules/board/view/faults.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { Board, type Around } from "../../../src/modules/board/view/board.ts"
import { folding } from "../../../src/ui/folds.ts"
import { Device, World } from "../../kit/world/world.ts"
import { anchor, Device as Member, module as taskMod, project as projectMod } from "../task/fixture.ts"
import { around, boardOn } from "./stand.ts"
import { effect } from "@preact/signals"

const modules: readonly Module[] = [
  projectMod, anchor, taskMod,
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
]

async function desk() {
  const world = new World(7), orbit = await new Device(world, modules, "ada").open(), { me } = orbit
  const end = new AbortController(), stops: (() => void)[] = []
  await world.finish(orbit.part("board").start())
  const makeProject = async (name: string) => (await world.finish(me.call(createProject, { name }))).out.project
  const makeTask = async (input: Record<string, unknown>) => (await world.finish(me.call(createTask, input as never))).out.tasks[0] as TaskKey
  const kept = new Map<string, unknown>()
  const open = async (input?: object, lines?: Around["lines"]) => {
    const board = boardOn(orbit, me, end.signal, stops, input, kept, lines)
    await world.run()
    return board
  }
  return { world, orbit, me, kept, makeProject, makeTask, open, close: () => { for (const stop of stops) stop(); end.abort() } }
}

test("board.menu returns contributed at:'board' lines with exact shown items and without naming other modules", { tags: ["board.menu"] }, async () => {
  const { makeTask, open, close } = await desk()
  const a = await makeTask({ title: "Alpha canvas" }), b = await makeTask({ title: "Beta notes" })
  const calls: { at: string; about: unknown }[] = []
  const board = await open({ view: { layout: "list", search: "Alpha" } }, (at, about) => {
    calls.push({ at, about })
    return at === "board" ? [
      { id: "graph.export", label: ["导出到白板", "Export to canvas"], section: "share", order: 1, icon: "layout-dashboard", onPress: () => {} },
      { id: "sync.fetch", label: ["立即同步", "Fetch now"], section: "other", order: 2, icon: "refresh-cw", onPress: () => {} },
      { id: "document.scope", label: ["读取哪些笔记", "Which notes are read"], section: "other", order: 3, icon: "folder-search", onPress: () => {} },
    ] : []
  })
  const lines = board.menu()
  deepStrictEqual(lines.map(one => one.id), ["graph.export", "sync.fetch", "document.scope"])
  deepStrictEqual(calls.at(-1), { at: "board", about: { items: [a] } })
  ok(b !== a)
  close()
})

test("board.progress: project headings keep total done and overdue counts even when filters hide overdue or done tasks (work-33)", { tags: ["board.progress"] }, async () => {
  const { world, orbit, me, makeProject, makeTask, open, close } = await desk()
  const proj = await makeProject("TideLog")
  const lateTodo = await makeTask({ title: "Late todo", project: proj, due: "2020-01-01" })
  const active = await makeTask({ title: "Active task", project: proj, status: "in-progress" })
  const finished = await makeTask({ title: "Done task", project: proj })
  await world.finish(me.call(finishTask, { tasks: [finished] }, { expect: [me.get(tasks, finished)!.$.revision], press: orbit.press() }))
  const board = await open({ view: { layout: "list", group: "project", filters: { status: ["in-progress"] } } })
  const rows = new Rows(board)
  const heads = rows.heads(board.shown.value!.groups, rows.items())
  const head = heads.find(one => one.id === proj)!
  ok(head, "project head present")
  strictEqual(rows.items().length, 1, "only in-progress task is shown")
  strictEqual(rows.items()[0]!.id, active)
  strictEqual(rows.late.value.get(proj), 1, "hidden overdue task is counted in project overdue")
  deepStrictEqual(head.more, ["3 项中完成 1 项，逾期 1 项", "1 of 3 done, 1 overdue"])
  ok(lateTodo !== active)
  close()
})

test("board.fold-groups: place is shared across layouts and link visits keep folds ephemeral", { tags: ["board.fold-groups"] }, async () => {
  const { makeTask, open, kept, close } = await desk()
  await makeTask({ title: "Fold me" })
  const normal = await open()
  const host = { keep: { read: (k: string) => kept.get(k) ?? null, write: (k: string, v: unknown) => { kept.set(k, v); return true } } } as never
  strictEqual(normal.place("list"), normal.place("table"))
  strictEqual(normal.place("list"), normal.place("columns"))
  const saved = folding(host, normal.place("list"))
  saved.set("group\nproject:1", false)
  strictEqual(folding(host, normal.place("table")).folds.value.get("group\nproject:1"), false)

  const visit = await open({ view: { layout: "list", filters: { overdue: [true] } } })
  ok(visit.place("list").startsWith("visit:"))
  const visited = folding(host, visit.place("list"))
  visited.set("group\nproject:1", true)
  visited.set("group\nproject:2", false)
  strictEqual(folding(host, normal.place("list")).folds.value.get("group\nproject:1"), false, "saved fold unchanged by visit")
  strictEqual(folding(host, normal.place("list")).folds.value.get("group\nproject:2"), undefined, "visit collapse not persisted")
  close()
})

test("board.fast-start: off-screen board pauses row updates until visible again and retry re-subscribes", { tags: ["board.fast-start"] }, async () => {
  const { world, orbit, me, makeTask, close } = await desk()
  const end = new AbortController(), stops: (() => void)[] = []
  let onSeen: ((now: boolean) => void) | undefined
  const stay = orbit.stay(me, end.signal), win = { CSS: { escape: (w: string) => w } }
  const board = new Board({
    stay, screen: { input: { view: { layout: "list" } }, el: {}, pressed: () => orbit.press(), title() {} },
    life: { own: (s: () => void) => stops.push(s), effect: (r: () => void) => stops.push(effect(r)), on: () => () => {}, seen: (_el: unknown, fn: (now: boolean) => void) => { onSeen = fn }, after: () => () => {} },
    ground: { host: { hands: { value: { form: "computer", keyboard: "keys" } }, life: { ended: true }, keep: { read: () => null, write: () => true }, language: { value: "en", peek: () => "en" } }, clock: { now: () => Date.now() }, win: { value: win, peek: () => win } },
  } as never, orbit.store.device, around)
  await world.run()
  strictEqual(board.tasks.value!.items.length, 0)
  onSeen!(false)
  await makeTask({ title: "Hidden while away" })
  await world.run()
  strictEqual(board.tasks.value!.items.length, 0, "hidden board does not redraw")
  onSeen!(true)
  strictEqual(board.tasks.value!.items.length, 1, "visible board catches up immediately")
  board.loadFailed.value = ["读取失败", "Failed to read"]
  board.retry()
  strictEqual(board.loadFailed.value, null)
  strictEqual(board.tasks.value!.items.length, 1)
  for (const s of stops) s()
  end.abort()
  close()
})

test("board.faults: a separate task keeps the exact words, tags and empty due date of the second copy", { tags: ["board.faults"] }, async () => {
  const { world, me, makeTask, open, close } = await desk()
  const key = await makeTask({ title: "Second", description: "  keep both lines\n- [ ] Look", tags: ["proof"], due: null, estimate: 2 })
  const board = await open({ view: { layout: "list" } })
  const row = me.get(tasks, key)!
  board.rows.value = [{ ...row, title: "First" }, row]
  const repair = collectFaults(board).find(f => f.kind === "duplicate-id")!.action!
  await world.finish(Promise.resolve(repair.onPress({} as never)))
  const made = [...me.all(tasks)].find(one => one.key !== key)!
  deepStrictEqual([made.title, made.tags, made.due, made.estimate], ["Second", ["proof"], null, 2])
  strictEqual((await world.finish(me.text(tasks, made.key, "description"))).text, "  keep both lines\n- [ ] Look")
  await world.finish(board.undo({} as Event))
  deepStrictEqual([...me.all(tasks)].map(one => one.key), [key])
  close()
})

test("board.faults: collects unreadable, unknown state, conflict, duplicate ID and cycle entries with direct ways out", { tags: ["board.faults"] }, async () => {
  const { makeTask, open, close } = await desk()
  const a = await makeTask({ title: "Normal task" })
  const revealed: string[] = []
  const board = await open({ view: { layout: "list" } })
  const base = board.rows.value!.find(r => r.key === a)!
  const makeSynthetic = (patch: Partial<Task>): Task => ({ ...base, ...patch, $: { ...base.$, ...(patch.$ ?? {}) } })
  board.rows.value = [
    base,
    makeSynthetic({ key: "task:dup" as TaskKey, title: "Dup one" }),
    makeSynthetic({ key: "task:dup" as TaskKey, title: "Dup two" }),
    makeSynthetic({ key: "task:cyc1" as TaskKey, title: "Cycle A", parent: "task:cyc2" as TaskKey }),
    makeSynthetic({ key: "task:cyc2" as TaskKey, title: "Cycle B", parent: "task:cyc1" as TaskKey }),
    makeSynthetic({ key: "task:bad" as TaskKey, title: "Corrupt task", files: ["file:notes/broken.md" as never], $: { ...base.$, open: [{ is: "unreadable", field: "due" }, { is: "other-value", field: "priority" }] } as never }),
    makeSynthetic({ key: "task:fut" as TaskKey, title: "Future task", status: "unknown-future" as never }),
  ]
  const faults = collectFaults(board)
  const kinds = new Set(faults.map(f => f.kind))
  for (const want of ["duplicate-id", "circle", "unreadable", "conflict", "unknown-state"] as const) {
    ok(kinds.has(want), `missing fault kind ${want} in ${[...kinds].join(", ")}`)
  }
  const dupFault = faults.find(f => f.kind === "duplicate-id")!
  ok(dupFault.text[1].includes("Dup one") && dupFault.text[1].includes("Dup two"), dupFault.text[1])
  strictEqual(dupFault.action!.label[1], "Split into separate task")
  strictEqual(faults.find(f => f.kind === "unreadable")!.action!.label[1], "Show the note")
  strictEqual(faults.find(f => f.kind === "unknown-state")!.action!.label[1], "Update Orbit")
  ok(board.shown.value!.rows.some(r => r.kind === "item" && r.id === a), "healthy row remains in the list")
  deepStrictEqual(revealed, [])
  deepStrictEqual(taskKind.views.list.fields, ["status", "assignees", "due"], "the list says state, person and day, each in its column")
  board.rows.value = [base, makeSynthetic({ tags: ["second"], estimate: 2 })]
  const difference = collectFaults(board).find(f => f.kind === "duplicate-id")!.text[1]
  ok(/tags/i.test(difference) && /estimate/i.test(difference), difference)
  board.rows.value = [base, makeSynthetic({ $: { ...base.$, private: true } })]
  const privateFault = collectFaults(board).find(f => f.kind === "duplicate-id")!
  ok(!privateFault.action?.label[1].startsWith("Split"), "a private record cannot be copied into a shared task")
  board.rows.value = [makeSynthetic({ key: a, title: "Self parent", parent: a })]
  strictEqual(collectFaults(board).some(f => f.kind === "circle"), false, "editable self-parent is auto-cleared instead of asking manual work")
  const cleared = new Set<string>()
  clearSelfParents(board, cleared)
  ok(cleared.has(a))
  close()
})

test("board.filter: when field filters by overdue, today, week, later and none, including several buckets at once", { tags: ["board.filter", "task.due"] }, async () => {
  const { makeTask, open, close } = await desk()
  const board = await open({ view: { layout: "list" } })
  const today = board.today.value
  const shift = (days: number) => {
    const d = new Date(`${today}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }
  const kOver = await makeTask({ title: "Past due", due: shift(-2) })
  const kToday = await makeTask({ title: "Due today", due: today })
  const kWeek = await makeTask({ title: "Due in 4 days", due: shift(4) })
  const kLater = await makeTask({ title: "Due later", due: shift(20) })
  const kNone = await makeTask({ title: "No due date", due: null })
  const visible = (when: readonly string[]) => {
    board.set({ filters: { when: [...when] } })
    return new Set(board.shown.value!.rows.flatMap(r => r.kind === "item" && !r.context ? [r.id] : []))
  }
  deepStrictEqual(visible(["overdue"]), new Set([kOver]))
  deepStrictEqual(visible(["today"]), new Set([kToday]))
  deepStrictEqual(visible(["week"]), new Set([kWeek]))
  deepStrictEqual(visible(["later"]), new Set([kLater]))
  deepStrictEqual(visible(["none"]), new Set([kNone]))
  deepStrictEqual(visible(["overdue", "today", "none"]), new Set([kOver, kToday, kNone]))
  close()
})

test("board.waiting: Today reads waiting count solely from Inbox and shows nothing when Inbox is absent or off", { tags: ["board.today", "board.waiting"] }, async () => {
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") }
  // 1) Without Inbox module: inboxWaiting stays 0 even when a task awaits my acceptance
  const w1 = new World(8), o1 = await new Member(w1, modules, "ada").open(), end1 = new AbortController(), stops1: (() => void)[] = []
  await w1.finish(o1.part("board").start())
  const k1 = (await w1.finish(o1.me.call(createTask, { title: "Waiting without inbox" }))).out.tasks[0] as TaskKey
  await w1.finish(o1.me.call(submitTask, { tasks: [k1] }))
  const b1 = boardOn(o1, o1.me, end1.signal, stops1, { start: "today" })
  await w1.run()
  strictEqual(b1.inboxWaiting.value, 0, "no waiting count when Inbox module is absent")
  for (const s of stops1) s()
  end1.abort()

  // 2) With Inbox module: inboxWaiting mirrors inbox.count-waiting live and resets to 0 when Inbox turns off
  const w2 = new World(9), o2 = await new Member(w2, [...modules, inboxMod], "ada").open(), end2 = new AbortController(), stops2: (() => void)[] = []
  await w2.finish(o2.part("board").start())
  await w2.finish(o2.part("inbox").start())
  const b2 = boardOn(o2, o2.me, end2.signal, stops2, { start: "today" })
  await w2.run()
  strictEqual(b2.inboxWaiting.value, 0)
  const k2 = (await w2.finish(o2.me.call(createTask, { title: "Waiting for ada" }))).out.tasks[0] as TaskKey
  await w2.finish(o2.me.call(submitTask, { tasks: [k2] }))
  await w2.run()
  strictEqual(b2.inboxWaiting.value, 1, "reflects Inbox waiting count live")
  await w2.finish(o2.part("inbox").stop())
  await w2.run()
  strictEqual(b2.inboxWaiting.value, 0, "clears waiting count when Inbox stops")
  for (const s of stops2) s()
  end2.abort()
})
