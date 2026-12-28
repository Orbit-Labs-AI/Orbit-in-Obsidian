import { each, pick, type Three, type Work } from "./types.ts"

export const tokens = (text: string) => text.match(/\d+(?:[-./:,年月日号时点分]\d+)+[年月日号时分秒]?|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]\p{M}*|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\uff00-\uffef])[\p{L}\p{N}\p{M}_])+|[^\S\n]+|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?(?:\u200d\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)*|./gsu) ?? []
export const word = (s: string) => /[\p{L}\p{N}]/u.test(s)
export const words = (s: string) => tokens(s).filter(word)
export const end = (s: string, next?: string) => /^[。！？；\n]$/.test(s) || (/^[.!?;]$/.test(s) && /^\s/.test(next ?? ""))

type Link = { i: number; j: number; prev: Link | undefined }

export function align(a: string[], b: string[], work: Work) {
  const to = new Array<number>(a.length).fill(-1)
  let first = 0, x = a.length, y = b.length
  while (first < x && a[first] === b[first]) { to[first] = first; first++ }
  while (x > first && y > first && a[x - 1] === b[y - 1]) to[--x] = --y
  work.steps += a.length + b.length
  if (x === first || y === first) return to
  const places = new Map<string, number[]>(), tails: Link[] = []
  for (let j = y - 1; j >= first; j--) {
    const key = b[j]!, list = places.get(key)
    if (list) list.push(j)
    else places.set(key, [j])
  }
  let budget = Math.max(90000, 4 * (x + y))
  for (let i = first; i < x; i++) {
    const hits = places.get(a[i]!)
    if (!hits) continue
    if ((budget -= hits.length) < 0) return to
    work.steps += hits.length
    for (const j of hits) {
      let lo = 0, hi = tails.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (tails[mid]!.j < j) lo = mid + 1
        else hi = mid
      }
      if (tails[lo]?.j !== j) tails[lo] = { i, j, prev: tails[lo - 1] }
    }
  }
  for (let p = tails.at(-1); p; p = p.prev) to[p.i] = p.j
  return to
}

export function* gaps(to: number[], size: number) {
  let a = 0, b = 0
  for (let i = 0; i <= to.length; i++) {
    const j = to[i] ?? size
    if (j < 0) continue
    if (a < i || b < j) yield [a, i, b, j] as const
    a = i + 1
    b = j + 1
  }
}

export function link(a: string[], b: string[], work: Work, rows = false) {
  const positions = (v: string[]) => v.flatMap((s, i) => word(s) ? [i] : [])
  const x = positions(a), y = positions(b)
  const to = new Array<number>(a.length).fill(-1)
  align(x.map(i => a[i]!), y.map(j => b[j]!), work).forEach((j, i) => {
    if (j >= 0) to[x[i]!] = y[j]!
  })
  for (let [i, m, j, n] of gaps(to, b.length)) {
    if (rows && m - i > 1 && n - j > 1) {
      align(a.slice(i, m), b.slice(j, n), work).forEach((p, k) => { if (p >= 0) to[i + k] = j + p })
      continue
    }
    while (i < m && j < n && a[i] === b[j]) to[i++] = j++
    while (i < m && j < n && a[m - 1] === b[n - 1]) to[--m] = --n
  }
  return to
}

export function prose(input: Three<string>, work: Work) {
  const lists = each(input, tokens), [base, a, b] = lists
  const x = link(base, a, work), y = link(base, b, work)
  let out = "", piece = "", own = "", clash = false, failed = false, last = 0, gap = 0
  const finish = () => {
    out += failed ? own : piece
    clash ||= failed
    own = piece = ""
    last = gap = 0
    failed = false
  }
  let pos = [0, 0, 0]
  for (let i = 0; i <= base.length; i++) {
    const j = x[i] ?? a.length, k = y[i] ?? b.length
    if (j < 0 || k < 0) continue
    const at = [i, j, k]
    if (at.some((n, s) => n !== pos[s])) {
      const parts = each(lists, (v, s) => v.slice(pos[s], at[s]).join(""))
      const side = pick(...parts)
      failed ||= !side || !!(last && last !== side && gap < 2 && parts[1] !== parts[2])
      if (parts[1] !== parts[2]) { last = side; gap = 0 }
      piece += parts[side]
      own += parts[1]
    }
    const token = base[i] ?? ""
    piece += token
    own += token
    if (token.trim()) gap++
    if (end(token, base[i + 1])) finish()
    pos = [i + 1, j + 1, k + 1]
  }
  finish()
  return { text: out, clash }
}
