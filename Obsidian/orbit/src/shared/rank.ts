import { hash } from "./markdown/units.ts"

const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
/** As many signs as an operation takes for a rank; several that go into one gap together need two more. */
const most = 198

function token(text: string): string {
  let encoded = ""
  for (let i = 0; i < text.length; i++) encoded += "1" + text.charCodeAt(i).toString(16).padStart(4, "0")
  return encoded + "01"
}

/** Two devices that drop into the same gap apart from each other get two places. */
const mark = (id: string) => "H" + hash(id, 10) + "1"

export const knownRank = (rank: string) => /^(?!0*$|0{80}|z{80})[0-9A-Za-z]+$/.test(rank)
/** Whoever gives a rank from outside stays far enough from both ends that a place beside it is always known. */
export const givenRank = (rank: string) => knownRank(rank) && !/^(0{60}|z{60})/.test(rank)

export function rankKey(rank: number | string | null | undefined, id: string): string {
  if (typeof rank === "string" && rank) return knownRank(rank) ? rank : "01" + token(id)
  const value = typeof rank === "number" && Number.isFinite(rank) ? rank : 0
  const data = new DataView(new ArrayBuffer(8))
  data.setFloat64(0, value || 0)
  const bits = data.getBigUint64(0)
  const ordered = value < 0 ? ~bits & 0xffffffffffffffffn : bits ^ 0x8000000000000000n
  return "V" + ordered.toString(16).padStart(16, "0") + "G" + token(id)
}

function hasGap(after: string | null, before: string | null) {
  if (after !== null && before !== null && !(after < before)) return false
  const prefix = after ?? ""
  return before === null || !before.startsWith(prefix) || !/^0*$/.test(before.slice(prefix.length))
}

function step(rank: string, by: 1 | -1): string {
  const edge = by > 0 ? "z" : "0"
  let end = rank.search(by > 0 ? /[^z]|$/ : /[^0]/) + 9
  const head = [...rank.slice(0, end).padEnd(end, "0")]
  while (head[--end] === edge) head[end] = by > 0 ? "0" : "z"
  head[end] = digits[digits.indexOf(head[end]!) + by]!
  return head.join("")
}

/** A place between two ranks; null where they are the same or leave no room. */
export function rankBetween(after: string | null, before: string | null, changeId: string): string | null {
  if (!changeId || [after, before].some(rank => rank !== null && !/^[0-9A-Za-z]+$/.test(rank))) throw new RangeError("Invalid rank interval")
  if (!hasGap(after, before)) return null
  if (before === null) return (after === null || after < "n" ? "n00000000" : step(after, 1)) + mark(changeId)
  if (after === null) return step(before, -1) + mark(changeId)
  let prefix = "", high: string | null = before
  for (let i = 0; ; i++) {
    const low = digits.indexOf(after[i] ?? "0"), top = high === null ? digits.length : digits.indexOf(high[i]!)
    if (top - low > 1) {
      const rank = prefix + digits[(low + top) >> 1] + mark(changeId)
      return rank.length > most ? null : rank
    }
    prefix += digits[low]
    if (low !== top) high = null
  }
}

interface Ranked { readonly key: string; readonly rank: string }
export const rankAfter = (all: readonly Ranked[], changeId: string): string =>
  rankBetween(all.map(one => rankKey(one.rank, one.key)).reduce<string | null>((most, one) => most !== null && most > one ? most : one, null), null, changeId)!

/**
 * The rank with which one of these, which stand in order, goes to another place; null where the two beside it leave no room.
 * It is the only one that is written: a new rank for a neighbour would take back a move that somebody else makes at the same time.
 */
export function rankIn(all: readonly Ranked[], from: number, to: number): string | null {
  const rest = all.filter((_, at) => at !== from), place = (at: number) => rest[at] ? rankKey(rest[at].rank, rest[at].key) : null
  return rankBetween(place(to - 1), place(to), all[from]!.key)
}

/** A place of its own for each of several that go into one gap together, in their order. */
export const ranksFrom = (rank: string, count: number): readonly string[] =>
  count === 1 ? [rank] : Array.from({ length: count }, (_, at) => rank + digits[Math.floor(at / 61)] + digits[at % 61 + 1])
