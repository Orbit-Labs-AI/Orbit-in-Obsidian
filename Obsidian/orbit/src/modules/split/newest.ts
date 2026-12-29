import type { ListRow } from "../../contracts/split.ts";

const DATED_NAME = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_.-])/;
const DATE_CACHE = new Map<string, string | null>();

export function dateKey(name: string): string | null {
  if (name.length < 7) return null;
  const first = name.charCodeAt(0);
  if (first < 48 || first > 57) return null;
  const cached = DATE_CACHE.get(name);
  if (cached !== undefined) return cached;
  const match = DATED_NAME.exec(name);
  const key = match ? `${match[1]}${match[2] ?? match[4] ?? match[6]}${match[3] ?? match[5] ?? "00"}` : null;
  if (DATE_CACHE.size >= 8192) DATE_CACHE.clear();
  DATE_CACHE.set(name, key);
  return key;
}

export function newestFirst<T extends ListRow>(rows: readonly T[]): readonly T[] {
  if (rows.length < 2) return rows;
  const groups: readonly { slots: number[]; keys: string[]; sorted: boolean }[] = [
    { slots: [], keys: [], sorted: true },
    { slots: [], keys: [], sorted: true },
  ];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const key = dateKey(row.name);
    if (key === null) continue;
    const group = groups[row.folder ? 0 : 1]!;
    if (group.sorted && group.keys.length && group.keys[group.keys.length - 1]! < key) group.sorted = false;
    group.slots.push(i);
    group.keys.push(key);
  }
  if (groups[0]!.sorted && groups[1]!.sorted) return rows;
  const out = rows.slice();
  for (const { slots, keys, sorted } of groups) {
    if (sorted || slots.length < 2) continue;
    const ordered = slots
      .map((_, index) => index)
      .sort((a, b) => (keys[a] === keys[b] ? a - b : keys[a]! < keys[b]! ? 1 : -1))
      .map(index => out[slots[index]!]!);
    for (let i = 0; i < slots.length; i += 1) out[slots[i]!] = ordered[i]!;
  }
  return out;
}
