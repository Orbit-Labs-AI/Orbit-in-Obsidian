import { align } from "../align.ts"
import { mergeText } from "../text.ts"
import { each, type Draft, type Three, type Work } from "../types.ts"

type Task = { start: number; data: { id: string; createdAt?: string; createdBy?: string } }
type Context = ReturnType<typeof context>
type Codec = {
  readNote(text: string): { tasks: Task[] } | null
  withoutTask(text: string, task: Task): string
  mergeTaskNotes(...args: [...Three<string>, Context]): Draft | null
  mergeIntoNote(raw: string, move: { base: Task; other: Task; keeps: string }, options: Context): Draft | null
}
export type Tasks = { path: string; codec: Codec }

export function context(path: string, work: Work, note?: (v: Three<string>) => Draft | null) {
  return {
    path,
    matches: (a: string[], b: string[]) => align(a, b, work).flatMap((j, i) => j < 0 ? [] : [[i, j]]),
    mergeText: (...v: Three<string>) => mergeText(v, "text", work),
    mergeNote: (...v: Three<string>) => note?.(v) ?? mergeText(v, "lines", work)
  }
}

export function follow(codec: Codec, input: Three<string>, current: string, text: string, path: string, mover: "ours" | "theirs") {
  const read = (s: string) => new Map(codec.readNote(s)?.tasks.map(task => [task.data.id, task]))
  const [before, away, here] = each(input, read)
  const removed: [number, number][] = [], conflicts: Draft["conflicts"] = []
  for (const [id, base] of before) {
    const other = here.get(id), task = read(current).get(id), moved = read(text).get(id)
    if (away.has(id) || !other || !task || !moved || moved.data.createdAt !== base.data.createdAt || moved.data.createdBy !== base.data.createdBy) continue
    const rest = codec.withoutTask(current, task)
    if (!codec.readNote(rest)) continue
    const joined = codec.mergeIntoNote(text, { base, other, keeps: mover === "ours" ? "here" : "other" }, context(path, { steps: 0, local: true }))
    if (!joined) continue
    removed.push([task.start, current.length - rest.length])
    current = rest
    text = joined.text
    for (const c of joined.conflicts) conflicts.push(c)
  }
  return removed.length ? { old: current, text, removed, conflicts } : null
}
