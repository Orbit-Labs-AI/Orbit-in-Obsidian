import {createRequire} from "node:module"
import {after} from "node:test"
import type {Kind, Result, Versions} from "../../../src/shared/merge/index.ts"

const old = createRequire(import.meta.url)("../../../../orbit-sync/src/merge.js")
const names = { note:"x.md", text:"x.txt", lines:"x.js", json:"x.json", canvas:"x.canvas" }
const totals = new Map<string, number>()
const examples = new Map<string, string>()
const bytes = (s: string | null) => s === null ? null : Buffer.from(s)
type Record = { base: string; ours: string; theirs: string; pointer?: unknown }
const values = (records: Record[]) => JSON.stringify(records.map(c => [c.base, c.ours, c.theirs, c.pointer]))
const sorted = (s: string) => s.split("\n").filter(Boolean).sort().join("\n")

export function compare(kind: Kind, v: Versions, result: Result, path = names[kind]) {
  const input = {path, base:bytes(v.base), ours:bytes(v.ours), theirs:bytes(v.theirs)}
  const before = old.mergeFile(input)
  const was = before.content.toString(), now = result.text
  let reason = ""
  if (was !== now) {
    if (v.base === null) reason = "missing"
    else if (was.trim() === now.trim()) reason = "end"
    else if (was.replaceAll("\r", "") === now.replaceAll("\r", "")) reason = "CRLF"
    else if (sorted(was) === sorted(now)) reason = "order/spacing"
    else if (kind === "json" || kind === "canvas") reason = "structured"
    else if (!before.conflicts.length && !result.clashes.length) reason = "different clean text"
    else reason = result.clashes.length > before.conflicts.length ? "held" : "other choice"
  } else if (values(before.conflicts) !== values(result.clashes)) {
    reason = v.base === null ? "missing" : result.clashes.length > before.conflicts.length ? "extra record"
      : result.clashes.length < before.conflicts.length ? "fewer records" : "record bounds"
  }
  const key = kind + ":" + (reason || "same")
  totals.set(key, (totals.get(key) ?? 0) + 1)
  if (reason && !examples.has(key)) examples.set(key, JSON.stringify({base:v.base,ours:v.ours,theirs:v.theirs,was,now}).slice(0,900))
}

after(() => {
  console.log("comparison", JSON.stringify(Object.fromEntries(totals)))
  for (const [key, sample] of examples) console.log(key, sample)
})
