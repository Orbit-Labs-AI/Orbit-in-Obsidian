import type { Act } from "./act.ts";
import { decoded, type Disk } from "./host.ts";
import type { PastAsk } from "./record.ts";
import type { Seen } from "./seen.ts";
import { Refusal } from "./schema.ts";

export type Pointer = [position: string, targets: [of: string, id: string][]];
export type Index = { readonly image: string; readonly newest: string; readonly oldest: string };
export const position = (act: Act) => act.at + "/" + act.act;
const newest = ([a]: Pointer, [b]: Pointer) => a > b ? -1 : a < b ? 1 : 0;

export class Directory {
  entries?: Pointer[];
  index: Index | undefined;
  #records?: Map<string, Pointer[]>;

  constructor(source: Pointer[] | Index) {
    if (Array.isArray(source)) this.entries = source;
    else this.index = source;
  }

  static of(acts: readonly Act[]): Directory {
    const entries: Pointer[] = [];
    for (const act of acts) if (act.do.length) entries.push([position(act), act.do.map(c => [c.in, c.id])]);
    return new Directory(entries.sort(newest));
  }

  save(fresh: Map<string, string>, name: () => string, limit: number): Pointer[] | Index {
    if (this.index) return this.index;
    const rows = this.entries!;
    if (rows.length <= limit) return rows;
    const image = name();
    fresh.set(image, JSON.stringify(rows));
    this.index = { image, newest: rows[0]![0], oldest: rows.at(-1)![0] };
    return this.index;
  }

  async select(local: Disk, records?: readonly string[]): Promise<Pointer[]> {
    if (!this.entries) {
      const entries = decoded(await local.read(this.index!.image));
      if (!Array.isArray(entries)) throw new Refusal("on-its-way", { en: "The history index is unavailable.", zh: "暂时无法读取历史索引。" });
      this.entries = entries;
    }
    if (!records) return this.entries;
    if (!this.#records) {
      this.#records = new Map();
      for (const entry of this.entries) for (const [, id] of entry[1]) {
        const found = this.#records.get(id);
        if (found) found.push(entry);
        else this.#records.set(id, [entry]);
      }
    }
    if (records.length === 1) return this.#records.get(records[0]!) ?? [];
    return [...new Set(records.flatMap(id => this.#records!.get(id) ?? []))].sort(newest);
  }
}

interface Run { key: string; directory: Directory; list?: Pointer[]; at: number }

export async function* page(local: Disk, files: Iterable<{ readonly directory?: Directory; readonly holds: Seen }>, ask: PastAsk) {
  if (ask.records?.length === 0) return;
  const queue: Run[] = [];
  for (const { directory, holds } of files) {
    if (!directory || ask.acts && !ask.acts.some(id => holds.has(id))) continue;
    const key = directory.index?.newest ?? directory.entries?.[0]?.[0];
    const oldest = directory.index?.oldest ?? directory.entries?.at(-1)?.[0];
    if (!key || ask.until && key < ask.until || ask.before && oldest && oldest >= ask.before) continue;
    queue.push({ key, directory, at: 0 });
  }
  queue.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  let last: string | undefined;
  while (queue.length) {
    const row = queue.pop()!;
    if (row.list) {
      if (last !== row.key) yield row.list[row.at]!;
      last = row.key;
      row.at++;
    } else {
      row.list = await row.directory.select(local, ask.records);
      if (ask.before) {
        let end = row.list.length;
        while (row.at < end) {
          const i = (row.at + end) >>> 1;
          if (row.list[i]![0] >= ask.before) row.at = i + 1;
          else end = i;
        }
      }
    }
    const key = row.list[row.at]?.[0];
    if (!key || ask.until && key < ask.until) continue;
    row.key = key;
    let lo = 0, hi = queue.length;
    while (lo < hi) {
      const at = (lo + hi) >>> 1;
      if (queue[at]!.key < key) lo = at + 1;
      else hi = at;
    }
    queue.splice(lo, 0, row);
  }
}
