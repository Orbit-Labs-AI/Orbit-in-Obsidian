import { slot } from "../slot.ts";
import type { Work } from "../work.ts";
import { splitId, type Change } from "./act.ts";
import { targetKey } from "./erase.ts";
import type { Log } from "./log.ts";
import { PRIVATE_FILE_RETENTION_MS, type FileRemoval } from "./private.ts";
import type { AnyCollection } from "./record.ts";
import { collectPrivateFiles, PRIVATE_FILE, type Type } from "./schema.ts";
import { Seen, type Order } from "./seen.ts";
import { GONE, ORDER, Table, type Row } from "./table.ts";

type FileFields = ReadonlyMap<string, Type<any>>;
const fieldOf = (path: string) => path.split("/", 1)[0]!;

function collectPath(fields: FileFields, path: string, value: unknown, out: Set<string>): void {
  if (value === null || value === undefined || path === GONE || path.startsWith(ORDER)) return;
  const slash = path.indexOf("/"), raw = fields.get(slash < 0 ? path : path.slice(0, slash));
  if (!raw) return;
  if (slash < 0) return collectPrivateFiles(raw, value, out);
  const type = raw.maybe && raw.of ? raw.of : raw, member = path.slice(slash + 1);
  if (type.names?.privateFile && PRIVATE_FILE.test(member)) out.add(member);
  if (type.plain && value === true) { if (type.of?.privateFile && PRIVATE_FILE.test(member)) out.add(member); }
  else if (type.of) collectPrivateFiles(type.of, value, out);
}

export function collectChangePrivateFiles(fields: FileFields, change: Change, out: Set<string>): void {
  for (const [path, value] of Object.entries(change.set)) collectPath(fields, path, value, out);
}

export function collectRowPrivateFiles(table: Table, row: Row, fields: FileFields, out: Set<string>): void {
  const shown = table.get(row.id) ?? table.deleted(row.id);
  if (shown) for (const [name, type] of fields) collectPrivateFiles(type, (shown as Record<string, unknown>)[name], out);
  for (const [path, heads] of row.heads) for (const head of heads) collectPath(fields, path, head.value, out);
}

function trashedAt(table: Table, row: Row): number | undefined {
  if (table.fate(row.id) !== "deleted" || row.holes?.size) return;
  const times = (row.heads.get(GONE) ?? []).map(h => h.stamp.at ? Date.parse(h.stamp.at) : NaN);
  return times.length && times.every(Number.isFinite) ? Math.max(...times) : undefined;
}

/** What the store shows of itself. */
export interface Shelf {
  readonly log: Log;
  readonly work: Work;
  readonly stop: AbortSignal;
  readonly tables: ReadonlyMap<string, Table>;
  readonly schemas: ReadonlyMap<string, AnyCollection>;
  readonly fileColumns: ReadonlyMap<string, { readonly of: AnyCollection; readonly fields: FileFields }>;
  isHeld(name: string): boolean;
  order(): Order;
  now(): number;
  /** True while every private act that reached this device stands in the records. */
  whole(): boolean;
  /** Another one after each private act; nothing while one is being written. */
  mark(): number | undefined;
  unreadable(name: string): boolean;
  load(of: AnyCollection): Promise<void>;
  unload(of: AnyCollection, isHeld: () => boolean): Promise<void>;
}

/** Which records name a private file. A file goes only when nobody has named it for a month and everything that could name it was read. */
export class FileUses {
  readonly #shelf: Shelf;

  constructor(shelf: Shelf) { this.#shelf = shelf; }

  namedIn(change: Change): boolean {
    const fields = this.#shelf.fileColumns.get(change.in)?.fields, found = new Set<string>();
    if (fields) collectChangePrivateFiles(fields, change, found);
    return found.size > 0;
  }
  droppedBy(change: Change): boolean {
    const fields = this.#shelf.fileColumns.get(change.in)?.fields;
    return !!fields && (change.set[GONE] === true || Object.keys(change.over ?? {}).some(path => fields.has(fieldOf(path))));
  }

  async has(name: string): Promise<boolean> {
    const now = this.#shelf.now();
    return await this.#through((table, fields) => {
      for (const row of table?.rows.values() ?? []) {
        const at = trashedAt(table!, row), names = new Set<string>();
        if (at !== undefined && now - at >= PRIVATE_FILE_RETENTION_MS) continue;
        collectRowPrivateFiles(table!, row, fields, names);
        if (names.has(name)) return true;
      }
      return undefined;
    }) ?? false;
  }

  sweepSoon(): void {
    const { stop, work } = this.#shelf;
    if (this.#shelf.fileColumns.size && !stop.aborted) void work.once("kernel:private-files", "idle", () => this.#sweep());
  }

  /** Looks at every table whose records can name a file, open ones first, until there is an answer, and puts away again what it had to load. */
  async #through<T>(look: (table: Table | undefined, fields: FileFields) => T | undefined): Promise<T | undefined> {
    const { tables, load, unload } = this.#shelf, loaded: AnyCollection[] = [];
    const names = [...this.#shelf.fileColumns.keys()].sort((a, b) => Number(tables.has(b)) - Number(tables.has(a)));
    try {
      for (const name of names) {
        if (!tables.has(name)) {
          const of = this.#shelf.fileColumns.get(name)!.of;
          await load(of);
          loaded.push(of);
        }
        const answer = look(tables.get(name), this.#shelf.fileColumns.get(name)!.fields);
        if (answer !== undefined) return answer;
      }
      return undefined;
    } finally { for (const of of loaded) await unload(of, () => this.#shelf.isHeld(of.id)); }
  }

  async #sweep(): Promise<void> {
    const shelf = this.#shelf, { log } = shelf;
    if (!this.#shelf.fileColumns.size || shelf.stop.aborted) return;
    await log.settle();
    if (!shelf.whole()) return;
    const files = await log.privacy.candidates();
    if (!files.length) return;
    const mark = shelf.mark(), current = () => mark !== undefined && shelf.mark() === mark;
    const keep = new Set<string>(), dropped = new Map<string, FileRemoval>();
    const drop = (name: string, at: number, trash = false) => {
      const previous = dropped.get(name);
      dropped.set(name, { at: Math.max(previous?.at ?? 0, at), trash: trash || !!previous?.trash });
    };
    if (!await this.#replaced(drop)) return;
    const unreadable = await this.#through((table, fields) => {
      if (!table || shelf.unreadable(table.of.id)) return true;
      for (const row of table.rows.values()) {
        const at = trashedAt(table, row), names = at === undefined ? keep : new Set<string>();
        collectRowPrivateFiles(table, row, fields, names);
        if (at !== undefined) for (const name of names) drop(name, at, true);
      }
      return undefined;
    });
    if (unreadable || !current() || !shelf.whole()) return;
    const foreign = [...log.unread.values()].some(why => why.startsWith("not-allowed:"));
    await log.privacy.sweepFiles(files, { keep, dropped, foreign, current });
  }

  /** Names the files that a later value replaced, with its time, from the private log itself; false if one of its lines cannot be understood here. */
  async #replaced(drop: (name: string, at: number) => void): Promise<boolean> {
    const { log, work, stop, tables, order } = this.#shelf, checked = new Seen(), closed = new Map<string, Table>();
    const values = new Map<string, Set<string>>(), edits = new Map<string, number>();
    const paths = [...log.files.keys()].filter(path => path.startsWith("private/log/"));
    for await (const [, acts] of log.look(paths)) {
      for (const act of acts) {
        if (!order().personal.has(act.act) || !order().seen.has(act.act)) return false;
        checked.add(...splitId(act.act));
        for (const change of act.do) {
          if (change.redacted && order().erasedBy(targetKey(change), change.redacted.by, true)) continue;
          const of = this.#shelf.schemas.get(change.in);
          if (!of) return false;
          const table = tables.get(change.in) ?? slot(closed, change.in, () => new Table(of, order())), fields = this.#shelf.fileColumns.get(change.in)?.fields;
          for (const [path, value] of Object.entries(change.set)) {
            if (!table.accepts(path, value)) return false;
            if (!fields?.has(fieldOf(path))) continue;
            const cell = (id: string) => JSON.stringify([order().name(id), change.in, change.id, path]), names = new Set<string>();
            collectPath(fields, path, value, names);
            if (names.size) values.set(cell(act.act), names);
            for (const id of change.over?.[path] ?? []) {
              const key = cell(id), at = Date.parse(act.at);
              if (!Number.isFinite(at)) return false;
              edits.set(key, Math.max(edits.get(key) ?? 0, at));
            }
          }
        }
      }
      await work.breathe();
      if (stop.aborted) return false;
    }
    if (!order().personal.within(checked)) return false;
    for (const [key, at] of edits) for (const name of values.get(key) ?? []) drop(name, at);
    return true;
  }
}
