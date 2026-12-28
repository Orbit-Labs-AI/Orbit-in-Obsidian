import { each, pick, type Clash, type Dispute, type Draft, type Pointer, type Three, type Work } from "./types.ts"

type Value = null | string | number | boolean | Value[] | { [key: string]: Value }
type Entry = Value | undefined
const encode = (v: Entry) => JSON.stringify(v) ?? ""
const object = (v: Entry): v is Record<string, Value> => typeof v === "object" && v !== null && !Array.isArray(v)

function decode(raw: string): Entry {
  try {
    const val: Value = JSON.parse(raw)
    const tokens = (s: string) => s.replace(/"(?:[^"\\]|\\.)*"|(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?/g,
      (_, sign, whole, fraction = "", exponent = 0) => {
        if (!whole) return '""'
        const digits = (whole + fraction).replace(/^0+/, ""), mantissa = digits.replace(/0+$/, "")
        return digits ? sign + mantissa + "e" + (+exponent - fraction.length + digits.length - mantissa.length) : "0"
      }).replace(/\s/g, "")
    if (tokens(raw) !== tokens(encode(val))) return
    return val
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error
  }
}

function format(value: Value, model: string) {
  const indent = /\n([ \t]+)\S/.exec(model)?.[1]
  return JSON.stringify(value, null, indent) + (model.endsWith("\n") ? "\n" : "")
}

function table(value: Entry, ids = true) {
  if (!ids) return object(value) ? new Map(Object.entries(value)) : undefined
  if (!Array.isArray(value)) return
  const rows = new Map<string, Value>()
  for (const item of value) {
    if (!object(item) || !["string", "number"].includes(typeof item.id)) return
    const key = String(item.id)
    if (rows.has(key)) return
    rows.set(key, item)
  }
  return rows
}

function ordered(a: string[], b: string[]) {
  return new Set(a.length > b.length || a.length === b.length && encode(a) < encode(b) ? [...a, ...b] : [...b, ...a])
}

export function structured(raw: Three<string>, work: Work): Draft | null {
  const values = each(raw, decode)
  if (values.some((v, i) => v === undefined && (i || raw[0].trim()))) return null
  const conflicts: Dispute[] = []
  function join(input: Three<Entry>, pointer: Pointer): Entry {
    work.steps++
    const [base, a, b] = input, [was, x, y] = each(input, encode)
    const side = pick(was, x, y)
    if (side) return input[side]
    const ids = Array.isArray(a)
    const [old, left, right] = each(input, v => table(v, ids))
    if (left && right && (old || base === undefined)) {
      const out = new Map<string, Value>()
      for (const key of ordered([...left.keys()], [...right.keys()])) {
        const value = join([old?.get(key), left.get(key), right.get(key)], [...pointer, ids ? { id: key } : key])
        if (value !== undefined) out.set(key, value)
      }
      return ids ? [...out.values()] : Object.fromEntries(out)
    }
    conflicts.push({ kind: "json", from: 0, to: 0, pointer, base: was, ours: x, theirs: y })
    return work.local || (x && (!y || x < y)) ? a : b
  }
  return { text: format(join(values, [])!, raw[1]), conflicts }
}

export function jsonChoice(raw: string, clash: Clash, choice: string) {
  const path = clash.pointer!, next = decode(choice)
  if (choice && next === undefined) return null
  const stale = Symbol()
  function edit(node: Entry, i: number): Entry | typeof stale {
    const step = path[i]
    if (step === undefined) return encode(node) === clash.quote ? next : stale
    const ids = typeof step !== "string", fields = table(node, ids)
    if (!fields) return stale
    const key = ids ? step.id : step
    const value = edit(fields.get(key), i + 1)
    if (value === stale) return stale
    if (value === undefined) fields.delete(key)
    else fields.set(key, value)
    return ids ? [...fields.values()] : Object.fromEntries(fields)
  }
  const out = edit(decode(raw), 0)
  return out === undefined || out === stale ? null : format(out, raw)
}
