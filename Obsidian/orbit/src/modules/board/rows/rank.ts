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
