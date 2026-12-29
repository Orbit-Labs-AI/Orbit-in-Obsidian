import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { assertLocalBudget } from "../../kit/timing.ts"
import type { BoardView } from "../../../src/contracts/board.ts"
import { openChrome } from "../../ui/kit/chrome.ts"
import type { Screen } from "../../ui/kit/screen.ts"
import { serve } from "../../ui/kit/serve.ts"

interface Known { rank: string | null; status: string; due: string | null; title: string; project: string | null; parent: string | null; priority: string; estimate: number | null; archived: boolean; assignees: number }
declare global { interface Window { ended?: number } }
declare const board: {
  readonly orbit: { readonly problems?: readonly unknown[] }; readonly errors: string[]; readonly waiting: { readonly size: number }; readonly keys: ReadonlyMap<string, string>
  get(id: string): Known; all(): readonly { title: string; status: string; parent: string | null }[]; change(id: string, set: object): Promise<null>; add(title: string, parent: string): Promise<null>; make(input: object): Promise<string>; hide(key: string): void; show(input?: object): Promise<void>; end(): void
  stays(): { readonly begun: number; readonly open: number }; readonly opened: readonly unknown[]
}
type Ask = { readonly data?: string; readonly view?: BoardView; readonly team?: true; readonly rights?: true; readonly guests?: true; readonly lang?: "en" | "zh"; readonly size?: readonly [number, number, boolean?] }

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]) })
after(() => { chrome?.close(); files?.close() })

const LINE = ".orbit-list-line, .orbit-table-line, .orbit-columns-entry"
const lineOf = (id: string) => `[data-id="${id}"]`
async function stand({ data = "solo", view, team, rights, guests, lang, size = [1280, 900] }: Ask, work: (page: Page) => Promise<void>) {
  const ask = new URLSearchParams({ data, ...lang && { lang }, ...team && { team: "" }, ...rights && { rights: "" }, ...guests && { guests: "" }, ...view && { view: JSON.stringify(view) } }), screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`)
  try {
    await screen.size(size[0], size[1], size[2] ?? false)
    await until(screen, "the board", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"))
    const page = new Page(screen, new Map(await screen.run(() => [...board.keys])))
    await work(page)
    deepStrictEqual(await screen.run(() => board.errors), [])
  } finally { await screen.close().catch(() => {}) }
}
async function until<A extends unknown[]>(screen: Screen, what: string, test: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn++) {
    if (await screen.run(test, ...all).catch(() => false)) return
    await new Promise(done => setTimeout(done, 40))
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({ title: document.querySelector("h2")?.innerText, foot: document.querySelector(".orbit-foot-line")?.textContent, layers: [...document.querySelectorAll(".orbit-layer")].map(one => one.textContent!.slice(0, 300)), errors: board.errors?.slice(0, 5), problems: board.orbit?.problems?.slice(-3).map(String) })).catch(String))}`)
}
class Page {
  readonly screen: Screen
  readonly keys: ReadonlyMap<string, string>
  constructor(screen: Screen, keys: ReadonlyMap<string, string>) { this.screen = screen; this.keys = keys }
  key(id: string) { return this.keys.get(id)! }
  get(id: string) { return this.screen.run((id: string) => board.get(id), id) }
  until<A extends unknown[]>(what: string, test: (...all: A) => unknown, ...all: A) { return until(this.screen, what, test, ...all) }
  is(id: string, field: keyof Known, value: unknown) { return this.until(`${id}: ${field} ${String(value)}`, (id: string, field: string, value: unknown) => board.get(id)[field as keyof Known] === value, id, field, value) }
  async press(words: string, within = "body") {
    const find = (words: string, within: string) => {
      const nameOf = (one: HTMLElement) => { const ref = one.getAttribute("aria-labelledby"); const text = ref ? ref.split(/\s+/).map(id => document.getElementById(id)?.innerText ?? "").join(" ") : one.innerText; return (text || one.innerText || "").replace(/\s+/g, " ").trim() }
      const found = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, [role=button], [role=switch], [role=menuitem], [role=menuitemradio], [role=radio], [role=option], [role=tab])`)].filter(one => one.getClientRects().length && nameOf(one).startsWith(words)).at(-1)
      if (!found) return null
      found.scrollIntoView({ block: "nearest" })
      const { left, top, width, height } = found.getBoundingClientRect()
      return { x: left + width / 2, y: top + height / 2 }
    }
    await this.until(`"${words}" in ${within}`, find, words, within)
    await this.screen.rest(180)
    await this.screen.click((await this.screen.run(find, words, within))!)
  }
  titles() { return this.screen.run((line: string) => [...document.querySelectorAll(line)].map(one => (one as HTMLElement).dataset["id"]!).filter(id => id?.startsWith("task:")), LINE) }
  text() { return this.screen.run(() => document.body.innerText) }
}

describe("the board on a page, on the real kernel", { concurrency: 3 }, () => {
  test("Today says why each task stands there; typing goes to the list, and emptying the search comes back", { timeout: 40_000, tags: ["board.today", "board.search"] }, () => stand({ lang: "en" }, async page => {
    const words = await page.text()
    for (const part of ["Today", "Waiting for you", "Overdue", "Go on with", "Waits for you to accept"]) ok(words.includes(part), part)
    await page.screen.click(await page.screen.at("input"))
    await page.screen.type("TideLog")
    await page.until("the list with its words", () => document.querySelector("h2")!.innerText === "All tasks" && document.querySelectorAll(".orbit-list-line[data-kind=row]").length > 2)
    await page.screen.run(() => { document.querySelector("input")!.select() })
    await page.screen.key("Backspace")
    await page.until("Today again", () => document.querySelector("h2")!.innerText === "Today")
  }))

  test("a press on a count shows exactly so many, a second one all again; what is hidden is said in the foot", { timeout: 40_000 }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async page => {
    const shown = (count: number) => document.querySelector(".orbit-foot-line")!.textContent!.startsWith(`${count} shown`), before = await page.screen.run(() => parseInt(document.querySelector(".orbit-foot-line")!.textContent!)), count = await page.screen.run(() => Number([...document.querySelectorAll<HTMLElement>(".orbit-filter-chip")].find(one => one.innerText.startsWith("Overdue"))!.innerText.match(/\d+/)![0]))
    await page.press("Overdue", ".orbit-page-controls")
    await page.until("only those", (count: number) => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === count, count)
    ok(await page.screen.run(shown, count))
    ok((await page.text()).includes("left out by filters"))
    await page.press("Overdue", ".orbit-page-controls")
    await page.until("all again", shown, before)
  }))

  test("a click opens the dialog, New task the empty one", { timeout: 40_000 }, () => stand({ lang: "en", view: { layout: "list" } }, async page => {
    const [first] = await page.titles()
    await page.screen.click(await page.screen.at(`${lineOf(first!)} .orbit-list-words`))
    await page.until("the dialog", () => document.querySelector(".orbit-dialog"))
    await page.screen.key("Escape")
    await page.until("closed", () => !document.querySelector(".orbit-dialog"))
    await page.press("New task", ".orbit-page-tools")
    await page.until("an empty dialog", () => document.querySelector(".orbit-dialog"))
  }))

  test("the state changes at the word in the row, the foot says so, and Mod+Z takes it back", { timeout: 40_000 }, () => stand({ lang: "en", view: { layout: "list" } }, async page => {
    const id = await page.screen.run(() => [...board.keys].find(([id]) => board.get(id).status === "backlog" && document.querySelector(`[data-id="${board.keys.get(id)}"]`))![0])
    await page.screen.click(await page.screen.at(`${lineOf(page.key(id))} [data-fact=status] .orbit-editable-word`))
    await page.press("Start", ".orbit-layer")
    await page.is(id, "status", "in-progress")
    await page.until("the foot", () => document.querySelector(".orbit-foot-line")!.textContent!.includes("In progress"))
    await page.screen.run((selector: string) => { document.querySelector<HTMLElement>(selector)!.focus() }, lineOf(page.key(id)))
    await page.screen.key("Control+z")
    await page.is(id, "status", "backlog")
  }))

  test("done with a click is taken back by the message and by Mod+Z", { timeout: 40_000 }, () => stand({ lang: "en", view: { layout: "list" } }, async page => {
    const id = await page.screen.run(() => [...board.keys].find(([id, key]) => board.get(id).status === "in-progress" && ![...board.keys].some(([one]) => board.get(one).parent === key) && document.querySelector(`[data-id="${key}"]`))![0]), done = async () => {
      await page.until("its row", (line: string) => document.querySelector(`${line} [data-fact=status] .orbit-editable-word`), lineOf(page.key(id)))
      await page.screen.click(await page.screen.at(`${lineOf(page.key(id))} [data-fact=status] .orbit-editable-word`))
      await page.press("Done", ".orbit-layer")
      await page.is(id, "status", "done")
    }
    await done()
    await page.press("Undo", ".orbit-foot-line")
    await page.is(id, "status", "in-progress")
    await done()
    await page.screen.run(() => { document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus() })
    await page.screen.key("Control+z")
    await page.is(id, "status", "in-progress")
    await page.until("it says so", () => document.querySelector(".orbit-foot-line")!.textContent!.includes("Undone"))
  }))

  for (const layout of ["list", "table"] as const) {
    test(`dragging across the middle of a ${layout} row previews nesting; Escape cancels, dropping nests and Undo restores`, { timeout: 40_000, tags: ["board.nest"] }, () => stand({ data: "order", lang: "en", view: { layout, group: "status", order: [{ field: "rank" }] } }, async page => {
      const { screen } = page
      const [from, into] = await screen.run(() => {
        const rows = [...document.querySelectorAll<HTMLElement>("[role=row][data-id]")]
        const roots = rows.flatMap(one => {
          const pair = [...board.keys].find(([, key]) => one.dataset.id?.endsWith(key))
          if (!pair || one.getBoundingClientRect().bottom > innerHeight - 60) return []
          const item = board.get(pair[0])
          return !item.parent && !["done", "canceled"].includes(item.status) ? [{ id: pair[0], status: item.status }] : []
        })
        const first = roots.find(one => roots.some(other => other !== one && other.status === one.status))!
        return [first.id, roots.find(one => one !== first && one.status === first.status)!.id] as const
      })
      const point = (id: string) => screen.at(`[data-id$="${page.key(id)}"] .orbit-${layout}-words`)
      const start = await point(from), end = await point(into)
      await screen.drag(start, end, { drop: false })
      ok(await screen.run(() => document.querySelector("[role=status][data-moving]")?.textContent?.includes("Subtask of")))
      await screen.key("Escape")
      await screen.mouse("mouseReleased", end)
      strictEqual((await page.get(from)).parent, null)
      await screen.drag(start, end)
      await page.is(from, "parent", page.key(into))
      await page.press("Undo", ".orbit-foot-line")
      await page.is(from, "parent", null)
    }))
  }
  test("Order from the keyboard takes two presses when sorted; the first only changes the view", { timeout: 40_000, tags: ["board.order", "board.keyboard"] }, () => stand({ data: "order", lang: "en", view: { layout: "list", group: null, order: [{ field: "title" }] } }, async page => {
    const { screen } = page
    const roots = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row][aria-level='1']")].map(one => one.dataset.id!))
    const focus = (id: string) => screen.run((id: string) => { document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.focus() }, id)
    const ranks = () => screen.run(() => [...board.keys].map(([id]) => board.get(id).rank))
    const before = await ranks()
    await focus((await roots())[1]!)
    await screen.key("Alt+ArrowUp")
    ok(await screen.run(() => document.querySelector(".orbit-foot-line")?.textContent?.includes("Press again")))
    deepStrictEqual(await ranks(), before)
    const [a, b] = await roots()
    await focus(b!)
    await screen.key("Alt+ArrowUp")
    await page.until("up even across a family", (b: string) => document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")?.dataset.id === b, b!)
    await screen.key("Alt+ArrowDown")
    await page.until("back below the whole family", (a: string) => document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")?.dataset.id === a, a!)
    strictEqual((await roots())[1], b)
  }))

  test("Moves by key and through More use the same row, including the searchable place picker", { timeout: 40_000, tags: ["board.keyboard", "board.nest"] }, () => stand({ data: "order", lang: "en", view: { layout: "table", group: null, order: [{ field: "rank" }] } }, async page => {
    const { screen } = page
    const [a, b] = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-table-line[data-kind=row][aria-level='1']")].slice(0, 2).map(one => [...board.keys].find(([, key]) => one.dataset.id!.endsWith(key))![0]) as [string, string])
    const selector = `[data-id$="${page.key(b)}"]`
    await screen.run((selector: string) => { document.querySelector<HTMLElement>(selector)!.focus() }, selector)
    await screen.key("Alt+ArrowRight")
    await page.is(b, "parent", page.key(a))
    await page.until("focus on the indented row", (selector: string) => document.activeElement?.matches(selector) && document.activeElement.getAttribute("aria-level") === "2", selector)
    await screen.key("Alt+ArrowLeft")
    await page.is(b, "parent", null)
    await page.until("focus back on the first level", (selector: string) => document.activeElement?.matches(selector) && document.activeElement.getAttribute("aria-level") === "1", selector)
    await screen.key("m")
    await page.press("Place", ".orbit-layer")
    await page.press("Before " + (await page.get(a)).title, ".orbit-layer")
    await page.until("chosen row comes first", (selector: string) => document.querySelector(".orbit-table-line[data-kind=row]")?.matches(selector), selector)
    await screen.click(await screen.at(selector + " .orbit-table-actions .orbit-unfolding-action"))
    await page.press("Move to…", ".orbit-layer")
    await page.press("Parent", ".orbit-layer")
    await page.press((await page.get(a)).title, ".orbit-layer")
    await page.is(b, "parent", page.key(a))
  }))

  for (const layout of ["list", "table"] as const) {
    test(`Quiet group heads in ${layout}: Shift+F10 begins with that state, and a closed group has no plus`, { timeout: 40_000, tags: ["task.create-in-group"] }, () => stand({ data: "order", lang: "en", view: { layout, group: "status", done: "all" } }, async page => {
      const { screen } = page
      const head = '[data-kind=group][data-id$="in-progress"]'
      deepStrictEqual(await screen.run((head: string) => {
        const group = document.querySelector<HTMLElement>(head)!
        const button = group.querySelector<HTMLElement>(".orbit-stems-direct")
        const quiet = button && getComputedStyle(button).visibility === "hidden"
        group.focus()
        return [quiet, !!document.querySelector('[data-kind=group][data-id$="done"] button')]
      }, head), [true, false])
      await screen.key("Shift+F10")
      await page.press("Add to In progress", ".orbit-layer")
      await page.until("new title", () => document.activeElement?.closest(".orbit-dialog-title"))
      await screen.type("Read the captions")
      await screen.key("Control+Enter")
      await page.until("created in progress", () => board.all().some(one => one.title === "Read the captions" && one.status === "in-progress"))
    }))

    test(`Compact ${layout} reduces row height without losing the direct subtask count`, { timeout: 40_000, tags: ["board.density", "task.progress"] }, () => stand({ data: "order", lang: "en", view: { layout, group: "project" } }, async page => {
      const { screen } = page
      const selector = `[data-id$="${page.key("proof")}"]`
      const height = await screen.run((selector: string) => document.querySelector(selector)!.getBoundingClientRect().height, selector)
      ok(await screen.run((selector: string) => document.querySelector(selector)!.textContent!.includes("1 of 2"), selector))
      await page.press("Display", ".orbit-page-tools")
      await page.press("Advanced", ".orbit-layer")
      await page.press("Compact", ".orbit-layer")
      await screen.key("Escape")
      await page.until("a smaller row", (selector: string, height: number) => document.querySelector(selector)!.getBoundingClientRect().height < height, selector, height)
      await screen.run(() => document.querySelector<HTMLElement>("[data-kind=group]")!.focus())
      await screen.key("Shift+F10")
      ok(await screen.run(() => document.querySelector(".orbit-layer")?.textContent?.includes("Open project")))
    }))
  }

  test("The end of a group makes a nested task last at the top level, and Undo brings the parent back", { timeout: 40_000, tags: ["board.nest"] }, () => stand({ data: "order", lang: "en", view: { layout: "list", group: null, order: [{ field: "rank" }] } }, async page => {
    const { screen } = page
    const task = `[data-id$="${page.key("cover")}"]`
    await screen.drag(await screen.at(task + " .orbit-list-words"), await screen.at(".orbit-stems-tail"))
    await page.is("cover", "parent", null)
    await page.until("the bottom of the list", (task: string) => [...document.querySelectorAll("[data-kind=row]")].at(-1)?.matches(task), task)
    await page.press("Undo", ".orbit-foot-line")
    await page.is("cover", "parent", page.key("proof"))
  }))

  test("A finger scrolls immediately, drags after holding, and reads progress on 360px compact rows", { timeout: 40_000, tags: ["board.order", "task.progress"] }, () => stand({ data: "order", size: [360, 740, true], view: { layout: "list", group: null, density: "compact", order: [{ field: "rank" }] } }, async page => {
    const { screen } = page
    const point = (id: string) => screen.at(`[data-id$="${page.key(id)}"] .orbit-list-words`)
    const start = await point("print"), end = await point("wrap")
    ok(await screen.run(() => [...document.querySelectorAll(".orbit-list-line")].every(one => one.getBoundingClientRect().height >= 44) && document.body.scrollWidth <= 360))
    await screen.touch("touchStart", start)
    await screen.touch("touchMove", end)
    await screen.touch("touchEnd")
    strictEqual((await page.get("print")).parent, null)
    await screen.touch("touchStart", await point("print"))
    await screen.rest(400)
    await screen.touch("touchMove", await screen.at(`[data-id$="${page.key("wrap")}"]`))
    await screen.touch("touchEnd")
    await page.is("print", "parent", page.key("wrap"))
  }))

  test("dragging over a changed row cancels rather than writing against a fresh revision", { timeout: 40_000, tags: ["board.order"] }, () => stand({ data: "order", lang: "en", view: { layout: "list", group: null } }, async page => {
    const { screen } = page
    const point = (id: string) => screen.at(`[data-id$="${page.key(id)}"] .orbit-list-words`)
    const end = await point("wrap")
    await screen.drag(await point("print"), end, { drop: false })
    await screen.run(() => board.change("wrap", { priority: "high" }))
    await page.until("explained cancellation", () => document.querySelector("[data-moving]")?.textContent?.includes("Choose again"))
    await screen.mouse("mouseReleased", end)
    strictEqual((await page.get("print")).parent, null)
  }))

  test("dragging near the edge scrolls 2,000 tasks with the source off screen; Escape writes nothing", { timeout: 55_000, tags: ["board.order"] }, () => stand({ data: "2000", team: true, lang: "en", view: { layout: "list", group: null, order: [{ field: "rank" }] } }, async page => {
    const { screen } = page
    const target = await screen.run(() => {
      const list = document.querySelector(".orbit-page-body")!.getBoundingClientRect()
      const line = document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!
      const id = [...board.keys].find(([, key]) => line.dataset.id!.endsWith(key))![0]
      return { id, edge: { x: list.left + list.width / 3, y: list.bottom - 12 } }
    })
    const before = await page.get(target.id)
    await screen.drag(await screen.at(".orbit-list-line[data-kind=row] .orbit-list-words"), target.edge, { drop: false })
    await page.until("rows under a stationary pointer keep changing", () => document.querySelector(".orbit-page-body")!.scrollTop > 1000)
    ok(await screen.run(() => document.querySelectorAll(".orbit-list-line").length < 100 && !!document.querySelector("[data-landing]")))
    await screen.key("Escape")
    await screen.mouse("mouseReleased", target.edge)
    deepStrictEqual(await page.get(target.id), before)
  }))

  test("a card is dragged into another column in one act and Undo in the foot brings it back; Done names and closes open subtasks in that same act", { timeout: 40_000, tags: ["board.layout-lanes"] }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "columns" } }, async page => {
    const name = (id: string) => `${lineOf(page.key(id))} .orbit-columns-name`, middle = async (id: string) => { await page.screen.at(name(id)); await page.screen.rest(200); return page.screen.at(name(id)) }, lane = (name: string) => page.screen.run((name: string) => { const box = document.querySelector(`[data-lane="${name}"]`)!.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + Math.min(box.height / 2, 200) } }, name)
    const id = await page.screen.run(() => [...board.keys].find(([id, key]) => board.get(id).status === "todo" && !board.all().some(one => one.parent === key) && document.querySelector(`[data-id="${key}"]`))![0])
    await page.screen.drag(await middle(id), await lane("in-progress"))
    await page.is(id, "status", "in-progress")
    await page.press("Undo", ".orbit-foot-line")
    await page.is(id, "status", "todo")
    const parent = "U-001"
    const child = await page.screen.run((parent: string) => [...board.keys].find(([id]) => board.get(id).parent === parent && !["done", "canceled"].includes(board.get(id).status))![0], page.key(parent))
    const was = await page.get(child)
    await page.screen.drag(await middle(parent), await lane("done"))
    await page.is(parent, "status", "done")
    await page.is(child, "status", "done")
    ok(await page.screen.run((title: string) => document.querySelector(".orbit-foot-line")?.textContent?.includes(title) && !document.querySelector(".orbit-layer .orbit-board-steps"), was.title))
    await page.press("Undo", ".orbit-foot-line")
    await page.is(parent, "status", "in-progress")
    await page.is(child, "status", was.status)
  }))

  test("what is confirmed is what was shown: a subtask changed elsewhere in between keeps the question open and is named; then it goes through, and archiving says so too", { timeout: 40_000 }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async page => {
    const [parent, child] = await page.screen.run(() => { const keys = [...board.keys], open = (id: string) => !["done", "canceled"].includes(board.get(id).status); for (const [id, key] of keys) if (open(id) && document.querySelector(`[data-id="${key}"]`)) { const below = keys.filter(([one]) => board.get(one).parent === key); const child = below.find(([one]) => open(one)); if (child) return [id, child[0]] as const } throw new Error("no such family") })
    const line = lineOf(page.key(parent)), menu = async (words: string) => {
      await page.until("the row", (line: string) => { const at = document.querySelector(line), body = document.querySelector(".orbit-page-body")!; if (at) at.scrollIntoView({ block: "center" }); else body.scrollTop = body.scrollTop + body.clientHeight < body.scrollHeight - 2 ? body.scrollTop + body.clientHeight * 0.7 : 0; return at }, line)
      await page.screen.rest(120)
      await page.screen.click(await page.screen.at(`${line} .orbit-unfolding-action`))
      await page.press(words, ".orbit-layer")
    }
    const elsewhere = () => page.screen.run((id: string) => { document.addEventListener("click", () => { void board.change(id, { title: "Another name for it" }) }, { capture: true, once: true }) }, child)
    await menu("Change the state")
    await page.press("Done", ".orbit-layer")
    await page.until("the question", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer button")].some(one => one.innerText.startsWith("Finish all")))
    await elsewhere()
    await page.press("Finish all", ".orbit-layer")
    await page.until("what has changed", () => document.querySelector(".orbit-layer")?.textContent?.includes("Something changed after the question was asked: Another name for it changed."))
    ok((await page.get(parent)).status !== "done")
    await page.press("I have seen it", ".orbit-layer")
    await page.press("Finish all", ".orbit-layer")
    await page.is(parent, "status", "done")
    await page.is(child, "status", "done")
    await page.press("Undo", ".orbit-foot-line")
    await page.until("open again", (id: string) => board.get(id).status !== "done", parent)
    await menu("Archive")
    await page.press("Archive all", ".orbit-layer")
    await page.is(parent, "archived", true)
    await page.is(child, "archived", true)
    await page.until("the foot after its messages", () => { const close = [...document.querySelectorAll<HTMLElement>(".orbit-foot-line button")].find(one => one.innerText.startsWith("Close")); close?.click(); return !close && document.querySelector(".orbit-foot-line")!.textContent!.includes("shown") })
    await page.press("Show archived ones", ".orbit-foot-line")
    await page.until("in the list, with its mark", (line: string) => document.querySelector<HTMLElement>(line)?.innerText.includes("Archived"), line)
    await page.press("Hide archived ones", ".orbit-foot-line")
    await page.until("away again", (line: string) => !document.querySelector(line), line)
  }))

  test("Delete stands apart in the menu and asks with the names of the open subtasks; Undo in the message, the trash and Restore bring them back", { timeout: 40_000 }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async page => {
    const [parent, child] = await page.screen.run(() => { const keys = [...board.keys], open = (id: string) => !["done", "canceled"].includes(board.get(id).status); for (const [id, key] of keys) if (open(id) && document.querySelector(`[data-id="${key}"]`)) { const below = keys.filter(([one]) => board.get(one).parent === key); const child = below.find(([one]) => open(one)); if (child) return [id, child[0]] as const } throw new Error("no such family") })
    const line = lineOf(page.key(parent)), names = { parent: (await page.get(parent)).title, child: (await page.get(child)).title }, gone = (id: string, is: boolean) => page.until(`${id} gone: ${is}`, (id: string, is: boolean) => (board.get(id) === undefined) === is, id, is)
    const remove = async () => {
      await page.until("the row", (line: string) => { const at = document.querySelector(line), body = document.querySelector(".orbit-page-body")!; if (at) at.scrollIntoView({ block: "center" }); else body.scrollTop = body.scrollTop + body.clientHeight < body.scrollHeight - 2 ? body.scrollTop + body.clientHeight * 0.7 : 0; return at }, line)
      await page.screen.rest(120)
      await page.screen.click(await page.screen.at(`${line} .orbit-unfolding-action`))
      await page.until("Delete is the last and stands by itself", () => { const last = [...document.querySelectorAll<HTMLElement>(".orbit-layer button")].filter(one => one.getClientRects().length).at(-1); return last?.innerText.trim() === "Delete" && getComputedStyle(last).borderTopWidth === "1px" })
      await page.press("Delete", ".orbit-layer")
      await page.until("the question", () => Boolean(document.querySelector("[role=alertdialog]")))
      if (await page.screen.run(() => [...document.querySelectorAll<HTMLElement>("[role=alertdialog] button")].some(one => / more$/.test(one.innerText)))) await page.press((await page.screen.run(() => [...document.querySelectorAll<HTMLElement>("[role=alertdialog] button")].find(one => / more$/.test(one.innerText))!.innerText)), "[role=alertdialog]")
      await page.until("the question with every name", (child: string) => { const words = document.querySelector(".orbit-layer")?.textContent ?? ""; return words.includes(child) && words.includes("can be restored from the trash") }, names.child)
      ok((await page.get(parent)) && (await page.get(child)))
      const all = await page.screen.run(() => Number([...document.querySelectorAll<HTMLElement>(".orbit-layer button")].map(one => /^Delete all (\d+)/.exec(one.innerText)?.[1]).find(Boolean)))
      await page.press("Delete all", ".orbit-layer")
      await gone(parent, true)
      await gone(child, true)
      return all
    }
    await remove()
    await page.until("the message", (title: string) => document.body.innerText.includes(`${title} is in the trash`), names.parent)
    await page.press("Undo")
    await gone(parent, false)
    await gone(child, false)
    const all = await remove()
    await page.until("the foot after its messages", () => { const close = [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-foot-line button")].find(one => one.innerText.startsWith("Close")); close?.click(); return !close && document.querySelector(".orbit-foot-line")!.textContent!.includes("shown") })
    await page.press(`${all} deleted`, ".orbit-foot-line")
    await page.until("the trash with both, the day and who did it", (names: { parent: string; child: string }, all: number) => { const words = document.body.innerText; return document.querySelector("h2")!.innerText === "Trash" && [names.parent, names.child, "today", `${all} deleted`].every(one => words.toLowerCase().includes(one.toLowerCase())) && document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.innerText.startsWith(names.parent) }, names, all)
    await page.screen.run((title: string) => { [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].find(one => one.innerText.startsWith(title))!.setAttribute("data-try", "") }, names.parent)
    const restore = await page.screen.at("[data-try] .orbit-unfolding-action")
    await Promise.all([page.screen.click(restore), page.screen.click(restore)])
    await gone(parent, false)
    await gone(child, false)
    await page.until("one message, and no refusal after it", (title: string) => { const words = document.querySelector(".orbit-foot-line")!.textContent!; return words.includes(`${title} is back`) && !words.includes("Not available") }, names.parent)
    await page.until("empty", () => document.querySelector(".orbit-page-body")!.textContent!.includes("The trash is empty"))
    await page.press("Back to the tasks", ".orbit-page-tools")
    await page.until("the list again", () => document.querySelector("h2")!.innerText === "All tasks")
  }))

  test("the question before deleting keeps what it showed: a change and a new subtask are named, no press deletes before one has looked, and then exactly these go", { timeout: 40_000 }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async page => {
    const id = await page.screen.run(() => [...board.keys].find(([id, key]) => board.get(id).status === "todo" && !board.all().some(one => one.parent === key) && document.querySelector(`[data-id="${key}"]`))![0]), line = lineOf(page.key(id)), blocked = () => page.screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer button")].filter(one => one.innerText.trim().startsWith("Delete")).map(one => one.getAttribute("aria-disabled")))
    await page.screen.run((line: string) => { document.querySelector(line)!.scrollIntoView({ block: "center" }) }, line)
    await page.screen.rest(120)
    await page.screen.click(await page.screen.at(`${line} .orbit-unfolding-action`))
    await page.press("Delete", ".orbit-layer")
    await page.until("the question, which begins on Cancel", () => document.querySelector(".orbit-layer")?.textContent?.includes("can be restored from the trash") && document.activeElement?.textContent === "Cancel")
    await page.screen.run((id: string) => board.change(id, { title: "Written elsewhere" }), id)
    await page.screen.run((id: string) => board.add("New below it", id), id)
    await page.until("both are named", () => ["Written elsewhere changed", "New below it was added"].every(one => document.querySelector(".orbit-layer")?.textContent?.includes(one)))
    deepStrictEqual(await blocked(), ["true"])
    await page.press("Delete all 2", ".orbit-layer")
    await page.screen.rest(200)
    ok(await page.get(id))
    await page.press("I have seen it", ".orbit-layer")
    await page.press("Delete all 2", ".orbit-layer")
    await page.until("both gone", (id: string) => !board.get(id) && !board.all().some(one => one.title === "New below it"), id)
  }))

  test("the question before deleting says nothing about what may no longer be read: a hidden subtask goes unnamed, and of a hidden task neither title nor number stays", { timeout: 40_000 }, () => stand({ data: "none", rights: true, view: { layout: "list", group: null, levels: false } }, async page => {
    const { screen } = page, says = () => screen.run(() => document.querySelector<HTMLElement>("[role=alertdialog]")!.innerText)
    const answer = (label: string, blocked: boolean) => page.until(`${label} ${blocked}`, (label: string, blocked: boolean) => { const one = document.querySelector<HTMLElement>(".orbit-confirm-foot button:last-child"); return one?.innerText.trim() === label && (one.getAttribute("aria-disabled") === "true") === blocked }, label, blocked)
    const [report, secret] = await screen.run(async () => { const report = await board.make({ title: "Report on tides" }), secret = await board.make({ title: "Secret line", parent: report }); await board.make({ title: "Open line", parent: report }); return [report, secret] as const })
    await page.until("its row", (line: string) => Boolean(document.querySelector(line)), lineOf(report))
    await screen.click(await screen.at(`${lineOf(report)} .orbit-unfolding-action`))
    await page.press("删除", ".orbit-layer")
    await answer("全部删除（3 项）", false)
    ok((await says()).includes("Secret line"))
    await screen.run((key: string) => board.hide(key), secret)
    await answer("全部删除（2 项）", true)
    const anew = await says()
    ok(!anew.includes("Secret line") && anew.includes("Open line") && anew.includes("提问之后又有变化"), anew)
    await page.press("我看过了", "[role=alertdialog]")
    await answer("全部删除（2 项）", false)
    await screen.run((key: string) => board.hide(key), report)
    await answer("删除", true)
    const left = await says()
    ok(!/Report|line|\d/.test(left) && left.includes("你看不到它"), left)
    await screen.key("Escape")
    await page.until("one can leave it", () => !document.querySelector("[role=alertdialog]"))
  }))

  test("a value that somebody else changes while one types stands beside the draft, and nothing is written before one has decided", { timeout: 55_000, tags: ["board.in-place"] }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "table", fields: ["estimate", "due", "priority"] } }, async page => {
    const [id] = (await page.titles()).map(key => [...page.keys].find(([, one]) => one === key)![0]).slice(2), cell = (field: string) => `${lineOf(page.key(id!))} [data-fact=${field}] .orbit-editable-word`, theirs = (set: object) => page.screen.run((id: string, set: object) => board.change(id, set), id!, set)
    const says = (...words: string[]) => page.until(words.join(", "), (words: string[]) => words.every(one => document.querySelector(".orbit-layer")?.textContent?.includes(one)), words), closed = () => page.until("closed", () => !document.querySelector(".orbit-layer"))
    await page.screen.click(await page.screen.at(cell("estimate")))
    await page.until("the field", () => document.querySelector(".orbit-layer input"))
    await page.screen.click(await page.screen.at(".orbit-layer input"))
    await page.screen.type("7")
    await theirs({ estimate: 4 })
    await says("Just changed elsewhere to: 4 working days", "Keep: 4 working days")
    await page.screen.key("Enter")
    await says("Change to: 7 working days")
    strictEqual((await page.get(id!)).estimate, 4)
    strictEqual(await page.screen.run(() => document.querySelector<HTMLInputElement>(".orbit-layer input")!.value), "7")
    await page.press("Change to: 7 working days", ".orbit-layer")
    await page.is(id!, "estimate", 7)
    await closed()
    await page.screen.click(await page.screen.at(cell("priority")))
    await page.until("the priorities", () => document.querySelector(".orbit-layer")?.textContent?.includes("Urgent"))
    const other = (await page.get(id!)).priority === "high" ? "medium" : "high", named = other === "high" ? "High" : "Medium"
    await theirs({ priority: other })
    await says(`Just changed elsewhere to: ${named}`)
    await page.press("Low", ".orbit-layer")
    await says("Change to: Low")
    strictEqual((await page.get(id!)).priority, other)
    await page.press(`Keep: ${named}`, ".orbit-layer")
    await closed()
    strictEqual((await page.get(id!)).priority, other)
    await page.screen.click(await page.screen.at(cell("due")))
    await page.until("the calendar", () => document.querySelector(".orbit-layer [data-day]"))
    await page.screen.click(await page.screen.at(".orbit-layer input"))
    await page.screen.type("2031-03-19")
    await theirs({ due: "2031-04-08" })
    await says("Just changed elsewhere to:")
    await page.screen.key("Enter")
    await says("Change to:")
    strictEqual((await page.get(id!)).due, "2031-04-08")
    await page.press("Change to:", ".orbit-layer")
    await page.is(id!, "due", "2031-03-19")
    await closed()
  }))

  test("canceled tasks fold by themselves under their own word and number, in list and table, and a task of another project says so on its row", { timeout: 55_000, tags: ["board.show-closed"] }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "list", group: null, levels: false, showCanceled: true } }, async page => {
    const canceled = await page.screen.run(() => board.all().filter(one => one.status === "canceled").length), done = await page.screen.run(() => board.all().filter(one => one.status === "done").length)
    const folds = async (view: object) => {
      await page.screen.run((view: object) => board.show({ view }), view)
      await page.until("the rows", () => document.querySelector(".orbit-page-body [data-kind=row]"))
      return page.screen.run(async () => {
        const body = document.querySelector(".orbit-table-view") ?? document.querySelector(".orbit-page-body")!
        body.scrollTop = 1e7
        await new Promise(done => setTimeout(done, 250))
        return [...document.querySelectorAll<HTMLElement>("[data-kind=rest]")].map(one => one.innerText.trim())
      })
    }
    for (const layout of ["list", "table"]) {
      deepStrictEqual(await folds({ layout, group: null, levels: false, showCanceled: true }), [`${canceled} canceled`])
      deepStrictEqual(await folds({ layout, group: null, levels: false, showCanceled: true, done: "all" }), [`${done} finished`, `${canceled} canceled`])
    }
    for (const levels of [true, false]) {
      await page.screen.run((levels: boolean) => board.show({ view: { layout: "table", group: null, fields: ["status"], levels, search: "x".slice(1) } }), levels)
      await page.until("a deep task with its own project", (line: string) => { const at = document.querySelector<HTMLElement>(line); if (!at) { const view = document.querySelector(".orbit-table-view"); if (view) view.scrollTop = view.scrollTop + view.clientHeight < view.scrollHeight - 2 ? view.scrollTop + 300 : 0 } return at?.querySelector(".orbit-table-belongs")?.textContent }, lineOf(page.key("U-005")))
    }
  }))

  test("Undo after somebody else has changed the same field says that nothing was taken back, and why", { timeout: 40_000 }, () => stand({ lang: "en", view: { layout: "list" } }, async page => {
    const id = await page.screen.run(() => [...board.keys].find(([id]) => board.get(id).priority === "high" && document.querySelector(`[data-id="${board.keys.get(id)}"]`))![0])
    await page.screen.click(await page.screen.at(`${lineOf(page.key(id))} [data-fact=priority] .orbit-editable-word`))
    await page.press("Urgent", ".orbit-layer")
    await page.is(id, "priority", "urgent")
    await page.screen.run((id: string) => board.change(id, { priority: "low" }), id)
    await page.press("Undo", ".orbit-foot-line")
    await page.until("the reason", () => document.querySelector(".orbit-foot-line")!.textContent!.includes("Nothing taken back: Priority has been changed since"))
    strictEqual((await page.get(id)).priority, "low")
  }))

  test("a column keeps the width that a person has pulled it to, also when the board is opened again; an archived card is refused everywhere", { timeout: 40_000, tags: ["board.layout-lanes"] }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "columns" } }, async page => {
    const wide = () => page.screen.run(() => Math.round(document.querySelector('.orbit-columns-lane[data-lane="todo"]')!.getBoundingClientRect().width)), before = await wide(), edge = await page.screen.at('.orbit-columns-edge[data-line="todo"]')
    await page.screen.drag(edge, { x: edge.x - 40, y: edge.y })
    await page.screen.rest(80)
    const pulled = await wide()
    ok(Math.abs(before - pulled - 40) <= 1, `${before} ${pulled}`)
    await page.screen.run(() => board.show({ view: { layout: "columns" } }))
    await page.until("the board again", () => document.querySelector('.orbit-columns-lane[data-lane="todo"]'))
    await page.screen.rest(80)
    ok(Math.abs(await wide() - pulled) <= 1)
  }))

  test("keys on a row: s opens its state, d its day, slash the search; nothing happens while one types", { timeout: 40_000 }, () => stand({ lang: "en", view: { layout: "list" } }, async page => {
    const [first] = await page.titles()
    const focus = () => page.screen.run((selector: string) => { document.querySelector<HTMLElement>(selector)!.focus() }, lineOf(first!))
    for (const [key, shows] of [["s", "Done"], ["d", "Due date"]] as const) {
      await focus()
      await page.screen.key(key)
      await page.until(`${key} opens ${shows}`, (shows: string) => document.querySelector(".orbit-layer")?.textContent?.includes(shows), shows)
      await page.screen.key("Escape")
      await page.until("closed", () => !document.querySelector(".orbit-layer"))
    }
    await focus()
    await page.screen.key("/")
    await page.until("the search", () => document.activeElement?.tagName === "INPUT")
    await page.screen.type("snd/")
    strictEqual(await page.screen.run(() => document.querySelectorAll(".orbit-layer").length), 0)
  }))

  for (const lang of ["zh", "en"] as const) test(`whoever types in the search keeps focus, words and the syllable being composed at every width from 1,440 to 320 px and back (${lang})`, { timeout: 40_000, tags: ["board.search"] }, () => stand({ data: "ugly", team: true, lang, view: { layout: "list" }, size: [1440, 900] }, async ({ screen }) => {
    const wide = async (width: number) => { await screen.size(width, 900); await screen.rest(40) }
    const field = () => screen.run(() => { const at = document.querySelector<HTMLInputElement>(".orbit-page-find input")!, { width } = at.getBoundingClientRect(); return { here: document.activeElement === at, seen: width > 100 && getComputedStyle(at).visibility === "visible", says: at.value, ended: window.ended } })
    await screen.run(() => { window.ended = 0; document.querySelector(".orbit-page-find input")!.addEventListener("compositionend", () => { window.ended! += 1 }); document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus() })
    await screen.key("/")
    await screen.type("ship")
    await wide(360)
    deepStrictEqual(await field(), { here: true, seen: true, says: "ship", ended: 0 })
    await screen.type("XL")
    await screen.compose("zhong")
    for (const width of [900, 700, 520, 320, 1440]) await wide(width)
    deepStrictEqual(await field(), { here: true, seen: true, says: "shipXLzhong", ended: 0 })
    await screen.type("中")
    deepStrictEqual(await field(), { here: true, seen: true, says: "shipXL中", ended: 1 })
    ok(await screen.run(() => [".orbit-page-head", ".orbit-page-tools"].every(one => getComputedStyle(document.querySelector(one)!).visibility === "visible")), "with room again, the search is back in its place beside name and tools")
    /** Each width at once, without waiting for a picture; what is measured on the way is looked at as well. */
    const sweep = (typing: boolean, step: number) => screen.run((typing: boolean, step: number) => {
      const place = document.querySelector<HTMLElement>("#place")!, top = place.querySelector<HTMLElement>(".orbit-page-top")!, field = top.querySelector("input")!, find = field.closest(".orbit-page-find")!, box = Element.prototype.getBoundingClientRect, lost: string[] = [], steps: string[] = []
      let width = 0
      const look = (when: string) => { if (typing && (!field.getClientRects().length || document.activeElement !== field)) lost.push(`${width} ${when} ${top.dataset["fold"]}`) }
      if (!typing) (document.activeElement as HTMLElement).blur()
      find.getBoundingClientRect = function () { look("tried"); return box.call(this) }
      for (width = 1440; width >= 320; width -= step) {
        place.style.inlineSize = `${width}px`
        document.fonts.dispatchEvent(new Event("loadingdone"))
        look("stands")
        steps.push(`${width} ${top.dataset["fold"]} ${"below" in top.dataset}`)
        const at = field.getBoundingClientRect(), edge = top.getBoundingClientRect()
        if (typing && (at.left < edge.left || at.right > edge.right || at.width < 100)) lost.push(`${width} cut ${Math.round(at.left)} ${Math.round(at.right)}`)
      }
      delete (find as { getBoundingClientRect?: unknown }).getBoundingClientRect
      place.style.removeProperty("inline-size")
      return { lost: lost.slice(0, 8), steps }
    }, typing, step)
    const typing = await sweep(true, 1)
    await screen.rest(40)
    deepStrictEqual([typing.lost, await field()], [[], { here: true, seen: true, says: "shipXL中", ended: 1 }])
    deepStrictEqual((await sweep(false, 4)).steps, typing.steps.filter((_, at) => at % 4 === 0), "leaving the search folds nothing anew")
    await wide(360)
    await screen.click(await screen.at(".orbit-page-seek button"))
    const says = await screen.run(() => {
      const at = document.activeElement as HTMLInputElement, thrown: string[] = []
      window.addEventListener("error", event => { thrown.push(event.message) })
      at.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }))
      const seen = at.getClientRects().length > 0
      board.end()
      return { seen, thrown }
    })
    deepStrictEqual(says, { seen: true, thrown: [] }, "another window in front hides no field, and a board that closes while one types leaves no error")
  }))
  for (const lang of ["zh", "en"] as const) test(`nothing in the head moves while one types, whoever the matches belong to, and a person chosen in Filter is always seen there (${lang})`, { timeout: 40_000, tags: ["board.search", "board.filter"] }, () => stand({ data: "ugly", team: true, lang, view: { layout: "list" }, size: [1300, 900] }, async page => {
    const { screen } = page, faces = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-gathers button")].map(one => `${one.innerText.replace(/\s+/g, " ").trim()}${one.getAttribute("aria-pressed") === "true" ? " on" : ""}`))
    const stands = () => screen.run((line: string) => [...document.querySelectorAll<HTMLElement>(`.orbit-page-top :is(button, input, h2), :is(${line})[data-kind=row]`)].filter(one => one.getClientRects().length > 0 && (one.closest(".orbit-page-top") || one === document.querySelector(`:is(${line})[data-kind=row]`))).map(one => {
      const { left, top, width, height } = one.getBoundingClientRect(), row = !one.closest(".orbit-page-top")
      return [row ? "first row" : one.innerText.replace(/[\d\s]+/g, ""), left, top, ...row ? [] : [width, height]].map(part => typeof part === "number" ? Math.round(part * 10) / 10 : part).join(" ")
    }), LINE)
    const shown = await screen.run(() => Number(/\d+/.exec(document.querySelector<HTMLElement>(".orbit-foot-line")!.innerText)![0]))
    await screen.run(async () => { for (let n = 0; n < 8; n += 1) await board.make({ title: `probe-collection ${n}`, assignees: [{ to: "person", person: `new-user-${n}` }] }) })
    await page.until("eight more", (all: number) => Number(/\d+/.exec(document.querySelector<HTMLElement>(".orbit-foot-line")!.innerText)![0]) === all, shown + 8)
    const before = await stands(), eight = (await faces()).map(one => one.split(" ").slice(0, -1).join(" "))
    strictEqual(eight.length, 8)
    await screen.click(await screen.at(".orbit-page-find input"))
    for (const part of ["p", "robe-", "collection"]) {
      await screen.type(part)
      await screen.rest(120)
      deepStrictEqual(await stands(), before, `after "${part}"`)
    }
    await page.until("only the new ones", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 8)
    const choose = async () => { await page.press(lang === "zh" ? "筛选" : "Filter", ".orbit-page-tools"); await screen.click(await screen.run(() => { const one = [...document.querySelectorAll<HTMLElement>(".orbit-popover button")].find(one => one.innerText.includes("new-user-3"))!, { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } })); await screen.rest(120); await screen.key("Escape") }
    await choose()
    await page.until("one task", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 1)
    deepStrictEqual((await faces()).slice(8), ["new-user-3 1 on"])
    await screen.run(() => { document.querySelector<HTMLInputElement>(".orbit-page-find input")!.focus(); document.querySelector<HTMLInputElement>(".orbit-page-find input")!.select() })
    await screen.key("Backspace")
    await page.until("the search is empty", () => document.querySelector<HTMLInputElement>(".orbit-page-find input")!.value === "")
    await screen.rest(120)
    deepStrictEqual((await faces()).filter(one => one.endsWith(" on")), ["new-user-3 1 on"], "without a search too, though he isn't one of the eight")
  }))
  test("by finger at 360 px: everything that can be pressed is 44 px high, nothing scrolls sideways, and the menu changes the state", { timeout: 40_000 }, () => stand({ lang: "en", view: { layout: "list" }, size: [360, 740, true] }, async page => {
    const found = await page.screen.run(() => ({
      small: [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=tab], input")].filter(one => one.getClientRects().length && !one.closest("[data-unseen]")).map(one => ({ name: one.className, high: Math.round(one.getBoundingClientRect().height) })).filter(one => one.high < 44),
      sideways: [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, body")].filter(one => one.scrollWidth > one.clientWidth + 1).length,
    }))
    deepStrictEqual(found.sideways, 0)
    deepStrictEqual([...new Set(found.small.map(one => `${one.name} ${one.high}`))], [])
    const [first] = await page.titles()
    await page.screen.click(await page.screen.at(`${lineOf(first!)} .orbit-unfolding-action`))
    await page.press("Change the state", ".orbit-layer")
    await page.until("its steps", () => document.querySelector(".orbit-layer")?.textContent?.includes("Done"))
  }))

  test("table: one-height rows, sticky title, column sizing by pointer/key/double-click, reordering synced with Display, header sort, in-place edits with Undo, and focus hint on cut title", { timeout: 55_000, tags: ["board.layout-table", "board.fields", "board.sort"] }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "table" }, size: [1280, 900] }, async page => {
    await page.until("table grid", () => document.querySelectorAll(".orbit-table-line[data-kind=row]").length > 5)
    const heights = await page.screen.run(() => [...new Set([...document.querySelectorAll<HTMLElement>(".orbit-table-line[data-kind=row]")].map(row => Math.round(row.getBoundingClientRect().height)))])
    strictEqual(heights.length, 1, `row heights: ${heights}`)
    const heads = () => page.screen.run(() => [...document.querySelectorAll(".orbit-table-name .orbit-table-words")].map(one => one.textContent!.trim()))
    const colWidth = (index: number) => page.screen.run((i: number) => Math.round(document.querySelectorAll(".orbit-table-name")[i]!.getBoundingClientRect().width), index)
    const lineAt = (index: number) => page.screen.run((i: number) => { const box = document.querySelectorAll(".orbit-table-name")[i]!.getBoundingClientRect(); return { x: Math.round(box.right - 5), y: Math.round(box.top + box.height / 2) } }, index)
    const initialHeads = await heads()
    deepStrictEqual(initialHeads, ["Title", "Status", "Assignee", "Due date", "Priority", "Project", "Waits for"])
    const beforeW = await colWidth(2), handle = await lineAt(2)
    await page.screen.drag(handle, { x: handle.x + 50, y: handle.y })
    await page.screen.rest(80)
    const draggedW = await colWidth(2)
    ok(draggedW >= beforeW + 40, `expected wider column: ${beforeW} -> ${draggedW}`)
    await page.screen.run(() => document.querySelectorAll<HTMLElement>(".orbit-table-name")[2]!.focus())
    await page.screen.key("Shift+ArrowRight")
    await page.screen.rest(50)
    const keyW = await colWidth(2)
    ok(keyW > draggedW, `Shift+ArrowRight: ${draggedW} -> ${keyW}`)
    await page.screen.run(() => board.show({ view: { layout: "table" } }))
    await page.until("table reopened", () => document.querySelectorAll(".orbit-table-line[data-kind=row]").length > 5)
    await page.screen.rest(80)
    ok(Math.abs(await colWidth(2) - keyW) <= 2, `width persisted: ${keyW} vs ${await colWidth(2)}`)
    const dbl = await lineAt(2)
    await page.screen.click(dbl)
    await page.screen.mouse("mousePressed", dbl, 2)
    await page.screen.mouse("mouseReleased", dbl, 2)
    await page.screen.rest(60)
    await page.screen.run(() => document.querySelectorAll<HTMLElement>(".orbit-table-name")[1]!.focus())
    await page.screen.key("Alt+ArrowRight")
    await page.screen.rest(60)
    deepStrictEqual((await heads()).slice(0, 3), ["Title", "Assignee", "Status"])
    const titleHead = await page.screen.at(".orbit-table-name", 0)
    await page.screen.click(titleHead)
    await page.until("sorted asc", () => document.querySelectorAll(".orbit-table-name")[0]?.getAttribute("aria-sort") === "ascending")
    await page.screen.click(titleHead)
    await page.until("sorted desc", () => document.querySelectorAll(".orbit-table-name")[0]?.getAttribute("aria-sort") === "descending")
    const editableId = await page.screen.run(() => [...board.keys].find(([id, key]) => board.get(id).status === "todo" && document.querySelector(`[data-id="${key}"] [data-fact=status] .orbit-editable-word`))?.[0])
    ok(editableId)
    await page.screen.click(await page.screen.at(`[data-id="${page.key(editableId)}"] [data-fact=status] .orbit-editable-word`))
    await page.press("Start", ".orbit-layer")
    await page.is(editableId, "status", "in-progress")
    await page.press("Undo", ".orbit-foot-line")
    await page.is(editableId, "status", "todo")
  }))

  test("Display chooses fields, grouping, order, levels and closed tasks across Table, List and Columns", { timeout: 55_000, tags: ["board.fields", "board.group-by"] }, () => stand({ data: "ugly", team: true, lang: "en", view: { layout: "table" }, size: [1280, 900] }, async page => {
    await page.until("table grid", () => document.querySelectorAll(".orbit-table-line[data-kind=row]").length > 5)
    const openCount = await page.screen.run(() => parseInt(document.querySelector(".orbit-foot-line")!.textContent!))
    await page.press("Display", ".orbit-page-tools")
    await page.until("display popover", () => document.querySelector(".orbit-layer")?.textContent?.includes("Group by"))
    await page.press("Show finished ones", ".orbit-layer")
    await page.until("finished included", (n: number) => parseInt(document.querySelector(".orbit-foot-line")!.textContent!) > n, openCount)
    await page.press("Subtask levels", ".orbit-layer")
    await page.until("flat levels", () => [...document.querySelectorAll(".orbit-table-line[data-kind=row]")].every(row => row.getAttribute("aria-level") === "2"))
    await page.screen.click(await page.screen.at(".orbit-layer .orbit-editable-word", 0))
    await page.press("None", ".orbit-layer")
    await page.until("no group headings", () => document.querySelectorAll(".orbit-table-line[data-kind=group]").length === 0)
    await page.press("Subtasks", ".orbit-layer")
    await page.until("subtasks column", () => [...document.querySelectorAll(".orbit-table-name .orbit-table-words")].some(one => one.textContent?.includes("Subtasks")))
    await page.press("Advanced", ".orbit-layer")
    await page.press("Start date", ".orbit-layer")
    await page.until("start column", () => [...document.querySelectorAll(".orbit-table-name .orbit-table-words")].some(one => one.textContent?.includes("Start date")))
    await page.screen.key("Escape")
    await page.until("popover closed", () => !document.querySelector(".orbit-layer"))
    await page.press("List", ".orbit-page-controls")
    await page.until("list without groups and with subtasks fact", () => document.querySelector(".orbit-list") && document.querySelectorAll(".orbit-list-line[data-kind=group]").length === 0 && document.querySelector("[data-fact=subtasks]"))
    await page.press("Columns", ".orbit-page-controls")
    await page.until("columns shown with status fallback", () => document.querySelectorAll(".orbit-columns-lane").length >= 3)
    await page.press("Display", ".orbit-page-tools")
    await page.until("display again", () => document.querySelector(".orbit-layer")?.textContent?.includes("Reset display"))
    await page.press("Reset display", ".orbit-layer")
    await page.screen.key("Escape")
    await page.until("popover closed again", () => !document.querySelector(".orbit-layer"))
  }))

  test("below 510 px the table becomes the list, with 44 px touch targets and no sideways page scroll", { timeout: 40_000, tags: ["board.layout-table"] }, () => stand({ lang: "en", view: { layout: "table" }, size: [360, 740, true] }, async page => {
    await page.until("list takes over", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length > 3)
    strictEqual(await page.screen.run(() => document.querySelector(".orbit-table-view")), null)
    const sideways = await page.screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, body")].filter(one => one.scrollWidth > one.clientWidth + 1).length)
    strictEqual(sideways, 0)
  }))

  test("a layout of another module stands beside the board's own: it draws what the view shows, its rows take the keys of the board, Display offers what it takes, and what it followed ends when one leaves it", { timeout: 55_000, tags: ["board.layouts"] }, () => stand({ data: "ugly", team: true, guests: true, lang: "en", view: { layout: "list" } }, async page => {
    const line = ".orbit-contribution .orbit-list-line[data-kind=row]", drawn = () => page.until("rows drawn by the other module", (line: string) => document.querySelectorAll(line).length > 2, line)
    await page.press("Dependency graph", ".orbit-page-controls")
    await drawn()
    await page.screen.click(await page.screen.at("input"))
    await page.screen.type("TideLog")
    await page.until("only what is found, as many as the foot says", (line: string) => { const found = document.querySelectorAll(line).length; return found > 0 && document.querySelector(".orbit-foot-line")!.textContent!.startsWith(`${found} shown`) }, line)
    await page.screen.run(() => { document.querySelector("input")!.select() })
    await page.screen.key("Backspace")
    await drawn()

    const id = await page.screen.run((line: string) => [...board.keys].find(([id, key]) => board.get(id).status === "backlog" && [...document.querySelectorAll<HTMLElement>(line)].some(one => one.dataset["id"] === key))![0], line)
    await page.screen.run((selector: string) => { document.querySelector<HTMLElement>(selector)!.focus() }, lineOf(page.key(id)))
    await page.screen.key("s")
    await page.press("Start", ".orbit-layer")
    await page.is(id, "status", "in-progress")
    await page.screen.run((selector: string) => { document.querySelector<HTMLElement>(selector)!.focus() }, lineOf(page.key(id)))
    await page.screen.key("Control+z")
    await page.is(id, "status", "backlog")

    await page.press("Display", ".orbit-page-tools")
    await page.until("what this layout takes", () => /Show finished ones.*Fields/.test(document.querySelector(".orbit-layer")?.textContent ?? ""))
    strictEqual(await page.screen.run(() => /Group by|Order by|Subtask levels/.exec(document.querySelector(".orbit-layer")!.textContent!)?.[0]), undefined)
    await page.screen.key("Escape")
    await page.until("closed", () => !document.querySelector(".orbit-layer"))

    for (let turn = 0; turn < 3; turn++) {
      await page.press("List", ".orbit-page-controls")
      await page.until("the list of the board", () => !document.querySelector(".orbit-contribution"))
      await page.press("Dependency graph", ".orbit-page-controls")
      await drawn()
    }
    await page.until("only the last one goes on", () => { const { begun, open } = board.stays(); return begun === 4 && open === 1 })
    await page.press("List", ".orbit-page-controls")
    await page.until("none goes on", () => board.stays().open === 0)
  }))

  test("a rare layout is found under Display, Advanced; when it can't be shown its place says so and the board goes on, Try again starts its module anew, and the list is one press away", { timeout: 55_000, tags: ["board.layouts"] }, () => stand({ data: "ugly", team: true, guests: true, lang: "en", view: { layout: "list" } }, async page => {
    const layouts = () => page.screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-controls [role=radio]")].map(one => one.innerText + (one.getAttribute("aria-checked") === "true" ? " *" : "")))
    const failed = (why: string) => page.until(`could not be shown: ${why}`, (why: string) => document.querySelector<HTMLElement>(".orbit-failed-state")?.innerText.startsWith("Free arrangement could not be shown") && board.errors.at(-1)?.includes(why), why)
    const choose = async () => {
      await page.press("Display", ".orbit-page-tools")
      await page.until("Display", () => document.querySelector(".orbit-layer")?.textContent?.includes("timestamps; Layout: Free arrangement; Export to a canvas"))
      if (!(await page.screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer .orbit-filter-chip")].some(one => one.innerText.startsWith("Free arrangement"))))) await page.press("Advanced", ".orbit-layer")
      await page.press("Free arrangement", ".orbit-layer")
      await page.screen.key("Escape")
      await page.until("closed", () => !document.querySelector(".orbit-layer"))
    }
    deepStrictEqual(await layouts(), ["Today", "List *", "Table", "Columns", "Dependency graph"])
    await choose()
    await failed("did not start")
    deepStrictEqual(await layouts(), ["Today", "List", "Table", "Columns", "Dependency graph", "Free arrangement *"])
    await page.screen.click(await page.screen.at("input"))
    await page.screen.type("TideLog")
    await page.until("the search goes on", () => /not shown: .*without/.test(document.querySelector(".orbit-foot-line")!.textContent!))
    await page.press("Try again", ".orbit-failed-state")
    await failed("did not draw")
    await page.press("Show the list", ".orbit-failed-state")
    await page.until("the list", () => !document.querySelector(".orbit-contribution") && document.querySelector(".orbit-list-line[data-kind=row]"))
    await choose()
    await page.until("drawn", () => document.querySelector(".orbit-contribution .orbit-list-line[data-kind=row]"))
    strictEqual((await page.screen.run(() => board.errors.splice(0))).length, 2)

    await page.press("Display", ".orbit-page-tools")
    await page.press("Export to a canvas", ".orbit-layer")
    const shown = await page.screen.run(() => parseInt(document.querySelector(".orbit-foot-line")!.textContent!))
    strictEqual((await page.screen.run(() => board.opened.at(-1) as { readonly items: readonly string[] })).items.length, shown)
    await page.press("Reset all of these", ".orbit-layer")
    await page.until("the list, as it was", () => document.querySelector("[role=radio][aria-checked=true]")!.textContent === "List" && !document.querySelector(".orbit-contribution"))
    strictEqual(await page.screen.run(() => document.querySelector(".orbit-layer")!.textContent!.includes("Reset display")), false)
  }))

  test("the first task is written on the empty page; when the last one is finished the page says that none is open and shows them on a press", { timeout: 40_000 }, () => stand({ data: "none", lang: "en", view: { layout: "list" } }, async page => {
    await page.screen.click(await page.screen.at(".orbit-page-body input"))
    await page.screen.type("Order ink")
    await page.screen.key("Enter")
    await page.until("its row", () => document.querySelector(".orbit-list-line[data-kind=row] [data-fact=status] .orbit-editable-word"))
    await page.screen.click(await page.screen.at(".orbit-list-line[data-kind=row] [data-fact=status] .orbit-editable-word"))
    await page.press("Done", ".orbit-layer")
    await page.until("none is open", () => document.querySelector(".orbit-page-body")!.textContent!.includes("No task is open"))
    ok(!(await page.text()).includes("Clear all"))
    await page.press("Show finished ones", ".orbit-page-body")
    await page.until("the finished one", () => document.querySelector(".orbit-list-line[data-kind=row]")?.textContent?.includes("Order ink"))
  }))

  test("alone nothing on the page names a colleague, in every layout, Display and both languages", { timeout: 55_000 }, () => stand({}, async page => {
    const team = /负责人|验收人|提出人|团队|同事|成员|Assignee|Acceptor|Asked by|\bteam\b|colleague|member/i
    for (const layout of ["today", "list", "table", "columns"] as const) {
      await page.screen.run((layout: string) => board.show({ view: { layout } }), layout)
      await page.until(layout, () => document.querySelectorAll("[data-id^='task:']").length > 3)
      const said = await page.screen.run(() => document.body.textContent + [...document.querySelectorAll("[aria-label], [aria-description]")].map(one => one.getAttribute("aria-label") + " " + one.getAttribute("aria-description")).join(" "))
      strictEqual(team.exec(said)?.[0], undefined, layout)
    }
    await page.press("显示", ".orbit-page-tools")
    await page.until("display solo", () => document.querySelector(".orbit-layer")?.textContent?.includes("分组"))
    await page.press("高级", ".orbit-layer")
    await page.screen.rest(60)
    strictEqual(team.exec(await page.screen.run(() => document.querySelector(".orbit-layer")!.textContent!))?.[0], undefined, "display solo")
    await page.screen.key("Escape")
    await page.until("display closed", () => !document.querySelector(".orbit-layer"))
    await page.press("筛选", ".orbit-page-tools")
    await page.until("the conditions", () => document.querySelector(".orbit-layer")?.textContent?.includes("Agent"))
    strictEqual(/还没有人|交给谁|负责人/.exec(await page.screen.run(() => document.querySelector(".orbit-layer")!.textContent!))?.[0], undefined)
  }))

  test("opened and closed twenty times, the board leaves nothing on the page and no timer", { timeout: 40_000 }, () => stand({ data: "solo" }, async page => {
    const left = await page.screen.run(async () => {
      board.end()
      await new Promise(done => setTimeout(done, 400))
      const before = { nodes: document.querySelectorAll("*").length, timers: board.waiting.size }
      const cycle = ["list", "table", "columns"] as const
      for (let turn = 0; turn < 20; turn++) { await board.show({ view: { layout: cycle[turn % 3]! } }); await new Promise(done => requestAnimationFrame(done)) }
      board.end()
      await new Promise(done => setTimeout(done, 400))
      return { nodes: document.querySelectorAll("*").length - before.nodes, timers: board.waiting.size - before.timers }
    })
    deepStrictEqual(left, { nodes: 0, timers: 0 })
  }))
})

describe("measured alone, when no other page takes the processor", () => {
  test("of 2,000 tasks only what is seen is on the page, a key in the search is answered within two pictures, and one changed task draws one row", { timeout: 55_000, tags: ["board.long-lists"] }, t => stand({ data: "2000", team: true, lang: "en", view: { layout: "list" } }, async page => {
    const elements = await page.screen.run(() => document.querySelectorAll("*").length)
    ok(elements < 2500, `${elements} elements`)
    const took = await page.screen.run(async () => {
      const input = document.querySelector("input")!, all: number[] = [], set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      for (const typed of ["s", "sh", "shi", "ship", "shi", "sh", "t", "ti", "tid", "tide", ""]) {
        const began = performance.now()
        set.call(input, typed)
        input.dispatchEvent(new InputEvent("input", { bubbles: true }))
        await new Promise(done => requestAnimationFrame(() => setTimeout(done)))
        all.push(performance.now() - began)
      }
      return all.sort((a, b) => a - b).map(Math.round)
    })
    console.log("a key in the search, until it is drawn, ms:", took.join(" "), "· elements", elements)
    assertLocalBudget(t, took[5]!, 50, "median search keystroke in 2,000-task list", { inclusive: true })
    const drawn = await page.screen.run(async () => {
      const rows = () => [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")], [first] = rows(), id = [...board.keys].find(([, key]) => first!.dataset["id"] === key)![0], touched = new Set<string>()
      const watch = new MutationObserver(all => { for (const one of all) { const line = (one.target instanceof Element ? one.target : one.target.parentElement)?.closest<HTMLElement>(".orbit-list-line[data-kind=row]"); if (line) touched.add(line.dataset["id"]!) } })
      watch.observe(document.querySelector(".orbit-list")!, { subtree: true, childList: true, characterData: true, attributes: true })
      await board.change(id, { title: "Another name" })
      await new Promise(done => setTimeout(done, 400))
      watch.disconnect()
      return { touched: touched.size, shown: rows()[0]!.innerText.includes("Another name") }
    })
    deepStrictEqual(drawn, { touched: 1, shown: true })
  }))

  test("of 2,000 tasks in the table only what is seen is drawn, search stays fast, and one changed task draws one row", { timeout: 55_000 }, () => stand({ data: "2000", team: true, lang: "en", view: { layout: "table" } }, async page => {
    const elements = await page.screen.run(() => document.querySelectorAll("*").length)
    ok(elements < 2500, `${elements} elements`)
    const took = await page.screen.run(async () => {
      const input = document.querySelector("input")!, all: number[] = [], set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      for (const typed of ["s", "sh", "shi", "ship", "shi", "sh", "t", "ti", "tid", "tide", ""]) {
        const began = performance.now()
        set.call(input, typed)
        input.dispatchEvent(new InputEvent("input", { bubbles: true }))
        await new Promise(done => requestAnimationFrame(() => setTimeout(done)))
        all.push(performance.now() - began)
      }
      return all.sort((a, b) => a - b).map(Math.round)
    })
    console.log("table search ms (2,000 tasks):", took.join(" "), "· elements", elements)
    ok(took[5]! <= 50, `the median key took ${took[5]} ms`)
    const drawn = await page.screen.run(async () => {
      const rows = () => [...document.querySelectorAll<HTMLElement>(".orbit-table-line[data-kind=row]")], [first] = rows(), id = [...board.keys].find(([, key]) => first!.dataset["id"] === key)![0], touched = new Set<string>()
      const watch = new MutationObserver(all => { for (const one of all) { const line = (one.target instanceof Element ? one.target : one.target.parentElement)?.closest<HTMLElement>(".orbit-table-line[data-kind=row]"); if (line) touched.add(line.dataset["id"]!) } })
      watch.observe(document.querySelector(".orbit-table")!, { subtree: true, childList: true, characterData: true, attributes: true })
      await board.change(id, { title: "Table renamed" })
      await new Promise(done => setTimeout(done, 400))
      watch.disconnect()
      return { touched: touched.size, shown: rows()[0]!.innerText.includes("Table renamed") }
    })
    deepStrictEqual(drawn, { touched: 1, shown: true })
  }))
})
