import assert from "node:assert/strict"
import { StateEffect } from "@codemirror/state"
import { docmodelModule, getBlocks, growingAnswers, patchNote } from "../../../src/contracts/docmodel.ts"
import type { GrowingAnswers } from "../../../src/contracts/docmodel.ts"
import { documentModule, ensureFile, registeredFiles } from "../../../src/contracts/document.ts"
import { pageChanged, type PageChange } from "../../../src/contracts/services.ts"
import { agentEntry, contract, files, filesChanged, implement, offer, pages, Refusal } from "../../../src/kernel/index.ts"
import type { AgentEntry, Call, Context, FileChange, FileInfo, Files, Module, Of, Operation, Setup } from "../../../src/kernel/index.ts"
import { createSignalBridge } from "../../../src/platform/services/index.ts"
import { noteLayer } from "../../../src/ui/note-layer/index.ts"
import { MemoryPages as EnginePages } from "../../kit/pages/index.ts"
import { Device, World } from "../../kit/world/world.ts"
import { MemoryPages } from "./pages.ts"

const modules: readonly Module[] = [
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
]
export const DELTA = "Projects/Delta.md"
export const TEXT = "# Delta\n\nThe coast retreats each year.\n\n## Sediment\n\nThe dam holds back 120 million tonnes.\n\n- [ ] call Anna\n- [ ] ask for the figures\n\n## Money\n\nNobody has paid yet.\n"

export class Desk extends Device {
  readonly pages: MemoryPages
  readonly hasPages: boolean
  readonly bridge: ReturnType<typeof createSignalBridge>
  constructor(world: World, notes = new MemoryPages(), hasPages = true, more: readonly Module[] = []) {
    const bridge = createSignalBridge()
    super(world, [...modules.filter(({ of }) => !more.some(one => one.of.id === of.id)), bridge.module, ...more], "ada")
    this.pages = notes
    this.hasPages = hasPages
    this.bridge = bridge
  }
  /** As the host tells it after every save. */
  pageChanged(change: PageChange) { this.bridge.emit(pageChanged, change) }
  async fileChanged(path: string, is: "created" | "changed" | "deleted" = "changed") { await this.tell({ files: [{ path, is, origin: { is: "other" } }], moved: [] }) }
  /** Somebody moves a note, and the host tells it. */
  async move(from: string, to: string) {
    const { files } = this.pages
    files.set(to, files.get(from)!)
    files.delete(from)
    await this.tell({ files: [], moved: [{ from, to, folder: false, origin: { is: "typed" } }] })
  }
  async tell(change: FileChange) {
    await this.world.finish(this.orbit.part(this.bridge.module.of.id).start())
    this.bridge.emit(filesChanged, change)
    await this.world.run()
  }
  override setup(): Setup {
    const info = (path: string): FileInfo => ({ path, bytes: this.pages.files.get(path)!.length, changed: 1, folder: false })
    const vault: Files = {
      all: () => [...this.pages.files.keys()].map(info), get: path => (this.pages.files.has(path) ? info(path) : undefined),
      read: async path => this.pages.files.get(path)!, bytes: async path => new TextEncoder().encode(this.pages.files.get(path)!),
      write: async (path, seen, text) => { if (seen !== null || this.pages.files.has(path)) return false; this.pages.files.set(path, text); this.pages.meanwhile("replaced", path); return true }, move: async () => false, trash: async () => {},
    }
    const base = super.setup()
    return { ...base, services: [...base.services!, offer(files, { for: () => vault }), ...(this.hasPages ? [offer(pages, this.pages)] : [])] }
  }
  get agent() { return this.orbit.as({ person: "ada", agent: { id: "alphaino" } } as never, "tool") }
  finish<T>(call: Call<T, never>) { return this.world.finish(call.then(({ out }) => out)) }
  read(input: Of<typeof getBlocks["input"]>) { return this.finish(this.agent.call(getBlocks, input)) }
  patch(input: Of<typeof patchNote["input"]>) { return this.finish(this.agent.call(patchNote, input)) }
  async refused(input: Of<typeof patchNote["input"]>) {
    const why = await this.patch(input).then(() => null, (error: unknown) => error)
    assert.ok(why instanceof Refusal, String(why))
    return why
  }
}
export async function desk(texts: Readonly<Record<string, string>> = { [DELTA]: TEXT }, hasPages = true, more: readonly Module[] = []) {
  const one = new Desk(new World(), undefined, hasPages, more)
  for (const [path, text] of Object.entries(texts)) one.pages.files.set(path, text)
  await one.open()
  return one
}

/** The same desk on the page engine of the product: there somebody can end between the last question and the file. */
export function onEngine(one: Desk, protection?: ConstructorParameters<typeof EnginePages>[0]["protection"]) {
  const host = new EnginePages({ clock: one.clock, restMs: 10, protection, emit: change => one.pageChanged(change) })
  for (const [path, text] of one.pages.files) host.seed(path, text)
  Object.assign(one.pages, { files: host.files, panes: host.service.panes, turn: host.service.turn })
  const open = (path: string, window: string) => {
    const pane = host.openPane(path, window)
    pane.state = pane.state.update({ effects: StateEffect.appendConfig.of(noteLayer) }).state
    return pane
  }
  return { host, open, beforeFile(run: () => void) { host.beforeProcess = () => { host.beforeProcess = null; run() } } }
}

const agentModule = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, what: { en: "Runs agents.", zh: "运行智能体。" }, uses: [agentEntry] })
/** A desk at which agents work: every run has its own end and may do only what it names. */
export async function deskWithRuns(texts?: Readonly<Record<string, string>>, more: readonly Module[] = []) {
  let context: Context | undefined
  const one = await desk(texts, true, [{ of: agentModule, load: async () => ({ default: implement(agentModule, given => { context = given; return {} }) }) }, ...more])
  await one.world.finish(one.orbit.part("agent").start())
  const entry: AgentEntry = context!.use(agentEntry)
  let answers: GrowingAnswers | undefined
  one.orbit.me.items(growingAnswers, items => { answers = items[0]?.code })
  await one.world.finish(one.orbit.part("docmodel").start())
  await one.world.run()
  type Bounds = Parameters<AgentEntry["open"]>[0]["bounds"]
  const bounded = (id: string, may: (asked: Parameters<Bounds>[0]) => boolean, answer?: Parameters<AgentEntry["open"]>[0]["answer"]) => {
    const stop = new AbortController()
    const bounds: Bounds = asked => may(asked) ? { yes: true } : { yes: false, code: "not-allowed", says: { en: asked.operation.id, zh: asked.operation.id } }
    return { stop, speaker: entry.open({ from: one.orbit.me, agent: { id }, signal: stop.signal, bounds, ...(answer && { answer }) }) }
  }
  const run = (id: string, allows: readonly Operation<any, any>[] = [getBlocks, patchNote]) => bounded(id, ({ operation }) => allows.includes(operation))
  return { one, run, bounded, answers: answers!, entry, context: context! }
}

export async function registered(one: Desk, path: string) {
  const { out: { file } } = await one.world.finish(one.orbit.me.call(ensureFile, { path }))
  await one.world.finish(one.orbit.still())
  const row = one.orbit.me.get(registeredFiles, file)!
  return { file, hide() { one.orbit.store.table(registeredFiles).rows.get(file)!.shown = { ...row, $: { ...row.$, private: true } } } }
}
