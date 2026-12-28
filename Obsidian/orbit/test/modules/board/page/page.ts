import { boardModule, type BoardView } from "../../../../src/contracts/board.ts"
import { detailModule } from "../../../../src/contracts/detail.ts"
import { editorModule, fields, type FieldsService } from "../../../../src/contracts/editor.ts"
import { createProject, projectModule } from "../../../../src/contracts/project.ts"
import { cancelTask, createTask, submitTask, taskModule, tasks, updateTask, type Task, type TaskKey } from "../../../../src/contracts/task.ts"
import { offer, Orbit, views, type Disk, type Draw, type Host as Kernel, type Json, type Module } from "../../../../src/kernel/index.ts"
import { screens } from "../../../../src/ui/host.ts"
import type { Host } from "../../../../src/ui/index.ts"
import { pageHost } from "../../../ui/gallery/host.ts"
import themes from "../../../ui/host/themes.json" with { type: "json" }
import ugly from "../../../ui/gallery/ugly.json" with { type: "json" }
import { standIn } from "../../detail/page/fields.ts"
import solo from "../solo.json" with { type: "json" }
import type { Data, Raw } from "../world.ts"

const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../../src/modules/project/index.ts") }, { of: taskModule, load: () => import("../../../../src/modules/task/index.ts") }, { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") }, { of: boardModule, load: () => import("../../../../src/modules/board/index.ts") },
]
function memory(): Disk {
  const files = new Map<string, string>()
  return {
    async list(folder) { return [...files.keys()].filter(name => name.startsWith(folder)).sort() }, async read(path) { return files.get(path) }, async write(path, text) { files.set(path, text) }, async flush() {},
    async rename(from, to) { files.set(to, files.get(from)!); files.delete(from) }, async remove(path) { files.delete(path) }, watch() {},
  }
}
const kernel = (): Kernel => ({
  disk: memory(), local: memory(),
  clock: { now: () => Date.now(), wait: (ms, signal) => new Promise(done => { const id = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(id); done() }, { once: true }) }), woke() {}, frame: () => new Promise(done => requestAnimationFrame(() => done())), idle: () => new Promise(done => setTimeout(done, 0)) },
  random: length => Array.from(crypto.getRandomValues(new Uint8Array(length)), one => "abcdefghijklmnopqrstuvwxyz0123456789"[one % 36]).join(""),
  hash: async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), one => one.toString(16).padStart(2, "0")).join(""),
})

function wear(name: string, size: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";")
  document.body.style.setProperty("--font-text-size", `${size}px`)
}

const many = (count: number): Data => {
  const from = ugly as unknown as Data, rounds = Math.ceil(count / from.tasks.length)
  const tasks = Array.from({ length: rounds }, (_, round) => from.tasks.map((one): Raw => ({ ...one, id: `${one.id}.${round}`, title: `${round + 1} · ${one.title}`, ...one.parent ? { parent: `${one.parent}.${round}` } : {}, ...one.project ? { project: `${one.project}.${round % 6}` } : {}, blockedBy: [] }))).flat().slice(0, count)
  return { ...from, tasks, projects: Array.from({ length: 6 }, (_, round) => from.projects.map(one => ({ id: `${one.id}.${round}`, name: `${one.name} ${round + 1}` }))).flat() }
}

async function fill(orbit: Orbit, data: Data, me: string) {
  const { me: caller } = orbit, keys = new Map<string, TaskKey>(), projects = new Map<string, string>(), agents = new Map(data.agents.map(one => [one.id, one])), people = new Map(data.people.map(one => [one.id, one.id === data.workspace.me ? me : one.name]))
  for (const one of data.projects) projects.set(one.id, (await caller.call(createProject, { name: one.name })).out.project)
  const usable = data.tasks.filter(one => (one.kind ?? "task") === "task"), known = new Set(usable.map(one => one.id))
  const make = async (one: Raw) => {
    const agent = one.owner ? agents.get(one.owner) : undefined, assignees = !one.owner ? [] : agent ? [{ to: "agent", person: people.get(agent.of) ?? me, agent: agent.name }] : [{ to: "person", person: people.get(one.owner) ?? one.owner }]
    const status = one.status === "in-review" || one.status === "canceled" ? "todo" : one.status
    const { out } = await caller.call(createTask, {
      title: one.title, status, assignees, ...one.priority && { priority: one.priority }, ...one.labels && { tags: one.labels }, ...one.start && { start: one.start }, ...one.due && { due: one.due },
      ...one.project && { project: projects.get(one.project) }, ...one.parent && keys.has(one.parent) && { parent: keys.get(one.parent) },
    } as never, status === "done" ? { press: orbit.press() } : {})
    const key = out.tasks[0]!
    keys.set(one.id, key)
  }
  let left = usable
  while (left.length) {
    const now = left.filter(one => !one.parent || !known.has(one.parent) || keys.has(one.parent))
    await Promise.all(now.map(make))
    left = left.filter(one => !now.includes(one))
  }
  const seen = (key: TaskKey) => ({ expect: caller.get(tasks, key)!.$.revision })
  for (const one of usable) {
    const key = keys.get(one.id)!, before = (one.blockedBy ?? []).flatMap(id => keys.get(id) ?? [])
    if (before.length && one.status !== "done" && one.status !== "canceled") await caller.call(updateTask, { tasks: [key], set: { prerequisites: { add: before } } })
    if (one.status === "in-review") await caller.call(submitTask, { tasks: [key] })
    if (one.status === "canceled") await caller.call(cancelTask, { tasks: [key] }, seen(key))
  }
  return keys
}

export async function start() {
  const asked = new URLSearchParams(location.search), around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en"), host: Host = around.host, team = asked.has("team"), me = team ? "林澈" : "me"
  wear(asked.get("theme") ?? "orbit-light", asked.get("size") ?? "16")
  let orbit!: Orbit
  const place = document.querySelector<HTMLElement>("#place")!, opened: unknown[] = []
  let shown: AbortController | undefined
  const pressed = (event: unknown) => (event as Event | undefined)?.isTrusted ? orbit.press() : undefined
  const show = async (input: unknown = {}) => {
    shown?.abort()
    const { signal } = shown = new AbortController()
    place.replaceChildren()
    let code: Draw | undefined
    const stop = orbit.me.items(views, all => { code = all.find(one => one.id === "board.main")?.code as Draw | undefined })
    for (let turn = 0; !code && turn < 100; turn++) await new Promise(done => setTimeout(done, 10))
    stop()
    await code!({ el: place, signal, input, title() {}, close() {}, pressed, host } as never, orbit.stay(orbit.me, signal))
  }
  orbit = await Orbit.open(kernel(), modules, {
    person: me, language: around.host.language.value, workspace: { kind: team ? "team" : "solo", name: "Spring guide" },
    services: [
      offer(screens, { host, here: host.home, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), pressed, lines: () => [], open: async (_: unknown, input?: Json) => { opened.push(input); await show(input) } } as never),
      offer(fields, standIn as unknown as FieldsService),
    ],
  })
  await orbit.caughtUp()
  const kind = asked.get("data") ?? "ugly", data = kind === "none" ? null : /^\d+$/.test(kind) ? many(Number(kind)) : (kind === "solo" ? solo : ugly) as unknown as Data
  const keys = data ? await fill(orbit, data, me) : new Map<string, TaskKey>()
  const view = asked.get("view")
  await show(view ? { view: JSON.parse(view) as BoardView } : {})
  Object.assign(window, { board: {
    orbit, show, keys, opened, errors: around.errors, waiting: around.waiting, speak: around.speak, wear,
    get: (id: string) => { const row = orbit.me.get(tasks, keys.get(id)!) as Task | undefined; return row && { status: row.status, due: row.due, title: row.title, project: row.project, parent: row.parent, priority: row.priority, archived: row.archived, assignees: row.assignees.length } },
    all: () => [...orbit.me.all(tasks)].map(row => ({ title: row.title, status: row.status, parent: row.parent })),
    change: (id: string, set: object) => orbit.me.call(updateTask, { tasks: [keys.get(id)!], set } as never).then(() => null),
    end: () => { shown?.abort(); place.replaceChildren() },
  } })
}
