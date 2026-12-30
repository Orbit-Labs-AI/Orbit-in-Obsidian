// Deep branching hierarchy across table, list, columns and the dependency graph in the real Obsidian: node test/modules/board/hierarchy.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts"
import assert from "node:assert/strict"
import { join } from "node:path"
import { pastFirstPage, walk } from "../../e2e/hand.ts"
import { Stand } from "../../ui/centre/stand.ts"

export const appParts = ["en", "zh"] as const
const { part: language, shots } = appCheckArgs(appParts)
const zh = language === "zh"
const say = (zhWords: string, enWords: string) => zh ? zhWords : enWords
const stand = await Stand.open(language as "en" | "zh", shots && join(shots, `hierarchy-${language}-`))
const { hand } = stand
const steps: [string, () => Promise<void>][] = []
const step = (name: string, work: () => Promise<void>) => steps.push([name, work])
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
const until = async (what: string, look: () => Promise<boolean>) => {
  for (const end = Date.now() + 12_000; Date.now() < end; await wait(120)) if (await look()) return
  throw new Error("never came: " + what)
}
const alphaName = say("项目甲", "Project Alpha")
const betaName = say("项目乙", "Project Beta")
const specPath = "Notes/Spec.md"
const T = {
  root: say("付印野外识别手册", "Release the field guide"),
  midA: say("整理图版与照片", "Prepare the plates and photographs"),
  leafA1: say("核对 36 张照片的比例尺", "Check the scale on 36 photographs"),
  leafA2: say("为勺嘴鹬图版写图注", "Write the captions for the spoon-billed sandpiper plates"),
  midB: say("核对正文与物种名录", "Check the text and species list"),
  leafB1: say("按 IOC 名录核对鸟名", "Verify bird names against the IOC list"),
  leafB2: say("校对引言与术语表", "Proof the introduction and the glossary"),
  longB: say("在冬季假期开始前与南通的印厂确认付印排期、纸张到货与装订样书", "Confirm the printing schedule with the workshop in Nantong before the winter holidays begin"),
  s1: say("核对迁徙路线数据", "Check the migration route data"),
  s2: say("撰写湿地观鸟章节", "Draft the wetland birdwatching chapter"),
  s3: say("送印前总校对", "Final proof before printing"),
  t1: say("核对潮汐与迁徙数据表", "Check the tide and migration tables"),
  t2: say("把 28 个物种页的照片按换羽先后排好并补上拍摄地点与潮位记录", "Order the photographs of 28 species pages by moult and add place and tide to each"),
  u1: say("补拍第三章缺少的飞行姿态", "Photograph the missing flight poses for chapter three"),
  u2: say("整理勺嘴鹬和红颈滨鹬的环志编号与观测日期", "Sort the ring numbers and observation dates of spoon-billed sandpipers and red-necked stints"),
  v1: say("校对索引里的拉丁学名", "Proof the Latin names in the index"),
  w1: say("核对装订样书的色差", "Compare the colour proof of the bound sample"),
  alphaLoose: say("更新地图图例", "Update the map legend"),
  standalone: say("预订会议室", "Book the meeting room"),
  cycleA: say("核对库存清单", "Reconcile the stock list"),
  cycleB: say("盘点样书库存", "Count the sample copies in stock"),
}
const keys = {} as Record<keyof typeof T, string>
let alpha = ""
let beta = ""
let spec = ""
const faultState = async () => (await stand.call("graph.check", {})) as { faults: { is: string }[]; all: number }
const openBoard = async (view: object) => {
  await stand.call("board.open", { start: "all", view })
  await hand.run(async () => {
    const { workspace } = (window as any).app
    const leaves = workspace.getLeavesOfType("orbit-board.main")
    const active = leaves.find((leaf: any) => leaf === workspace.activeLeaf) ?? leaves.at(-1)
    if (active && workspace.activeLeaf !== active) workspace.setActiveLeaf(active, { focus: false })
    for (const leaf of leaves) if (leaf !== active) leaf.detach()
    for (const toast of document.querySelectorAll<HTMLElement>(".orbit-toast")) {
      const close = [...toast.querySelectorAll<HTMLElement>("button")].find(one => /^(Close|关闭)$/.test(one.innerText.trim()))
      close?.click()
    }
  })
}
const boardGeometry = (selector: string, container: string) => hand.run((selector: string, container: string) => {
  const root = document.querySelector<HTMLElement>(container)
  if (!root) return ["missing " + container]
  const found: string[] = []
  const visible = [...document.querySelectorAll<HTMLElement>(selector)].filter(el => el.getClientRects().length)
  const boxes = visible.map(el => ({ el, r: el.getBoundingClientRect() }))
  const frame = root.getBoundingClientRect()
  for (const { el, r } of boxes) {
    const name = (el.dataset["id"] ?? el.className).slice(0, 48)
    if (r.left < frame.left - 2 || r.right > frame.right + 2) found.push(`row outside ${container}: ${name}`)
    for (const child of [...el.children] as HTMLElement[]) {
      if (!child.getClientRects().length || child.getAttribute("aria-hidden") === "true") continue
      const box = child.getBoundingClientRect()
      if (box.width > 0 && (box.left < r.left - 3 || box.right > r.right + 3)) found.push(`child outside row: ${name}`)
    }
  }
  boxes.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
    const a = boxes[i]!.r, b = boxes[j]!.r
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) found.push(`overlap ${boxes[i]!.el.dataset["id"] ?? ""} ${boxes[j]!.el.dataset["id"] ?? ""}`)
  }
  for (const sel of [".orbit-page", ".orbit-page-body", container, "body"]) for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    if (el.scrollWidth > el.clientWidth + 1) found.push(`sideways ${el.className.slice(0, 24)} ${el.clientWidth}<${el.scrollWidth}`)
  }
  return [...new Set(found)].slice(0, 8)
}, selector, container)
const sweep = (container: string, row: string, title: string, belongs: string) => hand.run(async (container: string, row: string, title: string, belongs: string) => {
  const view = document.querySelector<HTMLElement>(container)
  if (!view) throw new Error("missing scroller " + container)
  const rows = new Map<string, { id: string; order: number; title: string; level: number | null; expanded: string | null; facts: Record<string, string>; belongs: string; text: string }>()
  const groups = new Set<string>()
  const heads = new Map<string, string>()
  let next = 0
  const groupSelector = row.replace('[data-kind="row"]', '[data-kind="group"]')
  const collect = () => {
    for (const one of document.querySelectorAll<HTMLElement>(".orbit-table-head [data-fact], .orbit-list-heads [data-fact]")) heads.set(one.dataset["fact"] ?? "", (one.textContent ?? "").trim())
    for (const one of document.querySelectorAll<HTMLElement>(groupSelector)) groups.add(one.innerText.replace(/\s+/g, " ").trim())
    for (const one of document.querySelectorAll<HTMLElement>(row)) {
      const id = one.dataset["id"] ?? ""
      if (!id || rows.has(id)) continue
      const facts: Record<string, string> = {}
      for (const cell of one.querySelectorAll<HTMLElement>("[data-fact]")) facts[cell.dataset["fact"] ?? ""] = cell.innerText.replace(/\s+/g, " ").trim()
      rows.set(id, {
        id, order: next++, title: (one.querySelector<HTMLElement>(title)?.innerText ?? "").replace(/\s+/g, " ").trim(),
        level: one.getAttribute("aria-level") ? Number(one.getAttribute("aria-level")) : null,
        expanded: one.getAttribute("aria-expanded"), facts,
        belongs: (one.querySelector<HTMLElement>(belongs)?.innerText ?? "").replace(/\s+/g, " ").trim(),
        text: one.innerText.replace(/\s+/g, " ").trim(),
      })
    }
  }
  collect()
  const height = Math.max(view.scrollHeight, view.clientHeight), page = Math.max(120, Math.floor(view.clientHeight * 0.65))
  for (let y = page; y <= height + page; y += page) {
    view.scrollTop = y
    await new Promise(done => setTimeout(done, 100))
    collect()
  }
  view.scrollTop = 0
  await new Promise(done => setTimeout(done, 60))
  return { rows: [...rows.values()], groups: [...groups], heads: Object.fromEntries(heads) }
}, container, row, title, belongs)
const tableRow = async (id: string) => {
  const row = await hand.run(async (id: string) => {
    const view = document.querySelector<HTMLElement>(".orbit-table-view")
    if (!view) return null
    const find = () => document.querySelector<HTMLElement>(`.orbit-table-line[data-id="${CSS.escape(id)}"]`)
    let el = find()
    for (let y = 0; !el && y <= view.scrollHeight; y += Math.max(120, Math.floor(view.clientHeight * 0.7))) {
      view.scrollTop = y
      await new Promise(done => setTimeout(done, 90))
      el = find()
    }
    if (!el) return null
    el.scrollIntoView({ block: "center" })
    await new Promise(done => setTimeout(done, 80))
    return { level: el.getAttribute("aria-level"), expanded: el.getAttribute("aria-expanded"), text: el.innerText.replace(/\s+/g, " ").trim() }
  }, id)
  assert.ok(row, "missing table row " + id)
  return row
}
const columnsEntry = async (lane: string, id: string) => hand.run(async (lane: string, id: string) => {
  const body = document.querySelector<HTMLElement>(`.orbit-columns-lane[data-lane="${lane}"] .orbit-columns-body`)
  const empty = { missing: "" as string | null, level: -1, depth: null as string | null, path: "", facts: [] as string[], text: "", cut: false, whole: false, diagnostic: "" }
  if (!body) return { ...empty, missing: "no lane body " + lane }
  const find = () => body.querySelector<HTMLElement>(`.orbit-columns-entry[data-id="${CSS.escape(id)}"]`)
  body.scrollTop = 0
  await new Promise(done => setTimeout(done, 120))
  let el = find()
  const seen = new Set<string>()
  for (let y = 0; !el && y <= body.scrollHeight; y += Math.max(60, Math.floor(body.clientHeight * 0.45))) {
    body.scrollTop = y
    await new Promise(done => setTimeout(done, 130))
    for (const one of body.querySelectorAll<HTMLElement>(".orbit-columns-entry[data-id]")) seen.add(one.dataset["id"] ?? "")
    el = find()
  }
  if (!el) return { ...empty, missing: "entry not found", diagnostic: JSON.stringify({ seen: [...seen], scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, scrollTop: body.scrollTop }) }
  el.scrollIntoView({ block: "center" })
  await new Promise(done => setTimeout(done, 120))
  el = find() ?? el
  const name = el.querySelector<HTMLElement>(".orbit-columns-name")
  return {
    ...empty,
    missing: null,
    level: Number(el.getAttribute("aria-level")),
    depth: el.getAttribute("data-depth"),
    path: (el.querySelector<HTMLElement>(".orbit-columns-path")?.innerText ?? "").replace(/\s+/g, " ").trim(),
    facts: [...el.querySelectorAll<HTMLElement>(".orbit-columns-fact")].map(one => (one.textContent ?? "").replace(/\s+/g, " ").trim()),
    text: el.innerText.replace(/\s+/g, " ").trim(),
    cut: name ? name.scrollHeight > name.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1 : false,
    whole: Boolean(el.querySelector(".orbit-columns-full-word")),
  }
}, lane, id)
const graphGeometry = () => hand.run(() => {
  const root = document.querySelector<HTMLElement>(".orbit-dependency-graph")
  if (!root) return ["missing graph"]
  const found: string[] = []
  const place = root.getBoundingClientRect()
  if (root.scrollWidth > root.clientWidth + 2) found.push(`graph sideways ${root.clientWidth}<${root.scrollWidth}`)
  const texts = (el: Element) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange(), boxes: DOMRect[] = []
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node.parentElement?.closest("[data-unseen], [hidden]")) continue
      range.selectNodeContents(node)
      boxes.push(...range.getClientRects())
    }
    return boxes.filter(box => box.width > 1 && box.height > 1)
  }
  if (root.hasAttribute("data-narrow")) {
    for (const el of root.querySelectorAll<HTMLElement>(".orbit-step-rows-item")) {
      const box = el.getBoundingClientRect()
      if (box.left < place.left - 2 || box.right > place.right + 2) found.push("step row outside: " + (el.dataset["id"] ?? ""))
    }
    for (const el of root.querySelectorAll<HTMLElement>(".orbit-dependency-graph-head, .orbit-dependency-graph-told, .orbit-step-rows-item")) {
      const box = el.getBoundingClientRect()
      for (const text of texts(el)) if (text.left < box.left - 2 || text.right > box.right + 2 || text.right > place.right + 2) found.push("text outside: " + (el.dataset["id"] ?? el.className).slice(0, 32))
    }
    return [...new Set(found)].slice(0, 8)
  }
  const frame = root.querySelector<HTMLElement>(".orbit-dependency-graph-scroller")
  if (!frame) return [...found, "missing scroller"]
  if (frame.scrollWidth > frame.clientWidth + 2) found.push("scroller wider than its place")
  const view = frame.getBoundingClientRect()
  const cards = [...root.querySelectorAll<HTMLElement>(".orbit-dependency-graph-cell")].map(el => ({ el, box: el.getBoundingClientRect() })).filter(({ box }) => box.width > 1 && box.height > 1 && box.bottom > view.top && box.top < view.bottom)
  for (let i = 0; i < cards.length; i += 1) for (let j = i + 1; j < cards.length; j += 1) {
    const a = cards[i]!.box, b = cards[j]!.box
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) found.push("cards overlap")
  }
  for (const { el, box } of cards) {
    if (box.right > place.right + 2 || box.left < place.left - 2) found.push("card outside graph")
    const name = el.querySelector<HTMLElement>(".orbit-dependency-graph-name")
    if (name) for (const text of texts(name)) if (text.left < box.left - 2 || text.right > box.right + 2) found.push("name outside cell: " + name.innerText.slice(0, 24))
  }
  return [...new Set(found)].slice(0, 8)
})
const faultInfo = () => hand.run(() => {
  const said = document.querySelector<HTMLElement>(".orbit-dependency-graph-fault-says")
  if (!said) return null
  const probe = document.createElement("span")
  probe.style.color = "var(--orbit-crit)"
  document.body.append(probe)
  const color = getComputedStyle(said).color, crit = getComputedStyle(probe).color
  probe.remove()
  const box = said.getBoundingClientRect()
  return { text: said.innerText.replace(/\s+/g, " ").trim(), red: color === crit, color, crit, visible: box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth + 1 && box.top >= 0 && box.bottom <= innerHeight + 1 }
})
const clickText = (selector: string, words: string) => hand.reach(`"${words}" in ${selector}`, (selector: string, words: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length && !one.closest("[aria-disabled=true]")).find(one => one.innerText.replace(/\s+/g, " ").trim() === words), selector, words)

step("one deep branching fixture: two projects, a linked note, three task levels, four branches and a real dependency cycle", async () => {
  await stand.fit("desk", 1280, 800)
  await stand.light()
  await hand.run(async (path: string, text: string) => {
    const { vault } = (window as any).app
    if (!vault.getAbstractFileByPath("Notes")) await vault.createFolder("Notes")
    await vault.create(path, text)
  }, specPath, `# Spec\n\n${say("野外识别手册的规范说明。", "The specification for the field guide.")}\n`)
  spec = (await stand.call("document.ensure-key", { path: specPath })).file as string
  alpha = (await stand.call("project.create", { name: alphaName })).project as string
  beta = (await stand.call("project.create", { name: betaName })).project as string
  const make = async (id: keyof typeof T, more: object = {}) => {
    const out = await stand.call("task.create", { title: T[id], ...more }) as { tasks: [string] }
    keys[id] = out.tasks[0]
  }
  await make("root", { project: alpha, due: "2027-02-05", estimate: 2, status: "in-progress" })
  await make("midA", { project: alpha, parent: keys.root, due: "2027-01-18", estimate: 3, status: "in-progress" })
  await make("midB", { project: beta, parent: keys.root, due: "2027-01-22", estimate: 2, files: [spec] })
  await make("leafA1", { project: alpha, parent: keys.midA, due: "2027-01-06", estimate: 1, status: "in-progress" })
  await make("leafB1", { project: beta, parent: keys.midB, due: "2027-01-10", estimate: 2, files: [spec] })
  await make("leafA2", { project: beta, parent: keys.midA, due: "2027-01-12", estimate: 2, files: [spec], prerequisites: [keys.leafA1] })
  await make("leafB2", { project: alpha, parent: keys.midB, due: "2027-01-16", estimate: 1, status: "in-progress", files: [spec], prerequisites: [keys.leafB1] })
  await make("longB", { project: beta, parent: keys.midB, due: "2027-01-20", estimate: 2, files: [spec], prerequisites: [keys.leafB1] })
  await make("s1", { project: alpha, parent: keys.root, due: "2027-01-08", estimate: 2 })
  await make("s2", { project: beta, parent: keys.root, due: "2027-01-14", estimate: 3, files: [spec], prerequisites: [keys.s1] })
  await make("s3", { project: alpha, parent: keys.root, due: "2027-01-25", estimate: 2, files: [spec], prerequisites: [keys.s2, keys.midB] })
  await make("t1", { project: alpha, parent: keys.root, due: "2027-01-07", estimate: 1, files: [spec] })
  await make("t2", { project: beta, parent: keys.root, due: "2027-01-13", estimate: 3, files: [spec], prerequisites: [keys.t1] })
  await make("u1", { project: beta, parent: keys.root, due: "2027-01-09", estimate: 2, files: [spec] })
  await make("u2", { project: alpha, parent: keys.root, due: "2027-01-15", estimate: 2, files: [spec], prerequisites: [keys.u1] })
  await make("v1", { project: alpha, parent: keys.root, due: "2027-01-17", estimate: 1 })
  await make("w1", { project: alpha, parent: keys.root, due: "2027-01-14", estimate: 1, files: [spec], prerequisites: [keys.leafB1] })
  await make("alphaLoose", { project: alpha, due: "2027-01-11", files: [spec] })
  await make("standalone", { project: alpha, due: "2027-01-12" })
  await make("cycleA", { project: beta, parent: keys.root, due: "2027-01-19", estimate: 1, files: [spec] })
  await make("cycleB", { project: alpha, parent: keys.root, due: "2027-01-19", estimate: 1, files: [spec], prerequisites: [keys.cycleA] })
  await hand.run(async (waiting: string, before: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running
    const tasks = orbit.part("task").of.collections.find((one: { id: string }) => one.id === "task.tasks")
    const change = orbit.store.table(tasks).change(waiting, { [`prerequisites/${before}`]: true })
    await orbit.store.commit({ by: { person: orbit.me.me }, via: "window", op: "task.update", do: [change] })
    await orbit.still()
  }, keys.cycleA, keys.cycleB)
  await until("the graph engine reports the loop", async () => (await faultState()).faults.some(one => one.is === "loop"))
  const listed = await stand.call("task.list", { in: "all" }) as { tasks: unknown[] }
  assert.equal(listed.tasks.length, 21)
  const leaf = await stand.call("task.get", { task: keys.leafA2 }) as { project: { key: string } }
  assert.equal(leaf.project.key, beta)
})

step("table view: project groups, notes column, board.group-by to no group, three indented task levels and distinct Project and Notes columns", async () => {
  await stand.clear()
  await openBoard({ layout: "table", group: "project", fields: ["status", "project", "files", "due"], levels: true, order: [{ field: "due" }, { field: "rank" }] })
  await hand.until("the grouped table", () => document.querySelectorAll(".orbit-table-line[data-kind=row]").length >= 5)
  await stand.rest()
  const grouped = await sweep(".orbit-table-view", '.orbit-table-line[data-kind="row"]', ".orbit-table-words", ".orbit-table-belongs")
  assert.ok(grouped.groups.some(one => one.includes(alphaName)), "Project Alpha heading stands: " + grouped.groups.join(" | "))
  assert.ok(grouped.groups.some(one => one.includes(betaName)), "Project Beta heading stands: " + grouped.groups.join(" | "))
  assert.ok(grouped.heads["files"]?.includes(say("笔记", "Notes")), "Notes column header stands: " + JSON.stringify(grouped.heads))
  assert.equal(grouped.heads["project"], undefined, "the grouped project is the heading, not a repeated column")
  const groupedMidB = grouped.rows.find(one => one.id === keys.midB)
  assert.ok(groupedMidB, "midB row in Beta group")
  assert.ok(groupedMidB.facts["files"]?.includes("Spec"), "row keeps its note fact: " + JSON.stringify(groupedMidB.facts))
  assert.ok(groupedMidB.belongs.includes(T.root), "cross-project child says it belongs to its parent chain: " + groupedMidB.belongs)
  const groupedLeafA2 = grouped.rows.find(one => one.id === keys.leafA2)
  assert.ok(groupedLeafA2, "leafA2 row in table")
  assert.ok(groupedLeafA2.belongs.includes(T.midA), "cross-project leaf names its parent: " + groupedLeafA2.belongs)
  assert.ok(groupedLeafA2.text.includes("Spec"), "notes value Spec stands on the row")
  await shoot("table-grouped")
  await hand.pageTool("board.arrange")
  await hand.until("the Display popover", (words: string) => Boolean(document.querySelector(".orbit-layer")?.textContent?.includes(words)), say("分组", "Group by"))
  const groupLine = await hand.run((words: string) => {
    const line = [...document.querySelectorAll<HTMLElement>(".orbit-layer .orbit-property-list-line")].find(one => one.innerText.includes(words))
    const word = line?.querySelector<HTMLElement>(".orbit-editable-word")
    if (!word) return null
    word.scrollIntoView({ block: "nearest" })
    const box = word.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }, say("分组", "Group by"))
  assert.ok(groupLine, "Group by control stands in Display")
  await stand.rest()
  await hand.click(groupLine.x, groupLine.y)
  await hand.until("the group options", (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=radio]")].some(one => one.innerText.trim() === words), say("不分组", "None"))
  await pressExact(".orbit-layer [role=radio]", say("不分组", "None"))
  await hand.until("group headings gone", () => document.querySelectorAll(".orbit-table-line[data-kind=group]").length === 0)
  await hand.key("Escape", "Escape", 27)
  await hand.until("layers closed", () => !document.querySelector(".orbit-layer:not([role=tooltip])"))
  await stand.rest()
  const ungrouped = await sweep(".orbit-table-view", '.orbit-table-line[data-kind="row"]', ".orbit-table-words", ".orbit-table-belongs")
  assert.equal(ungrouped.groups.length, 0)
  assert.ok(ungrouped.heads["project"]?.includes(say("项目", "Project")), "Project column header stands: " + JSON.stringify(ungrouped.heads))
  assert.ok(ungrouped.heads["files"]?.includes(say("笔记", "Notes")), "Notes column header stands: " + JSON.stringify(ungrouped.heads))
  const byId = new Map(ungrouped.rows.map(one => [one.id, one]))
  assert.equal(byId.get(keys.root)?.level, 1, "root is level 1")
  assert.equal(byId.get(keys.midA)?.level, 2, "mid parent is level 2")
  assert.equal(byId.get(keys.leafA1)?.level, 3, "leaf is level 3")
  assert.equal(byId.get(keys.midB)?.level, 2)
  assert.equal(byId.get(keys.leafB2)?.level, 3)
  assert.equal(byId.get(keys.root)?.expanded, "true", "a parent row is expanded")
  assert.equal(byId.get(keys.midA)?.expanded, "true")
  assert.ok((byId.get(keys.root)?.order ?? 99) < (byId.get(keys.midA)?.order ?? -1), "root stands before its child")
  assert.ok((byId.get(keys.midA)?.order ?? 99) < (byId.get(keys.leafA1)?.order ?? -1), "parent stands before leaf")
  const rowLeafA2 = byId.get(keys.leafA2)!
  assert.ok(rowLeafA2.facts["project"]?.includes(betaName), "leafA2 project column says Project Beta: " + JSON.stringify(rowLeafA2.facts))
  assert.ok(rowLeafA2.facts["files"]?.includes("Spec"), "leafA2 notes column says Spec: " + JSON.stringify(rowLeafA2.facts))
  const rowLeafB2 = byId.get(keys.leafB2)!
  assert.ok(rowLeafB2.facts["project"]?.includes(alphaName), "leafB2 project column says Project Alpha: " + JSON.stringify(rowLeafB2.facts))
  assert.ok(rowLeafB2.facts["files"]?.includes("Spec"), "leafB2 notes column says Spec")
  assert.deepEqual(await boardGeometry(".orbit-table-line", ".orbit-table-view"), [])
  const focused = await tableRow(keys.root)
  assert.equal(focused.level, "1")
  await hand.run(() => { (document.activeElement as HTMLElement | null)?.blur() })
  await shoot("table")
})

step("list view: project grouping keeps hierarchy, project and note facts stay distinct, and a long title opens whole on hover", async () => {
  await openBoard({ layout: "list", group: "project", fields: ["project", "files"], levels: true, order: [{ field: "due" }, { field: "rank" }] })
  await hand.until("the grouped list", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length >= 5)
  await stand.rest()
  const listed = await sweep(".orbit-page-body", '.orbit-list-line[data-kind="row"]', ".orbit-list-words", ".orbit-list-belongs")
  assert.ok(listed.groups.some(one => one.includes(alphaName)), "Project Alpha heading in list: " + listed.groups.join(" | "))
  assert.ok(listed.groups.some(one => one.includes(betaName)), "Project Beta heading in list")
  const byId = new Map(listed.rows.map(one => [one.id, one]))
  assert.equal(byId.get(keys.root)?.level, 2, "root under its heading")
  assert.equal(byId.get(keys.midA)?.level, 3, "mid parent indented")
  assert.equal(byId.get(keys.leafA1)?.level, 4, "leaf indented below its parent")
  assert.equal(byId.get(keys.root)?.expanded, "true")
  assert.equal(byId.get(keys.midA)?.expanded, "true")
  const leafA2 = byId.get(keys.leafA2)!
  assert.ok(leafA2.text.includes(betaName), "Project Beta appears on its row: " + leafA2.text)
  assert.ok(leafA2.text.includes("Spec"), "Spec appears on its row")
  assert.ok(leafA2.belongs.includes(T.midA), "its parent chain stands in the row: " + leafA2.belongs)
  const leafB2 = byId.get(keys.leafB2)!
  assert.ok(leafB2.text.includes(alphaName), "Project Alpha appears on leafB2")
  assert.ok(leafB2.text.includes("Spec"))
  assert.ok(leafB2.belongs.includes(T.midB), "leafB2 names midB in its chain: " + leafB2.belongs)
  assert.deepEqual(await boardGeometry(".orbit-list-line", ".orbit-list"), [])
  const longCut = await hand.run(async (id: string) => {
    const body = document.querySelector<HTMLElement>(".orbit-page-body")
    const find = () => document.querySelector<HTMLElement>(`.orbit-list-line[data-id="${CSS.escape(id)}"]`)
    let row = find()
    for (let y = 0; body && !row && y <= body.scrollHeight; y += Math.max(120, Math.floor(body.clientHeight * 0.65))) {
      body.scrollTop = y
      await new Promise(done => setTimeout(done, 90))
      row = find()
    }
    if (!row) return null
    row.scrollIntoView({ block: "center" })
    await new Promise(done => setTimeout(done, 100))
    const words = row.querySelector<HTMLElement>(".orbit-list-words")!
    const box = words.getBoundingClientRect()
    return { cut: words.scrollWidth > words.clientWidth + 1 || words.scrollHeight > words.clientHeight + 1, x: box.left + Math.min(box.width / 2, 80), y: box.top + box.height / 2, text: words.innerText.trim() }
  }, keys.longB)
  assert.ok(longCut, "long title row stands")
  assert.equal(longCut.text, T.longB)
  if (longCut.cut) {
    await sessionMove(longCut.x, longCut.y)
    await hand.until("the hint of the long title", (title: string) => {
      const hint = document.querySelector<HTMLElement>('.orbit-layer[data-kind="hint"]')
      return Boolean(hint && hint.getClientRects().length && hint.innerText.replace(/\s+/g, " ").includes(title))
    }, T.longB)
    await hand.picture("list-long-hint")
    await sessionMove(2, 2)
  }
  await shoot("list")
})

step("columns view: lanes keep project and note facts and show a same-lane family and a cross-lane parent path without overlap", async () => {
  await openBoard({ layout: "columns", group: "status", fields: ["due", "project", "files"], levels: true, done: "all" })
  await hand.until("the columns", () => Boolean(document.querySelector(".orbit-columns-lane[data-lane='todo']") && document.querySelector(".orbit-columns-lane[data-lane='in-progress']")))
  await stand.rest()
  const geometry = await boardGeometry(".orbit-columns-entry", ".orbit-columns")
  assert.deepEqual(geometry, [])
  const root = await columnsEntry("in-progress", keys.root)
  const midA = await columnsEntry("in-progress", keys.midA)
  const leafA1 = await columnsEntry("in-progress", keys.leafA1)
  assert.equal(root.missing, null, "root in the In progress lane: " + root.diagnostic)
  assert.equal(midA.missing, null, "midA in the In progress lane: " + midA.diagnostic)
  assert.equal(leafA1.missing, null, "leafA1 in the In progress lane: " + leafA1.diagnostic)
  assert.deepEqual([root.level, midA.level, leafA1.level], [1, 2, 3], "a three-level family indents on one card")
  assert.notEqual(leafA1.depth, null)
  const leafA2 = await columnsEntry("todo", keys.leafA2)
  assert.equal(leafA2.missing, null, "leafA2 in the Todo lane: " + leafA2.diagnostic)
  assert.ok(leafA2.path.includes(T.midA), "cross-lane leaf shows its parent path: " + leafA2.path)
  assert.ok(leafA2.facts.some(one => one.includes(betaName) && one.includes(say("项目", "Project"))), "leafA2 fact says Project Beta: " + JSON.stringify(leafA2.facts))
  assert.ok(leafA2.facts.some(one => one.includes("Spec") && one.includes(say("笔记", "Notes"))), "leafA2 fact says Notes Spec: " + JSON.stringify(leafA2.facts))
  const leafB2 = await columnsEntry("in-progress", keys.leafB2)
  assert.equal(leafB2.missing, null, "leafB2 in the In progress lane: " + leafB2.diagnostic)
  assert.ok(leafB2.path.includes(T.midB), "leafB2 path names its Todo parent: " + leafB2.path)
  assert.ok(leafB2.facts.some(one => one.includes(alphaName) && one.includes(say("项目", "Project"))), "leafB2 says Project Alpha: " + JSON.stringify(leafB2.facts))
  assert.ok(leafB2.facts.some(one => one.includes("Spec") && one.includes(say("笔记", "Notes"))), "leafB2 says Notes Spec")
  const folded = await hand.run(() => [...document.querySelectorAll<HTMLElement>('.orbit-columns-lane[data-lane="todo"] .orbit-columns-entry')].some(one => (one.dataset["id"] ?? "").endsWith("\nmore")))
  if (folded) {
    await hand.reach("unfold the folded Todo card", () => [...document.querySelectorAll<HTMLElement>('.orbit-columns-lane[data-lane="todo"] .orbit-columns-entry')].find(one => (one.dataset["id"] ?? "").endsWith("\nmore")))
    await hand.until("the folded card opens", () => ![...document.querySelectorAll<HTMLElement>('.orbit-columns-lane[data-lane="todo"] .orbit-columns-entry')].some(one => (one.dataset["id"] ?? "").endsWith("\nmore")))
  }
  const long = await columnsEntry("todo", keys.longB)
  assert.equal(long.missing, null, "long title card in the Todo lane: " + long.diagnostic)
  assert.equal(long.text.includes(T.longB), true)
  if (long.whole) {
    await hand.reach("the full name button", (id: string) => document.querySelector<HTMLElement>(`.orbit-columns-entry[data-id="${CSS.escape(id)}"] .orbit-columns-full-word`), keys.longB)
    await hand.until("the whole long name wraps", (id: string) => {
      const name = document.querySelector<HTMLElement>(`.orbit-columns-entry[data-id="${CSS.escape(id)}"] .orbit-columns-name`)
      return Boolean(name && !name.closest(".orbit-columns-entry")?.querySelector(".orbit-columns-full-word"))
    }, keys.longB)
  }
  await stand.rest()
  await shoot("columns")
})

step("graph view: branching goal, collapsed parent drill-down, project and note facts on a chosen cross-linked leaf, and the loop told beneath the goal", async () => {
  await openBoard({ layout: "graph", fields: ["due", "project", "files"], done: "all", order: [{ field: "due" }, { field: "rank" }] })
  await hand.until("the dependency graph", () => Boolean(document.querySelector(".orbit-dependency-graph [data-map]")) && document.querySelectorAll("[data-map] [data-id]").length >= 4)
  await hand.until("the goal heading", (title: string) => (document.querySelector(".orbit-dependency-graph-heading")?.textContent ?? "").includes(title), T.root)
  await hand.until("dependency lines drawn", () => document.querySelectorAll(".orbit-dependency-graph svg path").length > 4)
  await stand.rest()
  assert.deepEqual(await graphGeometry(), [])
  const fault = await faultInfo()
  assert.ok(fault, "the cycle is told beneath the goal")
  assert.ok(fault.text.includes(say("2 项互相等待", "2 tasks wait for each other")), "the loop names its two tasks: " + fault.text)
  assert.equal(fault.red, true, "the loop line is red: " + fault.color + " vs " + fault.crit)
  assert.equal(fault.visible, true, "the loop line stands in the window")
  await shoot("graph")
  await hand.reach("go into the collapsed parent", (id: string) => document.querySelector(`[data-map] [data-into="${CSS.escape(id)}"]`), keys.midA)
  await hand.until("the parent becomes the goal", (title: string) => (document.querySelector(".orbit-dependency-graph-heading")?.textContent ?? "").includes(title), T.midA)
  await hand.until("the way back stands", () => Boolean(document.querySelector('[data-leads="back"]')))
  await hand.reach("choose the cross-linked leaf", (id: string) => document.querySelector(`[data-map] [data-id="${CSS.escape(id)}"] .orbit-dependency-graph-sign`), keys.leafA2)
  await hand.until("the leaf explanation opens", (title: string) => (document.querySelector(".orbit-dependency-graph-explains h4")?.textContent ?? "").includes(title), T.leafA2)
  await hand.until("the leaf waits for its prerequisite", (title: string) => (document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? "").includes(title), T.leafA1)
  const chosenLeaf = await hand.run((id: string) => {
    const card = document.querySelector<HTMLElement>(`[data-map] [data-id="${CSS.escape(id)}"]`)
    return card ? { text: card.innerText.replace(/\s+/g, " ").trim(), selected: card.getAttribute("aria-selected") } : null
  }, keys.leafA2)
  assert.equal(chosenLeaf?.selected, "true")
  assert.ok(chosenLeaf.text.includes(betaName), "chosen card shows Project Beta: " + chosenLeaf.text)
  assert.ok(chosenLeaf.text.includes("Spec"), "chosen card shows note Spec: " + chosenLeaf.text)
  await shoot("graph-parent")
  await hand.key("Escape", "Escape", 27)
  await hand.until("explanation closed", () => !document.querySelector(".orbit-dependency-graph-explains"))
  await hand.reach("back to the goal", () => document.querySelector('[data-leads="back"]'))
  await hand.until("the goal returns", (title: string) => (document.querySelector(".orbit-dependency-graph-heading")?.textContent ?? "").includes(title), T.root)
  await hand.reach("choose the cross-project leaf", (id: string) => document.querySelector(`[data-map] [data-id="${CSS.escape(id)}"] .orbit-dependency-graph-sign`), keys.leafB2)
  await hand.until("the leaf explanation opens", (title: string) => (document.querySelector(".orbit-dependency-graph-explains h4")?.textContent ?? "").includes(title), T.leafB2)
  const chosen = await hand.run((id: string) => {
    const card = document.querySelector<HTMLElement>(`[data-map] [data-id="${CSS.escape(id)}"]`)
    return card ? { text: card.innerText.replace(/\s+/g, " ").trim(), selected: card.getAttribute("aria-selected") } : null
  }, keys.leafB2)
  assert.equal(chosen?.selected, "true")
  assert.ok(chosen.text.includes(alphaName), "chosen card shows Project Alpha: " + chosen.text)
  assert.ok(chosen.text.includes("Spec"), "chosen card shows note Spec: " + chosen.text)
  await hand.reach("unfold the details", () => document.querySelector(".orbit-dependency-graph-explains button[data-fold='details']"))
  await hand.until("the parent is named in the explanation", (title: string) => {
    const said = document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? ""
    return said.includes(title) && said.includes("Belongs to") || said.includes(title) && said.includes("属于")
  }, T.midB)
  await shoot("graph-chosen")
  await hand.key("Escape", "Escape", 27)
  await hand.until("explanation closed", () => !document.querySelector(".orbit-dependency-graph-explains"))
  await stand.rest()
  const graphScroller = ".orbit-dependency-graph-scroller"
  await hand.run((selector: string) => {
    const scroller = document.querySelector<HTMLElement>(selector)!
    scroller.scrollTop = scroller.scrollHeight
  }, graphScroller)
  await stand.rest()
  const last = await hand.run((selector: string) => {
    const scroller = document.querySelector<HTMLElement>(selector)!
    const frame = scroller.getBoundingClientRect()
    const cards = [...document.querySelectorAll<HTMLElement>("[data-map] [data-id]")].filter(one => one.getClientRects().length).map(one => {
      const cell = one.querySelector<HTMLElement>(".orbit-dependency-graph-cell")!.getBoundingClientRect()
      return { id: one.dataset["id"]!, title: (one.querySelector<HTMLElement>(".orbit-dependency-graph-name")?.innerText ?? "").replace(/\s+/g, " ").trim(), cell, right: cell.right, bottom: cell.bottom }
    }).filter(one => one.cell.width > 1)
    const bottom = cards.sort((a, b) => b.bottom - a.bottom || b.right - a.right)[0]
    return bottom && { id: bottom.id, title: bottom.title, end: scroller.scrollHeight - scroller.clientHeight, scrollTop: scroller.scrollTop, inside: bottom.cell.top >= frame.top - 2 && bottom.cell.bottom <= frame.bottom + 2 }
  }, graphScroller)
  assert.ok(last, "a last card stands in the graph")
  assert.ok(last.end > 1, "the map is taller than its viewport at 1280x800")
  assert.ok(Math.abs(last.end - last.scrollTop) <= 1, `the graph stopped at ${last.scrollTop} of ${last.end} px`)
  assert.equal(last.inside, true, "the last card stands inside the scroller after scrolling to it")
  await shoot("graph-last")
  await hand.reach("operate the last card", (id: string) => document.querySelector(`[data-map] [data-id="${CSS.escape(id)}"] .orbit-dependency-graph-sign`), last.id)
  await hand.until("the last card explains itself", (title: string) => (document.querySelector(".orbit-dependency-graph-explains h4")?.textContent ?? "").includes(title), last.title)
  await hand.key("Escape", "Escape", 27)
  await hand.until("explanation closed", () => !document.querySelector(".orbit-dependency-graph-explains"))
  assert.deepEqual(await graphGeometry(), [])
})

step("cycle explanation and remove-relation control at 1280 px: the red loop line opens the path, removal clears the loop, Undo restores it", async () => {
  await hand.reach("open the loop explanation", () => document.querySelector('.orbit-dependency-graph-fault-says [data-leads="faults"]'))
  await hand.until("the loop is spelled out", (a: string, b: string) => {
    const said = document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? ""
    return said.includes(a) && said.includes(b) && Boolean(document.querySelector(".orbit-dependency-graph-explains .orbit-dependency-graph-fault button"))
  }, T.cycleA, T.cycleB)
  await stand.rest()
  await shoot("graph-cycle")
  await hand.reach("the remove-relation control", () => document.querySelector<HTMLElement>(".orbit-dependency-graph-explains .orbit-dependency-graph-fault button"))
  await until("the loop is gone from the engine", async () => !(await faultState()).faults.some(one => one.is === "loop"))
  await hand.until("the red loop line is gone", () => !document.querySelector(".orbit-dependency-graph-fault-says"))
  await hand.until("the undo message", (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-layer button")].some(one => one.getClientRects().length && one.innerText.trim() === words), say("撤销", "Undo"))
  await clickText(".orbit-toast button, .orbit-layer button", say("撤销", "Undo"))
  await until("Undo restores the loop in the engine", async () => (await faultState()).faults.some(one => one.is === "loop"))
  await hand.until("the red loop line is back", () => Boolean(document.querySelector(".orbit-dependency-graph-fault-says")))
})

step("at 390 px the narrow step rows reach their last card, and the red loop line opens a scrollable explanation whose remove control works", async () => {
  await stand.fit("phone", 390, 844)
  await stand.clear()
  await openBoard({ layout: "graph", fields: ["due", "project", "files"], done: "all", order: [{ field: "due" }, { field: "rank" }] })
  await hand.until("the narrow step rows", () => Boolean(document.querySelector(".orbit-dependency-graph[data-narrow] .orbit-step-rows")))
  await stand.rest()
  assert.deepEqual(await graphGeometry(), [])
  const fault = await faultInfo()
  assert.ok(fault && fault.text.includes(say("2 项互相等待", "2 tasks wait for each other")), "the loop line stands at 390 px: " + JSON.stringify(fault))
  assert.equal(fault.red, true, "the loop line stays red at 390 px")
  const last = await hand.run(async () => {
    const rows = document.querySelector<HTMLElement>(".orbit-step-rows")
    let scroller = rows?.parentElement ?? null
    while (scroller && scroller !== document.body && !(scroller.scrollHeight > scroller.clientHeight + 2 && ["auto", "scroll"].includes(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
    if (!scroller || scroller === document.body || scroller === document.documentElement) scroller = document.querySelector<HTMLElement>(".orbit-page-body")
    if (!scroller) return null
    scroller.scrollTop = scroller.scrollHeight
    await new Promise(done => setTimeout(done, 260))
    const frame = scroller.getBoundingClientRect()
    const bar = document.querySelector<HTMLElement>(".mobile-navbar")?.getBoundingClientRect()
    const floor = bar ? Math.min(frame.bottom, bar.top) : frame.bottom
    const items = [...document.querySelectorAll<HTMLElement>(".orbit-step-rows-item[data-id]")].filter(one => one.getClientRects().length)
    const tail = items.at(-1)
    if (!tail) return null
    const box = tail.getBoundingClientRect()
    return { id: tail.dataset["id"]!, title: tail.innerText.replace(/\s+/g, " ").trim(), scrolled: scroller.scrollHeight > scroller.clientHeight + 1, inside: box.top >= frame.top - 2 && box.bottom <= floor + 2, box: { top: box.top, bottom: box.bottom }, frame: { top: frame.top, bottom: frame.bottom, floor } }
  })
  assert.ok(last, "the last step row stands")
  assert.equal(last.scrolled, true, "the narrow page scrolls at 390 px")
  assert.equal(last.inside, true, "the last step row stands inside the scroller above the phone bar: " + JSON.stringify(last))
  await shoot("graph-last-phone")
  await hand.reach("open the last step row", (id: string) => document.querySelector(`.orbit-step-rows-item[data-id="${CSS.escape(id)}"] [data-open]`), last.id)
  await hand.until("the task dialog opens", (title: string) => (document.querySelector(".orbit-dialog")?.textContent ?? "").includes(title), T.root)
  await hand.key("Escape", "Escape", 27)
  await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"))
  await hand.reach("open the loop explanation", () => document.querySelector('.orbit-dependency-graph-fault-says [data-leads="faults"]'))
  await hand.until("the loop is spelled out", (a: string, b: string) => {
    const said = document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? ""
    return said.includes(a) && said.includes(b) && Boolean(document.querySelector(".orbit-dependency-graph-explains .orbit-dependency-graph-fault button"))
  }, T.cycleA, T.cycleB)
  await stand.rest()
  await shoot("graph-cycle-phone")
  await hand.reach("the remove-relation control", () => document.querySelector<HTMLElement>(".orbit-dependency-graph-explains .orbit-dependency-graph-fault button"))
  await until("the loop is gone from the engine", async () => !(await faultState()).faults.some(one => one.is === "loop"))
  await hand.until("the red loop line is gone", () => !document.querySelector(".orbit-dependency-graph-fault-says"))
})

async function pressExact(selector: string, words: string) {
  await hand.reach(`"${words}" in ${selector}`, (selector: string, words: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).find(one => one.innerText.replace(/\s+/g, " ").trim() === words), selector, words)
}
async function sessionMove(x: number, y: number) {
  await stand.app.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
}
async function shoot(name: string) {
  await sessionMove(2, 2)
  await wait(80)
  await hand.picture(name)
}

const ready = async () => {
  await stand.ready()
  if (zh) {
    await hand.run(() => localStorage.setItem("language", "zh"))
    await stand.app.relaunch({ enableOrbit: true })
    await stand.ready()
  }
}

await walk(stand.app, hand, "board-hierarchy", ready, steps)
