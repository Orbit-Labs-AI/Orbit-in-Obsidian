import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, boardPage, createView, kinds, listBoard, listViews } from "../../../src/contracts/board.ts"
import { archiveDecision, conclude, createDecision, decisionModule, getDecision, startVote, vote } from "../../../src/contracts/decision.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { documentModule } from "../../../src/contracts/document.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { approveReview, reviewModule, submitReview } from "../../../src/contracts/review.ts"
import { files, offer, Refusal, type FileInfo, type Files, type Module, type Orbit } from "../../../src/kernel/index.ts"
import { kindSwitchLines } from "../../../src/modules/board/kind.ts"
import { addDays, localDay } from "../../../src/shared/day.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { Device as Member, module as taskMod, project as projectMod } from "../task/fixture.ts"

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") }
const reviewMod: Module = { of: reviewModule, load: () => import("../../../src/modules/review/index.ts") }
const docMod: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }
const beside: readonly Module[] = [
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

  await world.finish(me.call(approveReview, { path: "Notes/Spec.md" }, { press: orbit.press() }))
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
