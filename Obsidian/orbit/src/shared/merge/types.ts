export type Kind = "note" | "text" | "lines" | "json" | "canvas"
export type Origin = "given" | "missing" | "unrelated"
export type Versions = { base: string | null; ours: string; theirs: string; unrelated?: boolean; tasks?: import("./old/tasks.ts").Tasks }
export type Pointer = (string | { id: string; title?: string })[]
export type Dispute = {
  kind: "text" | "frontmatter" | "json"
  base: string; ours: string; theirs: string
  from: number; to: number
  pointer?: Pointer
}
export type Clash = Dispute & {
  reason: "changed" | "deletion" | "unsafe" | "missing" | "unrelated" | "managed"
  repeat?: [number, number]
  quote: string; prefix: string; suffix: string; line: number
}
export type Draft = { text: string; conflicts: Dispute[] }
export type Result = { origin: Origin; text: string; clashes: Clash[]; steps: number }
export type Three<T> = [T, T, T]
export function each<T, U>([b, o, t]: Three<T>, f: (v: T, s: number) => U): Three<U> {
  return [f(b, 0), f(o, 1), f(t, 2)]
}
export const pick = <T>(b: T, o: T, t: T) => o === b || o === t ? 2 : t === b ? 1 : 0
export type Work = { steps: number; local: boolean }
export function style<T extends string | boolean>(v: Three<string>, work: Work, read: (s: string) => T) {
  const [base, a, b] = each(v, read)
  return work.local || a !== base && (b === base || a < b) ? a : b
}
export const newline = (v: Three<string>, work: Work) => style(v, work, s => s.endsWith("\n"))
export const ordered = (base: Iterable<string>, a: Iterable<string>, b: Iterable<string>) => new Set([...base, ...[...a, ...b].sort()])
