// Deleting and getting back in the real Obsidian, alone, in an isolated profile and vault: node test/modules/board/trash.app.check.ts [folder for pictures] [zh]
import assert from "node:assert/strict"
import { join } from "node:path"
import { openOrbitApp } from "../../e2e/app.ts"
import { Hand, walk } from "../../e2e/hand.ts"

export const appParts = ["en", "zh"] as const
const [shots, language = appParts[0]] = process.env.ORBIT_APP_BUILD ? [process.env.ORBIT_APP_PICTURES, process.argv[2]] : process.argv.slice(2), zh = language === "zh", say = (chinese: string, english: string) => zh ? chinese : english
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work])
const session = await openOrbitApp({ name: `trash-${language}`, deadlineMs: 110_000, seedFiles: { "Alpha.md": "# Alpha\n" } })
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params), hand = new Hand(send as never, shots && join(shots, `trash-${language}-`))
const GUIDE = say("把手册交给印厂", "Print the guide"), MAPS = say("核对地图", "Check the maps"), PAPER = say("选纸", "Choose the paper"), SEND = say("寄给合作方", "Send it out"), PLAN = say("旧计划", "The old plan"), DRAFT = say("写第三章", "Draft chapter three")

const ready = () => hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running && (window as any).app.commands.commands["orbit:board.open"])
const call = (name: string, input: unknown, options: unknown = {}) => hand.run(async (name: string, input: unknown, options: unknown) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input, options)).out }, name, input, options) as Promise<any>
const titles = async () => ((await call("task.list", { in: "all" })).tasks as { title: string }[]).map(one => one.title).sort()
const until = async (what: string, test: () => Promise<boolean>) => { for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 80))) if (await test()) return; throw new Error("never came: " + what) }
const here = (title: string, is: boolean) => until(`${title}: ${is}`, async () => (await titles()).includes(title) === is)
const size = async (width: number, height: number) => { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await new Promise(done => setTimeout(done, 500)) }
const both = async (name: string) => { await size(360, 760); await hand.picture(name + "-360"); await size(1440, 900); await hand.picture(name + "-1440") }
const open = async () => {
  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); app.commands.executeCommandById("orbit:board.open") })
  await hand.until("the board", () => document.querySelector(".orbit-page"))
}
const more = async (title: string) => {
  const at = (title: string) => {
    const line = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(title))
    if (!line) return null
    line.focus()
    const box = line.querySelector(".orbit-list-actions .orbit-unfolding-action, .orbit-unfolding-action:last-of-type")?.getBoundingClientRect()
    return box && box.width > 0 ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null
  }
  await hand.until(`the row ${title}`, at, title)
  const { x, y } = (await hand.run(at, title))!
  await hand.click(x, y)
}
const words = (what: string, ...wanted: string[]) => hand.until(what, (wanted: string[]) => wanted.every(one => document.body.innerText.includes(one)), wanted)

const said = say(`“${GUIDE}”：已移到回收站，连同 1 个子任务；子任务“${PAPER}”留在上一级`, `${GUIDE}: Moved to the trash, with 1 subtask; the subtask “${PAPER}” stays, one level up`)
const asksNothing = async () => { assert.equal(await hand.run(() => document.querySelectorAll("[role=alertdialog]").length), 0) }

step("Delete stands by itself at the end of the menu and happens at once: one line says what went along and what stays, and Undo brings it back", async () => {
  if (zh) { await hand.run(() => { localStorage.setItem("language", "zh") }); await session.relaunch(); await ready() }
  await size(1440, 900)
  const { tasks: [guide, , paper] } = await call("task.create", { title: GUIDE, description: "A5", subtasks: [{ title: MAPS }, { title: PAPER, status: "done" }] })
  assert.ok(paper)
  await call("task.create", { title: SEND, prerequisites: [guide] })
  const { tasks: [plan] } = await call("task.create", { title: PLAN, subtasks: [{ title: DRAFT }] }), { revision } = await call("task.get", { task: plan })
  await call("task.delete", { tasks: [plan] }, { expect: revision })
  await open()
  await hand.press("the list", say("列表", "List"))
  await words("the task whose parent was deleted says so", say(`上级任务“${PLAN}”已删除`, `Its parent “${PLAN}” was deleted`))
  await both("list")
  await hand.press("more", say("更多", "More"))
  await words("the trash count", say("1 项已删除", "1 deleted"))
  await hand.key("Escape", "Escape", 27)
  await more(GUIDE)
  await hand.until("the menu", (last: string) => [...document.querySelectorAll<HTMLElement>(".orbit-layer button")].at(-1)?.innerText.trim() === last, say("删除", "Delete"))
  await hand.picture("menu-1440")
  await hand.press("delete", say("删除", "Delete"))
  await here(GUIDE, false)
  await here(MAPS, false)
  await words("the line", said)
  await asksNothing()
  await hand.picture("message-1440")
  await hand.press("undo", say("撤销", "Undo"))
  await here(GUIDE, true)
  await here(MAPS, true)
})
step("in the dialog Delete stands among all actions and happens at once; the page then says so and offers Restore", async () => {
  const { tasks } = await call("task.list", { search: SEND })
  await call("detail.open", { item: tasks[0].key })
  await hand.until("the dialog", () => document.querySelector(".orbit-dialog"))
  await hand.press("all actions", say("全部操作", "All actions"))
  await hand.press("delete", say("删除", "Delete"))
  await here(SEND, false)
  await asksNothing()
  await words("the page says so", say("这里是它最后的内容", "This is what it said last"))
  await both("dialog-deleted")
  await hand.press("restore", say("恢复", "Restore"))
  await here(SEND, true)
  await hand.key("Escape", "Escape", 27)
  await hand.until("the dialog has gone", () => !document.querySelector(".orbit-dialog"))
})
step("on 360 px the line fits, and after a restart the trash is one click from the foot, the latest first, and gives the task back with its subtask", async () => {
  await size(360, 760)
  await more(GUIDE)
  await hand.press("delete", say("删除", "Delete"))
  await here(GUIDE, false)
  await words("the line", said)
  await hand.picture("message-360")
  await size(1440, 900)
  await session.relaunch()
  await ready()
  await size(1440, 900)
  await open()
  await hand.press("more", say("更多", "More"))
  await hand.press("the trash", say("3 项已删除", "3 deleted"))
  await hand.until("the latest first", ([first, last]: string[]) => { const all = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].map(one => one.innerText); return all[0]?.includes(first!) && all.at(-1)?.includes(last!) }, [GUIDE, PLAN])
  await both("trash")
  await more(GUIDE)
  await here(GUIDE, true)
  await here(MAPS, true)
  await hand.press("back", say("回到任务", "Back to the tasks"))
  await words("the list", GUIDE, MAPS)
})

await walk(session, hand, "trash", ready, steps)
