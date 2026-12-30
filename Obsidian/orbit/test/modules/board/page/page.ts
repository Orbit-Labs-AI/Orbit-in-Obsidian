import { boardModule, createView, deleteView, listViews, updateView, views as savedViews, type BoardView } from "../../../../src/contracts/board.ts"
import { detailModule } from "../../../../src/contracts/detail.ts"
import { documentModule, ensureFile } from "../../../../src/contracts/document.ts"
import { editorModule, fields, type FieldsService } from "../../../../src/contracts/editor.ts"
import { inboxModule } from "../../../../src/contracts/inbox.ts"
import { projectModule } from "../../../../src/contracts/project.ts"
import { anchorModule } from "../../../../src/contracts/anchor.ts";
import { createTask, moveTask, taskModule, tasks, updateTask, type Task, type TaskKey } from "../../../../src/contracts/task.ts"
import { contract, files, give, implement, offer, Orbit, views, type Disk, type Draw, type FileInfo, type Host as Kernel, type Json, type Module } from "../../../../src/kernel/index.ts"
import { screens } from "../../../../src/ui/host.ts"
import { retry } from "../../../../src/ui/shell/absence.ts"
import type { Host } from "../../../../src/ui/index.ts"
import { pageHost } from "../../../ui/gallery/host.ts"
import themes from "../../../ui/host/themes.json" with { type: "json" }
import ugly from "../../../ui/gallery/ugly.json" with { type: "json" }
import { standIn } from "../../detail/page/fields.ts"
import solo from "../solo.json" with { type: "json" }
import type { Data, Raw } from "../world.ts"
import { identityReads, type IdentityReads, type ProofState, type RecordProof, type Wrote } from "../../../../src/contracts/identity.ts"
import { proofStandIn, type ProofStandInAnswer } from "../../../../src/shared/record-proof.ts"
import { fill } from "./fill.ts"
import { guests, lines, stays } from "./guests.ts"

const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../../src/modules/project/index.ts") }, { of: anchorModule, load: () => import("../../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../../src/modules/task/index.ts") }, { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") },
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

/** A vault of empty notes, by their paths. */
const vault = (paths: readonly string[]) => {
  const all = new Map(paths.map((path): [string, FileInfo] => [path, { path, bytes: path.length, changed: 1, folder: false }]))
  return offer(files, { all: () => all.values(), get: path => all.get(path), read: async () => "", bytes: async () => new Uint8Array(), write: async () => false, move: async () => false, trash: async () => {} })
}

function wear(name: string, size: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";")
  document.body.style.setProperty("--font-text-size", `${size}px`)
}

export const many = (count: number): Data => {
  const from = ugly as unknown as Data, rounds = Math.ceil(count / from.tasks.length)
  const tasks = Array.from({ length: rounds }, (_, round) => from.tasks.map((one): Raw => ({ ...one, id: `${one.id}.${round}`, title: `${round + 1} · ${one.title}`, ...one.parent ? { parent: `${one.parent}.${round}` } : {}, ...one.project ? { project: `${one.project}.${round % 6}` } : {}, blockedBy: [] }))).flat().slice(0, count)
  return { ...from, tasks, projects: Array.from({ length: 6 }, (_, round) => from.projects.map(one => ({ id: `${one.id}.${round}`, name: `${one.name} ${round + 1}` }))).flat() }
}

const order: Data = {
  ...solo, tasks: [
    { id: "proof", title: "Check the proof", status: "todo", project: "guide" },
    { id: "print", title: "Print", status: "todo", project: "guide" },
    { id: "wrap", title: "Wrap the copies", status: "todo", project: "guide" },
    { id: "send", title: "Send to the authors", status: "in-progress", project: "guide" },
    { id: "cover", title: "Check the cover", status: "todo", parent: "proof" },
    { id: "index", title: "Check the index", status: "done", parent: "proof" },
    { id: "ad", title: "Proofread the ad", status: "canceled", parent: "proof" },
  ],
}

function proofIdentity(names: ReadonlyMap<string, string>, me: string, proof: (wrote: Wrote) => RecordProof, when: () => Promise<unknown> = async () => {}): Module {
  const of = contract({ id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads], gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })] });
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: person === me ? "" : names.get(person ?? "") ?? "", person, agent: by?.agent ? { name: names.get(by.agent.id) ?? "", model: null, mine: person === me } : null, sure: "known" };
  };
  return { of, load: async () => { await when(); return { default: implement(of, () => ({ gives: { "identity.reads": { author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], proof } as unknown as IdentityReads } })) }; } };
}

export async function start() {
  const asked = new URLSearchParams(location.search), around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en"), host: Host = around.host, team = asked.has("team"), me = team ? "林澈" : "me"
  wear(asked.get("theme") ?? "orbit-light", asked.get("size") ?? "16")
  let virtualNow = Date.now(), nextTimer = 1
  const timers = new Map<number, { at: number; run: () => void }>()
  if (asked.has("stall")) {
    host.clock.now = () => virtualNow
    host.clock.after = (ms: number, run: () => void) => {
      const id = nextTimer++
      timers.set(id, { at: virtualNow + ms, run })
      return () => { timers.delete(id) }
    }
  }
  const advance = (ms: number) => {
    virtualNow += ms
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= virtualNow).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      due[1].run()
    }
  }
  let orbit!: Orbit, proofFn: (wrote: Wrote) => RecordProof = proofStandIn("proven")
  const place = document.querySelector<HTMLElement>("#place")!, opened: unknown[] = [], revealedNotes: string[] = []
  let shown: AbortController | undefined, pressCount = 0, stalled = asked.has("stall"), extraRows: readonly Task[] = [], rowPatch: ((row: Task) => Task) | null = null
  let extraLines: (at: string, about?: Json) => readonly unknown[] = () => []
  const pressed = (event: unknown) => {
    if (!(event as Event | undefined)?.isTrusted) return undefined
    pressCount += 1
    return orbit.press()
  }
  const stayFor = (signal: AbortSignal) => {
    const realStay = orbit.stay(orbit.me, signal)
    return Object.create(realStay, {
      live: {
        value(of: unknown, query: unknown, cb: (rows: readonly unknown[], diff: unknown, caller: unknown) => void) {
          if (of === tasks && stalled) return () => {}
          return realStay.live(of as never, query as never, (rows: readonly unknown[], diff: unknown, caller: unknown) => {
            if (of !== tasks) return cb(rows, diff, caller)
            const mapped = rowPatch ? (rows as readonly Task[]).map(rowPatch) : rows
            cb(extraRows.length ? [...mapped, ...extraRows] : mapped, diff, caller)
          })
        },
      },
      nameOf: {
        value(key: unknown) {
          if (key === "file:notes/broken.md") return "notes/broken.md"
          return realStay.nameOf(key as never)
        },
      },
    })
  }
  const show = async (input: unknown = {}) => {
    shown?.abort()
    const { signal } = shown = new AbortController()
    place.replaceChildren()
    const code = await new Promise<Draw>((done, fail) => {
      const stop = orbit.me.items(views, all => { const found = all.find(one => one.id === "board.main"); if (found) { void (found.load() as Promise<Draw>).then(done, fail); queueMicrotask(() => stop()) } })
    })
    await code({ el: place, signal, input, title() {}, close() {}, pressed, host } as never, stayFor(signal))
  }
  const kind = asked.get("data") ?? "ugly", data = kind === "none" ? null : /^\d+$/.test(kind) ? many(Number(kind)) : kind === "order" ? order : (kind === "solo" ? solo : ugly) as unknown as Data
  const names = new Map([...data?.people ?? [], ...data?.agents ?? []].map(one => [one.id, one.name]))
  const notes = asked.getAll("note")
  orbit = await Orbit.open(kernel(), [...modules, ...notes.length ? [{ of: documentModule, load: () => import("../../../../src/modules/document/index.ts") }] : [], proofIdentity(names, me, wrote => proofFn(wrote)), ...asked.has("inbox") ? [{ of: inboxModule, load: () => import("../../../../src/modules/inbox/index.ts") }] : [], ...asked.has("guests") ? guests : []], {
    person: me, language: around.host.language.value, workspace: { kind: team ? "team" : "solo", name: "Spring guide" },
    services: [
      ...notes.length ? [vault(notes)] : [],
      offer(screens, {
        host, here: host.home, stay: stayFor,
        again: (module: string) => { retry(orbit, module) },
        pressed,
        lines: (at: string, about?: Json) => [...(asked.has("guests") ? lines(about => { opened.push(about) })(at, about) : []), ...extraLines(at, about)],
        notes: { show: async (path: string) => { revealedNotes.push(path) } },
        open: async (what: unknown, input?: Json) => { const id = (what as { id?: string } | undefined)?.id; if (id === "inbox.main") { opened.push({ open: id }); return } opened.push(input); await show(input) },
      } as never),
      offer(fields, standIn as unknown as FieldsService),
    ],
  })
  await orbit.caughtUp()
  if (asked.has("inbox")) await orbit.part("inbox").start()
  const keys = data ? await fill(orbit, data, me) : new Map<string, TaskKey>()
  const view = asked.get("view"), startParam = asked.get("start")
  const initialInput: Record<string, unknown> = {}
  if (startParam) initialInput.start = startParam
  if (view) initialInput.view = JSON.parse(view) as BoardView
  await show(initialInput)
  Object.assign(window, { board: {
    orbit, show, keys, opened, revealedNotes, errors: around.errors, waiting: around.waiting, speak: around.speak, wear, advance,
    releaseLoad: () => { stalled = false },
    setExtraRows: (rows: readonly Task[]) => { extraRows = rows },
    setRowPatch: (fn: ((row: Task) => Task) | null) => { rowPatch = fn },
    setLines: (fn: (at: string, about?: Json) => readonly unknown[]) => { extraLines = fn },
    kept: around.kept,
    pressCount: () => pressCount,
    stays: () => ({ begun: stays.length, open: stays.filter(one => !one.aborted).length }),
    listViews: () => orbit.me.call(listViews, {}).then(res => res.out.views),
    seedView: (input: object, asPerson?: string) => (asPerson ? orbit.as({ person: asPerson }, "window") : orbit.me).call(createView, input as never).then(res => res.out.view),
    changeView: (input: object, asPerson?: string) => (asPerson ? orbit.as({ person: asPerson }, "window") : orbit.me).call(updateView, input as never),
    deleteView: (view: string) => orbit.me.call(deleteView, { view } as never, { expect: [orbit.me.get(savedViews, view as never)!.$.revision] }),
    get: (id: string) => { const row = orbit.me.get(tasks, keys.get(id)!) as Task | undefined; return row && { status: row.status, rank: row.rank, due: row.due, title: row.title, project: row.project, parent: row.parent, priority: row.priority, estimate: row.estimate, archived: row.archived, assignees: row.assignees.length } },
    setProof: (answer: ProofStandInAnswer | Readonly<Record<string, ProofStandInAnswer>> | ((wrote: Wrote) => ProofStandInAnswer | undefined), fallback: ProofState = "proven") => { proofFn = proofStandIn(answer, fallback); },
    acts: (key: TaskKey) => { const row = orbit.me.get(tasks, key); return row ? [row.$.made.act, row.$.last.act] : []; },
    all: () => [...orbit.me.all(tasks)].map(row => ({ title: row.title, status: row.status, parent: row.parent })),
    file: (path: string) => orbit.me.call(ensureFile, { path }).then(done => done.out.file),
    call: (name: string, input: object) => orbit.me.call(orbit.named(name)!, input as never).then(done => (done as { out: unknown }).out),
    make: (input: object) => orbit.me.call(createTask, input as never).then(done => done.out.tasks[0]!),
    moveParent: (task: string, parent: string | null) => orbit.me.call(moveTask, { tasks: [task as TaskKey], parent: parent as TaskKey | null }).then(() => null),
    add: (title: string, parent: string) => orbit.me.call(createTask, { title, parent: keys.get(parent)! }).then(() => null),
    change: (id: string, set: object) => orbit.me.call(updateTask, { tasks: [keys.get(id)!], set } as never).then(() => null),
    end: () => { shown?.abort(); place.replaceChildren() },
  } })
}
