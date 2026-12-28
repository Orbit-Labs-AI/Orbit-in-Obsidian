import { boardMain, boardModule, looks } from "../../contracts/board.ts"
import { tasks as taskRecords } from "../../contracts/task.ts"
import { implement, type Json } from "../../kernel/index.ts"
import { screens } from "../../ui/host.ts"
import { mount, toast, type Words } from "../../ui/index.ts"
import { asAct, callsOf } from "./moves.ts"
import { Tasks } from "./tasks.ts"
import { draw } from "./view/screen.ts"

const words = { offered: ["Agent 想给你看看板", "Your agent wants to show you the board"], show: ["打开看板", "Open the board"] } as const satisfies Record<string, Words>

export default implement(boardModule, context => ({
  operations: {
    async openBoard(input, { by }) {
      const ui = context.use(screens), open = () => ui.open(boardMain, input as unknown as Json)
      if (!by.agent) { await open(); return { shown: "here" } }
      toast(ui.here, { key: "board.open", text: words.offered, action: { label: words.show, onPress: open }, lasting: true })
      return { shown: "offered" }
    },
    countWaiting(_, eye) {
      const now = new Date(context.now()), today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
      const { items } = new Tasks([...eye.all(taskRecords)], { look: eye, me: context.me, device: context.device, workspace: context.workspace.kind, today })
      return { count: items.reduce((sum, item) => sum + Number(item.today === "for-me"), 0) }
    },
    moveCard(tx, { task, to }) {
      const row = tx.get(taskRecords, task)
      if (row) for (const doing of callsOf({ key: task, status: row.status }, to)) { const { by, input } = asAct(doing, []); tx.do(by, input) }
      return { task }
    },
    updateLook(tx, { place, ...now }) {
      const look = Object.fromEntries(Object.entries(now).filter(([, value]) => value !== undefined)) as { readonly changed?: Json; readonly at?: string | null }
      if (tx.get(looks, place)) tx.change(looks, place, look)
      else tx.create(looks, { changed: null, at: null, ...look }, { key: place })
    },
  },
  gives: { "board.main": (screen, stay) => { mount(screen, stay, surface => draw(surface, context.device)) } },
}))
