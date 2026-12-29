import { createRequire } from "node:module"
import { follow } from "../../../src/shared/merge/old/tasks.ts"
import { apply, locate, merge, type Result, type Clash } from "../../../src/shared/merge/index.ts"
import { read } from "../../../src/shared/merge/rows.ts"
import { space } from "../../../src/shared/merge/keep.ts"

const compare = process.env.MERGE_COMPARE ? createRequire(import.meta.url)("./compare.ts").compare : undefined
const require = createRequire(import.meta.url)
const codec = {
  ...require("../../../../orbit-core/collab/task-note-merge.js"),
  ...require("../../../../orbit-core/collab/task-block.js")
}
function chooseOurs(result: Result) {
  let text = result.text, shift = 0
  const clashes = result.clashes.map(c => {
    if (c.reason === "managed") return c
    const chosen = apply(text, c, "ours")
    if (chosen === null) throw new Error("Cannot apply a fresh " + c.kind + " choice: " + JSON.stringify(c))
    const from = c.from + shift
    shift += chosen.length - text.length
    text = chosen
    return c.kind === "json" ? c : { ...c, ...locate(text, from, from + c.ours.length) }
  })
  return { ...result, text, clashes }
}

type File = { path: string; base: Buffer | null; ours: Buffer; theirs: Buffer }
export function mergeFile({ path, base, ours, theirs }: File) {
  const kind = path.endsWith(".md") ? "note" : path.endsWith(".txt") ? "text" : path.endsWith(".json") ? "json" : "lines"
  const input = { base: base?.toString() ?? null, ours: ours.toString(), theirs: theirs.toString(), tasks: { path, codec } }
  const value = chooseOurs(merge(kind, input))
  compare?.(kind, input, value, path)
  return { content: Buffer.from(value.text), conflicts: value.clashes.map(c => ({ ...c, base: c.base.replaceAll("\r\n", "\n"), ours: c.ours.replaceAll("\r\n", "\n"), theirs: c.theirs.replaceAll("\r\n", "\n") })) }
}

export function mergeText(base: string, ours: string, theirs: string) {
  const result = chooseOurs(merge("text", { base, ours, theirs }))
  return { text: result.text, conflicts: result.clashes }
}

type Span = { from: number; to: number }
type Example = { text: string; conflicts: Span[]; origins: number[][] }
export function withSpacing({text, conflicts, origins}: Example, versions: string[][], code: boolean[][]) {
  const sources = versions.map((list, s) => read(list.join(""), s, true))
  const rows = origins.map(group => {
    const origin = group.flatMap((i, s) => sources[s]![i] ?? [])
    const row = origin[0]!
    row.literal = !!code[row.side]![row.index]
    row.peers = origin
    return row
  })
  let at = 0
  const places = rows.map(r => { const start = at; at += r.text.length; return start })
  const held = new Set(rows.filter((_, n) => conflicts.some(c => c.from <= places[n]! && places[n]! < c.to)))
  const changes = space(rows, held)
  const map = (n: number) => rows.slice(0, n).map(r => changes.get(r) === "" ? "" : r.text + (changes.get(r) ?? "")).join("")
  const after = map(rows.length)
  return { text: after, origins: after.split("\n").slice(1), conflicts: conflicts.map(c => {
    const from = map(places.indexOf(c.from)).length
    return { from, to: from + text.slice(c.from, c.to).length }
  }) }
}

type Tools = {
  records: (Clash & { path: string })[]
  read(name: string): Promise<Buffer | null>
  put(name: string, bytes: Buffer): Promise<void>
  changed(side: string): Promise<string[]>
  settle(path: string, conflicts: unknown, other: Buffer, names: unknown): Promise<void>
}
const lf = (buf: Buffer | null) => (buf?.toString() ?? "").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n")
export async function rejoinMovedTasks(notes: File[], tools: Tools) {
  for (const { path, base, ours, theirs } of notes) {
    for (const name of await tools.changed("ours")) {
      if (name === path || !name.endsWith(".md") || name.includes(" (conflict ")) continue
      const current = lf(await tools.read(path)), dest = await tools.read(name)
      if (!dest) continue
      const result = follow(codec, [lf(base), lf(ours), lf(theirs)], current, lf(dest), name, "ours")
      if (!result) continue
      const { old, text, conflicts, removed } = result
      await tools.put(path, Buffer.from(old))
      const style = dest.toString()
      await tools.put(name, Buffer.from((style.startsWith("\uFEFF") ? "\uFEFF" : "") + (style.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text)))
      await tools.settle(name, conflicts, theirs, { oursPath: name, theirsPath: path })
      for (const record of tools.records) if (record.path === path) {
        const offset = removed.reduce((at, [pos, size]) => pos < at ? at - size : at, record.from)
        Object.assign(record, locate(old, offset, offset + record.to - record.from))
      }
    }
  }
}
