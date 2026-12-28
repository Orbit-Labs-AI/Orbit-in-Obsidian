import { each, pick, type Clash, type Dispute, type Draft, type Pointer, type Three, type Work } from "./types.ts"

type Value = null | string | number | boolean | Value[] | { [key: string]: Value }
type Entry = Value | undefined
const encode = (v: Entry) => JSON.stringify(v) ?? ""
const object = (v: Entry): v is Record<string, Value> => typeof v === "object" && v !== null && !Array.isArray(v)
const id = (v: Entry) => object(v) && (typeof v.id === "string" || typeof v.id === "number") ? String(v.id) : null

function decode(raw: string): Entry {
  try {
    const val: Value = JSON.parse(raw)
    const tokens = (s: string) => s.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s/g, "")
    if (tokens(raw).length !== tokens(encode(val)).length) return
    if (tokens(raw).match(/[-+\d.eE]+/g)?.some(n => /\d/.test(n) && String(Number(n)) !== n)) return
    return val
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error
  }
}

function format(value: Value, model: string) {
  const indent = /\n([ \t]+)\S/.exec(model)?.[1]
  return JSON.stringify(value, null, indent) + (model.endsWith("\n") ? "\n" : "")
}

function table(value: Entry) {
  if (!Array.isArray(value)) return
  const rows = new Map<string, Value>()
  for (const item of value) {
    const key = id(item)
    if (key === null || rows.has(key)) return
    rows.set(key, item)
  }
  return rows
}

function ordered(a: string[], b: string[]) {
  return new Set(a.length > b.length || a.length === b.length && encode(a) < encode(b) ? [...a, ...b] : [...b, ...a])
}

export function structured(raw: Three<string>, work: Work): Draft | null {
  const values = each(raw, v => v.trim() ? decode(v) : undefined)
  if (values.some((v, i) => v === undefined && (i || raw[0].trim()))) return null
  const conflicts: Dispute[] = []
  function join(input: Three<Entry>, pointer: Pointer): Entry {
    work.steps++
    const [base, a, b] = input, [was, x, y] = each(input, encode)
    const side = pick(was, x, y)
    if (side) return input[side]
    if (object(a) && object(b) && (base === undefined || object(base))) {
      const out = Object.create(null) as Record<string, Value>
      for (const k of ordered(Object.keys(a), Object.keys(b))) {
        const value = join(each(input, v => object(v) && Object.hasOwn(v, k) ? v[k] : undefined), [...pointer, k])
        if (value !== undefined) out[k] = value
      }
      return out
    }
    const [old, left, right] = each(input, table)
    if (left && right && (old || base === undefined)) {
      const list: Value[] = []
      for (const key of ordered([...left.keys()], [...right.keys()])) {
        const value = join([old?.get(key), left.get(key), right.get(key)], [...pointer, { id: key }])
        if (value !== undefined) list.push(value)
      }
      return list
    }
    conflicts.push({ kind: "json", from: 0, to: 0, pointer, base: was, ours: x, theirs: y })
    return work.local || (x && (!y || x < y)) ? a : b
  }
  const result = join(values, [])
  return result === undefined ? null : { text: format(result, raw[1]), conflicts }
}

export function jsonChoice(raw: string, clash: Clash, choice: string) {
  let node = decode(raw)
  if (node === undefined) return null
  const root: Record<string, Value> = { root: node }
  let parent: Record<string, Value> | Value[] = root, key = "root"
  for (const step of clash.pointer!) {
    if (typeof step === "string") {
      if (!object(node)) return null
      parent = node
      key = step
      node = Object.hasOwn(node, key) ? node[key] : undefined
    } else {
      if (!Array.isArray(node) || !table(node)) return null
      parent = node
      const i = node.findIndex(v => id(v) === step.id)
      key = String(i < 0 ? node.length : i)
      node = node[i]
    }
  }
  if (encode(node) !== clash.quote) return null
  const next = decode(choice)
  if (choice && next === undefined) return null
  if (Array.isArray(parent)) parent.splice(+key, 1, ...(next === undefined ? [] : [next]))
  else if (next === undefined) delete parent[key]
  else Object.defineProperty(parent, key, { value: next, enumerable: true })
  return root.root === undefined ? null : format(root.root, raw)
}
