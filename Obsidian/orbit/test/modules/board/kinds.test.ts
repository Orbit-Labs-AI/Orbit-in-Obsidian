import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, boardPage, createView, deleteOwnView, deleteView, kinds, listBoard, listViews, ownViews, updateView, views } from "../../../src/contracts/board.ts"
import { archiveDecision, conclude, createDecision, decisionModule, getDecision, startVote, turned, vote } from "../../../src/contracts/decision.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { documentModule } from "../../../src/contracts/document.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { approveReview, reviewModule, submitReview, versionOf } from "../../../src/contracts/review.ts"
import { projects } from "../../../src/contracts/project.ts"
import { createTask, finishTask, tasks } from "../../../src/contracts/task.ts"
import { files, offer, Refusal, type FileInfo, type Files, type Module, type Orbit } from "../../../src/kernel/index.ts"
import { KindBoard, kindSwitchLines } from "../../../src/modules/board/kind.ts"
import { decisionBoardCode } from "../../../src/modules/decision/board-kind.ts"
import { draw as drawBoard } from "../../../src/modules/board/view/screen.ts"
import { mount, type Host, type Screens } from "../../../src/ui/index.ts"
import { Life, type Win } from "../../../src/ui/life.ts"
import { fakeClock, fakeKeep } from "../../ui/fakes.ts"
import { createDom } from "../../../../orbit-testkit/dom.mjs"
import { signal as preactSignal } from "@preact/signals"
import { addDays, localDay } from "../../../src/shared/day.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { anchor, Device as Member, module as taskMod, project as projectMod } from "../task/fixture.ts"

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") }
const reviewMod: Module = { of: reviewModule, load: () => import("../../../src/modules/review/index.ts") }
const docMod: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }
const beside: readonly Module[] = [
  anchor,
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]

function fakeVault(initial: Record<string, string> = {}): Files {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    all(): readonly FileInfo[] { return [...store.entries()].map(([path, c]) => ({ path, bytes: c.length, changed: 1000, folder: false })) },
    get(path: string): FileInfo | undefined { const c = store.get(path); return c === undefined ? undefined : { path, bytes: c.length, changed: 1000, folder: false } },
    async read(path: string): Promise<string> { const c = store.get(path); if (c === undefined) throw new Error("missing " + path); return c },
    async bytes(path: string): Promise<Uint8Array> { const c = store.get(path); if (c === undefined) throw new Error("missing " + path); return new TextEncoder().encode(c) },
    async write(path: string, seen: string | null, text: string): Promise<boolean> { if ((store.get(path) ?? null) !== seen) return false; store.set(path, text); return true },
    async move(from: string, to: string): Promise<boolean> { const c = store.get(from); if (c === undefined || store.has(to)) return false; store.delete(from); store.set(to, c); return true },
    async trash(path: string): Promise<void> { store.delete(path) },
  }
}

test("board.kinds lists team decisions with vote counts, deadlines, outcomes, and saved views", { tags: ["board.kinds"] }, async () => {
  const world = new World(5)
  const device = new (Member as unknown as typeof Alone)(world, [projectMod, taskMod, ...beside, decisionMod, boardMod], "ada")
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("board").start())

  const created = (await world.finish(me.call(createDecision, {
    question: "Paper stock for handbook?",
    options: [{ words: "Matte" }, { words: "Glossy" }],
  }))).out.decisions[0]!
  const archivedId = (await world.finish(me.call(createDecision, { question: "Archived question", closes: "2029-01-10" }))).out.decisions[0]!
  await world.finish(me.call(archiveDecision, { decisions: [archivedId] }))
  await world.finish(me.call(startVote, { decision: created }, { press: orbit.press() }))
  const decInfo = (await world.finish(me.call(getDecision, { decision: created }))).out
  await world.finish(me.call(vote, { decision: created, wording: decInfo.wording, options: [decInfo.options[0]!.id] }, { expect: decInfo.revision, press: orbit.press() }))

  const listed = (await world.finish(me.call(listBoard, { of: "decision" }))).out
  const items = listed.rows.filter(r => r.kind === "item")
  strictEqual(items.length, 1)
  strictEqual(listed.hidden.archived, 1)
  const payload = items[0]!.item as Record<string, unknown>
  strictEqual(payload.title, "Paper stock for handbook?")
  strictEqual(payload.state, "open")
  strictEqual(payload.votes, "1/1")
  strictEqual(payload.closes, null)

  const withArchived = (await world.finish(me.call(listBoard, { of: "decision", view: { showArchived: true } }))).out
  strictEqual(withArchived.rows.filter(r => r.kind === "item").length, 2)

  const saved = (await world.finish(me.call(createView, { name: "Open votes", of: "decision", view: { layout: "table", group: "state" } }))).out
  ok(saved.view)
  const viewsOut = (await world.finish(me.call(listViews, { of: "decision" }))).out.views
  ok(viewsOut.some(v => v.start === "decision:all" && v.of === "decision"))
  ok(viewsOut.some(v => v.start === saved.view && v.name === "Open votes" && v.of === "decision"))

  await rejects(
    world.finish(me.call(listBoard, { of: "unknown-kind" })),
    (error: unknown) => error instanceof Refusal && error.code === "no-kind",
  )
})

test("board.kinds in solo mode lists choices without voter fields and lists reviews with recent approvals and board.page-of", { tags: ["board.kinds"] }, async () => {
  const world = new World(5)
  const vault = fakeVault({ "Notes/Spec.md": "# Spec\nBody text\n" })
  const device = new Alone(world, [projectMod, taskMod, docMod, ...beside, decisionMod, reviewMod, boardMod], "ada")
  const baseSetup = device.setup.bind(device)
  device.setup = () => {
    const s = baseSetup()
    return { ...s, services: [...(s.services ?? []), offer(files, vault)] }
  }
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("document").start())
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("review").start())
  await world.finish(orbit.part("board").start())

  const openChoice = (await world.finish(me.call(createDecision, { question: "Use local fonts?", options: [{ words: "Yes" }, { words: "No" }] }))).out.decisions[0]!
  const settledChoice = (await world.finish(me.call(createDecision, { question: "Old choice", options: [{ words: "Keep" }] }))).out.decisions[0]!
  const settledInfo = (await world.finish(me.call(getDecision, { decision: settledChoice }))).out
  await world.finish(me.call(conclude, { decision: settledChoice, wording: settledInfo.wording, review: settledInfo.revision, outcome: [settledInfo.options[0]!.id] }, { press: orbit.press() }))

  const decListed = (await world.finish(me.call(listBoard, { of: "decision" }))).out
  const decItems = decListed.rows.filter(r => r.kind === "item").map(r => r.item as Record<string, unknown>)
  strictEqual(decItems.length, 2)
  strictEqual(decItems[0]!.key, openChoice)
  strictEqual("votes" in decItems[0]!, false)
  strictEqual("owner" in decItems[0]!, false)
  strictEqual(decItems[1]!.outcome, "Keep")

  await world.finish(me.call(submitReview, { path: "Notes/Spec.md", note: "Please check" }))
  const revListed = (await world.finish(me.call(listBoard, { of: "review" }))).out
  const revItems = revListed.rows.filter(r => r.kind === "item").map(r => r.item as Record<string, unknown>)
  strictEqual(revItems.length, 1)
  strictEqual(revItems[0]!.state, "waiting")
  ok(typeof revItems[0]!.can === "string" && (revItems[0]!.can as string).length > 0)
  strictEqual("turn" in revItems[0]!, false)

  await world.finish(me.call(approveReview, { path: "Notes/Spec.md", version: versionOf("# Spec\nBody text\n") }, { press: orbit.press() }))
  const revApproved = (await world.finish(me.call(listBoard, { of: "review" }))).out
  const approvedItems = revApproved.rows.filter(r => r.kind === "item").map(r => r.item as Record<string, unknown>)
  strictEqual(approvedItems.length, 1)
  strictEqual(approvedItems[0]!.state, "approved")

  let pageCount = 0
  let kindCount = 0
  const stop1 = me.items(boardPage, all => { pageCount = all.length })
  const stop2 = me.items(kinds, all => { kindCount = all.length })
  stop1(); stop2()
  strictEqual(pageCount, 1)
  strictEqual(kindCount, 2)

  const switched: string[] = []
  const lines = kindSwitchLines("task", [{ data: { of: "decision", name: { zh: "决策", en: "Decisions" }, icon: "scale", fields: {}, chips: {}, views: {} }, openCount: 2 }], 3, of => switched.push(of), () => switched.push("inbox"))
  deepStrictEqual(lines.map(l => l.id), ["board.kind.decision", "board.kind.inbox"])
  lines[0]!.onPress({} as never)
  lines[1]!.onPress({} as never)
  deepStrictEqual(switched, ["decision", "inbox"])
})

test("saved decision and review views can be renamed, updated, and deleted by their owner while blocking non-owners", { tags: ["board.kinds"] }, async () => {
  const world = new World(7)
  const device = new (Member as unknown as typeof Alone)(world, [projectMod, taskMod, ...beside, decisionMod, boardMod], "ada")
  const orbit: Orbit = await device.open()
  const { me } = orbit
  const bob = orbit.as({ person: "bob" }, "person")
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("board").start())

  const ownSaved = (await world.finish(me.call(createView, { name: "My decisions", of: "decision", view: { layout: "table", filters: { state: ["open"] } } }))).out
  const sharedSaved = (await world.finish(me.call(createView, { name: "Team decisions", of: "decision", shared: true, view: { layout: "table" } }))).out

  await world.finish(me.call(updateView, { view: ownSaved.view, name: "All tasks", set: { group: "state" } }))
  await world.finish(me.call(updateView, { view: sharedSaved.view, name: "Shared votes" }))

  const listed = (await world.finish(me.call(listViews, { of: "decision" }))).out.views
  ok(listed.some(v => v.start === ownSaved.view && v.name === "All tasks" && v.view.group === "state"))
  ok(listed.some(v => v.start === sharedSaved.view && v.name === "Shared votes"))

  await rejects(
    world.finish(bob.call(updateView, { view: sharedSaved.view, name: "Hijacked" })),
    (err: unknown) => err instanceof Refusal && err.code === "not-yours",
  )
  const sharedRev = me.get(views, sharedSaved.view)!.$.revision
  const ownRev = me.get(ownViews, ownSaved.view)!.$.revision
  await rejects(
    world.finish(bob.call(deleteView, { view: sharedSaved.view }, { press: orbit.press(), expect: [sharedRev] })),
    (err: unknown) => err instanceof Refusal && err.code === "not-yours",
  )

  await world.finish(me.call(deleteOwnView, { view: ownSaved.view }, { press: orbit.press(), expect: [ownRev] }))
  await world.finish(me.call(deleteView, { view: sharedSaved.view }, { press: orbit.press(), expect: [sharedRev] }))
  const afterDelete = (await world.finish(me.call(listViews, { of: "decision" }))).out.views
  strictEqual(afterDelete.some(v => v.start === ownSaved.view || v.start === sharedSaved.view), false)
})

test("decision board watch stops turned callbacks on unmount and kind board honors initial start/view without leaking task shortcuts", { tags: ["board.kinds"] }, async () => {
  const world = new World(8)
  const device = new (Member as unknown as typeof Alone)(world, [projectMod, taskMod, ...beside, decisionMod, boardMod], "ada")
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("board").start())

  const openId = (await world.finish(me.call(createDecision, { question: "Open choice?", options: [{ words: "A" }, { words: "B" }] }))).out.decisions[0]!
  const watchTarget = (await world.finish(me.call(createDecision, { question: "Watch check?", options: [{ words: "X" }, { words: "Y" }] }))).out.decisions[0]!
  await world.finish(me.call(createDecision, { question: "Draft choice?", options: [{ words: "Later" }] }))
  await world.finish(me.call(startVote, { decision: openId }, { press: orbit.press() }))

  const saved = (await world.finish(me.call(createView, { name: "Only open", of: "decision", view: { layout: "table", filters: { state: ["open"] } } }))).out

  const end = new AbortController()
  const stay = orbit.stay(me, end.signal)
  let turnedCalls = 0
  const fakeContext = { workspace: { kind: "team" as const }, now: () => Date.now(), say: (n: { zh: string; en: string }) => n.en }
  const code = decisionBoardCode(fakeContext as never)
  const stopW1 = code.watch(stay, () => { turnedCalls += 1 })
  stopW1()
  const beforeEmit = turnedCalls
  await world.finish(me.call(startVote, { decision: watchTarget }, { press: orbit.press() }))
  strictEqual(turnedCalls, beforeEmit, "stopped decision watch must not fire after stop")
  end.abort()

  const dom = createDom({ language: "en" })
  const win = dom.window as unknown as Win
  const mutable = win as unknown as Record<string, unknown>
  if (!win.document.defaultView) Object.defineProperty(win.document, "defaultView", { value: win, configurable: true })
  if (!mutable["customElements"]) {
    const reg = new Map<string, unknown>()
    mutable["customElements"] = { get: (n: string) => reg.get(n), define: (n: string, ctor: unknown) => { reg.set(n, ctor) } }
  }
  if (!mutable["HTMLElement"]) mutable["HTMLElement"] = class {}
  if (!mutable["matchMedia"]) mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  if (!mutable["ResizeObserver"]) mutable["ResizeObserver"] = class { observe() {} unobserve() {} disconnect() {} }
  if (!mutable["IntersectionObserver"]) mutable["IntersectionObserver"] = class { observe() {} unobserve() {} disconnect() {} }
  const clock = fakeClock(), keep = fakeKeep(), language = preactSignal<"zh" | "en">("en")
  const life = new Life({ win: preactSignal(win), clock, report() {} })
  const host: Host = {
    get home() { return ground },
    life, language, clock, keep, icon: () => null,
    hands: preactSignal({ form: "computer" as const, keyboard: "keys" as const }),
    keys: () => () => {}, back: () => () => {}, front: () => ({ elements: [], presses: "", bars: [] }), above: () => false, report() {},
  }
  const ground = { win: preactSignal(win), clock, report() {}, host, view: life }
  const ui: Screens = {
    host, here: ground, again() {}, lines: () => [], note: preactSignal(null),
    notes: { text: async () => null, picked: () => null, cursor: () => null, show: async () => {} },
    pressed: () => orbit.press(), stay: signal => orbit.stay(me, signal), open: async () => {},
  }
  const el = win.document.createElement("div")
  win.document.body.appendChild(el)
  const end2 = new AbortController()
  const stay2 = orbit.stay(me, end2.signal)
  const screen = { el, signal: end2.signal, input: { of: "decision", start: saved.view }, pressed: () => orbit.press(), title() {}, close() {} }
  const mounted = mount(host, screen as never, stay2, surface => drawBoard(surface, orbit.store.device, ui))
  for (let i = 0; i < 8; i++) { await world.run(); await new Promise(r => setTimeout(r, 0)) }
  const text = el.textContent ?? ""
  ok(text.includes("Only open"), "expected saved decision view title, got: " + text)
  ok(text.includes("Open choice?"), "expected filtered open decision")
  strictEqual(text.includes("Draft choice?"), false, "saved decision view filter must exclude draft decision")
  ok(el.querySelector(".orbit-table"), "expected saved decision view table layout")

  const keyEv = new (win as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true })
  el.dispatchEvent(keyEv)
  strictEqual(keyEv.defaultPrevented, false, "task shortcut n must not fire on decision kind board")

  mounted.end()
  end2.abort()
  life.end()
  dom.dispose?.()
  void KindBoard
  void turned
})

function mountHarness(orbit: Orbit, world: World, input: unknown, opts: { readonly wrapStay?: (stay: ReturnType<Orbit["stay"]>) => ReturnType<Orbit["stay"]> } = {}) {
  const dom = createDom({ language: "en" })
  const win = dom.window as unknown as Win
  const mutable = win as unknown as Record<string, unknown>
  if (!win.document.defaultView) Object.defineProperty(win.document, "defaultView", { value: win, configurable: true })
  if (!mutable["customElements"]) {
    const reg = new Map<string, unknown>()
    mutable["customElements"] = { get: (n: string) => reg.get(n), define: (n: string, ctor: unknown) => { reg.set(n, ctor) } }
  }
  if (!mutable["HTMLElement"]) mutable["HTMLElement"] = class {}
  if (!mutable["matchMedia"]) mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  if (!mutable["ResizeObserver"]) mutable["ResizeObserver"] = class { observe() {} unobserve() {} disconnect() {} }
  if (!mutable["IntersectionObserver"]) mutable["IntersectionObserver"] = class { observe() {} unobserve() {} disconnect() {} }
  const baseClock = fakeClock()
  const clock = { ...baseClock, now: () => world.now }
  const keep = fakeKeep(), language = preactSignal<"zh" | "en">("en")
  const life = new Life({ win: preactSignal(win), clock, report() {} })
  const host: Host = {
    get home() { return ground },
    life, language, clock, keep, icon: () => null,
    hands: preactSignal({ form: "computer" as const, keyboard: "keys" as const }),
    keys: () => () => {}, back: () => () => {}, front: () => ({ elements: [], presses: "", bars: [] }), above: () => false, report() {},
  }
  const ground = { win: preactSignal(win), clock, report() {}, host, view: life }
  const makeStay = (sig: AbortSignal) => {
    const raw = orbit.stay(orbit.me, sig)
    return opts.wrapStay ? opts.wrapStay(raw) : raw
  }
  const ui: Screens = {
    host, here: ground, again() {}, lines: () => [], note: preactSignal(null),
    notes: { text: async () => null, picked: () => null, cursor: () => null, show: async () => {} },
    pressed: () => orbit.press(), stay: makeStay, open: async () => {},
  }
  const el = win.document.createElement("div")
  win.document.body.appendChild(el)
  const end = new AbortController()
  const stay = makeStay(end.signal)
  const titles: string[] = []
  const screen = { el, signal: end.signal, input, pressed: () => orbit.press(), title(t: string) { titles.push(t) }, close() {} }
  const mounted = mount(host, screen as never, stay, surface => drawBoard(surface, orbit.store.device, ui))
  const flush = async () => { for (let i = 0; i < 8; i++) { await world.run(); await new Promise(r => setTimeout(r, 0)) } }
  const switchTo = async (label: string) => {
    const titleBtn = el.querySelector<HTMLElement>(".orbit-page-title button")
    ok(titleBtn, "expected title switcher button")
    titleBtn.click()
    await flush()
    const items = [...win.document.querySelectorAll<HTMLElement>("[role='menuitem']")]
    const target = items.find(one => (one.textContent ?? "").includes(label))
    ok(target, "expected menuitem " + label + " in " + JSON.stringify(items.map(one => one.textContent)))
    target.click()
    await flush()
  }
  const dispose = () => { mounted.end(); end.abort(); life.end(); dom.dispose?.() }
  return { dom, win, el, titles, clock, flush, switchTo, dispose }
}

test("mounted kind board matches board.list for saved numeric done, inline Columns default, and deleted start", { tags: ["board.kinds"] }, async () => {
  const world = new World(9)
  const device = new Alone(world, [projectMod, taskMod, ...beside, decisionMod, boardMod], "ada")
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("board").start())

  const present = world.now
  world.now = present - 60 * 86_400_000
  const olderId = (await world.finish(me.call(createDecision, { question: "Older settled?", options: [{ words: "Yes" }] }))).out.decisions[0]!
  const olderInfo = (await world.finish(me.call(getDecision, { decision: olderId }))).out
  await world.finish(me.call(conclude, { decision: olderId, wording: olderInfo.wording, review: olderInfo.revision, outcome: [olderInfo.options[0]!.id] }, { press: orbit.press() }))

  world.now = present
  await world.finish(me.call(createDecision, { question: "Open current?", options: [{ words: "A" }, { words: "B" }] }))

  const savedNumeric = (await world.finish(me.call(createView, { name: "Recent plus one", of: "decision", view: { layout: "table", done: 1 } }))).out
  const deletedSaved = (await world.finish(me.call(createView, { name: "Soon gone", of: "decision", view: { layout: "table" } }))).out
  const goneRev = me.get(views, deletedSaved.view)!.$.revision
  await world.finish(me.call(deleteView, { view: deletedSaved.view }, { press: orbit.press(), expect: [goneRev] }))

  const listNumeric = (await world.finish(me.call(listBoard, { of: "decision", start: savedNumeric.view }))).out
  strictEqual(listNumeric.rows.filter(r => r.kind === "item").length, 2, "board.list saved done:1 returns both decisions")

  const hNumeric = mountHarness(orbit, world, { of: "decision", start: savedNumeric.view })
  await hNumeric.flush()
  ok((hNumeric.el.textContent ?? "").includes("Open current?"), "mounted saved done:1 shows open decision")
  ok((hNumeric.el.textContent ?? "").includes("Older settled?"), "mounted saved done:1 must also show the 60d-old decision")
  ok(hNumeric.el.querySelector(".orbit-table"), "mounted saved done:1 uses table layout")
  hNumeric.dispose()

  const listColumns = (await world.finish(me.call(listBoard, { of: "decision", view: { layout: "columns" } }))).out
  strictEqual(listColumns.rows.filter(r => r.kind === "item").length, 2, "board.list inline Columns returns both decisions")

  const hColumns = mountHarness(orbit, world, { of: "decision", view: { layout: "columns" } })
  await hColumns.flush()
  ok((hColumns.el.textContent ?? "").includes("Open current?"), "mounted inline Columns shows open decision")
  ok((hColumns.el.textContent ?? "").includes("Older settled?"), "mounted inline Columns must also show the 60d-old decision")
  hColumns.dispose()

  await rejects(
    world.finish(me.call(listBoard, { of: "decision", start: deletedSaved.view })),
    (err: unknown) => err instanceof Refusal && err.code === "no-view",
  )

  const hOverride = mountHarness(orbit, world, { of: "decision", view: { layout: "list", done: "all" } })
  await hOverride.flush()
  ok((hOverride.el.textContent ?? "").includes("Open current?"), "mounted done:all shows open decision")
  ok((hOverride.el.textContent ?? "").includes("Older settled?"), "mounted done:all shows 60d-old decision")
  hOverride.dispose()

  const hDeleted = mountHarness(orbit, world, { of: "decision", start: deletedSaved.view })
  await hDeleted.flush()
  strictEqual((hDeleted.el.textContent ?? "").includes("Open current?"), false, "mounted deleted start must not silently show unfiltered default rows")
  ok(hDeleted.el.querySelector(".orbit-empty-state"), "mounted deleted start shows missing-view empty state")
  const showAllBtn = hDeleted.el.querySelector<HTMLElement>(".orbit-empty-state button")
  ok(showAllBtn, "missing-view empty state offers Show all recovery")
  showAllBtn.click()
  await hDeleted.flush()
  ok((hDeleted.el.textContent ?? "").includes("Open current?"), "clicking Show all recovers to default decisions")
  hDeleted.dispose()
})

test("switching off Tasks clears screen search fallback, tears down task/project watches, and restores kind tab titles across cycles", { tags: ["board.kinds"] }, async () => {
  const world = new World(10)
  const vault = fakeVault({ "Notes/Plan.md": "# Plan\nBody\n" })
  const device = new Alone(world, [projectMod, taskMod, docMod, ...beside, decisionMod, reviewMod, boardMod], "ada")
  const baseSetup = device.setup.bind(device)
  device.setup = () => {
    const s = baseSetup()
    return { ...s, services: [...(s.services ?? []), offer(files, vault)] }
  }
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("document").start())
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("review").start())
  await world.finish(orbit.part("board").start())

  await world.finish(me.call(createTask, { title: "OnlyTasks work" }))
  await world.finish(me.call(createDecision, { question: "Visible decision?", options: [{ words: "A" }] }))
  await world.finish(me.call(submitReview, { path: "Notes/Plan.md", note: "Check" }))

  let activeTaskWatches = 0
  let activeProjectWatches = 0
  const wrapStay = (raw: ReturnType<Orbit["stay"]>) => ({
    ...raw,
    live: ((of: unknown, query: unknown, show: unknown) => {
      const isTask = of === tasks
      const isProject = of === projects
      if (isTask) activeTaskWatches += 1
      if (isProject) activeProjectWatches += 1
      let stopped = false
      const stop = (raw.live as (...a: unknown[]) => () => void)(of, query, show)
      return () => {
        if (stopped) return
        stopped = true
        if (isTask) activeTaskWatches -= 1
        if (isProject) activeProjectWatches -= 1
        stop()
      }
    }) as ReturnType<Orbit["stay"]>["live"],
  }) as ReturnType<Orbit["stay"]>

  const h = mountHarness(orbit, world, { view: { layout: "list", search: "OnlyTasks" } }, { wrapStay })
  await h.flush()
  strictEqual(activeTaskWatches, 1, "tasks watch active on Tasks page")
  strictEqual(activeProjectWatches, 1, "projects watch active on Tasks page")
  ok((h.el.textContent ?? "").includes("OnlyTasks work"))

  for (let cycle = 0; cycle < 2; cycle += 1) {
    await h.switchTo("Decisions")
    strictEqual(activeTaskWatches, 0, "tasks watch must tear down on Decisions (cycle " + cycle + ")")
    strictEqual(activeProjectWatches, 0, "projects watch must tear down on Decisions (cycle " + cycle + ")")
    strictEqual(h.titles.at(-1), "Decisions", "tab title must update to Decisions (cycle " + cycle + ")")
    ok((h.el.textContent ?? "").includes("Visible decision?"), "Decisions must show its row without leaked task search")
    strictEqual((h.el.textContent ?? "").includes("OnlyTasks"), false, "Decisions must not inherit OnlyTasks search")
    await world.finish(me.call(createTask, { title: "Background task " + cycle }))
    await h.flush()
    strictEqual(h.titles.at(-1), "Decisions", "task update while on Decisions must not overwrite tab title")

    await h.switchTo("Reviews")
    strictEqual(activeTaskWatches, 0, "tasks watch must stay down on Reviews (cycle " + cycle + ")")
    strictEqual(activeProjectWatches, 0, "projects watch must stay down on Reviews (cycle " + cycle + ")")
    strictEqual(h.titles.at(-1), "Reviews", "tab title must update to Reviews (cycle " + cycle + ")")
    ok((h.el.textContent ?? "").includes("Plan"), "Reviews must show its row without leaked task search")
    strictEqual((h.el.textContent ?? "").includes("OnlyTasks"), false, "Reviews must not inherit OnlyTasks search")

    await h.switchTo("Tasks")
    strictEqual(activeTaskWatches, 1, "tasks watch restored on Tasks (cycle " + cycle + ")")
    strictEqual(activeProjectWatches, 1, "projects watch restored on Tasks (cycle " + cycle + ")")
  }

  h.dispose()
  strictEqual(activeTaskWatches, 0, "all task watches cleaned up on unmount")
  strictEqual(activeProjectWatches, 0, "all project watches cleaned up on unmount")
})

test("empty Today, filtered List, all-done List, and filtered KindBoard keep a single primary button", { tags: ["board.kinds"] }, async () => {
  const world = new World(11)
  const device = new Alone(world, [projectMod, taskMod, ...beside, decisionMod, boardMod], "ada")
  const orbit: Orbit = await device.open()
  const { me } = orbit
  await world.finish(orbit.part("decision").start())
  await world.finish(orbit.part("board").start())

  const taskId = (await world.finish(me.call(createTask, { title: "Later item", status: "backlog" }))).out.tasks[0]!
  await world.finish(me.call(createDecision, { question: "Live question?", options: [{ words: "A" }] }))

  const checkOneMain = (el: HTMLElement, label: string) => {
    const emptyBtn = el.querySelector<HTMLElement>(".orbit-empty-state button")
    ok(emptyBtn, label + ": expected empty state exit button")
    strictEqual(emptyBtn.dataset["tone"], "quiet", label + ": empty state exit must be quiet")
    const mains = el.querySelectorAll("button[data-tone='main']")
    strictEqual(mains.length, 1, label + ": at most one filled primary button on screen")
  }

  const hToday = mountHarness(orbit, world, { start: "today" })
  await hToday.flush()
  checkOneMain(hToday.el, "empty Today")
  hToday.dispose()

  const hFiltered = mountHarness(orbit, world, { view: { layout: "list", search: "NoSuchMatch" } })
  await hFiltered.flush()
  checkOneMain(hFiltered.el, "filtered List")
  hFiltered.dispose()

  await world.finish(me.call(finishTask, { tasks: [taskId] }, { expect: [me.get(tasks, taskId)!.$.revision], press: orbit.press() }))
  const hClosed = mountHarness(orbit, world, { view: { layout: "list", done: 0 } })
  await hClosed.flush()
  checkOneMain(hClosed.el, "all-done List")
  hClosed.dispose()

  const hKindFiltered = mountHarness(orbit, world, { of: "decision", view: { layout: "list", search: "NoSuchDecision" } })
  await hKindFiltered.flush()
  checkOneMain(hKindFiltered.el, "filtered Decisions")
  hKindFiltered.dispose()

  let stalled = true
  const hFailed = mountHarness(orbit, world, { view: { layout: "list" } }, {
    wrapStay: raw => ({
      ...raw,
      live: ((table: unknown, filter: unknown, cb: unknown) => {
        if (table === tasks && stalled) return () => {}
        return (raw.live as (...a: unknown[]) => () => void)(table, filter, cb)
      }) as typeof raw.live,
    }),
  })
  await hFailed.flush()
  hFailed.clock.pass(15_000)
  await hFailed.flush()
  const retryBtn = hFailed.el.querySelector<HTMLElement>(".orbit-failed-state button")
  ok(retryBtn, "timed-out board renders FailedState Retry button")
  strictEqual(retryBtn.dataset["tone"], "main", "Retry is the sole primary button while failed")
  strictEqual(hFailed.el.querySelectorAll("button[data-tone='main']").length, 1, "page act is omitted while failed so only Retry is filled")
  stalled = false
  retryBtn.click()
  await hFailed.flush()
  strictEqual(hFailed.el.querySelector(".orbit-failed-state"), null, "Retry clears FailedState")
  strictEqual(hFailed.el.querySelectorAll("button[data-tone='main']").length, 1, "New task returns as the sole primary button after recovery")
  hFailed.dispose()
})
