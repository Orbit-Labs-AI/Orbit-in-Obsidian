import { config } from "../../../src/contracts/config.ts"
import { blocksChanged, docmodelModule, getBlocks, growingAnswers, intents, managedNotes, noteRegions, patchNote } from "../../../src/contracts/docmodel.ts"
import type { GrowingAnswer, GrowingAnswers, GrowingRequest, ManagedNotes, NoteText } from "../../../src/contracts/docmodel.ts"
import { documentModule } from "../../../src/contracts/document.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { guardModule } from "../../../src/contracts/guard.ts"
import { agentEntry, contract, fence, flag, give, implement, operation, shape, text } from "../../../src/kernel/index.ts"
import type { AgentEntry, Module, Screen, Of, Orbit, Speaker } from "../../../src/kernel/index.ts"
import { closing } from "../../../src/shared/markdown/close.ts"

const words = (text: string) => ({ en: text, zh: text }), lines = "docmodel.managed-regions"
const keep = operation({
  id: "keeper.update", feature: lines, does: "reach", agent: "may", name: words("Keep"), what: words("Writes lines."), says: () => "Keep",
  input: shape({ what: text(100, words("What")) }), output: shape({ done: flag(words("Done")) }), example: { input: { what: "x" } },
})
const keeperModule = contract({
  id: "keeper", name: words("Keeper"), what: words("Keeps lines."), needs: [docmodelModule], operations: { keep },
  gives: [fence({ id: "keeper.example", feature: lines, name: words("Example"), icon: "book", fence: "orbit-example" }), give(noteRegions, { id: "keeper.regions", feature: lines, data: { use: keep.id } }), give(managedNotes, { id: "keeper.notes", feature: lines, data: {} })],
})
const agentModule = contract({ id: "agent", name: words("Agent"), what: words("Runs agents."), uses: [agentEntry] })

let notes: ManagedNotes | undefined, entry: AgentEntry | undefined, answers: GrowingAnswers | undefined, answer: GrowingAnswer | undefined
let held: { isHeld: boolean; readonly over: PromiseWithResolvers<void> } | undefined
const runs = new Map<string, { readonly stop: AbortController; readonly speaker: Speaker }>()
const app = () => (window as any).app, orbit = (): Orbit => app().plugins.plugins.orbit.running.orbit
const MAY = ["docmodel.get", keep.id]

/** The person, or a run of an agent. One called "narrow" may do nothing in a note but what the keeper does there. Only the person reads what the one called "own" answers. */
function speaker(who: string): Speaker {
  if (who === "me") return orbit().me
  const known = runs.get(who)
  if (known && !known.stop.signal.aborted) return known.speaker
  const stop = new AbortController(), may = who === "narrow" ? MAY : [...MAY, patchNote.id]
  const speaker = entry!.open({ from: orbit().me, agent: { id: who }, signal: stop.signal, ...(who === "own" && { answer: { at: "own-chat" } as const }), bounds: ({ operation: { id } }) => (may.includes(id) ? { yes: true } : { yes: false, code: "not-allowed", says: words(id) }) })
  runs.set(who, { stop, speaker })
  return speaker
}
async function told<T>(work: () => Promise<T>) {
  try { return { out: await work() } }
  catch (error) { const { code, says } = error as { code?: string; says?: { en: string } }; return { refused: code ?? "error", says: says?.en ?? String(error) } }
}

/** What the check in Obsidian can do from outside. */
const driver = {
  async start() {
    for (const id of ["agent", "docmodel", keeperModule.id]) await orbit().part(id).start()
    orbit().me.items(growingAnswers, items => { answers = items[0]?.code })
  },
  isReady: () => Boolean(notes && entry && answers),
  /** Puts `now` in place of `was`, or as a line of its own at the end of the part that the keeper keeps. */
  write: (who: string, { file, was, now, key, undo = "own step" }: { file: string; was?: string; now: string; key?: string; undo?: "own step" | "none" }) => told(() => notes!.write({
    file, key, undo,
    make({ text }: NoteText) {
      const from = text.indexOf(was ?? "</keeper>")
      return from < 0 ? [] : [{ from, to: from + (was?.length ?? 0), insert: was === undefined ? now + "\n" : now }]
    },
  }, { operation: keep, input: { what: now }, turn: speaker(who) })),
  create: (who: string, path: string, text: string, key: string) => told(() => notes!.create({ path, text, key }, { operation: keep, input: { what: path }, turn: speaker(who) })),
  read: (who: string, file: string) => told(async () => (await speaker(who).call(getBlocks, { file })).out),
  patch: (who: string, input: Of<typeof patchNote["input"]>) => told(async () => (await speaker(who).call(patchNote, input)).out),
  stop(who: string) { runs.get(who)!.stop.abort() },
  receipts: (path: string) => [...orbit().me.all(intents)].filter(row => row.path === path).map(({ state }) => state).sort(),
  async begin(who: string, request: GrowingRequest) {
    const begun = await answers!.begin(request, speaker(who))
    answer = "refused" in begun ? undefined : begun
    return answer?.state ?? JSON.stringify(begun)
  },
  push(more: string) { answer!.push(more) },
  close() { const end = closing(answer!.text); answer!.push(end!); return end },
  finish: async () => { const { refused, saved } = await answer!.finish() as { refused?: { why: string }[]; saved?: boolean }; return { refused: refused?.map(({ why }) => why), saved } },
  /** The next write into the file waits until `release`, as on a slow disk. What was checked for it has been checked by then. */
  hold(path: string) {
    const { vault } = app(), mine: NonNullable<typeof held> = { isHeld: false, over: Promise.withResolvers<void>() }
    held = mine
    vault.process = async (file: { path: string }, ...rest: unknown[]) => {
      if (file.path === path) { delete vault.process; mine.isHeld = true; await mine.over.promise }
      return Object.getPrototypeOf(vault).process.call(vault, file, ...rest)
    }
  },
  isHeld: () => held!.isHeld,
  release() { held!.over.resolve() },
}
export type Driver = typeof driver
Object.assign(window, { keeper: driver })

/** Orbit with a module that keeps a part of notes by itself, and with agents that somebody can stop. */
export const modules: readonly Module[] = [
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  { of: keeperModule, load: async () => ({ default: implement(keeperModule, context => {
    context.hear(blocksChanged, ({ path, changes }) => { if (path === "Passage.md") (window as any).lastBlocks = changes })
    return {
      operations: { keep: { run: async () => ({ done: true }) } },
      gives: {
        "keeper.example": async (text: string, screen: Screen) => {
          if (text.trim() === "fail") throw new Error("Broken example")
          screen.el.textContent = "Drawn: " + text.trim()
        },
        "keeper.regions": (text: string) => { const from = text.indexOf("<keeper>"), to = text.indexOf("</keeper>"); return from < 0 || to < 0 ? [] : [{ from, to: to + "</keeper>".length }] },
        "keeper.notes": (own: ManagedNotes) => { notes = own },
      },
    }
  }) }) },
  { of: agentModule, load: async () => ({ default: implement(agentModule, context => { entry = context.use(agentEntry); return {} }) }) },
]
