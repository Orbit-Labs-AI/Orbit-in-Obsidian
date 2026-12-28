const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

function token(text: string): string {
  let encoded = ""
  for (let i = 0; i < text.length; i++) encoded += "1" + text.charCodeAt(i).toString(16).padStart(4, "0")
  return encoded + "01"
}

export function rankKey(rank: number | string | null | undefined, id: string): string {
  if (typeof rank === "string" && rank) return rank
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

export function rankBetween(after: string | null, before: string | null, changeId: string): string {
  if (!changeId || !validGap(after, before)) throw new RangeError("Invalid rank interval")
  let prefix = ""
  for (let i = 0; ; i++) {
    const low = digits.indexOf(after?.[i] ?? "0")
    const high = before === null ? digits.length : digits.indexOf(before[i]!)
    if (high - low > 1) return prefix + digits[(low + high) >> 1] + "H" + token(changeId)
    prefix += digits[low]
    if (low !== high) before = null
  }
}

interface Ranked { readonly key: string; readonly rank: string }
const COUNTED = /^n[0-9A-Za-z]{8}/
function behind(last: string | null, changeId: string): string {
  if (last === null || last < "n") return "n00000000H" + token(changeId)
  const count = COUNTED.exec(last)?.[0].slice(1)
  if (!count || /^z+$/.test(count)) return rankBetween(last, null, changeId)
  const at = count.search(/[^z]z*$/)
  return "n" + count.slice(0, at) + digits[digits.indexOf(count[at]!) + 1] + "0".repeat(count.length - at - 1) + "H" + token(changeId)
}
export const rankAfter = (all: readonly Ranked[], changeId: string): string =>
  behind(all.map(one => rankKey(one.rank, one.key)).reduce<string | null>((most, one) => most !== null && most > one ? most : one, null), changeId)

export function moveInOrder<T extends Ranked>(all: readonly T[], from: number, to: number): readonly { readonly row: T; readonly rank: string }[] {
  const order = [...all], [moved] = order.splice(from, 1)
  if (!moved || from === to) return []
  order.splice(to, 0, moved)
  const at = order.indexOf(moved), place = (n: number) => order[n] ? rankKey(order[n].rank, order[n].key) : null
  const changes = []
  let last = place(at - 1)
  const next = place(at + 1)
  if (next === null) return [{ row: moved, rank: behind(last, moved.key) }]
  if (validGap(last, next)) return [{ row: moved, rank: rankBetween(last, next, moved.key) }]
  for (const row of order.slice(at)) {
    const own = rankKey(row.rank, row.key)
    if (row !== moved && (last === null || own > last)) break
    last = behind(last, row.key)
    changes.push({ row, rank: last })
  }
  return changes
}
