import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict"
import { join } from "node:path"
import { openOrbitApp } from "../../e2e/app.ts"
import { Hand, walk } from "../../e2e/hand.ts"

const { shots } = appCheckArgs(), steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work])
const session = await openOrbitApp({ name: "board-links", deadlineMs: 180_000, seedFiles: { "Alpha.md": "# Alpha\n\nNotes here.\n" } })
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "obsidian-links-"))

const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:board.open"])
const call = (name: string, input: unknown) => hand.run(async (name: string, input: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running
  return (await orbit.me.call(orbit.named(name), input)).out
}, name, input)
const readClip = () => hand.run(async () => {
  const electron = (window as any).require?.("electron")
  const text = electron?.clipboard?.readText?.() ?? ""
  if (text) return text
  try { return await navigator.clipboard.readText() } catch { return "" }
})
const openUri = (uri: string) => hand.run((uri: string) => {
  (window as any).app.workspace.protocolHandler.execCapacitorUrl(uri)
}, uri)
const openBoardLeaf = (newTab = false) => hand.run(async (newTab: boolean) => {
  const { workspace } = (window as any).app
  const leaf = newTab ? workspace.getLeaf("tab") : workspace.getLeaf(false)
  await leaf.setViewState({ type: "orbit-board.main", active: true })
  await workspace.revealLeaf(leaf)
  workspace.setActiveLeaf(leaf, { focus: true })
}, newTab)
const activateBoardLeaf = (index: number) => hand.run(async (index: number) => {
  const { workspace } = (window as any).app
  const leaves = workspace.getLeavesOfType("orbit-board.main")
  const leaf = leaves[index]
  if (!leaf) throw new Error("missing board leaf " + index + " of " + leaves.length)
  await workspace.revealLeaf(leaf)
  workspace.setActiveLeaf(leaf, { focus: true })
}, index)
const pressOne = async (label: string, labels: readonly string[], which = -1) => {
  for (const text of labels) {
    try { return await hand.press(label, text, "left", which) } catch {}
  }
  return await hand.press(label, labels[0]!, "left", which)
}
const clickInLayer = async (label: string, pattern: RegExp) => {
  const pt = await hand.run((source: string) => {
    const rx = new RegExp(source)
    const buttons = [...document.querySelectorAll<HTMLElement>(".orbit-layer button, .orbit-layer [role=option], .orbit-layer [role=menuitem]")]
    const hit = buttons.find(el => el.getClientRects().length && rx.test(el.textContent?.trim() ?? ""))
    if (!hit) throw new Error("missing in layer: " + source + " among " + buttons.map(b => b.textContent?.trim()).join(", "))
    const r = hit.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, pattern.source)
  await hand.click(pt.x, pt.y)
}
const openViewsMenu = async () => {
  const pt = await hand.run(() => {
    const root = (window as any).app.workspace.activeLeaf?.view?.containerEl ?? document
    const btn = root.querySelector(".orbit-page-title button") as HTMLElement | null
    if (!btn) throw new Error("missing view heading button")
    const r = btn.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await hand.click(pt.x, pt.y)
  await hand.until("views menu open", () => Boolean(document.querySelector(".orbit-menu")))
}
const openMoreMenu = async () => {
  await hand.until("menu closed", () => !document.querySelector(".orbit-menu"))
  const pt = await hand.run(() => {
    const root = (window as any).app.workspace.activeLeaf?.view?.containerEl ?? document
    const btn = root.querySelector(".orbit-page-more button") as HTMLElement | null
    if (!btn) throw new Error("missing More button")
    const r = btn.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await hand.click(pt.x, pt.y)
  await hand.until("More menu open", () => Boolean(document.querySelector(".orbit-menu")))
}
const activePage = () => hand.run(() => {
  const leaf = (window as any).app.workspace.activeLeaf
  const root = leaf?.view?.containerEl ?? document
  const find = root.querySelector(".orbit-page-find input") as HTMLInputElement | null
  return {
    title: root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "",
    columns: Boolean(root.querySelector(".orbit-columns")),
    table: Boolean(root.querySelector(".orbit-table-view")),
    list: Boolean(root.querySelector(".orbit-list")),
    controls: root.querySelector(".orbit-page-counts")?.textContent ?? "",
    search: find?.value ?? "",
  }
})
const typeSearch = async (text: string) => {
  await hand.searchPage()
  await hand.run(() => { (document.activeElement as HTMLInputElement).select() })
  await hand.type(text)
  await hand.until("search typed", (wanted: string) => {
    const leaf = (window as any).app.workspace.activeLeaf
    const input = (leaf?.view?.containerEl ?? document).querySelector(".orbit-page-find input") as HTMLInputElement | null
    return input?.value === wanted
  }, text)
  await hand.focusPageTitle()
}

let taskKey = "", savedViewKey = "", commentKey = "", commentThread = "", vaultName = ""

step("two tabs keep independent looks, Back restores filter and layout, and workspace.json holds zero search words", async () => {
  await ready()
  vaultName = await hand.run(() => (window as any).app.vault.getName())
  const t1 = await call("task.create", { title: "Print cover", priority: "high" }) as { tasks: [string] }
  taskKey = t1.tasks[0]
  await call("task.create", { title: "Check index", priority: "medium" })
  const v1 = await call("board.create-view", { name: "Sprint", view: { layout: "columns", filters: { priority: ["high"] } }, shared: false }) as { view: string }
  savedViewKey = v1.view
  const c1 = await call("comment.create", { on: { item: taskKey }, text: "Check paragraph 2" }) as { thread: string; comment: string }
  commentKey = c1.comment
  commentThread = c1.thread

  await openBoardLeaf(false)
  await hand.until("board tab 1 open", () => Boolean(document.querySelector(".orbit-page")))
  await openViewsMenu()
  await pressOne("choose All tasks", ["All tasks", "全部任务"])
  await hand.until("tab 1 list", () => Boolean((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-list")))
  await pressOne("tab 1 columns", ["Columns", "分列"])
  await hand.until("tab 1 columns shown", () => Boolean((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-columns")))
  await hand.pageTool("board.filter")
  await hand.until("filter popover open", () => Boolean(document.querySelector(".orbit-layer")))
  await clickInLayer("choose high", /^(High|高)/)
  await hand.key("Escape", "Escape", 27)
  await hand.until("high chip shown", () => /(High|高)/.test((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-page-counts")?.textContent ?? ""))
  await typeSearch("secret-alpha-query")

  await openBoardLeaf(true)
  await hand.until("two board leaves", () => (window as any).app.workspace.getLeavesOfType("orbit-board.main").length >= 2)
  await openViewsMenu()
  await pressOne("tab 2 All tasks", ["All tasks", "全部任务"])
  await hand.until("tab 2 list", () => Boolean((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-list")))
  await pressOne("tab 2 table", ["Table", "表格"])
  await hand.until("tab 2 table shown", () => Boolean((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-table-view")))
  await hand.pageTool("board.filter")
  await hand.until("tab 2 filter popover open", () => Boolean(document.querySelector(".orbit-layer")))
  await clickInLayer("choose medium", /^(Medium|中)/)
  await hand.key("Escape", "Escape", 27)
  await hand.until("medium chip shown", () => /(Medium|中)/.test((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-page-counts")?.textContent ?? ""))
  await typeSearch("secret-beta-query")

  await hand.run(async () => {
    const { app } = window as any
    app.workspace.requestSaveLayout()
    await new Promise(done => setTimeout(done, 400))
  })
  const ws = await hand.run(async () => {
    const { app } = window as any
    const leaves = app.workspace.getLeavesOfType("orbit-board.main")
    const looks = leaves.map((l: any) => l.getViewState()?.state?.look)
    const json = await app.vault.adapter.read(".obsidian/workspace.json")
    return { looks, json }
  })
  assert.equal(ws.looks.length, 2, "two board tabs exist")
  assert.ok(ws.looks[0] && ws.looks[1] && ws.looks[0] !== ws.looks[1], "tabs have distinct look keys: " + JSON.stringify(ws.looks))
  assert.ok(!ws.json.includes("secret-alpha-query") && !ws.json.includes("secret-beta-query"), "workspace.json holds zero search words")

  await activateBoardLeaf(0)
  await hand.run(async () => {
    const { app } = window as any
    const file = app.vault.getAbstractFileByPath("Alpha.md")
    await app.workspace.activeLeaf.openFile(file)
  })
  await hand.until("Alpha note open", () => (window as any).app.workspace.activeLeaf?.view?.getViewType?.() === "markdown")
  await hand.run(() => { (window as any).app.commands.executeCommandById("app:go-back") })
  await hand.until("Back restored columns and high filter", () => {
    const root = (window as any).app.workspace.activeLeaf?.view?.containerEl
    return Boolean(root?.querySelector(".orbit-columns")) && /(High|高)/.test(root?.querySelector(".orbit-page-counts")?.textContent ?? "")
  })
  await hand.picture("two-tabs-back")
})

step("after Obsidian restarts both tabs keep their independent looks with zero search words", async () => {
  await session.relaunch()
  await ready()
  await hand.until("two board leaves restored", () => (window as any).app.workspace.getLeavesOfType("orbit-board.main").length === 2)
  await activateBoardLeaf(0)
  await hand.until("tab 1 columns restored", () => Boolean((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-columns")))
  const tab1 = await activePage()
  assert.equal(tab1.columns, true)
  assert.match(tab1.controls, /(High|高)/)
  assert.equal(tab1.search, "")

  await activateBoardLeaf(1)
  await hand.until("tab 2 table restored", () => Boolean((window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-table-view")))
  const tab2 = await activePage()
  assert.equal(tab2.table, true)
  assert.match(tab2.controls, /(Medium|中)/)
  assert.equal(tab2.search, "")

  const wsJson = await hand.run(() => (window as any).app.vault.adapter.read(".obsidian/workspace.json"))
  assert.ok(!wsJson.includes("secret-alpha-query") && !wsJson.includes("secret-beta-query"))
  await hand.picture("after-restart")
})

step("Copy link from view menu copies unsaved views without search and saved views by ID only", async () => {
  await activateBoardLeaf(0)
  await typeSearch("must-never-copy")
  await openMoreMenu()
  await pressOne("copy unsaved view link", ["Copy link to view", "复制视图链接"])
  await hand.until("clipboard has unsaved view link", async () => {
    const e = (window as any).require?.("electron")?.clipboard?.readText?.() ?? ""
    const text = e || await navigator.clipboard.readText().catch(() => "")
    return text.startsWith("obsidian://orbit?open=board&") && text.includes("view=")
  })
  const unsavedLink = await readClip()
  assert.ok(!unsavedLink.includes("must-never-copy"), "unsaved view link strips search: " + unsavedLink)
  assert.ok(decodeURIComponent(unsavedLink).includes('"layout":"columns"') && decodeURIComponent(unsavedLink).includes('"high"'))

  await openViewsMenu()
  await pressOne("choose Sprint", ["Sprint"])
  await hand.until("Sprint opened", () => {
    const title = (window as any).app.workspace.activeLeaf?.view?.containerEl?.querySelector(".orbit-page-title")
    return title?.querySelector(".orbit-button-words")?.textContent?.trim() === "Sprint"
  })
  await typeSearch("saved-view-secret")
  await openMoreMenu()
  await pressOne("copy saved view link", ["Copy link to view", "复制视图链接"])
  await hand.until("clipboard has saved view link", async () => {
    const e = (window as any).require?.("electron")?.clipboard?.readText?.() ?? ""
    const text = e || await navigator.clipboard.readText().catch(() => "")
    return text.startsWith("obsidian://orbit?open=board&") && text.includes("start=view")
  })
  const savedLink = await readClip()
  assert.ok(!savedLink.includes("view="), "saved view link uses ID only: " + savedLink)
  assert.ok(!savedLink.includes("saved-view-secret"), "saved view link strips search: " + savedLink)
  assert.ok(decodeURIComponent(savedLink).includes("start=" + savedViewKey))
})

step("Copy link on a comment opens that exact comment via obsidian://orbit, and missing targets say one neutral sentence", async () => {
  await openUri(`obsidian://orbit?open=item&item=${encodeURIComponent(taskKey)}&vault=${encodeURIComponent(vaultName)}`)
  await hand.until("task dialog open", () => Boolean(document.querySelector(".orbit-dialog")))
  await hand.reach("unfold comments", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-fold]")].find(one => {
    const name = one.querySelector(".orbit-disclosure-name")?.textContent?.trim()
    return name === "Comments" || name === "评论"
  }))
  await hand.reach("open the comment thread", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-list-line[data-kind=row]")].find(row => row.innerText.includes("Check paragraph 2")))
  await hand.until("comment thread open", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].some(row => row.innerText.includes("Check paragraph 2")))
  const overEntry = await hand.run(() => {
    const entry = [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].find(row => row.innerText.includes("Check paragraph 2"))
    if (!entry) throw new Error("missing comment entry")
    entry.scrollIntoView({ block: "nearest" })
    const rect = entry.getBoundingClientRect()
    return { x: rect.left + Math.min(24, rect.width / 2), y: rect.top + Math.min(14, rect.height / 2) }
  })
  await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...overEntry })
  await hand.until("comment actions shown", () => {
    const entry = [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].find(row => row.innerText.includes("Check paragraph 2"))
    const quiet = entry?.querySelector<HTMLElement>(".orbit-thread-entry-quiet")
    return Boolean(quiet && getComputedStyle(quiet).pointerEvents !== "none")
  })
  await hand.reach("copy comment link", (labels: readonly string[]) => {
    const entry = [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].find(row => row.innerText.includes("Check paragraph 2"))
    return [...(entry?.querySelectorAll<HTMLElement>("button, [role=button]") ?? [])].find(el => el.getClientRects().length > 0 && (labels.includes(el.innerText.trim()) || labels.includes(el.getAttribute("aria-label") ?? "")))
  }, ["Copy link", "复制链接"])
  await hand.until("clipboard has comment link", async (comment: string, thread: string) => {
    const e = (window as any).require?.("electron")?.clipboard?.readText?.() ?? ""
    const text = e || await navigator.clipboard.readText().catch(() => "")
    if (!text.startsWith("obsidian://orbit?")) return false
    const params = new URLSearchParams(text.slice("obsidian://orbit?".length))
    return params.get("open") === "comment"
      ? params.get("thread") === thread && params.get("comment") === comment
      : params.get("open") === "item" && params.get("at") === "comments/" + comment
  }, commentKey, commentThread)
  const commentLink = await readClip()
  const commentParams = await hand.run(text => Object.fromEntries(new URLSearchParams(text.slice("obsidian://orbit?".length))), commentLink)
  assert.ok(commentParams.open === "comment"
    ? commentParams.thread === commentThread && commentParams.comment === commentKey
    : commentParams.open === "item" && commentParams.at === "comments/" + commentKey, "comment link carries exact comment key: " + commentLink)

  await hand.key("Escape", "Escape", 27)
  await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"))
  await openUri(commentLink)
  await hand.until("comment link unfolded comments and opened thread", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].some(row => row.innerText.includes("Check paragraph 2")))
  await hand.picture("comment-opened")

  await hand.key("Escape", "Escape", 27)
  await hand.until("dialog closed before missing", () => !document.querySelector(".orbit-dialog"))
  await openUri(`obsidian://orbit?open=item&item=task%3Adoesnotexist&vault=${encodeURIComponent(vaultName)}`)
  await hand.until("neutral missing item sentence", () => {
    const text = document.querySelector(".orbit-dialog")?.textContent ?? ""
    return text.includes("找不到这一条。它可能已删除，或你没有查看权限。") || text.includes("This item can’t be found. It may have been deleted, or you may not have permission to view it.")
  })
  await hand.picture("missing-item")

  await hand.key("Escape", "Escape", 27)
  await hand.until("dialog closed before missing comment", () => !document.querySelector(".orbit-dialog"))
  await openUri(`obsidian://orbit?open=item&item=${encodeURIComponent(taskKey)}&at=comments%2Fcomment%3Adoesnotexist&vault=${encodeURIComponent(vaultName)}`)
  await hand.until("neutral missing comment sentence", () => {
    const text = document.querySelector(".orbit-dialog")?.textContent ?? ""
    return text.includes("找不到这条评论。它可能已经删除，或者你看不到它。") || text.includes("This comment can’t be found. It may have been deleted, or you may not be able to see it.")
  })
  await hand.picture("missing-comment")
})

await walk(session, hand, "board-links", ready, steps)
