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
      for (const [i, j] of to.entries()) if (j >= 0) peer.set(old[i]!, block(fresh[j]!))
      for (const [i, m, j, n] of gaps(to, fresh.length)) {
        const after: Row[] = []
        for (let k = j; k < n; k++) {
          const row = fresh[k]!, r = base.get(row.text)
          if (!r || r.literal || r.kind === "|" || row.literal || !unique.get(row.text)) after.push(row)
          else if (i === m) moved.set(r, { row, piece, at: i })
        }
        if (i === m) {
          const prev = old[i - 1]
          if (prev?.kind && prev.rank < fresh[j]!.rank) {
            let end = j + 1
            while (end < n && fresh[end]!.rank > prev.rank) end++
            peer.set(prev, block(fresh[j - 1]!, fresh[end - 1]!.index + 1))
          }
          continue
        }
        const before = old.slice(i, m)
        if (!after.length) {
          for (const r of before) peer.set(r, [])
        } else if (before.length === after.length) {
          for (const [i, r] of before.entries()) peer.set(r, block(after[i]!))
        } else {
          const plain = (rows: Row[]) => rows.every((r, k) => !r.kind && !r.literal && r.index === rows[0]!.index + k)
          if (plain(before) && plain(after)) rewrapped.push({ before, after })
          else if (before.length === 1) {
            const q = after[0]!
            let end = 1
            while (end < after.length && after[end]!.rank > q.rank && after[end]!.index === q.index + end) end++
            peer.set(before[0]!, block(q, after[end - 1]!.index + 1))
          }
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
  const edits = new Map<Row, string>(), removed = new Set<Row>()
  const unchanged = new Map<Row, Row[]>()
  const remove = (rows: Row[]) => { for (const r of rows) removed.add(r) }
  const render = (r: Row) => removed.has(r) ? "" : edits.get(r) ?? r.text
  const moved = new Set([...a.moved.keys(), ...b.moved.keys()])
  for (const r of [...moved].sort((x, y) => y.rank - x.rank)) {
    const left = a.moved.get(r), right = b.moved.get(r)
    if (left && right) {
      const first = left.piece < right.piece || left.piece === right.piece && left.at <= right.at
      remove(block((first ? right : left).row))
    } else {
      const target = (left ?? right)!.row, rows = (left ? b : a).peer.get(r)
      if (!rows || removed.has(target) || edits.has(target) || rows.some(q => q.literal)) continue
      const original = block(r)
      if (join(rows) === join(original)) {
        unchanged.set(target, [...original, ...rows])
        continue
      }
      if (!rows.length) remove(block(target))
      else {
        let end = rows.length
        while (end && !rows[end - 1]!.text.trim()) end--
        edits.set(target, rows.slice(0, end).map(render).join(""))
      }
      for (const row of rows) {
        const copies = unchanged.get(row)
        if (copies) remove(copies)
      }
      remove(rows)
    }
    remove(block(r))
  }
  if (removed.size) for (const v of sets) {
    for (const [side, rows] of v.entries()) if (rows.some(r => removed.has(r) || edits.has(r))) {
      const value = rows.map(render).join("")
      v[side] = read(value, side, note)
    }
  }
  return sets
}
