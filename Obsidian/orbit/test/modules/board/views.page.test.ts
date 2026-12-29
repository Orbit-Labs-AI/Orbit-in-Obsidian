import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, describe, test } from "node:test"
import type { BoardView } from "../../../src/contracts/board.ts"
import { openChrome } from "../../ui/kit/chrome.ts"
import type { Screen } from "../../ui/kit/screen.ts"
import { serve } from "../../ui/kit/serve.ts"

declare const board: {
  readonly orbit: { readonly problems?: readonly unknown[] }
  readonly errors: string[]
  pressCount(): number
  listViews(): Promise<readonly { start: string; name: string; shared: boolean; mine: boolean; view: BoardView }[]>
  seedView(input: object, asPerson?: string): Promise<string>
  changeView(input: object, asPerson?: string): Promise<unknown>
  deleteView(view: string): Promise<unknown>
  clearLook(): Promise<unknown>
  all(): readonly { title: string; status: string; parent: string | null }[]
  show(input?: object): Promise<void>
  wear(name: string, size: string): void
}

type Ask = {
  readonly data?: string
  readonly view?: BoardView
  readonly start?: string
  readonly team?: true
  readonly lang?: "en" | "zh"
  readonly theme?: string
  readonly size?: readonly [number, number, boolean?]
}

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]) })
after(() => { chrome?.close(); files?.close() })

async function until<A extends unknown[]>(screen: Screen, what: string, check: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn++) {
    if (await screen.run(check, ...all).catch(() => false)) return
    await new Promise(done => setTimeout(done, 40))
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({
    title: document.querySelector("h2")?.innerText,
    says: document.querySelector(".orbit-page-says")?.textContent,
    foot: document.querySelector(".orbit-foot-line")?.textContent,
    layers: [...document.querySelectorAll(".orbit-layer")].map(one => one.textContent!.slice(0, 300)),
    errors: board.errors?.slice(0, 5),
    problems: board.orbit?.problems?.slice(-3).map(String),
  })).catch(String))}`)
}

async function press(screen: Screen, words: string, within = "body") {
  const find = (words: string, within: string) => {
    const found = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=radio], [role=option], [role=tab], [role=checkbox], label)`)].filter(one => one.getClientRects().length && one.innerText.replace(/\s+/g, " ").trim().startsWith(words)).at(-1)
    if (!found) return null
    found.scrollIntoView({ block: "nearest" })
    const { left, top, width, height } = found.getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2 }
  }
  await until(screen, `"${words}" in ${within}`, find, words, within)
  await screen.rest(120)
  await screen.click((await screen.run(find, words, within))!)
}

async function stand({ data = "solo", view, start, team, lang, theme, size = [1280, 900] }: Ask, work: (screen: Screen) => Promise<void>) {
  const ask = new URLSearchParams({
    data,
    ...(lang && { lang }),
    ...(team && { team: "" }),
    ...(theme && { theme }),
    ...(start && { start }),
    ...(view && { view: JSON.stringify(view) }),
  })
  const screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`)
  try {
    await screen.size(size[0], size[1], size[2] ?? false)
    await until(screen, "the board", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"))
    await work(screen)
    deepStrictEqual(await screen.run(() => board.errors), [])
  } finally {
    await screen.close().catch(() => {})
  }
}

describe("saved board views in Chrome on the real kernel", () => {
  test("solo: save by Enter (with real press), switch, dirty strip reset & keep with Undo, rename by Enter, delete with confirm, zero team words", { timeout: 60_000 }, () =>
    stand({ data: "solo", lang: "en", view: { layout: "list" } }, async screen => {
      const taskCountBefore = await screen.run(() => board.all().length)
      const heading = () => screen.run(() => document.querySelector(".orbit-page-title")?.textContent?.trim() ?? "")

      const openMenu = async () => {
        await until(screen, "menu closed first", () => !document.querySelector(".orbit-menu"))
        await screen.rest(80)
        await screen.click(await screen.at(".orbit-page-title button"))
        await until(screen, "views menu open", () => Boolean(document.querySelector(".orbit-menu")))
      }

      await openMenu()
      await until(screen, "views menu", () => document.querySelector(".orbit-menu")?.textContent?.includes("Save view"))
      const menuText = await screen.run(() => document.querySelector(".orbit-menu")!.textContent!)
      strictEqual(/Shared|Team|My tasks|Only for me|团队|共享|我的任务/i.test(menuText), false, `solo menu leaked team wording: ${menuText}`)
      await screen.key("Escape")
      await until(screen, "menu closed", () => !document.querySelector(".orbit-menu"))

      await press(screen, "Overdue", ".orbit-page-controls")
      await until(screen, "filtered", () => document.querySelector(".orbit-foot-line")!.textContent!.includes("left out by filters"))

      await openMenu()
      await press(screen, "Save view", ".orbit-menu")
      await until(screen, "save dialog", () => document.querySelector(".orbit-dialog input"))
      const dialogText = await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!)
      strictEqual(/team|shared|everybody|团队|共享/i.test(dialogText), false, `solo save dialog leaked team wording: ${dialogText}`)

      const pressesBefore = await screen.run(() => board.pressCount())
      await screen.click(await screen.at(".orbit-dialog input"))
      await screen.type("Urgent solo")
      await screen.key("Enter")
      await until(screen, "dialog closed & heading updated", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "Urgent solo")
      ok((await screen.run(() => board.pressCount())) > pressesBefore, "keyboard Enter in Save dialog must carry a real press")

      await openMenu()
      await press(screen, "Today", ".orbit-menu")
      await until(screen, "Today active", () => !document.querySelector(".orbit-menu") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "Today")

      await openMenu()
      await press(screen, "Urgent solo", ".orbit-menu")
      await until(screen, "saved view restored", () => !document.querySelector(".orbit-menu") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "Urgent solo" && document.querySelector(".orbit-foot-line")!.textContent!.includes("left out by filters"))

      await press(screen, "Columns", ".orbit-page-controls")
      await until(screen, "changed strip", () => document.querySelector(".orbit-page-says")?.textContent?.includes("Changed"))
      await press(screen, "Go back to the saved one", ".orbit-page-says")
      await until(screen, "reset to list", () => !document.querySelector(".orbit-page-says")?.textContent?.includes("Changed") && Boolean(document.querySelector(".orbit-list")))

      await press(screen, "Columns", ".orbit-page-controls")
      await until(screen, "changed strip again", () => document.querySelector(".orbit-page-says")?.textContent?.includes("Keep in this view"))
      await press(screen, "Keep in this view", ".orbit-page-says")
      await until(screen, "changes kept", () => !document.querySelector(".orbit-page-says")?.textContent?.includes("Changed") && Boolean(document.querySelector(".orbit-columns")))
      await press(screen, "Undo", ".orbit-foot-line")
      await until(screen, "undone back to list, and the message offers no second Undo", () => Boolean(document.querySelector(".orbit-list")) && document.querySelector(".orbit-foot-line")!.textContent!.includes("Undone") && !/Undo(?!ne)/.test(document.body.innerText))

      const pressesBeforeRename = await screen.run(() => board.pressCount())
      await openMenu()
      await press(screen, "Rename", ".orbit-menu")
      await until(screen, "rename dialog", () => document.querySelector(".orbit-dialog input"))
      await screen.run(() => { document.querySelector<HTMLInputElement>(".orbit-dialog input")!.select() })
      await screen.type("Urgent renamed")
      await screen.key("Enter")
      await until(screen, "renamed heading", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "Urgent renamed")
      ok((await screen.run(() => board.pressCount())) > pressesBeforeRename, "keyboard Enter in Rename dialog must carry a real press")

      await openMenu()
      await press(screen, "Delete view", ".orbit-menu")
      await until(screen, "confirm delete", () => document.querySelector("[role=alertdialog]")?.textContent?.includes("Urgent renamed"))
      await press(screen, "Delete view", "[role=alertdialog]")
      await until(screen, "back to All tasks", () => !document.querySelector("[role=alertdialog]") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "All tasks")
      strictEqual(await heading(), "All tasks")
      strictEqual(await screen.run(() => board.all().length), taskCountBefore)
    }))

  test("team: save shared view with checkbox, reopen opens it again, and a view of a colleague can only be copied", { timeout: 60_000 }, () =>
    stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async screen => {
      await screen.run(() => board.seedView({
        name: "Yining sprint", view: { layout: "list", filters: { priority: ["high"] } }, shared: true,
      }, "沈以宁"))

      const openMenu = async () => {
        await until(screen, "menu closed first", () => !document.querySelector(".orbit-menu"))
        await screen.rest(80)
        await screen.click(await screen.at(".orbit-page-title button"))
        await until(screen, "views menu open", () => Boolean(document.querySelector(".orbit-menu")))
      }

      await openMenu()
      await until(screen, "team menu", () => {
        const txt = document.querySelector(".orbit-menu")?.textContent ?? ""
        return txt.includes("My tasks") && txt.includes("Yining sprint")
      })
      await press(screen, "Save view", ".orbit-menu")
      await until(screen, "team save dialog", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Show it to everybody in the team"))

      await screen.click(await screen.at(".orbit-dialog input[type=text]"))
      await screen.type("Team triage")
      await press(screen, "Show it to everybody in the team", ".orbit-dialog")
      await screen.rest(80)
      ok(await screen.run(() => Boolean(document.querySelector(".orbit-dialog"))), "checking Share checkbox must not prematurely submit")
      await press(screen, "Save view", ".orbit-dialog")
      await until(screen, "shared saved", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "Team triage")
      ok(await screen.run(() => document.querySelector(".orbit-page-head")!.textContent!.includes("Shared")))

      await openMenu()
      strictEqual(await screen.run(() => /first/i.test(document.querySelector(".orbit-menu")!.textContent!)), false)
      await screen.key("Escape")
      await screen.rest(400)
      await screen.run(() => board.show({}))
      await until(screen, "opens what was open last", () => document.querySelector(".orbit-page-title")?.textContent?.trim() === "Team triage")

      await openMenu()
      await press(screen, "Yining sprint", ".orbit-menu")
      await until(screen, "colleague shared view", () => !document.querySelector(".orbit-menu") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "Yining sprint")

      await openMenu()
      await until(screen, "read-only menu", () => document.querySelector(".orbit-menu")?.textContent?.includes("Save as"))
      const roMenu = await screen.run(() => document.querySelector(".orbit-menu")!.textContent!)
      strictEqual(roMenu.includes("Rename"), false)
      strictEqual(roMenu.includes("Delete view"), false)
      await screen.key("Escape")

      await press(screen, "Columns", ".orbit-page-controls")
      await until(screen, "read-only changed strip", () => document.querySelector(".orbit-page-says")?.textContent?.includes("Save as"))
      const stripText = await screen.run(() => document.querySelector(".orbit-page-says")!.textContent!)
      strictEqual(stripText.includes("Keep in this view"), false)
      ok(stripText.includes("Go back to the saved one"))
    }))

  test("somebody else changes the open view: what I haven't touched comes in, what both have changed is asked, and Delete is about what its question showed", { timeout: 55_000 }, () =>
    stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async screen => {
      const key = await screen.run(() => board.seedView({ name: "Sprint", view: { layout: "list", filters: { priority: ["high"] } }, shared: true })), says = (words: string, within = ".orbit-page-says") => until(screen, words, (words: string, within: string) => document.querySelector(within)?.textContent?.includes(words), words, within)
      await screen.run((start: string) => board.show({ start }), key)
      await until(screen, "the view", () => document.querySelector("h2")?.innerText === "Sprint")
      await press(screen, "Columns", ".orbit-page-controls")
      await screen.run((view: string) => board.changeView({ view, set: { layout: "table" } }), key)
      await says("has just changed this too: Layout: Table")
      strictEqual(await screen.run(() => document.querySelector(".orbit-page-says")!.textContent!.includes("Keep in this view")), false)
      await press(screen, "Keep mine", ".orbit-page-says")
      await press(screen, "Keep in this view", ".orbit-page-says")
      await until(screen, "mine is kept", async (view: string) => (await board.listViews()).find(one => one.start === view)?.view.layout === "columns" && !document.querySelector(".orbit-page-says")?.textContent, key)
      await screen.click(await screen.at(".orbit-page-title button"))
      await press(screen, "Delete view", ".orbit-menu")
      await until(screen, "the question", () => document.querySelector("[role=alertdialog]")?.textContent?.includes("Sprint"))
      await screen.run((view: string) => board.changeView({ view, name: "Do not delete me" }), key)
      await press(screen, "Delete view", "[role=alertdialog]")
      await until(screen, "nothing deleted, and why", () => document.body.innerText.includes("has just been changed, so nothing was done") && document.querySelector("h2")?.innerText === "Do not delete me")
      await press(screen, "Table", ".orbit-page-controls")
      await says("Changed")
      await screen.run((view: string) => board.deleteView(view), key)
      await until(screen, "All tasks without the filter of the dead one", () => document.querySelector("h2")?.innerText === "All tasks" && !document.querySelector(".orbit-page-controls")!.textContent!.includes("High") && document.querySelector(".orbit-list"))
      await press(screen, "Save my changes as a new view", ".orbit-page-says")
      await until(screen, "the form", () => document.querySelector(".orbit-dialog input[type=text]"))
      await screen.click(await screen.at(".orbit-dialog input[type=text]"))
      await screen.type("Mine again")
      await screen.key("Enter")
      await until(screen, "with my filter and theirs", () => document.querySelector("h2")?.innerText === "Mine again" && document.querySelector(".orbit-page-controls")!.textContent!.includes("High") && document.querySelector(".orbit-table"))
    }))

  test("what a view asks for that is not there yet is said in the foot, and a view that is gone in a bar", { timeout: 55_000 }, () =>
    stand({ data: "solo", lang: "en", view: { layout: "list" } }, async screen => {
      const futureKey = await screen.run(() => board.seedView({
        name: "Future canvas",
        view: { layout: "canvas", swimlane: "priority", checkboxes: "marked", density: "compact" },
      }))
      await screen.run((start: string) => board.show({ start }), futureKey)
      await until(screen, "unsupported notice in foot and list fallback", () => {
        const foot = document.querySelector(".orbit-foot-line")?.textContent ?? ""
        return Boolean(document.querySelector(".orbit-list")) && foot.includes("canvas layout") && foot.includes("swimlanes") && foot.includes("note checkboxes") && foot.includes("compact density")
      })

      await screen.run(() => board.show({ start: "view:does-not-exist" }))
      await until(screen, "missing view bar", () => document.querySelector(".orbit-page-says")?.textContent?.includes("This view isn’t here any more; All tasks is shown."))
      strictEqual(await screen.run(() => document.querySelector(".orbit-page-title")?.textContent?.trim()), "All tasks")
      await press(screen, "Dismiss", ".orbit-page-says")
      await until(screen, "missing view bar dismissed", () => !document.querySelector(".orbit-page-says")?.textContent)
    }))

  test("visual geometry and screenshots at 1440, 760 and 360 px, light and dark, zh and en", { timeout: 90_000 }, async () => {
    const outDir = process.env["ORBIT_SHOTS"]
    if (outDir) mkdirSync(outDir, { recursive: true })
    const matrix: readonly { readonly name: string; readonly size: readonly [number, number, boolean]; readonly theme: string; readonly lang: "zh" | "en"; readonly openMenu?: true }[] = [
      { name: "1440-light-zh-menu", size: [1440, 900, false], theme: "orbit-light", lang: "zh", openMenu: true },
      { name: "1440-dark-en-dirty", size: [1440, 900, false], theme: "orbit-dark", lang: "en" },
      { name: "760-light-en-menu", size: [760, 900, false], theme: "orbit-light", lang: "en", openMenu: true },
      { name: "760-dark-zh-dirty", size: [760, 900, false], theme: "orbit-dark", lang: "zh" },
      { name: "360-light-zh-menu", size: [360, 740, true], theme: "orbit-light", lang: "zh", openMenu: true },
      { name: "360-dark-en-dirty", size: [360, 740, true], theme: "orbit-dark", lang: "en" },
    ]
    for (const one of matrix) {
      await stand({ data: "ugly", team: true, lang: one.lang, theme: one.theme, size: one.size, view: { layout: "list" } }, async screen => {
        const key = await screen.run(() => board.seedView({
          name: "本周冲刺 · Sprint", view: { layout: "list", filters: { priority: ["high"] } }, shared: true,
        }))
        await screen.run((start: string) => board.show({ start }), key)
        await until(screen, "seeded saved view", () => document.querySelector(".orbit-page-title")?.textContent?.includes("Sprint"))

        if (one.openMenu) {
          await screen.click(await screen.at(".orbit-page-title button"))
          await until(screen, "heading menu open", () => Boolean(document.querySelector(".orbit-menu")))
        } else {
          await press(screen, one.lang === "zh" ? "分列" : "Columns", ".orbit-page-controls")
          await until(screen, "dirty strip visible", () => Boolean(document.querySelector(".orbit-page-says")?.textContent?.trim()))
        }
        await screen.rest(120)

        const metrics = await screen.run(() => ({
          sideways: [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, body")].filter(el => el.scrollWidth > el.clientWidth + 1).length,
          smallTouch: [...document.querySelectorAll<HTMLElement>(".orbit-page-title button, .orbit-page-says button")].filter(el => el.getClientRects().length).map(el => Math.round(el.getBoundingClientRect().height)),
        }))
        strictEqual(metrics.sideways, 0, `horizontal overflow in ${one.name}`)
        if (one.size[2]) {
          for (const h of metrics.smallTouch) ok(h >= 44, `touch button < 44 px in ${one.name}: ${h}`)
        }
        if (outDir) {
          const png = await screen.picture()
          writeFileSync(join(outDir, `chrome-${one.name}.png`), png)
        }
      })
    }
  })
})
