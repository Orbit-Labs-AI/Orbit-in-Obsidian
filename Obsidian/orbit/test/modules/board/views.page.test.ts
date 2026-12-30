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

type StandBox = { readonly selector: string; readonly at: Readonly<Record<string, number>> | null }
const expectStood = (now: readonly StandBox[], before: readonly StandBox[], label: string) => {
  strictEqual(now.length, before.length, `${label}: measured ${now.length} boxes, expected ${before.length}`)
  before.forEach((expected, index) => {
    const actual = now[index]!
    strictEqual(actual.selector, expected.selector, `${label}: measured ${actual.selector} where ${expected.selector} stood`)
    const expectedAt = expected.at, actualAt = actual.at
    ok(expectedAt !== null, `${label}: ${expected.selector} was not there before`)
    ok(actualAt !== null, `${label}: ${expected.selector} is not there now`)
    for (const [coord, want] of Object.entries(expectedAt)) {
      const got: number | undefined = actualAt[coord]
      ok(got !== undefined, `${label}: ${expected.selector} has no ${coord}`)
      const delta = Math.abs(got - want)
      ok(delta <= 0.5, `${label}: ${expected.selector} ${coord} moved from ${want} to ${got} (delta ${delta} px)`)
    }
  })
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
    says: document.querySelector(".orbit-page-news")?.textContent,
    foot: document.querySelector(".orbit-foot-line")?.textContent,
    layers: [...document.querySelectorAll(".orbit-layer")].map(one => one.textContent!.slice(0, 300)),
    errors: board.errors?.slice(0, 5),
    problems: board.orbit?.problems?.slice(-3).map(String),
  })).catch(String))}`)
}

async function press(screen: Screen, words: string, within = "body") {
  if (within === ".orbit-page-views") await until(screen, "the view switch", () => document.querySelector(".orbit-page-views"))
  if (within === ".orbit-page-views" && !await screen.run(() => document.querySelector(".orbit-page-views")?.getClientRects().length)) {
    await screen.click(await screen.at(".orbit-page-more button"))
    within = ".orbit-menu"
  }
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
  test("solo: save by Enter (with real press), switch, dirty strip reset & keep with Undo, rename by Enter, delete at once with Undo, zero team words", { timeout: 60_000 }, () =>
    stand({ data: "solo", lang: "en", view: { layout: "list" } }, async screen => {
      const taskCountBefore = await screen.run(() => board.all().length)
      const heading = () => screen.run(() => document.querySelector(".orbit-page-title button")?.textContent?.trim() ?? "")

      const openMenu = async () => {
        await until(screen, "menu closed first", () => !document.querySelector(".orbit-menu"))
        await screen.rest(80)
        await screen.click(await screen.at(".orbit-page-title button"))
        await until(screen, "views menu open", () => Boolean(document.querySelector(".orbit-menu")))
      }
      const openMore = async () => {
        await until(screen, "menu closed first", () => !document.querySelector(".orbit-menu"))
        await screen.rest(80)
        await screen.click(await screen.at(".orbit-page-more button"))
        await until(screen, "More open", () => Boolean(document.querySelector(".orbit-menu")))
      }

      await openMenu()
      await until(screen, "views menu", () => document.querySelector(".orbit-menu")?.textContent?.includes("With my agents"))
      const menuText = await screen.run(() => document.querySelector(".orbit-menu")!.textContent!)
      strictEqual(/Shared|Team|My tasks|Only for me|团队|共享|我的任务/i.test(menuText), false, `solo menu leaked team wording: ${menuText}`)
      await screen.key("Escape")
      await until(screen, "menu closed", () => !document.querySelector(".orbit-menu"))

      await press(screen, "Overdue", ".orbit-page-counts")
      await until(screen, "filtered", () => document.querySelector(".orbit-page-counts [data-on]")?.textContent?.includes("Overdue"))

      await openMore()
      await press(screen, "Save view", ".orbit-menu")
      await until(screen, "save dialog", () => document.querySelector(".orbit-dialog input"))
      const dialogText = await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!)
      strictEqual(/team|shared|everybody|团队|共享/i.test(dialogText), false, `solo save dialog leaked team wording: ${dialogText}`)

      const pressesBefore = await screen.run(() => board.pressCount())
      await screen.click(await screen.at(".orbit-dialog input"))
      await screen.type("Urgent solo")
      await screen.key("Enter")
      await until(screen, "dialog closed & heading updated", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Urgent solo")
      ok((await screen.run(() => board.pressCount())) > pressesBefore, "keyboard Enter in Save dialog must carry a real press")

      await openMenu()
      await press(screen, "Today", ".orbit-menu")
      await until(screen, "Today active", () => !document.querySelector(".orbit-menu") && document.querySelector(".orbit-page-title")?.textContent?.trim().startsWith("Today"))

      await openMenu()
      await press(screen, "Urgent solo", ".orbit-menu")
      await until(screen, "saved view restored", () => {
        const close = [...document.querySelectorAll<HTMLElement>(".orbit-foot-line button")].find(one => one.innerText.startsWith("Close"))
        close?.click()
        return !close && !document.querySelector(".orbit-menu") && document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Urgent solo" && Boolean(document.querySelector(".orbit-page-counts [data-on]")?.textContent?.includes("Overdue"))
      })

      await press(screen, "Columns", ".orbit-page-views")
      await until(screen, "changed strip", () => document.querySelector(".orbit-page-news")?.textContent?.includes("Changed"))
      await press(screen, "Discard changes", ".orbit-page-news")
      await until(screen, "reset to list", () => !document.querySelector(".orbit-page-news")?.textContent?.includes("Changed") && Boolean(document.querySelector(".orbit-list")))

      await press(screen, "Columns", ".orbit-page-views")
      await until(screen, "changed strip again", () => document.querySelector(".orbit-page-news")?.textContent?.includes("Save changes"))
      await press(screen, "Save changes", ".orbit-page-news")
      await until(screen, "changes kept", () => !document.querySelector(".orbit-page-news")?.textContent?.includes("Changed") && Boolean(document.querySelector(".orbit-columns")))
      await press(screen, "Undo")
      await until(screen, "undone back to list, and the message offers no second Undo", () => Boolean(document.querySelector(".orbit-list")) && document.body.innerText.includes("Undone") && !/Undo(?!ne)/.test(document.body.innerText))

      const pressesBeforeRename = await screen.run(() => board.pressCount())
      await openMore()
      await press(screen, "Rename", ".orbit-menu")
      await until(screen, "rename dialog", () => document.querySelector(".orbit-dialog input"))
      await screen.run(() => { document.querySelector<HTMLInputElement>(".orbit-dialog input")!.select() })
      await screen.type("Urgent renamed")
      await screen.key("Enter")
      await until(screen, "renamed heading", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Urgent renamed")
      ok((await screen.run(() => board.pressCount())) > pressesBeforeRename, "keyboard Enter in Rename dialog must carry a real press")

      await openMore()
      await press(screen, "Delete view", ".orbit-menu")
      await until(screen, "deleted at once with Undo toast and no confirm", () => !document.querySelector("[role=alertdialog]") && document.querySelector(".orbit-page-title")?.textContent?.trim() === "All tasks" && document.body.innerText.includes("Deleted view"))
      strictEqual(await heading(), "All tasks")
      await press(screen, "Undo")
      await until(screen, "Undo restores the deleted view", () => document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Urgent renamed")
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
      const openMore = async () => {
        await until(screen, "menu closed first", () => !document.querySelector(".orbit-menu"))
        await screen.rest(80)
        await screen.click(await screen.at(".orbit-page-more button"))
        await until(screen, "More open", () => Boolean(document.querySelector(".orbit-menu")))
      }

      await openMenu()
      await until(screen, "team menu", () => {
        const txt = document.querySelector(".orbit-menu")?.textContent ?? ""
        return txt.includes("My tasks") && txt.includes("Yining sprint")
      })
      await screen.key("Escape")
      await openMore()
      await press(screen, "Save view", ".orbit-menu")
      await until(screen, "team save dialog", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Show it to everybody in the team"))

      await screen.click(await screen.at(".orbit-dialog input[type=text]"))
      await screen.type("Team triage")
      await press(screen, "Show it to everybody in the team", ".orbit-dialog")
      await screen.rest(80)
      ok(await screen.run(() => Boolean(document.querySelector(".orbit-dialog"))), "checking Share checkbox must not prematurely submit")
      await press(screen, "Save view", ".orbit-dialog")
      await until(screen, "shared saved", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Team triage")
      ok(await screen.run(() => document.querySelector(".orbit-page-beside")!.textContent!.includes("Shared")))
      strictEqual(await screen.run(() => document.querySelector(".orbit-page-news")?.textContent?.trim() ?? ""), "")

      await openMenu()
      strictEqual(await screen.run(() => /first/i.test(document.querySelector(".orbit-menu")!.textContent!)), false)
      await screen.key("Escape")
      await screen.rest(400)
      await screen.run(() => board.show({}))
      await until(screen, "opens what was open last", () => document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Team triage")

      await openMenu()
      await press(screen, "Yining sprint", ".orbit-menu")
      await until(screen, "colleague shared view", () => !document.querySelector(".orbit-menu") && document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Yining sprint")

      await openMore()
      await until(screen, "read-only menu", () => document.querySelector(".orbit-menu")?.textContent?.includes("Save view as"))
      const roMenu = await screen.run(() => document.querySelector(".orbit-menu")!.textContent!)
      strictEqual(roMenu.includes("Rename"), false)
      strictEqual(roMenu.includes("Delete view"), false)
      await screen.key("Escape")

      await press(screen, "Columns", ".orbit-page-views")
      await until(screen, "read-only changed strip", () => document.querySelector(".orbit-page-news")?.textContent?.includes("Save as"))
      const stripText = await screen.run(() => document.querySelector(".orbit-page-news")!.textContent!)
      strictEqual(stripText.includes("Save changes"), false)
      ok(stripText.includes("Discard changes"))
    }))

  test("somebody else changes the open view: what I haven't touched comes in, what both have changed is asked, and Delete is limited to the revision seen when opening the menu", { timeout: 55_000 }, () =>
    stand({ data: "ugly", team: true, lang: "en", view: { layout: "list" } }, async screen => {
      const key = await screen.run(() => board.seedView({ name: "Sprint", view: { layout: "list", filters: { priority: ["high"] } }, shared: true })), says = (words: string, within = ".orbit-page-news") => until(screen, words, (words: string, within: string) => document.querySelector(within)?.textContent?.includes(words), words, within)
      await screen.run((start: string) => board.show({ start }), key)
      await until(screen, "the view", () => document.querySelector(".orbit-page-title button")?.textContent === "Sprint")
      await press(screen, "Columns", ".orbit-page-views")
      await screen.run((view: string) => board.changeView({ view, set: { layout: "table" } }), key)
      await says("Just changed elsewhere: Layout: Table")
      strictEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-news button")].some(one => one.innerText.trim() === "Save changes")), false)
      await press(screen, "Keep mine", ".orbit-page-news")
      await press(screen, "Save changes", ".orbit-page-news")
      await until(screen, "mine is kept", async (view: string) => (await board.listViews()).find(one => one.start === view)?.view.layout === "columns" && !document.querySelector(".orbit-page-news")?.textContent?.includes("Changed"), key)
      await screen.click(await screen.at(".orbit-page-more button"))
      await until(screen, "More open", () => document.querySelector(".orbit-menu")?.textContent?.includes("Delete view"))
      await screen.run((view: string) => board.changeView({ view, name: "Do not delete me" }), key)
      await press(screen, "Delete view", ".orbit-menu")
      await until(screen, "nothing deleted, and why", () => !document.querySelector("[role=alertdialog]") && document.body.innerText.includes("has just been changed, so nothing was done") && document.querySelector(".orbit-page-title button")?.textContent === "Do not delete me")
      await press(screen, "Table", ".orbit-page-views")
      await says("Changed")
      await screen.run((view: string) => board.deleteView(view), key)
      await until(screen, "All tasks without the filter of the dead one", () => document.querySelector("h2")?.innerText === "All tasks" && !document.querySelector(".orbit-page-counts :is([data-on], [data-removable])") && document.querySelector(".orbit-list"))
      await press(screen, "Save my changes as a new view", ".orbit-page-news")
      await until(screen, "the form", () => document.querySelector(".orbit-dialog input[type=text]"))
      await screen.click(await screen.at(".orbit-dialog input[type=text]"))
      await screen.type("Mine again")
      await screen.key("Enter")
      await until(screen, "with my filter and theirs", () => document.querySelector(".orbit-page-title button")?.textContent === "Mine again" && Boolean(document.querySelector(".orbit-page-counts [data-removable]")?.textContent?.includes("High")) && document.querySelector(".orbit-table"))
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
        return Boolean(document.querySelector(".orbit-list")) && foot.includes("canvas layout") && foot.includes("swimlanes") && !foot.includes("note checkboxes") && !foot.includes("compact density")
      })

      await screen.run(() => board.show({ start: "view:does-not-exist" }))
      await until(screen, "missing view bar", () => document.querySelector(".orbit-page-news")?.textContent?.includes("This view can’t be found. It may have been deleted, or you may not be able to see it. All tasks is shown."))
      strictEqual(await screen.run(() => document.querySelector(".orbit-page-title")?.textContent?.trim()), "All tasks")
      await press(screen, "Dismiss", ".orbit-page-news")
      await until(screen, "missing view bar dismissed", () => !document.querySelector(".orbit-page-news")?.textContent)
    }))

  test("the head folds before anything touches: at every width, type size and language no word lies on another, none is cut, and the name stands whole", { timeout: 90_000 }, async () => {
    const outDir = process.env["ORBIT_SHOTS"], wrong: string[] = []
    if (outDir) mkdirSync(outDir, { recursive: true })
    const pages = (["zh", "en"] as const).flatMap(lang => ["16", "20"].map(type => ({ lang, type, theme: (lang === "zh") === (type === "16") ? "orbit-light" : "orbit-dark" })))
    await Promise.all(pages.map(({ lang, type, theme }) => stand({ data: "ugly", team: true, lang, theme, size: [1440, 900], view: { layout: "list" } }, async screen => {
      await screen.run((theme: string, type: string) => board.wear(theme, type), theme, type)
      const viewName = lang === "zh" ? "本周冲刺" : "Sprint"
      const key = await screen.run((name: string) => board.seedView({ name, view: { layout: "list", filters: { priority: ["high"] } }, shared: true }), viewName)
      await screen.run((start: string) => board.show({ start }), key)
      await until(screen, "the saved view", (name: string) => document.querySelector(".orbit-page-title")?.textContent?.includes(name), viewName)
      for (const [width, height, touch] of [[1440, 900, false], [1100, 800, false], [760, 900, false], [510, 800, false], [360, 740, true]] as const) {
        await screen.size(width, height, touch)
        for (const layout of ["list", "columns"] as const) {
          await screen.rest(120)
          await press(screen, layout === "list" ? lang === "zh" ? "列表" : "List" : lang === "zh" ? "分列" : "Columns", ".orbit-page-views")
          await until(screen, "the layout", (layout: string) => Boolean(document.querySelector(layout === "columns" ? ".orbit-columns-entry" : ".orbit-page-body [data-kind=row]")), layout)
          await screen.rest(150)
          const name = `${width}-${layout}-${lang}-${type}`
          wrong.push(...(await screen.run(headFaults)).map(fault => `${name}: ${fault}`))
          if (outDir) writeFileSync(join(outDir, `${name}.png`), await screen.picture())
        }
      }
    })))
    deepStrictEqual(wrong, [])
  })

  test("a long view name stays whole and the tools stay signs when search folds into a button before opening over the line", { tags: ["board.search"] }, () => stand({ lang: "en", view: { layout: "list" } }, async screen => {
    const name = "Summer launch review"
    const key = await screen.run((name: string) => board.seedView({ name, view: { layout: "list" }, shared: false }), name)
    await screen.run((start: string) => board.show({ start }), key)
    await until(screen, "the saved view and its search", (name: string) => document.querySelector(".orbit-page-title button")?.textContent?.trim() === name && document.querySelector(".orbit-page-find input") && document.querySelector(".orbit-list-line[data-kind=row]"), name)
    const widths = await screen.run(() => {
      const place = document.querySelector<HTMLElement>("#place")!, top = place.querySelector<HTMLElement>(".orbit-page-top")!, widths: number[] = []
      for (let width = 1100; width >= 400; width -= 12) {
        place.style.inlineSize = `${width}px`
        document.fonts.dispatchEvent(new Event("loadingdone"))
        const fold = Number(top.dataset.fold)
        if (fold >= 2) break
        widths[fold] = width
      }
      return widths
    })
    ok(widths[0] && widths[1], JSON.stringify(widths))
    for (const [fold, width] of widths.entries()) {
      const rest = await screen.run((width: number) => {
        document.querySelector<HTMLElement>("#place")!.style.inlineSize = `${width}px`
        document.fonts.dispatchEvent(new Event("loadingdone"))
        const title = document.querySelector<HTMLElement>(".orbit-page-title button")!, words = title.querySelector(".orbit-button-words")!
        const seek = document.querySelector(".orbit-page-seek button")!.getBoundingClientRect()
        const labels = [...document.querySelectorAll(".orbit-page-tool .orbit-unfolding-action-words")]
        title.focus()
        return { fits: words.scrollWidth <= words.clientWidth + 1, signs: labels.length > 0 && labels.every(one => getComputedStyle(one).position === "absolute"), button: seek.width > 0 && title.getBoundingClientRect().right <= seek.left }
      }, width)
      deepStrictEqual(rest, { fits: true, signs: true, button: fold === 1 }, `at ${width}px`)
      await screen.key("Tab")
      if (fold === 1) {
        ok(await screen.run(() => document.activeElement?.matches(".orbit-page-seek button")))
        await screen.key("Enter")
      }
      await until(screen, "the search has focus", () => document.activeElement?.matches(".orbit-page-find input"))
      ok(await screen.run((fold: number) => {
        const title = document.querySelector(".orbit-page-title button")!, field = document.querySelector(".orbit-page-field")!.getBoundingClientRect()
        return fold === 0 ? field.width === 208 && title.getBoundingClientRect().right <= field.left
          : getComputedStyle(title).visibility === "hidden" && field.width > 208 && Boolean(document.querySelector("[data-finding]"))
      }, fold))
      await screen.key("Escape")
    }
  }))
  test("typing in the search moves nothing in the head, also not in a saved view", { timeout: 40_000 }, () => stand({ data: "ugly", team: true, lang: "en", size: [1440, 900], view: { layout: "list" } }, async screen => {
    const places = () => screen.run(() => {
      const measure = (selector: string, coordinates: (one: Element) => Record<string, number>): StandBox[] => {
        const all = [...document.querySelectorAll(selector)]
        if (all.length === 0) return [{ selector, at: null }]
        return all.map((one, index) => ({ selector: index === 0 ? selector : `${selector}[${index}]`, at: coordinates(one) }))
      }
      return [
        ...[".orbit-page-title", ".orbit-page-field", ".orbit-page-find > button", ".orbit-page-views", ".orbit-page-counts", ".orbit-page-more"].flatMap(selector => measure(selector, one => { const { left, top, width, height } = one.getBoundingClientRect(); return { left, top, width, height } })),
        ...[".orbit-page-find input"].flatMap(selector => measure(selector, one => { const { left, top } = one.getBoundingClientRect(); return { left, top } })),
      ]
    })
    const key = await screen.run(() => board.seedView({ name: "Sprint", view: { layout: "list" }, shared: true }))
    await screen.run((start: string) => board.show({ start }), key)
    await until(screen, "the saved view", () => document.querySelector(".orbit-page-title button")?.textContent?.trim() === "Sprint")
    await until(screen, "the rows", () => document.querySelector(".orbit-list-line[data-kind=row]"))
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus())
    await screen.key("/")
    await until(screen, "the search is open and focused", () => document.activeElement?.matches(".orbit-page-find input") && !document.querySelector(".orbit-page-field")!.getAnimations().length)
    const before = await places()
    for (const letter of "zzq") {
      await screen.type(letter)
      await screen.rest(120)
      expectStood(await places(), before, `after ${letter}`)
    }
    await until(screen, "Changed", () => document.querySelector(".orbit-page-news")?.textContent?.includes("Changed"))
  }))

  test("in a narrow place the search opens over the whole line and goes back, the faces stand behind one button, and a hidden word is told on hover", { timeout: 55_000 }, () => stand({ data: "ugly", team: true, lang: "en", size: [360, 740], view: { layout: "list" } }, async screen => {
    const shows = (at: string) => screen.run((at: string) => { const one = document.querySelector<HTMLElement>(at); return Boolean(one?.getClientRects().length) && getComputedStyle(one!).visibility === "visible" }, at)
    deepStrictEqual([await shows(".orbit-page-field"), await shows(".orbit-page-more"), await shows(".orbit-page-views")], [false, true, true])
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus())
    await screen.key("/")
    await until(screen, "the search over the line", () => { const field = document.querySelector(".orbit-page-find")!.getBoundingClientRect(), top = document.querySelector(".orbit-page-top")!; return document.activeElement?.closest(".orbit-page-find") && field.width >= top.clientWidth - 40 - 1 })
    deepStrictEqual([await shows(".orbit-page-more"), await shows(".orbit-page-title")], [false, false])
    await screen.type("zzq")
    await until(screen, "nothing fits", () => !document.querySelector(".orbit-page-body [data-kind=row]"))
    await screen.key("Escape")
    await until(screen, "the words are gone", () => document.querySelector(".orbit-page-body [data-kind=row]") && document.activeElement?.closest(".orbit-page-find"))
    await screen.key("Escape")
    await until(screen, "folded again", () => !document.querySelector("[data-finding]") && document.querySelector(".orbit-page-more")!.getClientRects().length)
    const stood = await screen.run(() => { document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus(); return document.activeElement!.getAttribute("data-id") })
    await screen.key("/")
    await until(screen, "the search again", () => document.activeElement?.closest(".orbit-page-find"))
    await screen.key("Escape")
    await until(screen, "where one was", (stood: string | null) => document.activeElement?.getAttribute("data-id") === stood, stood)
    const filter = await screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-page-more > button")!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } })
    await screen.move(filter)
    await until(screen, "the word on hover", () => [...document.querySelectorAll(".orbit-layer")].some(one => one.textContent === "More"))
    await screen.click(filter)
    await press(screen, "Filter", ".orbit-menu")
    await until(screen, "the faces", () => document.querySelectorAll(".orbit-layer .orbit-filter-chip").length > 1)
    const [face, count] = await screen.run(() => { const chip = document.querySelector<HTMLElement>(".orbit-layer .orbit-property-list-line:nth-child(2) .orbit-filter-chip")!; return [chip.querySelector(".orbit-filter-chip-words")!.textContent!, Number(chip.querySelector(".orbit-filter-chip-count")!.textContent)] as const })
    await screen.click(await screen.at(".orbit-layer .orbit-property-list-line:nth-child(2) .orbit-filter-chip"))
    await screen.key("Escape")
    await until(screen, "a word names the face", (face: string, count: number) => document.querySelector(".orbit-page-counts [data-removable]")?.textContent?.includes(face) && document.querySelectorAll(".orbit-list-line[data-kind=row]").length === count, face, count)
  }))

  test("a name that has no room even alone is cut and shows whole on hover", { timeout: 40_000 }, () => stand({ data: "ugly", team: true, lang: "en", size: [360, 740], view: { layout: "list" } }, async screen => {
    await screen.move(await screen.at(".orbit-page-title button"))
    await screen.rest(700)
    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-layer").length), 0, "a name that is whole says nothing")
    const long = "Everything that has to be ready before the printer closes for the holidays"
    const key = await screen.run((name: string) => board.seedView({ name, view: { layout: "list" }, shared: true }), long)
    await screen.run((start: string) => board.show({ start }), key)
    await until(screen, "the long name", (long: string) => document.querySelector(".orbit-page-title button")?.textContent?.trim() === long, long)
    await screen.rest(100)
    deepStrictEqual((await screen.run(headFaults)).filter(fault => !fault.startsWith(`cut: ${long}`)), [])
    const at = await screen.at(".orbit-page-title button")
    await screen.move(at)
    await until(screen, "the whole name", (long: string) => [...document.querySelectorAll(".orbit-layer")].some(one => one.textContent === long), long)
    await screen.move({ x: 0, y: 0 })
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-page-title button")!.focus())
    await screen.key("/")
    await screen.type("鸟")
    await until(screen, "active search with no room for a separate magnifier", () => document.querySelector('.orbit-page-top[data-fold="4"]') && document.querySelector(".orbit-page-searched")?.textContent?.includes("鸟"))
    await screen.click(await screen.at(".orbit-page-find > button"))
    await until(screen, "clearing leaves focus in the field", () => document.activeElement?.matches(".orbit-page-find input") && !document.querySelector(".orbit-page-searched"))
    await screen.click(await screen.at(".orbit-page-find > button"))
    await until(screen, "the title recovers focus when no magnifier fits", () => document.activeElement?.matches(".orbit-page-title button") && !document.querySelector("[data-finding]"))
  }))
})

/** Runs in the page: words of the head that lie on each other, stand beyond its edge or are cut. */
function headFaults(): string[] {
  const top = document.querySelector<HTMLElement>(".orbit-page-top")!, style = getComputedStyle(top), box = top.getBoundingClientRect(), right = box.right - parseFloat(style.paddingInlineEnd), faults: string[] = []
  const seen = [...top.querySelectorAll<HTMLElement>("button, input, h2, .orbit-sentence-pattern, [role=radio]")].filter(one => { const rect = one.getBoundingClientRect(); return rect.width > 1 && rect.height > 1 && getComputedStyle(one).visibility === "visible" && !one.closest("[data-unseen]") })
  const said = (one: HTMLElement) => (one.innerText || one.getAttribute("placeholder") || one.tagName).replace(/\s+/g, " ").trim()
  for (const one of seen) {
    const a = one.getBoundingClientRect()
    if (a.right > right + 11) faults.push(`beyond the edge: ${said(one)}`)
    const words = [one, ...one.querySelectorAll<HTMLElement>("*")].filter(part => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== "visible" && part.clientWidth > 1)
    if (words.length) faults.push(`cut: ${said(one)}`)
    if (one instanceof HTMLInputElement && getComputedStyle(one, "::placeholder").opacity !== "0") {
      const measure = document.createElement("canvas").getContext("2d")!
      measure.font = getComputedStyle(one).font
      if (measure.measureText(one.placeholder).width > one.clientWidth) faults.push(`cut: ${one.placeholder}`)
    }
    for (const other of seen) {
      if (one === other || one.contains(other) || other.contains(one)) continue
      const b = other.getBoundingClientRect(), wide = Math.min(a.right, b.right) - Math.max(a.left, b.left), high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (wide > 1 && high > 1 && said(one) < said(other)) faults.push(`${said(one)} lies on ${said(other)}`)
    }
  }
  const line = [...top.querySelectorAll<HTMLElement>(".orbit-page-views .orbit-segmented-words")].map(one => { const words = document.createRange(); words.selectNodeContents(one.querySelector("[data-words]") ?? one); return words.getBoundingClientRect() }), first = line[0]!
  const middle = (one: DOMRect) => (one.top + one.bottom) / 2, off = Math.max(0, ...line.filter(one => one.top < first.bottom - 4).map(one => Math.abs(middle(one) - middle(first))))
  if (off > 1) faults.push(`crooked by ${Math.round(off * 10) / 10}`)
  if (document.querySelector<HTMLElement>(".orbit-page")!.scrollWidth > document.querySelector(".orbit-page")!.clientWidth + 1) faults.push("the page scrolls sideways")
  return faults
}
