import { boardMain, boardModule, looks, openBoard, refusals } from "../../contracts/board.ts"
import { clipboard } from "../../contracts/services.ts"
import { tasks as taskRecords } from "../../contracts/task.ts"
import { implement, Refusal, type Json } from "../../kernel/index.ts"
import { screens } from "../../ui/host.ts"
import { mount, toast, type Words } from "../../ui/index.ts"
import { localDay } from "../../shared/day.ts"
import { listBoardRows } from "./list.ts"
import { callsOf } from "./moves.ts"
import { Tasks } from "./tasks.ts"
import { createSavedView, deleteOwnSavedView, deleteSavedView, deleteSpaceSavedView, listAllViews, updateSavedView, viewLink } from "./views.ts"
import { draw } from "./view/screen.ts"
import { drawSaveDialog } from "./view/views.ts"

const words = { offered: ["Agent 想给你看看板", "Your agent wants to show you the board"], show: ["打开看板", "Open the board"] } as const satisfies Record<string, Words>

export default implement(boardModule, context => {
  const info = () => ({ workspace: context.workspace.kind, me: context.me, device: context.device, say: (name: { readonly zh: string; readonly en: string }) => context.say(name) })
  return {
    operations: {
      async openBoard(input, { by }) {
        if (input.of && input.of !== "task") throw new Refusal("no-kind", openBoard.refuses!["no-kind"]!)
        const ui = context.use(screens), open = () => ui.open(boardMain, input as unknown as Json)
        if (!by.agent) { await open(); return { shown: "here" } }
        toast(ui.here, { key: "board.open", text: words.offered, action: { label: words.show, onPress: open }, lasting: true })
        return { shown: "offered" }
      },
      countWaiting(_, eye) {
        const today = localDay(context.now())
        const { items } = new Tasks([...eye.all(taskRecords)], { look: eye, me: context.me, device: context.device, workspace: context.workspace.kind, today })
        return { count: items.reduce((sum, item) => sum + Number(item.today === "for-me"), 0) }
      },
      moveCard(tx, { task, to }) {
        const row = tx.visible.get(taskRecords, task) ? tx.get(taskRecords, task) : undefined, refuse = (code: keyof typeof refusals, as: string = code): never => { throw new Refusal(as, refusals[code]) }
        if (!row) return refuse("missing-id", "missing")
        if (row.archived) return refuse("archived")
        const calls = callsOf({ key: task, status: row.status }, to)
        if (!calls.length) return refuse("no-change")
        for (const { by, input } of calls) tx.do(by, input)
        return { task }
      },
      updateLook(tx, { place, opened, changed, at }) {
        const existing = tx.get(looks, place)
        const patch: Record<string, unknown> = {}
        if (opened !== undefined) patch.opened = opened
        if (changed !== undefined) patch.changed = (changed ?? null) as Json
        if (at !== undefined) patch.at = at
        if (existing) {
          if (Object.keys(patch).length > 0) tx.change(looks, place, patch)
        } else {
          tx.create(looks, { opened: opened ?? null, changed: (changed ?? null) as Json, at: at ?? null }, { key: place })
        }
      },
      createView(tx, input) {
        return createSavedView(tx, info(), input)
      },
      updateView(tx, input) {
        return updateSavedView(tx, info(), input)
      },
      deleteOwnView(tx, input) {
        return deleteOwnSavedView(tx, info(), input)
      },
      deleteSpaceView(tx, input) {
        return deleteSpaceSavedView(tx, info(), input)
      },
      deleteView(tx, input) {
        return deleteSavedView(tx, info(), input)
      },
      listViews(input, eye) {
        return { views: listAllViews(eye, info(), input.of ?? "task") }
      },
      listBoard(input, eye) {
        return listBoardRows(eye, { ...info(), now: context.now() }, input)
      },
      copyViewLink: {
        async run(input) {
          const link = viewLink(input)
          await context.use(clipboard).write({ text: link })
          return { link }
        },
      },
    },
    gives: {
      "board.main": (screen, stay) => { mount(screen, stay, surface => draw(surface, context.device)) },
      "board.save-view": (screen, stay) => { mount(screen, stay, surface => drawSaveDialog(surface)) },
    },
  }
})
