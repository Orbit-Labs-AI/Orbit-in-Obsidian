import type { DeletedPlace, Task } from "../../contracts/task.ts"

const endsOf = (row: Pick<Task, "parent"> & Partial<Pick<Task, "prerequisites">>): string[] =>
  [...row.parent ? [row.parent] : [], ...(row.prerequisites ?? []).filter(key => key.startsWith("task:"))]

/**
 * Who can say something about whom: along parents, parts and prerequisites, through deleted tasks as well.
 * What the board tells of a task depends on nobody outside its kin, so a change is read again for the kin of what changed and for nobody else.
 */
export class Kin {
  #rows: readonly Task[]
  readonly #byKey = new Map<string, Task>()
  readonly #deleted: ReadonlyMap<string, DeletedPlace>
  readonly #namedBy = new Map<string, Set<string>>()

  constructor(rows: readonly Task[], deleted: ReadonlyMap<string, DeletedPlace>) {
    this.#rows = rows
    this.#deleted = deleted
    for (const [key, place] of deleted) this.#name(key, endsOf(place))
    for (const row of rows) this.#put(row)
  }

  /** All that is to be read again when `now` takes the place of `before`; undefined for rows that are not the ones known here. */
  follow(before: readonly Task[], now: readonly Task[]): ReadonlySet<string> | undefined {
    if (before !== this.#rows) return undefined
    const near = new Set<string>(), came: Task[] = [], went: Task[] = []
    let i = 0, j = 0
    while (i < before.length || j < now.length) {
      const old = before[i], row = now[j]
      if (old === row) { i++; j++; continue }
      const known = row && this.#byKey.has(row.key)
      if (old && (!row || known)) { went.push(old); i++ }
      if (row && (!old || !known || old.key === row.key)) { came.push(row); j++ }
    }
    for (const row of went) {
      this.#byKey.delete(row.key)
      for (const end of endsOf(row)) { near.add(end); this.#namedBy.get(end)?.delete(row.key) }
      near.add(row.key)
    }
    for (const row of came) { near.add(row.key); this.#put(row) }
    this.#rows = now
    for (const key of near) {
      const row = this.#byKey.get(key) ?? this.#deleted.get(key)
      if (row) for (const end of endsOf(row)) near.add(end)
      for (const one of this.#namedBy.get(key) ?? []) near.add(one)
    }
    return near
  }

  #put(row: Task): void {
    this.#byKey.set(row.key, row)
    this.#name(row.key, endsOf(row))
  }
  #name(key: string, ends: readonly string[]): void {
    for (const end of ends) {
      const all = this.#namedBy.get(end)
      if (all) all.add(key)
      else this.#namedBy.set(end, new Set([key]))
    }
  }
}
