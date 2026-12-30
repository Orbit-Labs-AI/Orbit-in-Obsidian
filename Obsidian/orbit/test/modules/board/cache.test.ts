import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { mock, test } from "node:test"
import { boardModule } from "../../../src/contracts/board.ts"
import { conclude, createDecision, getDecision } from "../../../src/contracts/decision.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { ensureFile, type FileKey } from "../../../src/contracts/document.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject, updateProject } from "../../../src/contracts/project.ts"
import { createTask, deleteTask, tasks as taskRecords, TieSources, updateTask, type TaskKey } from "../../../src/contracts/task.ts"
import { identityChanged } from "../../../src/contracts/identity.ts"
import { contract, implement, type Module, type Orbit } from "../../../src/kernel/index.ts"
import { BoardCache } from "../../../src/modules/board/cache.ts"
import { modules as allModules } from "../../../src/modules/index.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { VaultDevice } from "../document/harness.ts"
import { anchor, module as taskMod, project as projectMod } from "../task/fixture.ts"
import { Tasks } from "../../../src/modules/board/tasks.ts"
import { boardOn } from "./stand.ts"

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]

async function setup(Kind: typeof Alone | typeof VaultDevice = Alone, withDecision = false, more: readonly Module[] = []) {
  const world = new World(17), list = withDecision ? allModules : [projectMod, anchor, taskMod, ...beside, boardMod, ...more], device = new Kind(world, list, "ada")
  const orbit: Orbit = await device.open()
  if (withDecision) await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("board").start())
  const cache = new BoardCache(orbit.me, new TieSources(orbit.me), orbit.me.me)
  return { world, device, orbit, cache }
}

async function openOnce(orbit: Orbit, world: World, cache: BoardCache | undefined, opts: { who?: Parameters<Orbit["stay"]>[0]; input?: object; now?: () => number } = {}) {
  const end = new AbortController(), stops: (() => void)[] = []
  const board = boardOn(orbit, opts.who ?? orbit.me, end.signal, stops, opts.input ?? { view: { layout: "list" } }, new Map(), undefined, cache, opts.now)
  await world.run()
  const tasks = board.tasks.value!
  const projects = board.projects.value
  const known = board.known.value
  const source = board.source.value
  const shown = board.shown.value!
  const counts = board.layout.value === "today" ? undefined : board.counts.value
  const close = async () => { for (const stop of stops) stop(); end.abort(); await world.run() }
  return { board, tasks, projects, known, source, shown, counts, close }
}

test("a List tab resolves file names after Today closed without reading filter choices", async () => {
  const { world, device, orbit, cache } = await setup(VaultDevice)
  try {
    ok(device instanceof VaultDevice)
    const path = "Notes/Project Spec.md"
    device.vault.seedFolder("Notes")
    device.vault.seed(path, "Project details")
    const { out: { file } } = await world.finish(orbit.me.call(ensureFile, { path }))
    await world.finish(orbit.me.call(createTask, { title: "Read the spec", files: [file] }))
    const today = await openOnce(orbit, world, cache, { input: { view: { layout: "today" } } })
    strictEqual(today.board.layout.value, "today")
    await today.close()
    const list = await openOnce(orbit, world, cache)
    try {
      strictEqual(list.board.layout.value, "list")
      strictEqual(list.tasks === today.tasks, true)
      deepStrictEqual(list.source.fields.files!.values, [{ value: file, label: "Project Spec" }])
    } finally { await list.close() }
  } finally {
    cache.dispose()
    await device.close()
  }
})

test("the latest file and person labels win even before the first filter reads its choices", async () => {
  const { world, device, orbit, cache } = await setup()
  try {
    const file = "file:f5s46qfw3hot9r44" as FileKey
    await world.finish(orbit.me.call(createTask, { title: "Read the spec", files: [file] }))
    const tab = await openOnce(orbit, world, cache)
    try {
      const { tasks, projects } = tab, items = tasks.items.map(item => ({ ...item, acceptor: "mei" }))
      const known = [{ to: "person", person: "ada" }] as const
      const source = (path: string, name: string, assignee: string) => cache.source(tasks, projects, "en", {
        me: "ada", today: tab.board.today.value, workspace: "team",
      }, undefined, { items, projects, known: () => known, say: words => words.en, person: () => assignee, personOf: () => name, notes: { ...cache.notes, pathOf: () => path } })
      source("Old.md", "Old name", "Old assignee")
      const current = source("New.md", "Mei Chen", "Ada Tan")
      deepStrictEqual([
        current.fields.files!.values?.[0]?.label,
        current.fields.acceptor!.values?.find(one => one.value === "mei")?.label,
        current.fields.assignees!.values?.[0]?.label,
      ], ["New", "Mei Chen", "Ada Tan"])
    } finally { await tab.close() }
  } finally {
    cache.dispose()
    await device.close()
  }
})

test("work-34: reopening an unchanged board reuses Tasks, source, shown and counts without rebuilding", async () => {
  const { world, device, orbit, cache } = await setup()
  try {
    const p1 = (await world.finish(orbit.me.call(createProject, { name: "Guide" }))).out.project
    const [k1] = (await world.finish(orbit.me.call(createTask, { title: "First", project: p1, due: "2026-12-30" }))).out.tasks as [TaskKey]
    const day1 = () => Date.parse("2026-12-29T12:00:00Z")

    const uncachedA = await openOnce(orbit, world, undefined, { now: day1 })
    await uncachedA.close()
    const uncachedB = await openOnce(orbit, world, undefined, { now: day1 })
    await uncachedB.close()
    notStrictEqual(uncachedA.tasks, uncachedB.tasks)

    const a = await openOnce(orbit, world, cache, { now: day1 })
    await a.close()
    const b = await openOnce(orbit, world, cache, { now: day1 })
    await b.close()
    strictEqual(a.tasks, b.tasks)
    strictEqual(a.projects, b.projects)
    strictEqual(a.known, b.known)
    strictEqual(a.source, b.source)
    strictEqual(a.shown, b.shown)
    strictEqual(a.counts, b.counts)

    await world.finish(orbit.me.call(updateTask, { tasks: [k1], set: { title: "Renamed" } }))
    const afterTask = await openOnce(orbit, world, cache, { now: day1 })
    await afterTask.close()
    notStrictEqual(afterTask.tasks, b.tasks)
    strictEqual(afterTask.tasks.byKey.get(k1)!.title, "Renamed")

    await world.finish(orbit.me.call(updateProject, { project: p1, set: { name: "Renamed Guide" } }))
    const afterProject = await openOnce(orbit, world, cache, { now: day1 })
    await afterProject.close()
    notStrictEqual(afterProject.tasks, afterTask.tasks)
    strictEqual(afterProject.projects[0]!.name, "Renamed Guide")

    const day3 = () => Date.parse("2026-12-31T12:00:00Z")
    const afterDay = await openOnce(orbit, world, cache, { now: day3 })
    await afterDay.close()
    notStrictEqual(afterDay.tasks, afterProject.tasks)
    strictEqual(afterDay.tasks.byKey.get(k1)!.overdue, true)

    await world.finish(orbit.me.call(deleteTask, { tasks: [k1] }, { expect: [orbit.me.get(taskRecords, k1)!.$.revision], press: orbit.press() }))
    const afterDelete = await openOnce(orbit, world, cache, { now: day3 })
    await afterDelete.close()
    notStrictEqual(afterDelete.tasks, afterDay.tasks)
    strictEqual(afterDelete.tasks.items.length, 0)
  } finally {
    cache.dispose()
    await device.close()
  }
})

test("work-34: cache invalidates on tie changes, rights changes, different actors, and disposes cleanly", async () => {
  const { world, device, orbit, cache } = await setup(Alone, true)
  try {
    const decision = (await world.finish(orbit.me.call(createDecision, { question: "Ship now?", options: [{ words: "Yes" }, { words: "No" }] }))).out.decisions[0]!
    const [k1] = (await world.finish(orbit.me.call(createTask, { title: "Release", prerequisites: [decision] }))).out.tasks as [TaskKey]
    const day = () => Date.parse("2026-12-29T12:00:00Z")

    const beforeTie = await openOnce(orbit, world, cache, { now: day })
    await beforeTie.close()
    strictEqual(beforeTie.tasks.byKey.get(k1)!.waits, true)

    const again = await openOnce(orbit, world, cache, { now: day })
    await again.close()
    strictEqual(again.tasks, beforeTie.tasks)

    const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent")
    const asAgent = await openOnce(orbit, world, cache, { who: agent, now: day })
    await asAgent.close()
    notStrictEqual(asAgent.tasks, beforeTie.tasks)

    const doc = (await world.finish(orbit.me.call(getDecision, { decision }))).out
    await world.finish(orbit.me.call(conclude, { decision, outcome: [doc.options[0]!.id], wording: doc.wording }, { press: orbit.press() }))
    const afterTie = await openOnce(orbit, world, cache, { now: day })
    await afterTie.close()
    notStrictEqual(afterTie.tasks, beforeTie.tasks)
    strictEqual(afterTie.tasks.byKey.get(k1)!.waits, false)

    orbit.rightsChanged()
    await world.run()
    const afterRights = await openOnce(orbit, world, cache, { now: day })
    await afterRights.close()
    notStrictEqual(afterRights.tasks, afterTie.tasks)

    cache.dispose()
    strictEqual(cache.disposed, true)
    strictEqual(cache.taskRows, null)
    strictEqual(cache.projectRows, null)
    const afterDispose = await openOnce(orbit, world, cache, { now: day })
    await afterDispose.close()
    notStrictEqual(afterDispose.tasks, afterRights.tasks)
  } finally {
    cache.dispose()
    await device.close()
  }
})

test("work-34: 20 unchanged reopenings on 2,000 tasks build the projection once", async () => {
  const { world, device, orbit, cache } = await setup()
  try {
    const p1 = (await world.finish(orbit.me.call(createProject, { name: "Alpha" }))).out.project
    const p2 = (await world.finish(orbit.me.call(createProject, { name: "Beta" }))).out.project
    const BATCH = 200
    for (let i = 0; i < 2000; i += BATCH) {
      await world.finish(Promise.all(Array.from({ length: BATCH }, (_, j) =>
        orbit.me.call(createTask, {
          title: `Task ${i + j}`,
          project: (i + j) % 2 ? p1 : p2,
          priority: (["none", "low", "medium", "high", "urgent"] as const)[(i + j) % 5]!,
          tags: [`tag${(i + j) % 8}`],
          ...((i + j) % 3 === 0 ? { due: "2026-12-30" as const } : {}),
        }),
      )))
    }
    const day = () => Date.parse("2026-12-29T12:00:00Z")
    const uncachedProj: number[] = [], cachedProj: number[] = [], cachedTotal: number[] = []
    for (let k = 0; k < 5; k++) {
      const end = new AbortController(), stops: (() => void)[] = []
      const board = boardOn(orbit, orbit.me, end.signal, stops, { view: { layout: "list" } }, new Map(), undefined, undefined, day)
      await world.run()
      const t0 = performance.now()
      void board.tasks.value; void board.shown.value; void board.counts.value
      uncachedProj.push(performance.now() - t0)
      for (const stop of stops) stop(); end.abort(); await world.run()
    }
    let firstTasks: unknown, firstShown: unknown, firstCounts: unknown
    for (let k = 0; k < 20; k++) {
      const end = new AbortController(), stops: (() => void)[] = []
      const tOpen = performance.now()
      const board = boardOn(orbit, orbit.me, end.signal, stops, { view: { layout: "list" } }, new Map(), undefined, cache, day)
      await world.run()
      const tProj = performance.now()
      const tasks = board.tasks.value!, shown = board.shown.value!, counts = board.counts.value
      cachedProj.push(performance.now() - tProj)
      cachedTotal.push(performance.now() - tOpen)
      if (k === 0) {
        firstTasks = tasks; firstShown = shown; firstCounts = counts
        strictEqual(shown.count, 2000)
      } else {
        strictEqual(tasks, firstTasks)
        strictEqual(shown, firstShown)
        strictEqual(counts, firstCounts)
      }
      for (const stop of stops) stop(); end.abort(); await world.run()
    }
    const med = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
    console.log(`work-34 2,000 tasks: uncached-proj-median=${med(uncachedProj).toFixed(2)}ms cached-proj-median=${med(cachedProj.slice(1)).toFixed(3)}ms cached-reopen-total-median=${med(cachedTotal.slice(1)).toFixed(2)}ms`)
    ok(cachedTotal.length === 20 && med(cachedProj.slice(1)) < med(uncachedProj))
    deepStrictEqual([Boolean(firstTasks), Boolean(firstShown), Boolean(firstCounts)], [true, true, true])
  } finally {
    cache.dispose()
    await device.close()
  }
})

test("work-34: shared cache respects wrapped stay.live for stalled loads and injected rows", async () => {
  const { world, device, orbit, cache } = await setup()
  try {
    await world.finish(orbit.me.call(createTask, { title: "Real task" }))
    const day = () => Date.parse("2026-12-29T12:00:00Z")
    const warm = await openOnce(orbit, world, cache, { now: day })
    await warm.close()

    const end1 = new AbortController(), stops1: (() => void)[] = []
    const realStay1 = orbit.stay(orbit.me, end1.signal)
    const stalledWho = Object.create(orbit.me)
    const realStayFn = orbit.stay.bind(orbit)
    const stalledOrbit = Object.create(orbit, {
      stay: {
        value: (_who: unknown, signal: AbortSignal) => {
          const base = realStayFn(orbit.me, signal)
          return Object.create(base, {
            live: {
              value: (of: unknown, query: unknown, cb: (...args: unknown[]) => void) =>
                of === taskRecords ? () => {} : (base.live as Function)(of, query, cb),
            },
          })
        },
      },
    })
    const stalledBoard = boardOn(stalledOrbit, stalledWho, end1.signal, stops1, { view: { layout: "list" } }, new Map(), undefined, cache, day)
    await world.run()
    strictEqual(stalledBoard.rows.value, null)
    strictEqual(stalledBoard.tasks.value, null)
    for (const stop of stops1) stop(); end1.abort(); await world.run()

    const end2 = new AbortController(), stops2: (() => void)[] = []
    const extraOrbit = Object.create(orbit, {
      stay: {
        value: (_who: unknown, signal: AbortSignal) => {
          const base = realStayFn(orbit.me, signal)
          return Object.create(base, {
            live: {
              value: (of: unknown, query: unknown, cb: (rows: readonly unknown[], diff: unknown, caller: unknown) => void) =>
                (base.live as Function)(of, query, (rows: readonly unknown[], diff: unknown, caller: unknown) => {
                  if (of !== taskRecords) return cb(rows, diff, caller)
                  const sample = rows[0] as Record<string, unknown>
                  cb([...rows, { ...sample, key: "task:injected", title: "Injected row" }], diff, caller)
                }),
            },
          })
        },
      },
    })
    const extraBoard = boardOn(extraOrbit, orbit.me, end2.signal, stops2, { view: { layout: "list" } }, new Map(), undefined, cache, day)
    await world.run()
    strictEqual(extraBoard.rows.value!.length, 2)
    strictEqual(extraBoard.tasks.value!.byKey.get("task:injected" as TaskKey)?.title, "Injected row")
    notStrictEqual(extraBoard.tasks.value, warm.tasks)
    for (const stop of stops2) stop(); end2.abort(); await world.run()
  } finally {
    cache.dispose()
    await device.close()
  }
})

test("boards opened before and after an identity change share the cache: one changed task moves on, and the next identity change reaches both", async () => {
  let tell = () => {}
  const of = contract({ id: "identity-news" })
  const news: Module = { of, load: async () => ({ default: implement(of, context => { tell = () => context.emit(identityChanged, null); return {} }) }) }
  const { world, device, orbit, cache } = await setup(Alone, false, [news]), next = mock.method(Tasks.prototype, "next")
  try {
    await world.finish(orbit.part("identity-news").start())
    const [key] = (await world.finish(orbit.me.call(createTask, { title: "First" }))).out.tasks as [TaskKey]
    const early = await openOnce(orbit, world, cache)
    tell()
    await world.run()
    const late = await openOnce(orbit, world, cache)
    strictEqual(early.board.tasks.value, late.board.tasks.value)

    next.mock.resetCalls()
    await world.finish(orbit.me.call(updateTask, { tasks: [key], set: { title: "Renamed" } }))
    await world.run()
    strictEqual(early.board.tasks.value, late.board.tasks.value)
    strictEqual(late.board.tasks.value!.byKey.get(key)!.title, "Renamed")
    strictEqual(next.mock.callCount(), 1)

    const known = late.board.tasks.value
    next.mock.resetCalls()
    tell()
    await world.run()
    notStrictEqual(early.board.tasks.value, known)
    notStrictEqual(late.board.tasks.value, known)
    strictEqual(next.mock.callCount(), 0)
    await early.close()
    await late.close()
  } finally {
    next.mock.restore()
    cache.dispose()
    await device.close()
  }
})
