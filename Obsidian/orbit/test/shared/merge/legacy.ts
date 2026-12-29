import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { align } from "../../../src/shared/merge/align.ts"
import type { Draft, Three } from "../../../src/shared/merge/types.ts"
import { mergeText as mergeParts } from "../../../src/shared/merge/text.ts"
import { apply, locate, merge, type Kind, type Versions, type Clash } from "../../../src/shared/merge/index.ts"
import { read } from "../../../src/shared/merge/rows.ts"
import { space } from "../../../src/shared/merge/keep.ts"

const compare = process.env.MERGE_COMPARE ? createRequire(import.meta.url)("./compare.ts").compare : undefined
const require = createRequire(import.meta.url)
const { mergeTaskNotes } = require("../../../../orbit-core/collab/task-note-merge.js")
export const { rejoinMovedTasks } = require("../../../../orbit-sync/src/moved-tasks.js")

// M1 audit: available() is kept only for legacy assertions whose original form is filed as core-170..core-175; lists() is an added conservation check retained per review #22100. See legacy-cases.ts.
export function available(r: { published?: string; text: string; conflicts: Clash[] }) {
  return [r.published ?? r.text, ...r.conflicts.flatMap(c => [c.ours, c.theirs])].join("\n")
}

type ListResult = { rows: string[]; conflicts: Clash[] }
export function lists(base: string[] | null, ours: string[], theirs: string[], once: ListResult, again: ListResult) {
  const original = base?.join("\n") ?? ""
  for (const [r, left] of [[once, ours], [again, once.rows]] as const) {
    const choices = available({ text: r.rows.join("\n"), conflicts: r.conflicts })
    for (const id of [...left, ...theirs].join("\n").match(/[a-z]{3}/g) ?? []) {
      if (!original.includes(id)) assert.ok(choices.includes(id), id)
    }
  }
  return [once, again]
}

function publish(kind: Kind, input: Versions, path?: string) {
  const result = merge(kind, input)
  const peer = merge(kind, { ...input, ours: input.theirs, theirs: input.ours })
  assert.ok(result.text === peer.text, "Devices published different bytes")
  if (kind !== "json" && kind !== "canvas") assert.ok(!result.clashes.some(c => c.reason === "unsafe"))
  if (path) compare?.(kind, input, result, path)
  let text = result.text, shift = 0
  const clashes = result.clashes.map(c => {
    assert.ok(apply(result.text, c, "theirs") !== null, "A fresh incoming choice must apply")
    const chosen = apply(text, c, "ours")
    if (chosen === null) throw new Error("Cannot apply a fresh " + c.kind + " choice: " + JSON.stringify(c))
    const from = c.from + shift
    shift += chosen.length - text.length
    text = chosen
    return c.kind === "json" ? c : { ...c, ...locate(text, from, from + c.ours.length) }
  })
  return { published: result.text, text, clashes }
}

type File = { path: string; base: Buffer | null; ours: Buffer; theirs: Buffer }
export function mergeFile({ path, base, ours, theirs }: File) {
  const kind = path.endsWith(".md") ? "note" : path.endsWith(".txt") ? "text" : path.endsWith(".json") ? "json" : "lines"
  const input = { base: base?.toString() ?? null, ours: ours.toString(), theirs: theirs.toString() }
  if (kind === "note" && [input.base, input.ours, input.theirs].some(s => s?.includes("<!-- orbit-tasks:"))) {
    const [first, second] = [input.ours, input.theirs].sort() as [string, string]
    const clean = (s: string) => s.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n")
    const value: Draft = mergeTaskNotes(clean(input.base ?? ""), clean(first), clean(second), {
      path,
      mergeText: (...v: Three<string>) => mergeParts(v, "text", { steps: 0 }),
      mergeNote: (base: string | null, ours: string, theirs: string) => {
        const result = merge("note", { base, ours, theirs })
        return { text: result.text, conflicts: result.clashes }
      },
      matches: (a: string[], b: string[]) => align(a, b, { steps: 0 }).flatMap((j, i) => j < 0 ? [] : [[i, j]])
    })
    const bom = input.ours.startsWith("\uFEFF") ? "\uFEFF" : ""
    const show = (s: string) => input.ours.includes("\r\n") ? s.replaceAll("\n", "\r\n") : s
    const published = bom + show(value.text)
    const at = (i: number) => bom.length + show(value.text.slice(0, i)).length
    const conflicts = value.conflicts.map(c => ({ ...c, ...locate(published, at(c.from), at(c.to)) }))
    return { published, content: Buffer.from(published), conflicts }
  }
  const value = publish(kind, input, path)
  return { published: value.published, content: Buffer.from(value.text), conflicts: value.clashes.map(c => ({ ...c, base: c.base.replaceAll("\r\n", "\n"), ours: c.ours.replaceAll("\r\n", "\n"), theirs: c.theirs.replaceAll("\r\n", "\n") })) }
}

export function mergeText(base: string, ours: string, theirs: string) {
  const result = publish("text", { base, ours, theirs })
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
