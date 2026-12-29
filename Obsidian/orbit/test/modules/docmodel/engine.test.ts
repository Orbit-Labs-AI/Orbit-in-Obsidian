import assert from "node:assert/strict"
import test from "node:test"
import { StateEffect } from "@codemirror/state"
import type { Clock } from "../../../src/kernel/index.ts"
import { Notes } from "../../../src/modules/docmodel/notes.ts"
import type { Intent, Patched } from "../../../src/modules/docmodel/types.ts"
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import type { Place, Version } from "../../../src/shared/markdown/place.ts"
import { unitsOf } from "../../../src/shared/markdown/units.ts"
import { noteLayer } from "../../../src/ui/note-layer/index.ts"
import { MemoryPages } from "../../kit/pages/index.ts"
import type { MemoryPane } from "../../kit/pages/index.ts"
import { dice, FILE } from "../../shared/markdown/world.ts"
import { AGENT, PATH } from "./pages.ts"

const runs = Number(process.env.WORLDS ?? 120), seed = Number(process.env.SEED ?? 1)
const clock: Clock = {
  now: () => Date.now(), wait: (ms, signal) => new Promise(resolve => { const timer = setTimeout(resolve, Math.min(ms, 1)); signal.addEventListener("abort", () => { clearTimeout(timer); resolve() }, { once: true }) }),
  woke: () => {}, frame: async () => {}, idle: async () => {},
}
const times = (text: string, word: string) => text.split(word).length - 1

/** Every word that anybody writes is unique, so that a lost, doubled or misplaced one is seen. */
test("a person, a colleague and an agent write into one note at once on the real way to the file: every word is there once, in its own block", { tags: ["docmodel.patch"] }, async () => {
  const count: Record<string, number> = {}, add = (key: string) => { count[key] = (count[key] ?? 0) + 1 }
  for (let run = 0; run < runs; run++) {
    const d = dice(seed * 7919 + run), pages = new MemoryPages({ clock, restMs: 1 }), stop = new AbortController(), intents = new Map<string, Intent>(), ends = d.pick(["\n", "\r\n"])
    pages.seed(PATH, (d.chance(0.3) ? "\uFEFF" : "") + Array.from({ length: 8 }, (_, i) => "B" + i + ". Some words about it, state s0.").join("\n\n").replaceAll("\n", ends) + ends)
    const notes = new Notes({
      pages: pages.service, signal: stop.signal, guards: () => [], exists: path => pages.files.has(path), disk: async () => { throw new Error("No key is used here.") }, keyOf: () => null, lost: "", soon: () => {}, mount: () => ({ draw() {}, end() {} }),
      intents: { get: key => intents.get(key), async set(key, intent) { await null; intents.set(key, intent) }, async drop(key) { intents.delete(key) } },
    })
    const open: MemoryPane[] = [], state = new Map<number, string>(), said: string[] = [], answers: string[] = []
    let n = 0
    const show = () => { const pane = pages.openPane(PATH); pane.state = pane.state.update({ effects: StateEffect.appendConfig.of(noteLayer) }).state; open.push(pane) }
    const person = () => {
      if (!open.length) return
      const pane = d.pick(open), word = " P" + n++ + "p", block = "B" + 2 * d.below(4) + ".", at = pane.text.indexOf(block)
      pane.type(word, at + block.length)
      said.push(word)
      add("person")
    }
    const colleague = () => {
      const raw = pages.readRaw(PATH)!, block = "B" + (1 + 2 * d.below(4)) + ".", word = " C" + n++ + "c", at = raw.indexOf(block) + block.length
      said.push(word)
      add("colleague")
      return pages.externalWrite(PATH, raw.slice(0, at) + word + raw.slice(at))
    }
    let read: { version: Version; at: readonly Place[] } | null = null
    const agent = async () => {
      if (!read || d.chance(0.6)) {
        const now = await notes.now(PATH, AGENT)
        if (!now.ok) { add("reading refused, " + now.refused[0]!.why); return }
        read = { version: now.version, at: unitsOf(now.tree).all.filter(({ block }) => /^B\d/.test(now.tree.source(block))).map(({ block }) => placeOf(now.tree, FILE, spotOf([block]))) }
      }
      const i = d.below(8), key = "k" + n++, isState = d.chance(0.5), next = "s" + n++, answer = "Answer A" + n++ + "a"
      const ask = () => notes.patch({ path: PATH, since: read!.version, edits: [isState ? { do: "words", at: read!.at[i]!, find: state.get(i) ?? "s0", text: next } : { do: "insert", at: read!.at[i]!, where: "after", text: answer + " to B" + i }], by: AGENT, key })
      let done: Patched = await ask()
      if (d.chance(0.3)) { const again = await ask(); if (done.ok) assert.ok(again.ok && again.already, JSON.stringify(again)); else if (again.ok) done = again }
      if (!done.ok) { add("refused, " + done.refused[0]!.why); return }
      add("written")
      if (isState) state.set(i, next); else answers.push(answer + " to B" + i)
    }
    if (d.chance(0.7)) show()
    pages.beforeProcess = async () => { if (d.chance(0.25)) person(); if (d.chance(0.1)) { pages.beforeProcess = null; await null } }
    for (let step = 0; step < 24; step++) {
      const roll = d.next(), going = roll < 0.45 ? agent() : roll < 0.65 ? person() : roll < 0.8 ? colleague() : roll < 0.88 ? pages.save(PATH) : roll < 0.94 && open.length < 2 ? show() : open.length ? pages.closePane(open.splice(d.below(open.length), 1)[0]!) : undefined
      if (d.chance(0.5)) person()
      await going
    }
    pages.beforeProcess = null
    for (const pane of open.splice(0)) await pages.closePane(pane)
    await pages.save(PATH)
    const raw = pages.readRaw(PATH)!, blocks = raw.replace(/^\uFEFF/, "").split(/(?:\r?\n){2,}/).map(block => block.trim()), aside = [...pages.files].filter(([path]) => path.startsWith("device:")).map(([, text]) => text).join("\n")
    const about = "run " + run + "\n" + raw
    for (const word of said) assert.ok(times(raw, word) === 1 || (times(raw, word) === 0 && aside.includes(word.trim())), word + " " + about)
    for (const [i, answer] of answers.map(answer => [Number(answer.at(-1)), answer] as const)) {
      assert.equal(blocks.filter(block => block === answer).length, 1, answer + " " + about)
      const before = blocks.slice(0, blocks.indexOf(answer)).findLast(block => !block.startsWith("Answer"))
      assert.ok(before!.startsWith("B" + i + "."), answer + " stands behind its block " + about)
    }
    for (let i = 0; i < 8; i++) { const [block, more] = blocks.filter(block => block.startsWith("B" + i + ".")); assert.ok(block && !more && block.endsWith("state " + (state.get(i) ?? "s0") + "."), "B" + i + " " + about) }
    if (ends === "\r\n") assert.ok(!/[^\r]\n/.test(raw), about)
    stop.abort()
  }
  console.log("on the real engine:", JSON.stringify(count))
  assert.ok(count.written! > runs * 3)
})
