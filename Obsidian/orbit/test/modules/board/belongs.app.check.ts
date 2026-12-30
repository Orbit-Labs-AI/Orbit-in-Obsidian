// Projects, notes and checkboxes of the board in the real Obsidian: node test/modules/board/belongs.app.check.ts [wide-zh|wide-en|phone-en] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict"
import { join } from "node:path"
import { pastFirstPage } from "../../e2e/hand.ts"
import { Stand } from "../../ui/centre/stand.ts"

export const appParts = ["wide-zh", "wide-en", "phone-en"] as const
const scenarios: Record<(typeof appParts)[number], { form: "wide" | "phone"; language: "zh" | "en" }> = {
  "wide-zh": { form: "wide", language: "zh" },
  "wide-en": { form: "wide", language: "en" },
  "phone-en": { form: "phone", language: "en" },
}
const { part, shots } = appCheckArgs(appParts), { form, language } = scenarios[part]
const stand = await Stand.open(language, shots && join(shots, `belongs-${form}-${language}-`)), { hand } = stand, say = (zh: string, en: string) => language === "zh" ? zh : en, began = Date.now()
const gauge = say("读一次水尺", "Read the tide gauge")
const WADERS = `# ${say("鸻鹬", "Waders")}\n\n- [ ] ${say("对照两张图版", "Compare the two plates")} 📅 2027-01-08\n- [x] ${say("选好纸张", "Choose the paper")}\n- [ ] ${say("清点照片", "Count the photographs")}\n- [ ] ${say("向博物馆借标本", "Borrow a skin from the museum")}\n`
const TIDES = `# ${say("潮汐", "Tides")}\n\n- [ ] ${say("抄下潮位表", "Copy the table of tides")}\n- [ ] ${gauge} 🔁 every week 📅 2027-01-04\n`
const counting = say("清点照片", "Count the photographs"), borrowing = say("向博物馆借标本", "Borrow a skin from the museum")
let failed = 0
const step = async (name: string, work: () => Promise<void>) => {
  const from = Date.now()
  try { await work(); console.log(`✔ ${name} (${Date.now() - from} ms)`) } catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 900)}`); await hand.picture(`wrong-${failed}`).catch(() => {}) }
}
const title = (words: string) => hand.until(`the title "${words}"`, words => [...document.querySelectorAll<HTMLElement>(".orbit-page-title .orbit-button-words")].some(one => one.getClientRects().length && one.innerText === words), words)
const openTitle = async () => {
  const at = await hand.run(() => { const one = [...document.querySelectorAll<HTMLElement>(".orbit-page-title button")].find(one => one.getClientRects().length)!, { left, top, height } = one.getBoundingClientRect(); return { x: left + 20, y: top + height / 2 } })
  await hand.click(at.x, at.y)
  await hand.until("the list at the title", () => document.querySelector(".orbit-menu-line[data-line^='board.at.']"))
  await stand.rest()
}
const line = async (id: string) => {
  const at = await hand.run(id => { const one = document.querySelector<HTMLElement>(`.orbit-menu-line[data-line="${id}"]`); if (!one) return null; one.scrollIntoView({ block: "nearest" }); const { left, top, height } = one.getBoundingClientRect(); return { x: left + 40, y: top + height / 2 } }, id)
  assert.ok(at, `no line ${id}`)
  await stand.rest()
  await hand.click(at.x, at.y)
}
const tasks = () => hand.run(() => [...document.querySelectorAll<HTMLElement>('.orbit-list-line[data-id^="task:"] .orbit-list-title, .orbit-list-line[data-id^="task:"] .orbit-list-name')].filter(one => one.getClientRects().length).map(one => one.innerText.split("\n")[0]!))
const text = (path: string) => hand.run(async path => { const { vault } = (window as any).app; return await vault.adapter.read(path) as string }, path)
const box = (words: string) => hand.run(words => { const one = [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].find(one => one.innerText.includes(words)); if (!one) return null; one.scrollIntoView({ block: "center" }); const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } }, words)

try {
  await stand.start(language)
  await stand.size(form)
  await pastFirstPage(hand)
  console.log(`stands after ${Date.now() - began} ms`)
  const made = await hand.run(async (texts: Record<string, string>) => {
    const { vault } = (window as any).app
    await vault.createFolder("Guide")
    for (const [path, words] of Object.entries(texts)) await vault.create(path, words)
    return true
  }, { "Guide/Waders.md": WADERS, "Guide/Tides.md": TIDES, "Quiet.md": "Nothing here yet.\n" })
  assert.ok(made)
  const key = async (path: string) => (await stand.call("document.ensure-key", { path })).file as string, waders = await key("Guide/Waders.md"), tides = await key("Guide/Tides.md")
  const [guide] = await hand.run(() => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return [...orbit.me.all(orbit.collections?.().find((one: { id: string }) => one.id === "project.projects") ?? { id: "project.projects" })].map((one: { key: string }) => one.key) }).catch(() => [undefined]) as [string?]
  const plates = (await stand.call("task.get", { task: stand.keys.get("plates") })), project = guide ?? plates.project?.key as string
  await stand.call("task.create", { title: say("给鸻鹬一章配图", "Choose the pictures for the waders"), project, files: [waders] })
  await stand.call("task.create", { title: say("核对潮位", "Check the tides"), project, files: [tides, waders] })

  await step("a project is chosen at the title, and its notes stand below it", async () => {
    await stand.call("board.open", { start: "all" })
    await title(say("全部任务", "All tasks"))
    await stand.rest()
    await openTitle()
    await hand.picture("1-list")
    await line(`board.at.project.${project}`)
    await title(say("春季观鸟手册", "Spring bird guide"))
    await stand.rest()
    await hand.picture("2-project")
    const again = await hand.run(name => [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].filter(one => one.getClientRects().length && one.innerText.includes(name)).map(one => one.innerText), say("春季观鸟手册", "Spring bird guide"))
    assert.deepEqual(again.filter(words => !words.startsWith(say("春季观鸟手册付印", "Spring bird guide goes to print"))), [], "the title says the project, so no row repeats it")
    await openTitle()
    await hand.picture("3-notes")
    await line(`board.at.note.${waders}`)
    await title(say("关于 Waders", "About Waders"))
    await stand.rest()
    assert.equal((await tasks()).length, 2)
    await hand.picture("4-note")
  })
  await step("the menu of a note opens the tasks about it; one without tasks stays unregistered", async () => {
    if (form === "phone") await hand.run(async () => { const { app } = window as any; await app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath("Quiet.md")); app.commands.executeCommandById("orbit:board.open-about-note") })
    else {
      await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.expand(); app.commands.executeCommandById("file-explorer:open") })
      const spot = () => {
        const one = [...document.querySelectorAll<HTMLElement>('.nav-file-title[data-path="Quiet.md"]')].find(one => one.getClientRects().length)
        if (!one) return null
        one.scrollIntoView({ block: "nearest" })
        const { left, top, width, height } = one.getBoundingClientRect()
        return { x: left + width / 2, y: top + height / 2 }
      }
      await hand.until("the note Quiet.md in the Files list", spot)
      await stand.rest()
      const at = (await hand.run(spot))!
      await hand.click(at.x, at.y, "right")
      await hand.until("the native menu of the note", () => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].some(one => one.getClientRects().length))
      await hand.press("the entry in its menu", say("这篇笔记的任务", "Tasks about this note"))
    }
    await title(say("关于 Quiet", "About Quiet"))
    await hand.run(() => { (window as any).app.workspace.leftSplit.collapse() })
    await stand.rest()
    await hand.picture("5-quiet")
  })
  await step("the checkboxes stand in one folded line and are read when it is opened", async () => {
    await stand.call("board.open", { start: "all", view: { layout: "list", checkboxes: "all", filters: { files: [waders, tides] } } })
    await hand.until("the folded line", words => [...document.querySelectorAll<HTMLElement>(".orbit-disclosure button")].some(one => one.innerText.includes(words)), say("复选框", "heckbox"))
    await hand.run(words => { const one = [...document.querySelectorAll<HTMLElement>(".orbit-disclosure button")].find(one => one.innerText.includes(words))!; one.scrollIntoView({ block: "center" }) }, say("复选框", "heckbox"))
    await stand.rest()
    await hand.picture("6-folded")
    const at = await hand.run(words => { const { left, top, height } = [...document.querySelectorAll<HTMLElement>(".orbit-disclosure button")].find(one => one.innerText.includes(words))!.getBoundingClientRect(); return { x: left + 30, y: top + height / 2 } }, say("复选框", "heckbox"))
    await hand.click(at.x, at.y)
    await hand.until("the boxes", words => [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].some(one => one.innerText.includes(words)), counting)
    await hand.run(words => { [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].find(one => one.innerText.includes(words))!.scrollIntoView({ block: "center" }) }, counting)
    await stand.rest()
    await hand.picture("7-boxes")
    const columns = await hand.run(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('.orbit-list-line[data-kind="row"]')].filter(one => one.getClientRects().length)
      const apart = (all: number[]) => Math.max(...all) - Math.min(...all), at = (one: Element) => one.getBoundingClientRect()
      return {
        kinds: new Set(rows.map(one => one.querySelector(".orbit-checkbox") ? "checkbox" : "task")).size,
        marks: apart(rows.map(one => { const { left, width } = at(one.querySelector(".orbit-checkbox-box, .orbit-stem-sign svg")!); return left + width / 2 })),
        words: apart(rows.flatMap(one => [...one.querySelectorAll(".orbit-list-words, .orbit-list-under > :first-child")].map(it => at(it).left))),
      }
    })
    const reason = await hand.run(words => [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].find(one => one.innerText.includes(words))?.querySelector<HTMLElement>(".orbit-list-more")?.innerText ?? null, gauge)
    assert.equal(reason, say("重复项请在笔记中勾选", "Tick a repeating one in its note"), "a repeating line says below its words why it isn't ticked here")
    assert.equal(columns.kinds, 2, "tasks and checkboxes are both in sight")
    assert.ok(columns.marks <= 1 && columns.words <= 1, "a box stands below the circle of a task, words and day below its words: " + JSON.stringify(columns))
  })
  await step("a tick is written into the note, and Undo takes it back", async () => {
    const at = await box(counting)
    assert.ok(at)
    await hand.click(at.x, at.y)
    await hand.until("the tick in the note", async words => (await (window as any).app.vault.adapter.read("Guide/Waders.md")).includes("- [x] " + words), counting)
    await stand.rest()
    await hand.picture("8-ticked")
    await hand.press("Undo", say("撤销", "Undo"))
    await hand.until("no tick in the note", async words => (await (window as any).app.vault.adapter.read("Guide/Waders.md")).includes("- [ ] " + words), counting)
  })
  await step("a day makes a task of a line, which leaves the list and stands on the board; Undo brings the line back", async () => {
    await hand.run(words => { const row = [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].find(one => one.querySelector(".orbit-checkbox") && one.innerText.includes(words))!; row.scrollIntoView({ block: "center" }); row.focus() }, borrowing)
    await stand.rest()
    const at = await hand.run(words => { const row = [...document.querySelectorAll<HTMLElement>(".orbit-list-line")].find(one => one.querySelector(".orbit-checkbox") && one.innerText.includes(words))!, button = [...row.querySelectorAll<HTMLElement>("button")].at(-1)!, { left, top, width, height } = button.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } }, borrowing)
    await hand.click(at.x, at.y)
    await stand.rest()
    await hand.picture("9-actions")
    await hand.press("the day", say("安排日期，变成任务", "Make it a task with a due date"))
    await stand.rest()
    await hand.picture("10-day")
    await hand.press("tomorrow", say("明天", "Tomorrow"))
    await hand.until("the mark of the task in the note", async words => new RegExp(words + ".*\\^orbit-").test(await (window as any).app.vault.adapter.read("Guide/Waders.md")), borrowing)
    await stand.rest()
    await hand.picture("11-made")
    await hand.press("Undo", say("撤销", "Undo"))
    await hand.until("the plain line again", async words => (await (window as any).app.vault.adapter.read("Guide/Waders.md")).includes("- [ ] " + words + "\n"), borrowing)
    await hand.until("the line in the list again", words => [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].some(one => one.innerText.includes(words)), borrowing)
  })
  await step("a renamed note keeps its tasks, and Refresh says when it is done", async () => {
    await stand.call("board.open", { path: "Guide/Waders.md" })
    await title(say("关于 Waders", "About Waders"))
    await hand.run(async () => { const { app } = window as any; await app.fileManager.renameFile(app.vault.getFileByPath("Guide/Waders.md"), "Guide/Shorebirds.md") })
    await title(say("关于 Shorebirds", "About Shorebirds"))
    assert.equal((await tasks()).length, 2)
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:board.refresh") })
    await hand.until("it says so", words => document.body.innerText.includes(words), say("已重新读取这台设备的记录和笔记，未进行同步：这台设备未启用 Git 同步", "Reread the records and notes on this device. Sync did not run: Git is switched off on this device"))
    await stand.rest()
    await hand.picture("12-refreshed")
  })
  await step("in the dark", async () => {
    await hand.run(() => { (window as any).app.changeTheme("obsidian") })
    await openTitle()
    await hand.picture("13-dark")
  })
  /** Obsidian 1.16.2 itself, as an iPhone: a frame that its Workspace asks for when the window changes its size reads the root split before the layout stands. */
  const itsOwn = /reading 'containerEl'\)\s+at app:\/\/obsidian\.md\/app\.js/, all = stand.app.host.consoleErrors, errors = all.filter(error => form !== "phone" || !itsOwn.test(error))
  if (all.length > errors.length) console.log(`· ${all.length - errors.length} error of Obsidian's own left out: the root split before the layout`)
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1200)) }
} finally { await stand.app.close() }
process.exit(failed ? 1 : 0)
