/** One row of a tree as it is drawn. `open` is null when nothing lies below it. */
export type Item<T> = {
  readonly row: T;
  readonly id: string;
  readonly level: number;
  readonly parent: string | null;
  readonly open: boolean | null;
  readonly position: number;
  readonly of: number;
};

/** The visible rows from top to bottom. No row is lost: one with an unknown parent, or in a circle, stands at the top. */
export function flatten<T>(rows: readonly T[], idOf: (row: T) => string, parentOf: (row: T) => string | null, closed: ReadonlySet<string>): Item<T>[] {
  const known = new Map(rows.map(row => [idOf(row), row]));
  const below = new Map<string | null, T[]>();
  for (const row of rows) {
    const parent = parentOf(row), key = parent !== null && parent !== idOf(row) && known.has(parent) ? parent : null;
    const list = below.get(key);
    if (list) list.push(row); else below.set(key, [row]);
  }
  const items: Item<T>[] = [], reached = new Set<string>();
  const walk = (list: readonly T[], parent: string | null, level: number, shown: boolean) => {
    const fresh = list.filter(row => !reached.has(idOf(row)));
    fresh.forEach((row, index) => {
      const id = idOf(row), kids = below.get(id), open = kids ? !closed.has(id) : null;
      reached.add(id);
      if (shown) items.push({ row, id, level, parent, open, position: index + 1, of: fresh.length });
      if (kids) walk(kids, id, level + 1, shown && open === true);
    });
  };
  walk(below.get(null) ?? [], null, 0, true);
  for (const row of rows) if (!reached.has(idOf(row))) walk([row], null, 0, true);
  return items;
}

export type Landing = { readonly index: number; readonly level: number; readonly parent: string | null; readonly before: string | null };

/** Where a row comes to stand when it is let go above the row at `index`; null where it lies already or inside itself. */
export function landing(items: readonly Item<unknown>[], moving: string, index: number, wish: number): Landing | null {
  const from = items.findIndex(item => item.id === moving), own = items[from];
  if (!own) return null;
  let end = from + 1;
  while (items[end] && items[end]!.level > own.level) end += 1;
  if (index > from && index < end) return null;
  const above = items[index === end ? from - 1 : index - 1], under = items[index === from ? end : index];
  const level = Math.max(under?.level ?? 0, Math.min(wish, above ? above.level + 1 : 0));
  let parent: string | null = null;
  if (level > 0) for (let at = index - 1; at >= 0; at -= 1) {
    if (at >= from && at < end || items[at]!.level !== level - 1) continue;
    parent = items[at]!.id;
    break;
  }
  const before = under?.level === level ? under.id : null;
  if ((index === from || index === end) && parent === own.parent) return null;
  return { index, level, parent, before };
}
