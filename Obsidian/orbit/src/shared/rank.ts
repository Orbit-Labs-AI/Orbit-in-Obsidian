const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

function token(text: string): string {
  let encoded = ""
  for (let i = 0; i < text.length; i++) encoded += "1" + text.charCodeAt(i).toString(16).padStart(4, "0")
  return encoded + "01"
}

const long = 150
const mark = (id: string) => "H" + token(id.slice(-16))

export const knownRank = (rank: string) => /^(?!0{80}|z{80})[0-9A-Za-z]+$/.test(rank)

export function rankKey(rank: number | string | null | undefined, id: string): string {
  if (typeof rank === "string" && rank) return knownRank(rank) ? rank : "01" + token(id)
  const value = typeof rank === "number" && Number.isFinite(rank) ? rank : 0
  const data = new DataView(new ArrayBuffer(8))
  data.setFloat64(0, value || 0)
  const bits = data.getBigUint64(0)
  const ordered = value < 0 ? ~bits & 0xffffffffffffffffn : bits ^ 0x8000000000000000n
  return "V" + ordered.toString(16).padStart(16, "0") + "G" + token(id)
}

function validRank(rank: string): boolean {
  return /^[0-9A-Za-z]+$/.test(rank)
}

export function validGap(after: string | null, before: string | null) {
  if ((after !== null && !validRank(after)) || (before !== null && !validRank(before))) return false
  if (after !== null && before !== null && !(after < before)) return false
  if (before !== null) {
    const prefix = after ?? ""
    if (before.startsWith(prefix) && /^0+$/.test(before.slice(prefix.length))) return false
  }
  return true
}

function step(rank: string, by: 1 | -1): string {
  const edge = by > 0 ? "z" : "0"
  let end = rank.search(by > 0 ? /[^z]|$/ : /[^0]/) + 9
  const head = [...rank.slice(0, end).padEnd(end, "0")]
  while (head[--end] === edge) head[end] = by > 0 ? "0" : "z"
  head[end] = digits[digits.indexOf(head[end]!) + by]!
  return head.join("")
}

export function rankBetween(after: string | null, before: string | null, changeId: string): string {
  if (!changeId || !validGap(after, before)) throw new RangeError("Invalid rank interval")
  if (before === null) return (after === null || after < "n" ? "n00000000" : step(after, 1)) + mark(changeId)
  if (after === null) return step(before, -1) + mark(changeId)
  let prefix = "", high: string | null = before
  for (let i = 0; ; i++) {
    const low = digits.indexOf(after[i] ?? "0"), top = high === null ? digits.length : digits.indexOf(high[i]!)
    if (top - low > 1) return prefix + digits[(low + top) >> 1] + mark(changeId)
    prefix += digits[low]
    if (low !== top) high = null
  }
}

interface Ranked { readonly key: string; readonly rank: string }
export const rankAfter = (all: readonly Ranked[], changeId: string): string =>
  rankBetween(all.map(one => rankKey(one.rank, one.key)).reduce<string | null>((most, one) => most !== null && most > one ? most : one, null), null, changeId)

function spread<T extends Ranked>(rows: readonly T[], after: string | null, before: string | null) {
  const changes: { readonly row: T; readonly rank: string }[] = []
  for (const row of rows) {
    if (!validGap(after, before)) return null
    after = rankBetween(after, before, row.key)
    if (before !== null && after.length > long) return null
    changes.push({ row, rank: after })
  }
  return changes
}

export function moveInOrder<T extends Ranked>(all: readonly T[], from: number, to: number): readonly { readonly row: T; readonly rank: string }[] {
  const order = [...all], [moved] = order.splice(from, 1)
  if (!moved || from === to) return []
  order.splice(to, 0, moved)
  const at = order.indexOf(moved), place = (n: number) => order[n] ? rankKey(order[n].rank, order[n].key) : null
  for (let end = at + 1; ; end++) {
    const changes = spread(order.slice(at, end), place(at - 1), place(end))
    if (changes) return changes
  }
}
