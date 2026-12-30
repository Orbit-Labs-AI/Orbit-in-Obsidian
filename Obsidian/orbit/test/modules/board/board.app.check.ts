// The way of a person who works alone, in the real Obsidian with the real store, in an isolated profile and vault: node test/modules/board/board.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict"
import { join } from "node:path"
import { openOrbitApp } from "../../e2e/app.ts"
import { Hand, MOD, shows, walk } from "../../e2e/hand.ts"

const { shots } = appCheckArgs(), steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work])
const session = await openOrbitApp({ name: "board", deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n" } })
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "obsidian-board-"))
const ENTER = ["Enter", "Enter", 13] as const

const ready = async () => {
  await hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:board.open"])
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
}
const call = (name: string, input: unknown) => hand.run(async (name: string, input: unknown) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input)).out }, name, input)
const all = async () => ((await call("task.list", { in: "all" })) as { tasks: { key: string; title: string; status: string; due: string | null; parents: string[] }[] }).tasks
const one = async (title: string) => (await all()).find(task => task.title === title)!
const until = async (what: string, test: () => Promise<boolean>) => { for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 80))) if (await test()) return; throw new Error("never came: " + what) }
const open = async () => { await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:board.open") }); await hand.until("the board", () => document.querySelector(".orbit-page")) }
const word = async (title: string, said: RegExp) => {
  const at = (title: string, said: string) => {
    const line = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(title)), found = [...line?.querySelectorAll<HTMLElement>(".orbit-editable-word") ?? []].find(one => new RegExp(said).test(one.innerText))
    if (!found) return null
    const box = found.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }
  await hand.until(`${said.source} of ${title}`, at, title, said.source)
  const { x, y } = (await hand.run(at, title, said.source))!
  await hand.click(x, y)
}

step("the command opens the board in a tab, and the first task is one line and Enter", async () => {
  await open()
  await hand.picture("empty")
  await hand.run(() => { document.querySelector<HTMLElement>(".orbit-page-body input")!.focus() })
  await hand.type("Print the guide")
  await hand.key(...ENTER)
  await until("the first task", async () => (await all()).length === 1)
  await hand.until("it stands on the page", shows, "Print the guide")
})
step("a subtask and a second task stand in the list at their levels", async () => {
  const { key } = await one("Print the guide")
  await call("task.create", { title: "Check the maps", parent: key })
  await call("task.create", { title: "Send it out" })
  await hand.press("the list", "List").catch(() => hand.press("the list", "列表"))
  await hand.until("all three", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 3)
  assert.deepEqual(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].find(one => one.innerText.includes("Check the maps"))!.getAttribute("aria-level")), "3")
  await hand.picture("list")
})
step("Alt+Right nests the next task and Undo restores the two roots", async () => {
  const selector = ".orbit-list-line[data-kind=row]"
  const before = await hand.run((selector: string) => {
    const roots = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getAttribute("aria-level") === "2")
    roots[1]!.focus()
    return roots[1]!.dataset.id
  }, selector)
  await hand.until("focus on the task", (id: string) => (document.activeElement as HTMLElement)?.dataset.id === id, before!)
  await hand.key("ArrowRight", "ArrowRight", 39, 1)
  await hand.until("the focused task is indented", (id: string) => (document.activeElement as HTMLElement)?.dataset.id === id && document.activeElement?.getAttribute("aria-level") === "3", before!)
  await hand.picture("order")
  await hand.key("z", "KeyZ", 90, MOD)
  await hand.until("both roots again", (selector: string) => document.querySelectorAll(selector + '[aria-level="2"]').length === 2, selector)
  assert.equal(await hand.run((selector: string) => document.querySelectorAll(selector).length, selector), 3)
  await call("task.update", { tasks: [(await one("Send it out")).key], set: { prerequisites: { add: [(await one("Print the guide")).key] } } })
  await hand.until("the prerequisite", () => /Waits for|等待/.test(document.querySelector(".orbit-list")!.textContent!))
})
step("the state changes at the word in the row, and Undo in the last line takes it back", async () => {
  await word("Check the maps", /Todo|待处理/)
  await hand.press("start", "Start").catch(() => hand.press("start", "开始"))
  await until("in progress", async () => (await one("Check the maps")).status === "in-progress")
  await hand.press("undo", "Undo").catch(() => hand.press("undo", "撤销"))
  await until("todo again", async () => (await one("Check the maps")).status === "todo")
})
step("done with a real click is taken back by the message, and once more by the keys", async () => {
  const status = async (wanted: string) => until(wanted, async () => (await one("Check the maps")).status === wanted), done = async () => {
    await word("Check the maps", /Todo|待处理/)
    await hand.press("done", "Done").catch(() => hand.press("done", "完成"))
    await status("done")
  }
  await done()
  await hand.press("undo", "Undo").catch(() => hand.press("undo", "撤销"))
  await status("todo")
  await done()
  await hand.run(() => { document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus() })
  await hand.key("z", "KeyZ", 90, MOD)
  await status("todo")
})
step("a parent is done at once together with its open subtask, and one line says so", async () => {
  await word("Print the guide", /Todo|待处理/)
  await hand.press("done", "Done").catch(() => hand.press("done", "完成"))
  await hand.until("the name of the subtask in the tooltip of the line", () => document.querySelector('.orbit-toast [role="note"]')?.textContent?.includes("Check the maps"))
  await until("both done", async () => (await one("Print the guide")).status === "done" && (await one("Check the maps")).status === "done")
  await hand.until("the line", () => {
    const toast = document.querySelector(".orbit-toast"), words = toast?.textContent ?? ""
    return words.includes("Print the guide") && /(with 1 subtask|连同 1 个子任务)/.test(words) &&
      [...toast!.querySelectorAll("button")].some(one => /^(Undo|撤销)$/.test(one.innerText.trim())) && !document.querySelector("[role=alertdialog]")
  })
  await hand.picture("done")
})
step("after Obsidian was closed everything stands as it was, in the list and in the columns", async () => {
  const before = await all()
  await session.relaunch()
  await ready()
  await open()
  assert.deepEqual(await all(), before)
  await hand.until("the list as it was left", () => document.querySelector(".orbit-list"))
  await hand.press("the table", "Table").catch(() => hand.press("the table", "表格"))
  await hand.until("the table", () => Boolean(document.querySelector(".orbit-table-view")))
  await hand.picture("table")
  await hand.pageTool("board.arrange")
  await hand.until("display popover", () => Boolean(document.querySelector(".orbit-layer")))
  await hand.picture("display")
  await hand.key("Escape", "Escape", 27)
  await hand.until("display closed", () => !document.querySelector(".orbit-layer:not([role=tooltip])"))
  await hand.press("the columns", "Columns").catch(() => hand.press("the columns", "分列"))
  await hand.until("the columns", () => Boolean(document.querySelector(".orbit-columns")))
  await hand.picture("columns")
})
step("whoever types in the search goes on while the pane gets narrower and wide again", async () => {
  const wide = async (width: number) => { await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }); await new Promise(done => setTimeout(done, 250)) }
  const field = () => hand.run(() => { const at = document.querySelector<HTMLInputElement>(".orbit-page-find input")!, { left, right, width } = at.getBoundingClientRect(); return { here: document.activeElement === at, seen: width > 100 && left >= 0 && right <= innerWidth, says: at.value } })
  await wide(1400)
  await hand.run(() => { const { workspace } = (window as any).app; workspace.leftSplit.collapse(); workspace.rightSplit.collapse() })
  await hand.press("the list", "List").catch(() => hand.press("the list", "列表"))
  await hand.until("the list and its resting magnifier", () => {
    const input = document.querySelector<HTMLInputElement>(".orbit-page-find input")
    return document.querySelector(".orbit-list") && input && input.clientWidth > 0 && input.clientWidth < 60
  })
  const { x, y } = await hand.run(() => {
    const box = document.querySelector(".orbit-page-find .orbit-plain-field-lead")!.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })
  await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
  await hand.until("search expands under the pointer", () => {
    const find = document.querySelector(".orbit-page-find:hover")
    return find && find.querySelector("input")!.clientWidth > 100 && !find.getAnimations({ subtree: true }).length
  })
  await hand.click(x, y)
  assert.deepEqual(await field(), { here: true, seen: true, says: "" })
  await hand.key("Escape", "Escape", 27)
  await hand.until("search releases focus", () => !document.activeElement?.matches(".orbit-page-find input"))
  await hand.searchPage()
  await hand.type("Print")
  for (const width of [900, 620, 404]) await wide(width)
  await hand.type(" the")
  assert.deepEqual(await field(), { here: true, seen: true, says: "Print the" })
  await hand.picture("typing-narrow")
  await wide(1400)
  await hand.type(" guide")
  assert.deepEqual(await field(), { here: true, seen: true, says: "Print the guide" })
  await hand.picture("typing-wide")
})

await walk(session, hand, "board", ready, steps)
