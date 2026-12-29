import { closeSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { createContext, runInContext } from "node:vm"
import { compareNote, examples, fixture } from "./compare.ts"
import { generated } from "./samples.ts"

import type { Projection } from "./compare.ts"

type Point = { line: number; offset: number }
type Positioned = { position: { start: Point; end: Point } }
type Ref = Positioned & ({ original: string } | { tag: string })
type Metadata = {
  sections?: (Positioned & { type: string; id?: string })[]
  listItems?: (Positioned & { parent: number; task?: string; id?: string })[]
  headings?: (Positioned & { level: number; heading: string })[]
  links?: Ref[]
  embeds?: Ref[]
  tags?: Ref[]
}

function worker(archive: string) {
  const file = openSync(archive, "r")
  function read(position: number, length: number) {
    const bytes = Buffer.alloc(length)
    if (readSync(file, bytes, 0, length, position) !== length) throw new Error("Incomplete application archive")
    return bytes
  }
  try {
    const head = read(0, 16)
    const files = JSON.parse(read(16, head.readUInt32LE(12)).toString()).files
    const script = files["worker.js"]
    return read(8 + head.readUInt32LE(4) + Number(script.offset), script.size).toString()
  } finally {
    closeSync(file)
  }
}

const [archive, command, seed = "42", count = "1000"] = process.argv.slice(2)
if (!archive || !command || !["--record", "--compare"].includes(command)) {
  throw new Error("Usage: node record.ts PATH_TO_OBSIDIAN_ASAR --record | --compare [seed] [count]")
}
let answer: Metadata | undefined
const self = {
  postMessage: (value: Metadata) => {
    answer = value
  },
}
function readAnswer() {
  if (!answer) throw new Error("Missing metadata from Obsidian worker")
  return answer
}
let warnings = 0
const context = createContext({
  self,
  console: { ...console, warn: () => warnings++ },
  TextEncoder,
  TextDecoder,
  URL,
  setTimeout,
  clearTimeout,
})
runInContext(worker(archive), context)
const ask = runInContext("typeof onmessage === 'function' ? onmessage : self.onmessage", context)
function expected(text: string): Projection {
  answer = undefined
  ask({ data: { metadataCache: new TextEncoder().encode(text).buffer } })
  const { sections = [], listItems = [], headings = [], links = [], embeds = [], tags = [] } = readAnswer()
  const raw = (token: Ref): [number, string] => [
    token.position.start.offset + (text.charCodeAt(0) === 0xfeff ? 1 : 0),
    "original" in token ? token.original : token.tag,
  ]
  const sourceSections = sections.filter(
    ({ type, position }) => !(["text", "element"].includes(type) && position.start.offset === position.end.offset),
  )
  return {
    sections: sourceSections.map((s) => [s.type, s.position.start.line, s.position.end.line, s.id ?? null]),
    items: listItems.map((i) => [i.position.start.line, i.parent < 0 ? null : i.parent, i.task ?? null, i.id ?? null]),
    headings: headings.map((h) => [h.position.start.line, h.level, h.heading]),
    links: links.map(raw),
    embeds: embeds.map(raw),
    tags: tags.map(raw),
  }
}

if (command === "--record") {
  const lines = examples.map(({ name, text }) => "  " + JSON.stringify({ name, text, ...expected(text) }))
  writeFileSync(fixture, "[\n" + lines.join(",\n") + "\n]\n")
} else {
  let differences = 0,
    files = 0,
    samples = 0
  const exceptions = new Map<string, number>()
  function compare(name: string, text: string) {
    const { expected: oracle, actual: parsed } = compareNote(text, expected(text), (reason) =>
      exceptions.set(reason, (exceptions.get(reason) ?? 0) + 1),
    )
    for (const key of Object.keys(oracle) as (keyof Projection)[]) {
      const a = oracle[key],
        b = parsed[key]
      let i = 0
      while (i < Math.max(a.length, b.length) && JSON.stringify(a[i]) === JSON.stringify(b[i])) i++
      if (i === Math.max(a.length, b.length)) continue
      const at = Number((a[i] ?? b[i])![key === "sections" ? 1 : 0])
      const line = ["links", "embeds", "tags"].includes(key) ? text.slice(0, at).split(/\r\n?|\n/).length - 1 : at
      const excerpt = text
        .split(/\r\n?|\n/)
        .slice(Math.max(0, line - 1), line + 4)
        .join("\n")
      differences++
      if (differences <= 15)
        console.log(JSON.stringify({ name, key, expected: a[i], actual: b[i], excerpt: excerpt.slice(0, 260) }))
      return
    }
  }
  for (const { name, text } of examples) compare(name, text)
  const cwd = new URL("../../../../../", import.meta.url)
  const paths = execFileSync("git", ["ls-files", "-z", "*.md"], { cwd, encoding: "utf8", timeout: 30000 })
  for (const path of paths.split("\0").filter(Boolean)) {
    compare(path, readFileSync(new URL(path, cwd), "utf8"))
    files++
  }
  console.log({ examples: examples.length, files, differences })
  for (const text of generated(Number(seed), Number(count))) compare(seed + ":" + samples++, text)
  console.log({ samples, differences, workerWarnings: warnings, exceptions: Object.fromEntries(exceptions) })
  if (differences) process.exitCode = 1
}
