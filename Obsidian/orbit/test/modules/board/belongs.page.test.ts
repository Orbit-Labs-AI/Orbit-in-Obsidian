import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, describe, test } from "node:test"
import { inTime } from "../../kit/timing.ts"
import { openChrome } from "../../ui/kit/chrome.ts"
import type { Screen } from "../../ui/kit/screen.ts"
import { serve } from "../../ui/kit/serve.ts"

declare const board: { readonly errors: string[]; file(path: string): Promise<string>; call(name: string, input: object): Promise<Record<string, string>>; make(input: object): Promise<string> }
let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]) })
after(() => { chrome?.close(); files?.close() })

const NOTES = ["Guide/Rings.md", "Guide/Seeds.md"], shots = process.env["ORBIT_GATE_OUT"]
async function until<A extends unknown[]>(screen: Screen, what: string, test: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn++) {
    if (await screen.run(test, ...all).catch(() => false)) return
    await new Promise(done => setTimeout(done, 40))
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({ title: document.querySelector("h2")?.innerText, menu: [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].slice(0, 12).map(one => one.innerText) })))}`)
}
const centreOf = (find: string) => { const at = document.querySelector<HTMLElement>(find); if (!at?.getClientRects().length) return null; at.scrollIntoView({ block: "nearest" }); const { left, top, width, height } = at.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } }
async function press(screen: Screen, find: string) {
  await until(screen, find, centreOf, find)
  await screen.rest(180)
  await screen.click((await screen.run(centreOf, find))!)
}
const titleIs = (screen: Screen, words: string) => until(screen, `the title "${words}"`, (words: string) => document.querySelector<HTMLElement>("h2 .orbit-button-words")?.innerText === words, words)
const line = (id: string) => `[data-opt="board.at.${id}"]`
const search = 'input[role="combobox"]'
async function find(screen: Screen, words: string) {
  await press(screen, search)
  await screen.type(words)
}
const rows = (screen: Screen) => screen.run(() => document.querySelectorAll('.orbit-list-line[data-id^="task:"]').length)
const headings = (screen: Screen) => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=group]")].length)

/** Eighty projects with long names on top of those of the data, and two notes about which there are tasks. */
async function stand(lang: "en" | "zh", size: readonly [number, number, boolean], work: (screen: Screen, made: { readonly guide: string; readonly rings: string; readonly empty: string }) => Promise<void>) {
  const ask = new URLSearchParams([["data", "solo"], ["lang", lang], ["start", "all"], ...NOTES.map(path => ["note", path])]), screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`)
  try {
    await screen.size(...size)
    await until(screen, "the board", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"))
    const made = await screen.run(async (notes: readonly string[]) => {
      for (let n = 0; n < 80; n++) await board.call("project.create", { name: `Project ${n}: ${"a long name that nobody would shorten ".repeat(1 + n % 2).trim()}` })
      const guide = (await board.call("project.create", { name: "Tree rings of the north" }))["project"]!, [rings, seeds] = await Promise.all(notes.map(path => board.file(path)))
      await board.make({ title: "Draw the rings", project: guide, files: [rings], due: "2020-01-01" })
      await board.make({ title: "Colour the rings", project: guide, files: [rings] })
      await board.make({ title: "Sow the seeds", project: guide, files: [seeds] })
      return { guide, rings: rings!, empty: (await board.call("project.create", { name: "Empty so far" }))["project"]! }
    }, NOTES)
    await work(screen, made)
    deepStrictEqual(await screen.run(() => board.errors), [])
  } finally { await screen.close().catch(() => {}) }
}
const picture = async (screen: Screen, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); writeFileSync(join(shots, `${name}.png`), await screen.picture()) } }

describe("projects and notes at the title", { concurrency: 2 }, () => {
  test("one of eighty projects is found by typing; it narrows the board, its notes stand below it, and the same press leads back", { timeout: 55_000, tags: ["board.belongs"] }, () => stand("en", [1280, 900, false], async (screen, { guide, rings, empty }) => {
    await press(screen, "h2 button")
    await until(screen, "the picker", (find: string) => document.querySelector(find), search)
    const took = await screen.run(async () => {
      const field = document.querySelector<HTMLInputElement>('input[role="combobox"]')!, times: number[] = []
      for (const typed of ["r", "ri", "rin", "ring", "rings"]) {
        const from = performance.now()
        field.value = typed
        field.dispatchEvent(new InputEvent("input", { bubbles: true }))
        await new Promise(done => requestAnimationFrame(() => setTimeout(done)))
        times.push(performance.now() - from)
      }
      return { lines: document.querySelectorAll("[data-opt]").length, slowest: Math.max(...times) }
    })
    strictEqual(took.lines, 1)
    inTime(took.slowest, 120, "a key in the search of 80 projects")
    await picture(screen, "belongs-found-1280-en")
    await screen.key("Enter")
    await titleIs(screen, "Tree rings of the north")
    deepStrictEqual([await rows(screen), await headings(screen)], [3, 0], "the title says the project, so no heading repeats it")
    strictEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].filter(one => one.innerText.includes("Tree rings of the north")).length), 0, "nor does a row")
    await press(screen, "h2 button")
    await press(screen, line(`note.${rings}`))
    await titleIs(screen, "About Rings")
    strictEqual(await rows(screen), 2)
    strictEqual(await screen.run(() => document.querySelector(".orbit-page-narrowed")), null)
    await press(screen, "h2 button")
    await until(screen, "the chosen note", (find: string) => document.querySelector(find)?.getAttribute("aria-selected") === "true", line(`note.${rings}`))
    const signed = (id: string) => screen.run((id: string) => !!document.querySelector(`[data-opt="${id}"] .orbit-picker-list-tick svg`), id)
    deepStrictEqual([await signed("board.view.all"), await signed(`board.at.note.${rings}`)], [false, true], "All tasks gives way to what is chosen")
    await picture(screen, "belongs-chosen-1280-en")
    await press(screen, line(`note.${rings}`))
    await titleIs(screen, "Tree rings of the north")
    await press(screen, "h2 button")
    await press(screen, line(`project.${guide}`))
    await titleIs(screen, "All tasks")
    await press(screen, "h2 button")
    await find(screen, "Empty so far")
    await press(screen, line(`project.${empty}`))
    await until(screen, "an empty project", () => document.querySelector(".orbit-empty-state")?.textContent?.includes("No task here yet"))
    strictEqual(await screen.run(() => [...document.querySelectorAll("button")].filter(one => /^New task$/.test(one.innerText.trim())).length), 1, "one New task is enough")
  }))

  test("at 360 px by finger, in Chinese: every line is 44 px high, long names stay inside, and nothing scrolls sideways", { timeout: 55_000, tags: ["board.belongs"] }, () => stand("zh", [360, 740, true], async (screen, { guide }) => {
    await press(screen, "h2 button")
    await until(screen, "the picker", (find: string) => document.querySelector(find), search)
    await screen.rest(300)
    const seen = await screen.run(() => {
      const lines = [...document.querySelectorAll<HTMLElement>("[data-opt]")], { innerWidth: width } = window
      return { n: lines.length, low: lines.filter(one => one.getBoundingClientRect().height < 44).length, out: lines.filter(one => { const { left, right } = one.getBoundingClientRect(); return left < 0 || right > width }).length, sideways: document.documentElement.scrollWidth > width }
    })
    ok(seen.n > 0 && seen.n < 60, "only a window of the 80 projects is mounted")
    deepStrictEqual({ low: seen.low, out: seen.out, sideways: seen.sideways }, { low: 0, out: 0, sideways: false })
    await picture(screen, "belongs-360-zh")
    await find(screen, "Tree rings of the north")
    await press(screen, line(`project.${guide}`))
    await titleIs(screen, "Tree rings of the north")
    await picture(screen, "belongs-narrowed-360-zh")
  }))
})
