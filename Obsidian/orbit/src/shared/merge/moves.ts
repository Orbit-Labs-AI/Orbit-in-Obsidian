import { gaps, link, word } from "./align.ts"
import { join, read, type Row } from "./rows.ts"
import { each, type Three, type Work } from "./types.ts"

type Piece = { v: Three<string> }
type Move = { row: Row; piece: number; at: number }

function block(row: Row, end = row.index + 1) {
  const rows = row.source
  while (end < rows.length && !rows[end]!.text.trim()) end++
  return rows.slice(row.index, end)
}

function index(groups: Row[][]) {
  const unique = new Map<string, Row | null>()
  for (const rows of groups) for (const row of rows) {
    if (word(row.text)) unique.set(row.text, unique.has(row.text) ? null : row)
  }
  return unique
}

export function moves(pieces: Piece[], note: boolean, work: Work) {
  const sets = pieces.map(p => each(p.v, (s, side) => read(s, side, note)))
  const visible = sets.map(v => each(v, rows => rows.filter(r => r.text.trim())))
  const base = index(visible.map(v => v[0]))
  const inOrder = (side: 1 | 2) => visible.every((v, piece) => {
    let last = -1
    for (const row of v[side]) {
      const r = base.get(row.text)
      if (!r) continue
      if (r.source !== sets[piece]![0] || r.index < last) return false
      last = r.index
    }
    return true
  })
  if (inOrder(1) && inOrder(2)) return sets

  const track = (side: 1 | 2) => {
    const rewrapped: { before: Row[]; after: Row[] }[] = []
    const unique = index(visible.map(v => v[side]))
    const moved = new Map<Row, Move>(), peer = new Map<Row, Row[]>()
    for (const [piece, v] of visible.entries()) {
      const old = v[0], fresh = v[side]
      const to = link(old.map(r => r.text), fresh.map(r => r.text), work)
      const match = (r: Row, j: number, limit: number) => {
        const q = fresh[j]!
        let end = j + 1
        while (end < limit && fresh[end]!.rank > q.rank) end++
        peer.set(r, block(q, fresh[end - 1]!.index + 1))
      }
      for (const [i, j] of to.entries()) if (j >= 0) match(old[i]!, j, j + 1)
      for (const [i, m, j, n] of gaps(to, fresh.length)) {
        if (i === m) {
          for (let k = j; k < n; k++) {
            const row = fresh[k]!, r = base.get(row.text)
            if (r && !r.literal && r.kind !== "|" && !row.literal && unique.get(row.text)) moved.set(r, { row, piece, at: i })
          }
          const prev = old[i - 1]
          if (prev?.kind && prev.rank < fresh[j]!.rank) match(prev, j - 1, n)
        } else if (j === n) {
          for (let k = i; k < m; k++) peer.set(old[k]!, [])
        } else if (m - i === n - j) {
          for (let k = i; k < m; k++) match(old[k]!, j + k - i, j + k - i + 1)
        } else {
          const before = old.slice(i, m), after = fresh.slice(j, n)
          const plain = (rows: Row[]) => rows.every((r, k) => !r.kind && !r.literal && r.index === rows[0]!.index + k)
          if (plain(before) && plain(after)) rewrapped.push({ before, after })
          else if (m === i + 1) match(old[i]!, j, n)
        }
      }
    }
    for (const r of moved.keys()) if (peer.get(r)?.length !== 0) moved.delete(r)
    return { moved, peer, rewrapped }
  }

  const a = track(1), b = track(2)
  for (const [own, other] of [[a, b], [b, a]] as const) {
    for (const { before, after } of own.rewrapped) {
      const first = other.moved.get(before[0]!)?.row
      if (!first || !before.every((r, k) => other.moved.has(r) && other.moved.get(r)!.row === first.source[first.index + k] && !own.moved.has(r))) continue
      for (const r of before) own.peer.set(r, [])
      own.peer.set(before.at(-1)!, block(after[0]!, after.at(-1)!.index + 1))
    }
    for (const [r, { row, piece, at }] of own.moved) {
      if (other.moved.has(r)) continue
      const old = visible[piece]![0], prev = old[at - 1]
      if (old[at - 2] !== r || !prev || !other.moved.has(prev)) continue
      const q = own.peer.get(prev)?.[0]
      if (!q || q.text !== prev.text || q.index >= row.index) continue
      own.moved.delete(r)
      own.moved.set(prev, { row: q, piece, at: at - 2 })
    }
  }
  const edits = new Map<Row, string>()
  const remove = (rows: Row[]) => { for (const r of rows) edits.set(r, "") }
  for (const r of new Set([...a.moved.keys(), ...b.moved.keys()])) {
    const left = a.moved.get(r), right = b.moved.get(r)
    if (left && right) {
      const first = left.piece < right.piece || left.piece === right.piece && left.at <= right.at
      remove(block((first ? right : left).row))
    } else {
      const target = (left ?? right)!.row, rows = (left ? b : a).peer.get(r)
      if (!rows || rows.some(q => q.literal || edits.has(q))) continue
      if (join(rows) === join(block(r))) continue
      if (!rows.length) remove(block(target))
      else edits.set(target, join(rows.slice(0, rows.findLastIndex(q => q.text.trim()) + 1)))
      remove(rows)
    }
    remove(block(r))
  }
  if (edits.size) for (const v of sets) {
    for (const [side, rows] of v.entries()) if (rows.some(r => edits.has(r))) {
      const value = rows.map(r => edits.get(r) ?? r.text).join("")
      v[side] = read(value, side, note)
    }
  }
  return sets
}
