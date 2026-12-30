import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import type { BoardView } from "../../../src/contracts/board.ts"
import type { Task, TaskKey } from "../../../src/contracts/task.ts"
import { openChrome } from "../../ui/kit/chrome.ts"
import type { Screen } from "../../ui/kit/screen.ts"
import { serve } from "../../ui/kit/serve.ts"

interface Known { status: string; due: string | null; title: string; project: string | null; parent: string | null; priority: string; estimate: number | null; archived: boolean; assignees: number }
declare const board: {
  readonly orbit: { readonly me: { get(of: unknown, key: string): Task | undefined; all(of: unknown): Iterable<Task> } }
  readonly errors: string[]
  readonly keys: ReadonlyMap<string, string>
  readonly opened: unknown[]
  readonly revealedNotes: string[]
  advance(ms: number): void
  releaseLoad(): void
  setExtraRows(rows: readonly Task[]): void
  setRowPatch(fn: ((row: Task) => Task) | null): void
  get(id: string): Known
  all(): readonly { title: string; status: string; parent: string | null }[]
  make(input: object): Promise<string>
  moveParent(task: string, parent: string | null): Promise<null>
  change(id: string, set: object): Promise<null>
  show(input?: object): Promise<void>
}

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]) })
after(() => { chrome?.close(); files?.close() })

const lineOf = (key: string) => `[data-id="${key}"]`

async function until<A extends unknown[]>(screen: Screen, what: string, check: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn++) {
    if (await screen.run(check, ...all).catch(() => false)) return
    await new Promise(done => setTimeout(done, 40))
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({
    title: document.querySelector("h2")?.innerText,
    foot: document.querySelector(".orbit-foot-line")?.textContent,
    alerts: [...document.querySelectorAll(".orbit-alert-bar")].map(o => o.textContent),
    failed: document.querySelector(".orbit-failed-state")?.textContent,
    loading: document.querySelector(".orbit-loading-state")?.getAttribute("data-stage"),
    layers: [...document.querySelectorAll(".orbit-layer")].map(o => o.textContent?.slice(0, 200)),
    errors: board.errors?.slice(0, 5),
  })).catch(String))}`)
}

async function press(screen: Screen, words: string, within = "body") {
  const find = (words: string, within: string) => {
    const root = [...document.querySelectorAll(within)].at(-1) ?? document
    const nameOf = (one: HTMLElement) => {
      const ref = one.getAttribute("aria-labelledby")
      const text = ref ? ref.split(/\s+/).map(id => document.getElementById(id)?.innerText ?? "").join(" ") : one.innerText
      return (text || one.innerText || one.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim()
    }
    const found = [...root.querySelectorAll<HTMLElement>(":is(button, [role=button], [role=switch], [role=menuitem], [role=menuitemradio], [role=radio], [role=option], [role=tab])")]
      .filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible" && nameOf(one).startsWith(words)).at(-1)
    if (!found) return null
    found.scrollIntoView({ block: "nearest" })
    const { left, top, width, height } = found.getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2 }
  }
  await until(screen, `"${words}" in ${within}`, find, words, within)
  await screen.rest(140)
  await screen.click((await screen.run(find, words, within))!)
}

type Ask = {
  readonly data?: string
  readonly view?: BoardView
  readonly team?: true
  readonly inbox?: true
  readonly lang?: "en" | "zh"
  readonly stall?: true
  readonly size?: readonly [number, number, boolean?]
  readonly waitReady?: boolean
}

async function open({ data = "ugly", view, team, inbox, lang = "en", stall, size = [1280, 900], waitReady = true }: Ask, work: (screen: Screen, keys: Map<string, string>) => Promise<void>) {
  const ask = new URLSearchParams({
    data, lang,
    ...team && { team: "" },
    ...inbox && { inbox: "" },
    ...stall && { stall: "1" },
    ...view && { view: JSON.stringify(view) },
  })
  const screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`)
  try {
    await screen.size(size[0], size[1], size[2] ?? false)
    if (waitReady) {
      await until(screen, "board ready", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"))
    } else {
      await until(screen, "board mounted", () => typeof board !== "undefined" && document.querySelector(".orbit-page"))
    }
    const keys = new Map<string, string>(await screen.run(() => [...board.keys]))
    await work(screen, keys)
    deepStrictEqual(await screen.run(() => board.errors), [])
  } finally {
    await screen.close().catch(() => {})
  }
}

describe("board-begun proofs in Chrome on the real kernel", { concurrency: 2 }, () => {
  test("fast-start: skeleton after 150 ms, failed state with Retry after 15 s (never empty board), Retry recovers; empty Today has no foot line", { timeout: 55_000, tags: ["board.fast-start"] }, async () => {
    await open({ data: "solo", view: { layout: "list" }, stall: true, waitReady: false }, async screen => {
      await until(screen, "loading state mounted", () => Boolean(document.querySelector(".orbit-loading-state")))
      strictEqual(await screen.run(() => document.querySelector(".orbit-loading-state")?.getAttribute("data-stage")), "grace")
      strictEqual(await screen.run(() => document.querySelector("input[placeholder*='first task']")), null, "never shows empty board while loading")

      await screen.run(() => board.advance(100))
      strictEqual(await screen.run(() => document.querySelector(".orbit-loading-state")?.getAttribute("data-stage")), "grace")

      await screen.run(() => board.advance(60))
      await until(screen, "skeleton after 150 ms", () => Boolean(document.querySelector(".orbit-loading-state-skeleton")))

      await screen.run(() => board.advance(15_000))
      await until(screen, "failed state after 15 s", () => Boolean(document.querySelector(".orbit-failed-state")) && document.querySelector(".orbit-failed-state")!.textContent!.includes("Retry"))
      strictEqual(await screen.run(() => document.querySelector("input[placeholder*='first task']")), null, "never shows empty board on timeout")

      await screen.run(() => board.releaseLoad())
      await press(screen, "Retry", ".orbit-failed-state")
      await until(screen, "rows recovered after Retry", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length > 3)
    })

    await open({ data: "none", lang: "en" }, async screen => {
      await until(screen, "first task input", () => Boolean(document.querySelector("input[placeholder*='Write the first task']")))
      strictEqual(await screen.run(() => document.querySelector(".orbit-foot-line")), null, "empty Today draws no foot line")
      await screen.click(await screen.at(".orbit-page-body input"))
      await screen.type("First milestone")
      await screen.key("Enter")
      await until(screen, "created task shown", () => board.all().some(one => one.title === "First milestone"))
    })
  })

  test("faults: duplicate ID, cycle, unreadable field, unknown state and conflict collapse into one line with ways out, while healthy rows stay", { timeout: 55_000, tags: ["board.faults"] }, () =>
    open({ data: "solo", view: { layout: "list" } }, async (screen, keys) => {
      const healthyTitle = await screen.run(() => board.all()[0]!.title)
      const cycA = await screen.run(() => board.make({ title: "Loop A" }))
      const cycB = await screen.run(() => board.make({ title: "Loop B" }))
      await screen.run((a: string, b: string) => board.moveParent(a, b), cycA, cycB)
      const seedRes = await screen.run(async (aKey: string, bKey: string) => {
        const existingKey = [...board.keys.values()][0]!
        const anyTask = {
          key: existingKey, title: "Seed", description: { length: 0 }, names: {}, status: "todo", accepted: null, priority: "none", tags: [],
          project: null, parent: null, rank: "a0", prerequisites: [], related: [], files: [], home: null, start: null, due: null,
          estimate: null, repeat: null, assignees: [], acceptor: null, askedBy: null, editing: null, editors: [], archived: false,
          $: { revision: "rev:1", open: [], made: { at: "2026-12-01T00:00:00Z", by: { person: "me" } }, last: { at: "2026-12-01T00:00:00Z", by: { person: "me" } } },
        } as unknown as Task
        const clone = (patch: Partial<Task>): Task => ({ ...anyTask, ...patch, $: { ...anyTask.$, ...(patch.$ ?? {}) } as Task["$"] })
        board.setRowPatch(row => row.key === bKey ? { ...row, parent: aKey as TaskKey } : row)
        board.setExtraRows([
          clone({ key: "task:dup" as TaskKey, title: "Dup entry" }),
          clone({ key: "task:dup" as TaskKey, title: "Dup entry copy" }),
          clone({ key: "task:bad-read" as TaskKey, title: "Broken note task", files: ["file:notes/broken.md" as never], $: { ...anyTask.$, open: [{ is: "unreadable", field: "due" }, { is: "other-value", field: "priority" }] } as never }),
          clone({ key: "task:future" as TaskKey, title: "Future status task", status: "future-v2" as never }),
        ])
        await board.show({ view: { layout: "list" } })
        return Boolean(existingKey)
      }, cycA, cycB)
      ok(seedRes)
      await until(screen, "one summary fault line", () => {
        const bars = [...document.querySelectorAll(".orbit-page-body .orbit-alert-bar")]
        return bars.length === 1 && /5 entries need attention/.test(bars[0]!.textContent ?? "")
      })
      ok(await screen.run((title: string) => document.body.innerText.includes(title), healthyTitle), "healthy rows stay in the list")

      await press(screen, "Show", ".orbit-page-body .orbit-alert-bar")
      await until(screen, "all 5 fault rows expanded", () => document.querySelectorAll(".orbit-page-body .orbit-action-row").length === 5)
      const expandedText = await screen.run(() => [...document.querySelectorAll(".orbit-page-body .orbit-action-row")].map(o => o.textContent).join("\n"))
      for (const expected of ["Split into separate task", "Dup entry copy", "Take out of its parent", "Show the note", "Update Orbit", "Loop A", "Broken note task"]) {
        ok(expandedText.includes(expected), `missing ${expected} in:
${expandedText}`)
      }
      await screen.run(() => board.setRowPatch(null))
      await press(screen, "Take out of its parent", ".orbit-page-body")
      await until(screen, "cycle resolved down to 4 faults", () => /4 entries need attention/.test(document.querySelector(".orbit-page-body .orbit-alert-bar")?.textContent ?? ""))

      await press(screen, "Show the note", ".orbit-page-body")
      await until(screen, "note revealed", () => board.revealedNotes.includes("notes/broken.md"))

      await press(screen, "Update Orbit", ".orbit-page-body")
      await until(screen, "update message shown", () => document.body.innerText.includes("Update Orbit to the latest version"))

      await press(screen, "Hide", ".orbit-page-body .orbit-alert-bar")
      await until(screen, "faults collapsed back to one line", () => document.querySelectorAll(".orbit-page-body .orbit-action-row").length === 0)
      ok(keys.size > 0)
    }))

  test("fold-groups: collapsed group persists across layouts and reopen; link visit collapses nothing for good", { timeout: 55_000, tags: ["board.fold-groups"] }, () =>
    open({ data: "ugly", team: true }, async screen => {
      await press(screen, "List", ".orbit-page-views")
      await until(screen, "list groups", () => document.querySelectorAll(".orbit-list-line[data-kind=group]").length > 1)
      const groupId = await screen.run(() => document.querySelector<HTMLElement>(".orbit-list-line[data-kind=group]")!.dataset["id"]!)
      const rowsBefore = await screen.run(() => Number(document.querySelector(".orbit-list")!.getAttribute("aria-rowcount")))

      const foldPoint = (id: string) => screen.run((id: string) => {
        const el = [...document.querySelectorAll<HTMLElement>("[data-id]")].find(o => o.dataset["id"] === id)!.querySelector<HTMLElement>(".orbit-stem-fold")!
        el.scrollIntoView({ block: "nearest" })
        const b = el.getBoundingClientRect()
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
      }, id)
      const expandedOf = (id: string) => screen.run((id: string) => [...document.querySelectorAll<HTMLElement>("[data-id]")].find(o => o.dataset["id"] === id)?.getAttribute("aria-expanded"), id)

      await screen.click(await foldPoint(groupId))
      await until(screen, "group collapsed", (id: string) => [...document.querySelectorAll<HTMLElement>("[data-id]")].find(o => o.dataset["id"] === id)?.getAttribute("aria-expanded") === "false", groupId)
      const rowsCollapsed = await screen.run(() => Number(document.querySelector(".orbit-list")!.getAttribute("aria-rowcount")))
      ok(rowsCollapsed < rowsBefore, "collapsing hides group rows")

      await press(screen, "Table", ".orbit-page-views")
      await until(screen, "table keeps group collapsed", (id: string) => [...document.querySelectorAll<HTMLElement>("[data-id]")].find(o => o.dataset["id"] === id)?.getAttribute("aria-expanded") === "false", groupId)

      await screen.run(() => board.show({}))
      await until(screen, "reopen keeps group collapsed", (id: string) => document.querySelectorAll("[data-kind=group]").length > 1 && [...document.querySelectorAll<HTMLElement>("[data-id]")].find(o => o.dataset["id"] === id)?.getAttribute("aria-expanded") === "false", groupId)

      const secondGroup = await screen.run(() => document.querySelectorAll<HTMLElement>("[data-kind=group]")[1]?.dataset["id"] ?? "")
      ok(secondGroup)
      await screen.run(() => board.show({ view: { layout: "list" } }))
      await until(screen, "visit list open", (id: string) => [...document.querySelectorAll<HTMLElement>("[data-id]")].some(o => o.dataset["id"] === id), secondGroup)
      strictEqual(await expandedOf(groupId), "true", "visit starts with fresh folds")
      await screen.click(await foldPoint(secondGroup))
      await until(screen, "second group collapsed in visit", (id: string) => [...document.querySelectorAll<HTMLElement>("[data-id]")].find(o => o.dataset["id"] === id)?.getAttribute("aria-expanded") === "false", secondGroup)

      await screen.run(() => board.show({}))
      await until(screen, "normal reopen unaffected by visit", (first: string, second: string) => {
        const all = [...document.querySelectorAll<HTMLElement>("[data-id]")]
        return all.find(o => o.dataset["id"] === first)?.getAttribute("aria-expanded") === "false"
          && all.find(o => o.dataset["id"] === second)?.getAttribute("aria-expanded") === "true"
      }, groupId, secondGroup)
    }))

  test("progress: project headings show done and overdue even when filtered out, and foot shows filtered completion progress", { timeout: 55_000, tags: ["board.progress"] }, () =>
    open({ data: "ugly", team: true, view: { layout: "list", group: "project" } }, async screen => {
      await until(screen, "project head progress text", () => [...document.querySelectorAll(".orbit-list-line[data-kind=group]")].some(g => /\d+ of \d+ done, \d+ overdue/.test(g.textContent ?? "")))
      const targetProject = await screen.run(() => {
        const hit = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=group]")].find(g => /\d+ of \d+ done, \d+ overdue/.test(g.textContent ?? ""))!
        return { id: hit.dataset["id"]!, text: hit.querySelector(".orbit-list-counts")?.textContent?.trim() ?? hit.innerText.trim() }
      })
      ok(/\d+ of \d+ done, \d+ overdue/.test(targetProject.text), targetProject.text)
      strictEqual(await screen.run(() => document.querySelector(".orbit-foot-line .orbit-state-mark")), null, "the foot does not repeat the groups’ progress")

      // Filter to done tasks only so open overdue tasks are hidden; project head still reports overdue total!
      await screen.run(() => board.show({ view: { layout: "list", group: "project", done: "all", filters: { status: ["done"] } } }))
      await until(screen, "project head keeps overdue count while filtered", (id: string) => {
        const el = document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
        return Boolean(el && /\d+ of \d+ done, \d+ overdue/.test(el.textContent ?? ""))
      }, targetProject.id)
      const afterText = await screen.run((id: string) => document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .orbit-list-counts`)?.textContent?.trim() ?? "", targetProject.id)
      strictEqual(afterText, targetProject.text, "project total done and overdue stay truthful even when hidden by filter")
    }))

  test("at 700 px a missing assignee takes no line but a person has one", async () => {
    await open({ data: "order", team: true, size: [700, 800], view: { layout: "list", fields: ["status", "assignees", "due"] } }, async screen => {
      const ids = await screen.run(async () => {
        document.getElementById("place")!.style.marginInlineStart = "44px"
        const empty = await board.make({ title: "Print the guide", due: "2027-02-02" })
        const assigned = await board.make({ title: "Check the plates", due: "2027-02-02", assignees: [{ to: "person", person: "Alexander Hoffmann-Lindqvist" }] })
        return [empty, assigned]
      })
      await screen.rest(100)
      const rows = await screen.run((ids: string[]) => ids.map(id => {
        const row = document.querySelector<HTMLElement>(`.orbit-list-line[data-id="${id}"]`)!
        return { height: row.offsetHeight, second: row.querySelector(".orbit-list-under")?.textContent ?? "" }
      }), ids)
      deepStrictEqual(rows.map(row => row.height), [36, 56], JSON.stringify(rows))
      strictEqual(rows[0]!.second, "")
      ok(rows[1]!.second.includes("Assignee"), JSON.stringify(rows))
    })
  })

  test("only unusual task facts take a line below the name when columns no longer fit", async () => {
    await open({ data: "order", lang: "zh", team: true, view: { layout: "list", group: "project", fields: ["status", "priority", "assignees", "due"] } }, async (screen, keys) => {
      await screen.run(async () => {
        await board.change("print", { due: null })
        await board.change("send", { due: null })
      })
      for (const [width, fits] of [[1100, true], [700, true], [560, false], [390, false]] as const) {
        await screen.size(width, 800, width === 390)
        await screen.rest(100)
        const seen = await screen.run((todo: string, active: string) => [todo, active].map(key => {
          const row = document.querySelector<HTMLElement>(`.orbit-list-line[data-id="${key}"]`)!
          const fact = row.querySelector<HTMLElement>('[data-fact="status"]')
          return { second: row.querySelector(".orbit-list-under")?.textContent ?? "", column: Boolean(fact), cut: Boolean(fact) && fact!.scrollWidth > fact!.clientWidth + 1, said: fact?.innerText.trim() ?? "", height: row.offsetHeight }
        }), keys.get("print")!, keys.get("send")!)
        if (fits) {
          ok(seen.every(row => row.column && !row.cut && !row.second), `${width} px: ${JSON.stringify(seen)}`)
          strictEqual(seen[1]!.said, "进行中", `${width} px`)
        } else {
          strictEqual(seen[0]!.second, "")
          ok(seen[1]!.second.includes("进行中"), JSON.stringify(seen))
          ok(seen[1]!.height > seen[0]!.height, JSON.stringify(seen))
        }
      }
    })
  })

  test("a second line keeps urgency instead of repeating the state sign when only one fact fits", async () => {
    await open({ data: "order", lang: "zh", view: { layout: "list", group: "project", fields: ["priority", "status", "due"] } }, async (screen, keys) => {
      await screen.run(() => board.change("send", { due: null, priority: "urgent" }))
      for (const width of [390, 280]) {
        await screen.size(width, 800, true)
        await screen.rest(100)
        const under = await screen.run(key => document.querySelector(`.orbit-list-line[data-id="${key}"] .orbit-list-under`)!.textContent!, keys.get("send")!)
        ok(under.includes("紧急"), under)
      }
    })
  })

  test("in-place & narrow: default list row has at most two facts, at 360px the row is what a finger presses and its menu holds the changes, card edits work, and narrow columns show one column with tabs", { timeout: 55_000, tags: ["board.in-place", "board.narrow", "board.menu"] }, async () => {
    // 1. Narrow 360x740 touch: list facts below title, at most 2 default facts, the row of >= 44px takes the press, its menu changes the facts; columns shows 1 column + tabs
    await open({ data: "solo", view: { layout: "list" }, size: [360, 740, true] }, async (screen, keys) => {
      const check = await screen.run(() => {
        const rows = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")]
        const row = rows.find(one => one.querySelectorAll(".orbit-list-under .orbit-editable-word").length >= 2)
        if (!row) throw new Error("No compact row with two editable facts below the title")
        const words = row.querySelector<HTMLElement>(".orbit-list-words")!.getBoundingClientRect()
        const under = row.querySelector<HTMLElement>(".orbit-list-under")!.getBoundingClientRect()
        const targets = [...row.querySelectorAll<HTMLElement>(".orbit-editable-word")].map(el => el.getBoundingClientRect())
        let overlap = false
        for (let i = 0; i < targets.length; i++) for (let j = i + 1; j < targets.length; j++) {
          const a = targets[i]!, b = targets[j]!
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlap = true
        }
        const sideways = [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, .orbit-list, body")].filter(el => el.scrollWidth > el.clientWidth + 1).length
        return { factCount: Math.max(...rows.map(one => one.querySelectorAll(".orbit-list-fact").length)), factsBelowTitle: under.top >= words.bottom - 2, minHeight: Math.min(...rows.map(one => one.getBoundingClientRect().height)), pressed: [...row.querySelectorAll<HTMLElement>(".orbit-editable-word")].some(one => { const at = one.getBoundingClientRect(); return one.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)) }), overlap, sideways }
      })
      ok(check.factCount <= 2, `expected <= 2 facts in default list, got ${check.factCount}`)
      strictEqual(check.factsBelowTitle, true, "facts stand below title at 360px")
      ok(check.minHeight >= 44, `row height ${check.minHeight} < 44`)
      strictEqual(check.pressed, false, "a press on a fact is a press on the row")
      strictEqual(check.overlap, false, "editable words never overlap on 360px touch")
      strictEqual(check.sideways, 0, "no sideways scroll at 360px")

      const changed = await screen.run(() => {
        const row = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].find(one => one.querySelector(".orbit-list-under .orbit-editable-word"))!
        row.querySelector(".orbit-list-words")!.dispatchEvent(new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch" }))
        return [...board.keys].find(([, key]) => key === row.dataset["id"])![0]
      })
      const before = await screen.run((id: string) => board.get(id).priority, changed)
      await until(screen, "the menu of the row", () => document.querySelectorAll(".orbit-layer button").length > 3)
      const offered = await screen.run(() => [...document.querySelectorAll(".orbit-layer button")].map(one => one.textContent!.trim()))
      ok(offered.some(one => /state|status/i.test(one)) && offered.some(one => /date|due/i.test(one)) && offered.some(one => /priority/i.test(one)), offered.join(", "))
      await press(screen, offered.find(one => /priority/i.test(one))!, ".orbit-layer")
      await press(screen, before === "high" ? "Low" : "High", ".orbit-layer")
      await until(screen, "the priority changed from the menu of the row", (id: string, prev: string) => board.get(id).priority !== prev, changed, before)

      // Switch to columns at 360x740: one column shown with tabs above it
      await screen.run(() => board.show({ view: { layout: "columns" } }))
      await until(screen, "narrow columns with tabs", () => document.querySelectorAll(".orbit-columns-tab[role=tab]").length >= 3 && document.querySelectorAll(".orbit-columns-lane").length === 1)
      const firstSelected = await screen.run(() => document.querySelector<HTMLElement>(".orbit-columns-tab[aria-selected=true]")!.textContent!.trim())
      const otherTab = await screen.run(() => {
        const t = [...document.querySelectorAll<HTMLElement>(".orbit-columns-tab[role=tab]")].find(el => el.getAttribute("aria-selected") !== "true")!
        const box = t.getBoundingClientRect()
        return { label: t.textContent!.trim(), x: box.left + box.width / 2, y: box.top + box.height / 2 }
      })
      await screen.click({ x: otherTab.x, y: otherTab.y })
      await until(screen, "tab switched", (prev: string) => document.querySelector<HTMLElement>(".orbit-columns-tab[aria-selected=true]")!.textContent!.trim() !== prev, firstSelected)
      ok(keys.size > 0)
    })

    // 2. In-place edits for date, person, project, priority in list row AND on columns card + card menu
    await open({ data: "ugly", team: true, view: { layout: "list", order: [{ field: "title", direction: "asc" }], fields: ["status", "due", "assignees", "project"] } }, async (screen, keys) => {
      const id = await screen.run(() => [...board.keys].find(([raw, key]) => {
        const row = board.get(raw)
        return row.status === "todo" && document.querySelector(`[data-id="${key}"] [data-fact=project] .orbit-editable-word`)
      })![0])
      const sel = lineOf(keys.get(id)!)

      // Edit due date in list row
      await screen.click(await screen.at(`${sel} [data-fact=due] .orbit-editable-word`))
      await press(screen, "Tomorrow", ".orbit-layer")
      await until(screen, "due changed in list", (id: string) => board.get(id).due !== null && !document.querySelector(".orbit-layer"), id)

      // Edit assignee in list row
      const beforeAssignees = await screen.run((id: string) => board.get(id).assignees, id)
      await screen.click(await screen.at(`${sel} [data-fact=assignees] .orbit-editable-word`))
      await press(screen, "Marta Okafor", ".orbit-layer")
      await until(screen, "assignee changed in list", (id: string, prev: number) => board.get(id).assignees !== prev, id, beforeAssignees)
      await screen.key("Escape")
      await until(screen, "picker closed", () => !document.querySelector(".orbit-layer"))

      // Edit project in list row
      const beforeProj = await screen.run((id: string) => board.get(id).project, id)
      await screen.run((s: string) => { document.querySelector<HTMLElement>(`${s} [data-fact=project] .orbit-editable-word`)!.scrollIntoView({ block: "center" }) }, sel)
      await screen.rest(200)
      const projPoint = await screen.run((s: string) => {
        const el = document.querySelector<HTMLElement>(`${s} [data-fact=project] .orbit-editable-word`)!
        const b = el.getClientRects()[0] ?? el.getBoundingClientRect()
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        return { x: b.left + b.width / 2, y: b.top + b.height / 2, hitTag: hit?.tagName, hitClass: hit?.className, text: el.textContent }
      }, sel)
      await screen.click({ x: projPoint.x, y: projPoint.y })
      await until(screen, "project picker", () => document.querySelectorAll(".orbit-layer [role=option]").length > 1)
      await screen.rest(180)
      await screen.click(await screen.at(".orbit-layer [role=option]", 0))
      await until(screen, "project changed in list", (id: string, prev: string | null) => board.get(id).project !== prev, id, beforeProj)

      // Columns card direct in-place edit (due word on card) + card menu (priority)
      await screen.run(() => board.show({ view: { layout: "columns", order: [{ field: "title", direction: "asc" }] } }))
      await until(screen, "columns card ready", () => Boolean(document.querySelector(".orbit-columns-entry .orbit-editable-word")))
      const { id: cardId, at: dueAt } = await screen.run(() => {
        for (const [raw, key] of board.keys) {
          const row = board.get(raw), words = [...document.querySelectorAll(`[data-id="${key}"] .orbit-columns-fact .orbit-editable-word`)]
          const at = words.findIndex(word => word.closest(".orbit-columns-fact")!.querySelector(".orbit-columns-fact-name")!.textContent!.trim() === "Due date")
          if (row.status === "todo" && row.priority !== "urgent" && at >= 0) return { id: raw, at }
        }
        throw new Error("No open card offers its due date in place")
      })
      const cardSel = lineOf(keys.get(cardId)!)
      const cardDueBefore = await screen.run((id: string) => board.get(id).due, cardId)
      await screen.click(await screen.at(`${cardSel} .orbit-columns-fact .orbit-editable-word`, dueAt))
      await press(screen, "Next week", ".orbit-layer")
      await until(screen, "card due changed in place", (id: string, prev: string | null) => board.get(id).due !== prev && !document.querySelector('.orbit-layer[data-kind="popover"]'), cardId, cardDueBefore)
      await screen.click(await screen.at(`${cardSel} .orbit-unfolding-action`))
      await press(screen, "Set the priority", '.orbit-layer[data-kind="popover"]')
      await press(screen, "Urgent", '.orbit-layer[data-kind="popover"]')
      await until(screen, "card priority changed", (id: string) => board.get(id).priority === "urgent", cardId)
    })
  })

  test("filter: combines multiple filters at once and narrows by clicking a person face; solo hides people", { timeout: 55_000, tags: ["board.filter"] }, async () => {
    await open({ data: "ugly", team: true, view: { layout: "list" } }, async screen => {
      const total = await screen.run(() => document.querySelectorAll(".orbit-list-line[data-kind=row]").length)
      await screen.click(await screen.at("[data-tool='board.filter'] > button"))
      await until(screen, "filter popover", () => Boolean(document.querySelector(".orbit-layer .orbit-property-list")))
      await press(screen, "Todo", ".orbit-layer")
      await press(screen, "High", ".orbit-layer")
      await screen.key("Escape")
      await until(screen, "combined filters applied", () => {
        const said = document.querySelector(".orbit-page-counts")?.textContent ?? ""
        return said.includes("Todo") && said.includes("High")
      })
      const combinedCount = await screen.run(() => document.querySelectorAll(".orbit-list-line[data-kind=row]").length)
      ok(combinedCount > 0 && combinedCount < total)
      await screen.click(await screen.at("[data-tool='board.filter'] > button"))
      await press(screen, "Clear all", ".orbit-layer")
      await until(screen, "cleared", () => !document.querySelector(".orbit-page-counts :is([data-on], [data-removable])"))
      await until(screen, "people", () => document.querySelector(".orbit-layer .orbit-property-list-line:nth-child(2) .orbit-filter-chip"))
      const face = await screen.run(() => {
        const chip = document.querySelector<HTMLElement>(".orbit-layer .orbit-property-list-line:nth-child(2) .orbit-filter-chip")!
        return { name: chip.querySelector(".orbit-filter-chip-words")!.textContent!.trim(), count: Number(chip.querySelector(".orbit-filter-chip-count")!.textContent) }
      })
      await press(screen, face.name, ".orbit-layer .orbit-property-list-line:nth-child(2)")
      await screen.key("Escape")
      await until(screen, "filtered by person", (n: number) => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === n, face.count)
    })
  })

  test("2,000 tasks: board renders initial view fast with bounded DOM nodes", { timeout: 55_000, tags: ["board.fast-start"] }, () =>
    open({ data: "2000", team: true, view: { layout: "list" } }, async screen => {
      const result = await screen.run(async () => {
        const t0 = performance.now()
        await board.show({ view: { layout: "list" } })
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        return { ms: Math.round(performance.now() - t0), nodes: document.querySelectorAll("*").length, rows: document.querySelectorAll(".orbit-list-line[data-kind=row]").length }
      })
      ok(result.nodes < 2500, `too many DOM nodes: ${result.nodes}`)
      ok(result.rows > 0 && result.rows < 100, `expected virtualized rows, got ${result.rows}`)
      console.log(`2000-task list mount: ${result.ms} ms, ${result.nodes} DOM nodes, ${result.rows} drawn rows`)
    }))

  test("Today: no Waiting for you section; links to Inbox with Inbox count when Inbox is running, silent without Inbox", { timeout: 55_000, tags: ["board.today", "board.waiting"] }, async () => {
    // Without Inbox module: no "Waiting for you" section and no "wait for you" word
    await open({ data: "ugly", team: true, view: { layout: "today" } }, async screen => {
      const body = await screen.run(() => document.body.innerText)
      ok(!body.includes("Waiting for you"), "no Waiting for you section on Today")
      strictEqual(await screen.run(() => document.querySelector(".orbit-page-news")?.textContent?.trim() ?? ""), "", "no inbox link when Inbox module is absent")
    })
    // With Inbox module: Today's sentence links to Inbox using Inbox's own count
    await open({ data: "ugly", team: true, inbox: true, view: { layout: "today" } }, async screen => {
      await until(screen, "inbox waiting link on Today", () => /\d+ waits? for you/.test(document.querySelector(".orbit-page-news")?.textContent ?? ""))
      const text = await screen.run(() => document.body.innerText)
      ok(!text.includes("Waiting for you"), "still no duplicate Waiting for you section on Today")
      const saysBtn = await screen.run(() => document.querySelector<HTMLElement>(".orbit-page-news button")!.innerText.trim())
      ok(/^\d+ waits? for you$/.test(saysBtn), `unexpected Today inbox word: ${saysBtn}`)
      await press(screen, saysBtn, ".orbit-page-news")
      await until(screen, "inbox opened", () => board.opened.some(one => (one as { open?: string })?.open === "inbox.main"))
    })
  })
})
