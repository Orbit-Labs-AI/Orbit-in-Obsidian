import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { performance } from "node:perf_hooks"
import { parse, reparse } from "../../../src/shared/markdown/parser.ts"

import { cost } from "./samples.ts"
import type { MarkdownTree } from "../../../src/shared/markdown/tree.ts"

const cwd = new URL("../../../../../", import.meta.url)
const names = execFileSync("git", ["ls-files", "-z", "*.md"], { cwd, encoding: "utf8", timeout: 30000 })
  .split("\0")
  .filter(Boolean)
let corpus = ""
for (const name of names) {
  corpus += readFileSync(new URL(name, cwd), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "") + "\n\n"
  if (corpus.length >= 1_000_000) break
}
if (!corpus) throw new Error("No tracked Markdown for the benchmark")
corpus = corpus.repeat(Math.ceil(1_000_000 / corpus.length))
function measure(count: number, run: (iteration: number) => MarkdownTree) {
  const values = []
  for (let i = 0; i < count; i++) {
    const time = performance.now()
    const tree = run(i)
    values.push(performance.now() - time)
    if (!cost(tree).blocks) throw new Error("No work")
  }
  values.sort((a, b) => a - b)
  return { medianMs: +values[count >> 1]!.toFixed(3), p90Ms: +values[Math.floor(count * 0.9)]!.toFixed(3) }
}
for (const size of [20_000, 1_000_000]) {
  const text = corpus.slice(0, size)
  const tree = parse(text)
  const mid = text.indexOf(" ", size >> 1)
  const edit = (i: number) => reparse(tree, { from: mid, to: mid, insert: String.fromCharCode(65 + (i % 26)) })
  const inputs = Array.from(
    { length: size === 20_000 ? 61 : 11 },
    (_, i) => text.slice(0, -2) + String(i).padStart(2, "0"),
  )
  console.log({
    utf16: size,
    bytes: Buffer.byteLength(text),
    blocks: cost(tree).blocks,
    cold: measure(inputs.length, (i) => parse(inputs[i]!)),
    key: measure(31, edit),
    editWork: cost(edit(0)),
  })
}
