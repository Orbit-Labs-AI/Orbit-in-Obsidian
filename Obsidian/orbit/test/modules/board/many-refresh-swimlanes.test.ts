import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, createMemberNote, refreshBoard } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { archiveTask, createTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts"
import { files, Refusal, undo, type FileInfo, type Files, type Module, type Orbit } from "../../../src/kernel/index.ts"
import { BoardCache } from "../../../src/modules/board/cache.ts"
import { ACCOUNT_CHANGED, assertAuthorStays, commitMany, planMany, runMany, type ManyTarget } from "../../../src/modules/board/many.ts"
import { runCreateMemberNote } from "../../../src/modules/board/member-note.ts"
import { boardRows } from "../../../src/modules/board/rows/rows.ts"
import { toggleChosenSet } from "../../../src/ui/parts/columns/bands.ts"
import { state } from "../../../src/ui/index.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { anchor, Device as Member, module, project } from "../task/fixture.ts"

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]

async function desk(Kind: typeof Alone = Alone) {
  const world = new World(5)
  const device = new Kind(world, [project, anchor, module, ...beside, boardMod], "ada")
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(me.call(createTask, input as never))).out.tasks[0] as TaskKey
  const row = (key: TaskKey) => me.get(tasks, key)!
  const target = (key: TaskKey): ManyTarget => {
    const r = row(key)
    return { key, title: r.title, revision: r.$.revision, status: r.status, archived: r.archived }
  }
  return { world, orbit, me, make, row, target }
}

function fakeVault(initial: Record<string, string> = {}): { readonly vault: Files; readonly store: Map<string, string> } {
  const store = new Map<string, string>(Object.entries(initial))
  const vault: Files = {
    all(): readonly FileInfo[] {
      return [...store.entries()].map(([path, content]) => ({ path, bytes: content.length, changed: 1000, folder: false }))
    },
    get(path: string): FileInfo | undefined {
      const content = store.get(path)
      return content === undefined ? undefined : { path, bytes: content.length, changed: 1000, folder: false }
    },
    async read(path: string): Promise<string> {
      const content = store.get(path)
      if (content === undefined) throw new Error("missing " + path)
      return content
    },
    async bytes(path: string): Promise<Uint8Array> {
      const text = store.get(path)
      if (text === undefined) throw new Error("missing " + path)
      return new TextEncoder().encode(text)
    },
    async write(path: string, expected: string | null, content: string): Promise<boolean> {
      const current = store.get(path) ?? null
      if (expected !== current) return false
      store.set(path, content)
      return true
    },
    async move(from: string, to: string): Promise<boolean> {
      const content = store.get(from)
      if (content === undefined || store.has(to)) return false
      store.delete(from)
      store.set(to, content)
      return true
    },
    async trash(path: string): Promise<void> {
      store.delete(path)
    },
  }
  return { vault, store }
}

test("board.many dry-runs person-only finishTask and edits several tasks in one act with one Undo", { tags: ["board.many"] }, async () => {
  const { world, orbit, me, make, row, target } = await desk()
  const a = await make({ title: "Alpha" })
  const b = await make({ title: "Beta" })
  const c = await make({ title: "Gamma" })
  const visible = new Set<TaskKey>([a, b])

  const res = await world.finish(runMany(
    me,
    visible,
    [target(a), target(b), target(c)],
    { kind: "status", status: "done" },
    { workspace: "solo", press: orbit.press() },
  ))
  deepStrictEqual(res.done, [a, b])
  deepStrictEqual(res.left, [])
  strictEqual(res.hiddenCount, 1)
  ok(res.act)
  strictEqual(row(a).status, "done")
  strictEqual(row(b).status, "done")
  strictEqual(row(c).status, "todo")

  await world.finish(me.call(undo, { act: res.act! }, { press: orbit.press() }))
  strictEqual(row(a).status, "todo")
  strictEqual(row(b).status, "todo")
})

test("board.many separates refused tasks with reasons and applies to the rest in one act", { tags: ["board.many"] }, async () => {
  const { world, orbit, me, make, row, target } = await desk()
  const open1 = await make({ title: "Open one" })
  const open2 = await make({ title: "Open two" })
  const archived = await make({ title: "Archived one" })
  await world.finish(me.call(archiveTask, { tasks: [archived] }, { expect: row(archived).$.revision, press: orbit.press() }))
  const stale = target(open2)
  await world.finish(me.call(updateTask, { tasks: [open2], set: { priority: "low" } }))

  const visible = new Set<TaskKey>([open1, open2, archived])
  const res = await world.finish(runMany(
    me,
    visible,
    [target(open1), stale, target(archived)],
    { kind: "priority", priority: "high" },
    { workspace: "solo", press: orbit.press() },
  ))
  deepStrictEqual(res.done, [open1])
  strictEqual(res.left.length, 2)
  deepStrictEqual(res.left.map(one => one.key).sort(), [archived, open2].sort())
  ok(res.left.every(one => one.why.en.length > 0 && one.why.zh.length > 0))
  strictEqual(row(open1).priority, "high")
  strictEqual(row(open2).priority, "low")
})

test("task.author-stays cancels pending batch writes when account changes in team mode and writes for nobody", { tags: ["task.author-stays"] }, async () => {
  const { world, orbit, me, make, row, target } = await desk(Member as unknown as typeof Alone)
  const a = await make({ title: "Team task A" })
  const b = await make({ title: "Team task B" })
  let currentAccount = me.by.person

  const plan = await world.finish(planMany(
    me,
    new Set([a, b]),
    [target(a), target(b)],
    { kind: "priority", priority: "urgent" },
    { workspace: "team", currentPerson: () => currentAccount },
  ))
  strictEqual(plan.goes.length, 2)

  currentAccount = "person:bob"
  await rejects(
    world.finish(commitMany(me, plan, { workspace: "team", currentPerson: () => currentAccount, press: orbit.press() })),
    (error: unknown) => error instanceof Refusal && error.code === "account-changed" && error.says.en === ACCOUNT_CHANGED.en,
  )
  strictEqual(row(a).priority, "none")
  strictEqual(row(b).priority, "none")

  assertAuthorStays("person:ada", "person:bob", "solo")
})

test("board.many handles 50 chosen tasks in one act and one Undo", { tags: ["board.many"] }, async () => {
  const { world, orbit, me, make, row, target } = await desk()
  const proj = (await world.finish(me.call(createProject, { name: "Bulk" }))).out.project
  const keys: TaskKey[] = []
  for (let i = 0; i < 50; i += 1) keys.push(await make({ title: "Item " + i }))
  const res = await world.finish(runMany(
    me,
    new Set(keys),
    keys.map(target),
    { kind: "project", project: proj },
    { workspace: "solo", press: orbit.press() },
  ))
  strictEqual(res.done.length, 50)
  ok(res.act)
  ok(keys.every(k => row(k).project === proj))
  await world.finish(me.call(undo, { act: res.act! }, { press: orbit.press() }))
  ok(keys.every(k => row(k).project === null))
})

test("board.refresh invalidates BoardCache and succeeds offline", { tags: ["board.refresh"] }, async () => {
  const { world, me } = await desk()
  const out = (await world.finish(me.call(refreshBoard, {}))).out
  strictEqual(out.refreshed, true)
  ok(out.at > 0)

  let ticks = 0
  const cache = new BoardCache(me, { watch: () => () => {} } as never, me.me)
  const stop = cache.onRefresh(() => { ticks += 1 })
  cache.invalidate()
  strictEqual(ticks, 1)
  stop()
  cache.invalidate()
  strictEqual(ticks, 1)
  cache.dispose()
})

test("board.create-member-note is team-only, excludes private tasks, and avoids case-insensitive collisions", { tags: ["board.visit-view"] }, async () => {
  const { me, make, row } = await desk(Member as unknown as typeof Alone)
  const sharedKey = await make({ title: "Shared report", assignees: [{ to: "person", person: "person:ada" }] })
  const otherKey = await make({ title: "Secret diary", assignees: [{ to: "person", person: "person:ada" }] })
  const sharedRow = row(sharedKey)
  const privateRow = { ...row(otherKey), $: { ...row(otherKey).$, private: true } }
  const fakeEye = {
    nameOf: (id: string) => me.nameOf(id),
    all: () => [sharedRow, privateRow],
    may: (_: unknown, input: { folder: string }) => input.folder === "Members" ? { yes: true } : { yes: false, code: "locked", says: { en: "Locked", zh: "已锁定" } },
  } as unknown as typeof me

  const { vault, store } = fakeVault({ "Members/ada board.md": "existing content" })
  const teamCtx = {
    workspace: { kind: "team" as const, name: "Orbit" },
    use: <T>(svc: unknown): T => {
      if (svc === files) return vault as unknown as T
      throw new Error("unexpected service")
    },
  }
  const soloCtx = { ...teamCtx, workspace: { kind: "solo" as const, name: "Orbit" } }

  await rejects(
    runCreateMemberNote(soloCtx, { person: "person:ada", name: "Ada" }, fakeEye),
    (error: unknown) => error instanceof Refusal && error.code === "team-only",
  )

  await rejects(runCreateMemberNote(teamCtx, { person: "person:ada", folder: "Locked" }, fakeEye), { code: "locked" })
  strictEqual(store.size, 1)
  const created = await runCreateMemberNote(teamCtx, { person: "person:ada", name: "Ada", folder: "Members" }, fakeEye)
  strictEqual(created.path, "Members/Ada Board 2.md")
  strictEqual(store.get("Members/ada board.md"), "existing content")
  const text = store.get(created.path) ?? ""
  ok(text.includes("Shared report"))
  ok(!text.includes("Secret diary"))
  ok(created.link.includes("person="))

  await rejects(
    runCreateMemberNote(teamCtx, { person: "person:ada", name: "Ada", folder: "../private" }, fakeEye),
    (error: unknown) => error instanceof Refusal && error.code === "not-written",
  )
})

test("board.swimlanes computes bands across columns and toggleChosenSet supports shift range selection", { tags: ["board.swimlanes"] }, () => {
  const items = [
    { id: "1", status: "todo", priority: "high" },
    { id: "2", status: "in-progress", priority: "low" },
    { id: "3", status: "todo", priority: "low" },
  ]
  const res = boardRows(
    items,
    {
      id: item => item.id,
      fields: {
        status: { read: item => item.status, values: [{ value: "todo", label: "Todo" }, { value: "in-progress", label: "In progress" }] },
        priority: { read: item => item.priority, values: [{ value: "high", label: "High" }, { value: "low", label: "Low" }] },
      },
    },
    { group: "status", swimlane: "priority" },
  )
  deepStrictEqual(res.swimlanes.map(one => one.value), ["high", "low"])
  strictEqual(res.swimlanes[0]!.count, 1)
  strictEqual(res.swimlanes[1]!.count, 2)

  const chosen = state<ReadonlySet<string>>(new Set())
  const order = ["a", "b", "c", "d"]
  const last = toggleChosenSet(chosen, order, "a", null, false)
  toggleChosenSet(chosen, order, "c", last, true)
  deepStrictEqual([...chosen.value], ["a", "b", "c"])
})
