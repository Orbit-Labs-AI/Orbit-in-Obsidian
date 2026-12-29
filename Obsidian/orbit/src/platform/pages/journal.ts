import type { Local } from "../host/local.ts";
import { normalizeVaultPath } from "../services/files.ts";

export interface FileStamp {
  readonly ctime: number;
  readonly mtime: number;
}

export function sameStamp(left: FileStamp, right: FileStamp | undefined): boolean {
  return left.ctime === right?.ctime && left.mtime === right.mtime;
}

export interface PendingWrite {
  readonly file?: FileStamp | undefined;
  readonly confirmed?: true;
  readonly id: string;
  readonly path: string;
  readonly kind: "text" | "bytes";
  readonly was: string;
  readonly wanted: string;
  readonly at: number;
}

export interface WriteJournal {
  begin(entry: Omit<PendingWrite, "id">): Promise<string>;
  clear(id: string): Promise<void>;
  complete(id: string, stamp: FileStamp | undefined, restored?: boolean): Promise<void>;
  move(from: string, to: string): Promise<void>;
  removePath(path: string): Promise<void>;
  all(): Promise<readonly PendingWrite[]>;
}

export interface RecoveryReport {
  readonly recovered: readonly string[];
  readonly kept: readonly { readonly path: string; readonly id: string; told(): Promise<void> }[];
  readonly cleared: number;
  readonly skipped: readonly string[];
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function encodeUtf8(text: string): Uint8Array {
  return utf8Encoder.encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

export function encodeBytes(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.byteLength; i += 8192) {
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(raw);
}

export function decodeBytes(encoded: string): Uint8Array {
  const raw = atob(encoded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

function isBytePrefix(prefix: Uint8Array, full: Uint8Array): boolean {
  if (prefix.byteLength >= full.byteLength) return false;
  for (let i = 0; i < prefix.byteLength; i++) if (prefix[i] !== full[i]) return false;
  return true;
}

export function isTruncatedBytes(found: Uint8Array, was: Uint8Array, wanted: Uint8Array): boolean {
  if (bytesEqual(found, was) || bytesEqual(found, wanted)) return false;
  if (found.byteLength === 0) return was.byteLength > 0;
  return isBytePrefix(found, wanted) || (was.byteLength > 0 && isBytePrefix(found, was));
}

export function isTruncatedText(found: string, was: string, wanted: string): boolean {
  if (found === was || found === wanted) return false;
  if (found.length === 0) return was.length > 0;
  const prefix = found.replace(/\uFFFD+$/, "");
  return wanted.startsWith(prefix) || (was.length > 0 && was.startsWith(prefix));
}

function parsePending(raw: unknown): PendingWrite | null {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingWrite>;
    if (
      typeof value.id !== "string" || !value.id
      || typeof value.path !== "string" || !value.path
      || (value.kind !== "text" && value.kind !== "bytes")
      || typeof value.was !== "string"
      || typeof value.wanted !== "string"
      || typeof value.at !== "number" || !Number.isFinite(value.at)
      || value.file !== undefined && (!Number.isFinite(value.file.ctime) || !Number.isFinite(value.file.mtime))
      || value.confirmed !== undefined && (value.confirmed !== true || !value.file)
    ) return null;
    return {
      id: value.id,
      path: normalizeVaultPath(value.path),
      kind: value.kind,
      was: value.was,
      wanted: value.confirmed ? value.was : value.wanted,
      at: value.at,
      file: value.file,
      ...(value.confirmed && { confirmed: true }),
    };
  } catch {
    return null;
  }
}

export function deviceJournal(storage: () => Local | undefined): WriteJournal {
  const journals = new WeakMap<Local, WriteJournal>();
  const current = () => {
    const device = storage();
    if (!device) throw new Error("The storage of this device is not open");
    let journal = journals.get(device);
    if (!journal) {
      journal = journalFor(device);
      journals.set(device, journal);
    }
    return journal;
  };
  return {
    async begin(entry) { return current().begin(entry); },
    async clear(id) { return current().clear(id); },
    async complete(id, stamp, restored) { return current().complete(id, stamp, restored); },
    async removePath(path) { return current().removePath(path); },
    async move(from, to) { return current().move(from, to); },
    async all() { return current().all(); },
  };
}

function journalFor(device: Local): WriteJournal {
  const pending = "private/pages-recovery/";
  const confirmed = "private/pages-confirmed/";
  const active = new Map<string, PendingWrite>();
  const key = (entry: PendingWrite) => (entry.confirmed ? confirmed : pending) + entry.id + ".json";
  const encode = (entry: PendingWrite) => JSON.stringify(entry.confirmed ? { ...entry, wanted: "" } : entry);
  const at = (path: string) => [...active.values()].filter(entry => entry.path === path);
  const replace = async (drop: PendingWrite[], add: PendingWrite[] = []) => {
    if (!drop.length && !add.length) return;
    for (const entry of drop) active.delete(entry.id);
    for (const entry of add) active.set(entry.id, entry);
    try {
      await device.write(new Map(add.map(entry => [key(entry), encode(entry)])), drop.map(key));
    } catch (error) {
      for (const entry of add) active.delete(entry.id);
      for (const entry of drop) active.set(entry.id, entry);
      throw error;
    }
  };
  return {
    async begin(entry) {
      const id = crypto.randomUUID();
      const record: PendingWrite = { ...entry, id, path: normalizeVaultPath(entry.path) };
      const name = key(record);
      await replace([], [record]);
      try {
        if ((await device.read([name])).get(name) !== encode(record)) throw new Error("Could not verify the recovery record");
        return id;
      } catch (error) {
        await replace([record]);
        throw error;
      }
    },
    async clear(id) {
      const record = active.get(id);
      if (record) await replace([record]);
    },
    async complete(id, stamp, restored = false) {
      const record = active.get(id);
      if (!record) return;
      const drop = at(record.path);
      const text = restored ? record.was : record.wanted;
      if (!stamp || !text) return replace(drop);
      const copy: PendingWrite = { ...record, id: crypto.randomUUID(), file: stamp, confirmed: true, was: text, wanted: text };
      const older = [...active.values()].filter(entry => entry.confirmed && entry.path !== record.path);
      let units = older.reduce((sum, entry) => sum + entry.was.length, text.length);
      for (let i = 0; i < older.length && (older.length - i >= 512 || units > 16 * 1024 * 1024); i++) {
        drop.push(older[i]!);
        units -= older[i]!.was.length;
      }
      await replace(drop, [copy]);
    },
    removePath: path => replace(at(normalizeVaultPath(path))),
    async move(from, to) {
      const cleanFrom = normalizeVaultPath(from);
      const cleanTo = normalizeVaultPath(to);
      if (cleanFrom === cleanTo) return;
      const entries = at(cleanFrom);
      await replace(entries, entries.map(entry => ({ ...entry, path: cleanTo })));
    },
    async all() {
      const keys = [...await device.keys(pending), ...await device.keys(confirmed)];
      if (!keys.length) return [];
      const found = await device.read(keys);
      const out: PendingWrite[] = [];
      const broken: string[] = [];
      for (const [name, value] of found) {
        const entry = parsePending(value);
        if (entry && name === key(entry)) {
          active.set(entry.id, entry);
          out.push(entry);
        } else broken.push(name);
      }
      if (broken.length) await device.write(new Map(), broken);
      return out.sort((a, b) => b.at - a.at || Number(!!a.confirmed) - Number(!!b.confirmed));
    },
  };
}
