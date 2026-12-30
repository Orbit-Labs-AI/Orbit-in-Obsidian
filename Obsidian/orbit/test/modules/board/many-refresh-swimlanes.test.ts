import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardLink, boardModule, createMemberNote, refreshBoard } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { archiveTask, createTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts"
import { Refusal, undo, type Module, type Orbit } from "../../../src/kernel/index.ts"
import { BoardCache } from "../../../src/modules/board/cache.ts"
import { ACCOUNT_CHANGED, assertAuthorStays, commitMany, planMany, runMany, type ManyTarget } from "../../../src/modules/board/many.ts"
import { runCreateMemberNote } from "../../../src/modules/board/member-note.ts"
import { boardRows } from "../../../src/modules/board/rows/rows.ts"
import { toggleChosenSet } from "../../../src/ui/parts/columns/bands.ts"
import { readLink, state } from "../../../src/ui/index.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { Desk, desk as noteDesk } from "../docmodel/desk.ts"
import { anchor, Device as Member, module, project, proven } from "../task/fixture.ts"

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
  const marked = { ...sharedRow, title: "Review [[draft]]\n*before* #launch" }
  const done = { ...sharedRow, title: "Finished", status: "done" }
  const colleague = { ...sharedRow, title: "Other work", assignees: [{ to: "person", person: "person:lin" }] }
  const crowded = Array.from({ length: 51 }, (_, i) => ({
    ...sharedRow, title: "Checklist item " + (i + 1), assignees: [{ to: "person", person: "person:bo" }],
  }))
  const privateRow = { ...row(otherKey), $: { ...row(otherKey).$, private: true } }
  const notes = await noteDesk({ "ada board.md": "existing content" }), store = notes.pages.files
  const fakeEye = {
    call: notes.orbit.me.call,
    nameOf: (id: string) => me.nameOf(id),
    all: () => [sharedRow, marked, privateRow, done, colleague, ...crowded],
    may: (_: unknown, input: { folder: string }) => input.folder === "" ? { yes: true } : { yes: false, code: "locked", says: { en: "Locked", zh: "已锁定" } },
  } as unknown as typeof me

  const teamCtx = {
    workspace: { kind: "team" as const, name: "Orbit" },
    say: ({ en }: { en: string }) => en,
    use: () => { throw new Error("the board should not write Markdown through the file service") },
  }
  const soloCtx = { ...teamCtx, workspace: { kind: "solo" as const, name: "Orbit" } }

  await rejects(
    runCreateMemberNote(soloCtx, { person: "person:ada", name: "Ada" }, fakeEye),
    (error: unknown) => error instanceof Refusal && error.code === "team-only",
  )

  await rejects(runCreateMemberNote(teamCtx, { person: "person:ada", folder: "Locked" }, fakeEye), { code: "locked" })
  let attempts = 0
  const readOnly = {
    ...fakeEye,
    call() { attempts += 1; throw new Refusal("read-only", { en: "Read-only", zh: "只读" }) },
  }
  await rejects(runCreateMemberNote(teamCtx, { person: "person:ada", name: "Ada" }, readOnly), { code: "read-only" })
  strictEqual(attempts, 1)
  strictEqual(store.size, 1)
  const created = await notes.world.finish(runCreateMemberNote(teamCtx, { person: "person:ada", name: "Ada" }, fakeEye))
  strictEqual(created.path, "Ada Board 2.md")
  strictEqual(store.get("ada board.md"), "existing content")
  const text = store.get(created.path) ?? ""
  ok(text.includes("## Open shared tasks (2)"))
  ok(text.includes("Shared report"))
  ok(text.includes(String.raw`Review \[\[draft\]\] \*before\* \#launch`))
  ok(!/Secret diary|Finished|Other work/.test(text))
  ok(text.includes("[Open board](" + created.link + ")"))
  deepStrictEqual(readLink(boardLink, created.link), { person: "person:ada" })
  const zh = { ...teamCtx, say: ({ zh }: { zh: string }) => zh }
  const lin = await notes.world.finish(runCreateMemberNote(zh, { person: "person:lin", name: "林 [东]" }, fakeEye))
  const note = store.get(lin.path)!
  ok(note.startsWith(String.raw`# 林 \[东\]`))
  ok(note.includes("[打开看板](" + lin.link + ")"))
  deepStrictEqual(readLink(boardLink, lin.link), { person: "person:lin" })
  ok(note.includes("## 未完成的共享任务（1）") && note.includes("Other work"))
  ok(!note.includes("Shared report"))
  const empty = await notes.world.finish(runCreateMemberNote(zh, { person: "person:mei", name: "梅" }, fakeEye))
  ok(store.get(empty.path)!.includes("没有未完成的共享任务。"))
  const full = await notes.world.finish(runCreateMemberNote(teamCtx, { person: "person:bo", name: "Bo" }, fakeEye))
  const limited = store.get(full.path)!
  strictEqual(limited.match(/^- Checklist item /gm)?.length, 50)
  ok(limited.includes("Showing 50 of 51 tasks. Use the board link above to see the rest."))

  await rejects(
    runCreateMemberNote(teamCtx, { person: "person:ada", name: "Ada", folder: "../private" }, fakeEye),
    (error: unknown) => error instanceof Refusal && error.code === "not-written",
  )
  await notes.close()
})

test("a lost save acknowledgement and a second attempt keep the original and the copy edited on another device", { tags: ["board.visit-view"] }, async t => {
  class TeamDesk extends Desk {
    notices = 0
    override host() { return { ...super.host(), privacy: { tell: () => { this.notices++ } } } }
    override setup() {
      return { ...super.setup(), workspace: { kind: "team" as const, name: "Harbour" }, language: "en" as const }
    }
  }
  const one = new TeamDesk(new World(), undefined, true, [project, anchor, module, ...beside, boardMod, proven("ada")])
  const { files } = one.pages
  files.set("Rin Board.md", "minutes")
  const orbit = await one.open()
  t.after(() => one.close())
  const run = (input: { title: string; private?: boolean; status?: "done" }, person = "gh-rin") =>
    one.world.finish(orbit.me.call(createTask, { ...input, assignees: [{ to: "person", person }] }))
  await run({ title: "Plan the crossing" })
  await run({ title: "Receipt", private: true })
  strictEqual(one.notices, 1)
  await run({ title: "Finished", status: "done" })
  await run({ title: "Another person" }, "gh-lin")
  const save = () => one.world.finish(orbit.me.call(createMemberNote, { person: "gh-rin", name: "Rin" }))
  let writes = 0
  one.pages.meanwhile = (moment, path) => {
    if (moment !== "replaced") return
    writes++
    if (path === "Rin Board 2.md") throw new Error("lost acknowledgement")
  }
  await rejects(save(), /lost acknowledgement/)
  strictEqual(writes, 1)
  ok(files.get("Rin Board 2.md")?.includes("Plan the crossing"))
  files.set("Rin Board 2.md", "new words from the other device")
  const { out } = await save()
  strictEqual(out.path, "Rin Board 3.md")
  strictEqual(writes, 2)
  strictEqual(files.get("Rin Board.md"), "minutes")
  strictEqual(files.get("Rin Board 2.md"), "new words from the other device")
  const note = files.get(out.path)!
  ok(note.includes("Plan the crossing") && !/Receipt|Finished|Another person/.test(note))
  deepStrictEqual(readLink(boardLink, out.link), { person: "gh-rin" })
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
