import { digest, type Act } from "./act.ts";
import { decoded, type Disk } from "./host.ts";
import type { PastAsk } from "./record.ts";
import type { Seen } from "./seen.ts";

export type Pointer = [position: string, targets: [of: string, id: string][]];
export type Index = { readonly image: string; readonly newest: string; readonly oldest: string; readonly sum: string; readonly members: string };
export const position = (act: Act) => act.at + "/" + act.act;
const newest = ([a]: Pointer, [b]: Pointer) => a > b ? -1 : a < b ? 1 : 0;

function bits(id: string, width: number): number[] {
  const hash = digest(id);
  return [0, 6, 12].map(i => parseInt(hash.slice(i, i + 6), 36) % (width * 8));
}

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

  save(fresh: { set(key: string, value: string): unknown }, name: () => string, limit: number): Pointer[] | Index {
    if (this.index) return this.index;
    const rows = this.entries!;
    if (rows.length <= limit) return rows;
    const image = name(), text = JSON.stringify(rows), filter = new Uint8Array(rows.length);
    for (const [, targets] of rows) for (const [, id] of targets) for (const bit of bits(id, filter.length)) {
      filter[bit >>> 3] = filter[bit >>> 3]! | 1 << (bit & 7);
    }
    const members = Array.from(filter, byte => String.fromCharCode(byte)).join("");
    fresh.set(image, text);
    this.index = { image, newest: rows[0]![0], oldest: rows.at(-1)![0], sum: digest(text), members };
    return this.index;
  }

  async select(local: Disk, records: readonly string[] | undefined, repair: () => Promise<Directory | undefined>): Promise<Pointer[]> {
    if (!this.entries) {
      const { image, sum, members } = this.index!;
      if (members && records && !records.some(id => bits(id, members.length).every(bit => members.charCodeAt(bit >>> 3) & 1 << (bit & 7)))) return [];
      const text = await local.read(image);
      const entries = text && digest(text) === sum && decoded(text);
      if (!Array.isArray(entries)) {
        const recovered = await repair();
        if (!recovered?.entries) return [];
        this.entries = recovered.entries;
      } else this.entries = entries;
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

interface Run { name: string; key: string; directory: Directory; list?: Pointer[]; at: number }

export async function* page(local: Disk, files: ReadonlyMap<string, { readonly directory?: Directory; readonly holds: Seen }>, ask: PastAsk, recover: (name: string) => Promise<Directory | undefined>) {
  if (ask.records?.length === 0) return;
  const queue: Run[] = [];
  for (const [name, { directory, holds }] of files) {
    if (!directory || ask.acts && !ask.acts.some(id => holds.has(id))) continue;
    const key = directory.index?.newest ?? directory.entries?.[0]?.[0];
    const oldest = directory.index?.oldest ?? directory.entries?.at(-1)?.[0];
    if (!key || ask.until && key < ask.until || ask.before && oldest && oldest >= ask.before) continue;
    queue.push({ name, key, directory, at: 0 });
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
      row.list = await row.directory.select(local, ask.records, () => recover(row.name));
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
