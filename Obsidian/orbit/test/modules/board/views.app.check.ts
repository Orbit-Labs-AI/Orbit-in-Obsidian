import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict"
import { join } from "node:path"
import { openOrbitApp } from "../../e2e/app.ts"
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts"

const { shots } = appCheckArgs(), steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work])
const session = await openOrbitApp({ name: "board-views", deadlineMs: 220_000, seedFiles: { "Alpha.md": "# Alpha\n" } })
const cdp = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params)
const hand = new Hand(cdp, shots && join(shots, "obsidian-views-"))
const ENTER = ["Enter", "Enter", 13] as const

const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:board.open"])
const call = (name: string, input: unknown) => hand.run(async (name: string, input: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running
  return (await orbit.me.call(orbit.named(name), input)).out
}, name, input)
const open = async () => {
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:board.open") })
  await hand.until("the board", () => document.querySelector(".orbit-page-title button"))
}
const pressAny = async (label: string, zh: string, en: string) => {
  const find = (zh: string, en: string) => {
    const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=menuitemcheckbox], [role=option], [role=radio], [role=tab]")]
    const found = all.filter(one => one.getClientRects().length && (one.innerText.replace(/\s+/g, " ").trim().startsWith(zh) || one.innerText.replace(/\s+/g, " ").trim().startsWith(en))).at(-1)
    if (!found) return null
    found.scrollIntoView({ block: "nearest" })
    const { left, top, width, height } = found.getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2 }
  }
  await hand.until(`${label}: ${zh}/${en}`, find, zh, en)
  await new Promise(done => setTimeout(done, 120))
  const at = await hand.run(find, zh, en)
  assert.ok(at)
  await hand.click(at.x, at.y)
}
const openMenu = async () => {
  await hand.until("menu closed", () => !document.querySelector(".orbit-menu"))
  await new Promise(done => setTimeout(done, 100))
  const box = await hand.run(() => {
    const el = document.querySelector<HTMLElement>(".orbit-page-title button")!
    el.scrollIntoView({ block: "nearest", inline: "nearest" })
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await hand.click(box.x, box.y)
  await hand.until("views menu", () => document.querySelector(".orbit-menu"))
}

const openMore = async () => {
  await hand.until("menu closed", () => !document.querySelector(".orbit-menu"))
  await new Promise(done => setTimeout(done, 100))
  await hand.clickOn(".orbit-page-more button")
  await hand.until("More", () => document.querySelector(".orbit-menu"))
}

step("seed tasks, open board, save a filtered view via heading menu and Enter, verify board.list", async () => {
  await call("task.create", { title: "Print cover", priority: "high" })
  await call("task.create", { title: "Check binding", priority: "low" })
  await call("task.create", { title: "Ship copies", priority: "urgent" })
  await open()
  await pressAny("list layout", "列表", "List")
  await hand.until("three rows", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 3)

  await openMenu()
  const menuText = await hand.run(() => document.querySelector(".orbit-menu")!.textContent!)
  assert.equal(/团队|共享|我的任务|Team|Shared|My tasks/i.test(menuText), false, `solo menu leaked team text: ${menuText}`)
  await hand.key("Escape", "Escape", 27)
  await openMore()
  await pressAny("save view", "保存视图", "Save view")
  await hand.until("save dialog", () => document.querySelector(".orbit-dialog input"))
  await hand.clickOn(".orbit-dialog input")
  await hand.type("Print pass")
  await hand.key(...ENTER)
  await hand.until("heading updated", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title .orbit-button-words")?.textContent?.trim() === "Print pass")

  const listed = await call("board.list-views", {}) as { views: readonly { start: string; name: string }[] }
  const saved = listed.views.find(v => v.name === "Print pass")
  assert.ok(saved)
  const boardData = await call("board.list", { start: saved.start }) as { count: number }
  assert.equal(boardData.count, 3)
})

step("edit layout, keep changes, Undo back, and rename", async () => {
  await pressAny("columns layout", "分列", "Columns")
  await hand.until("changed strip", () => /已修改|Changed/.test(document.querySelector(".orbit-page-news")?.textContent ?? ""))
  await pressAny("save changes", "保存修改", "Save changes")
  await hand.until("changes saved", () => !/已修改|Changed/.test(document.querySelector(".orbit-page-news")?.textContent ?? "") && Boolean(document.querySelector(".orbit-columns")))
  await pressAny("undo update", "撤销", "Undo")
  await hand.until("undone to list", () => Boolean(document.querySelector(".orbit-list")))

  await openMore()
  await pressAny("rename", "重命名", "Rename")
  await hand.until("rename dialog", () => document.querySelector(".orbit-dialog input"))
  await hand.run(() => { document.querySelector<HTMLInputElement>(".orbit-dialog input")!.select() })
  await hand.type("Print final")
  await hand.key(...ENTER)
  await hand.until("renamed", () => !document.querySelector(".orbit-dialog") && document.querySelector(".orbit-page-title .orbit-button-words")?.textContent?.trim() === "Print final")

  const listed = await call("board.list-views", {}) as { views: readonly { name: string }[] }
  assert.ok(listed.views.some(one => one.name === "Print final"))
})

step("screenshots across 1440, 760 and 360 px in light and dark, zh and en", async () => {
  await hand.run(() => { (window as any).app.workspace.leftSplit?.collapse(); (window as any).app.workspace.rightSplit?.collapse() })
  const cases: readonly { readonly name: string; readonly w: number; readonly h: number; readonly dark: boolean; readonly lang: "zh" | "en"; readonly menu: boolean }[] = [
    { name: "1440-light-zh", w: 1440, h: 900, dark: false, lang: "zh", menu: true },
    { name: "1440-dark-en", w: 1440, h: 900, dark: true, lang: "en", menu: false },
    { name: "760-light-en", w: 760, h: 900, dark: false, lang: "en", menu: true },
    { name: "760-dark-zh", w: 760, h: 900, dark: true, lang: "zh", menu: false },
    { name: "360-light-zh", w: 360, h: 740, dark: false, lang: "zh", menu: true },
    { name: "360-dark-en", w: 360, h: 740, dark: true, lang: "en", menu: false },
  ]
  for (const one of cases) {
    await cdp("Emulation.setDeviceMetricsOverride", { width: one.w, height: one.h, deviceScaleFactor: 1, mobile: one.w <= 400 })
    await hand.run((dark: boolean, lang: "zh" | "en") => {
      const { app } = window as any
      document.body.classList.toggle("theme-dark", dark)
      document.body.classList.toggle("theme-light", !dark)
      app.plugins.plugins.orbit.shell.host.language.value = lang
    }, one.dark, one.lang)
    await new Promise(done => setTimeout(done, 160))
    if (one.menu) {
      await openMenu()
      await new Promise(done => setTimeout(done, 120))
      await hand.picture(one.name)
      await hand.key("Escape", "Escape", 27)
      await hand.until("menu closed", () => !document.querySelector(".orbit-menu"))
    } else {
      await hand.picture(one.name)
    }
  }
  await cdp("Emulation.clearDeviceMetricsOverride")
})

step("relaunch preserves the saved view, and deleting it leaves all tasks intact", async () => {
  await session.relaunch()
  await ready()
  await open()
  await hand.until("saved view survives relaunch", () => document.querySelector(".orbit-page-title .orbit-button-words")?.textContent?.trim() === "Print final")

  await openMore()
  await pressAny("delete view", "删除视图", "Delete view")
  await hand.until("deleted back to all without confirm", () => !document.querySelector("[role=alertdialog]") && document.querySelector(".orbit-page-title .orbit-button-words")?.textContent?.trim() !== "Print final")

  const tasksAfter = await call("task.list", { in: "all" }) as { tasks: readonly unknown[] }
  assert.equal(tasksAfter.tasks.length, 3)
})

step("on a phone the last line of the board stands above Obsidian's floating bar", async () => {
  await cdp("Emulation.setDeviceMetricsOverride", { width: 360, height: 760, deviceScaleFactor: 1, mobile: true })
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 })
  await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0) }).catch(() => {})
  await new Promise(done => setTimeout(done, 2500))
  await hand.until("the phone stands", () => Boolean((window as any).app?.isMobile) && Boolean((window as any).app?.workspace?.layoutReady))
  await ready()
  await pastFirstPage(hand)
  await hand.until("nothing lies over the board", () => !document.querySelector(".orbit-dialog, .notice button"))
  await open()
  await hand.run(() => document.querySelector<HTMLElement>(".orbit-page-more button")!.click())
  await hand.until("list under More", () => document.querySelector('[data-line="page.view.list"]'))
  await hand.run(() => document.querySelector<HTMLElement>('[data-line="page.view.list"]')!.click())
  await hand.until("list rows", () => document.querySelector(".orbit-list-line[data-kind=row]"))
  await new Promise(done => setTimeout(done, 600))
  await hand.picture("phone")
  const found = await hand.run(() => {
    const foot = [...document.querySelectorAll<HTMLElement>(".orbit-page-main .orbit-list-line[data-kind=row], .orbit-foot-line > *")].filter(one => one.getClientRects().length).map(one => one.getBoundingClientRect().bottom), bar = document.querySelector(".mobile-navbar")?.getBoundingClientRect()
    return { foot: Math.max(...foot), bar: bar?.top ?? null, phone: document.body.classList.contains("is-phone") }
  })
  assert.ok(found.phone && found.bar !== null && found.foot <= found.bar, JSON.stringify(found))
})

await walk(session, hand, "board-views", ready, steps)
