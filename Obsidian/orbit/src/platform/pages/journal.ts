import type { Local } from "../host/local.ts";
import { normalizeVaultPath } from "../services/files.ts";

export interface PendingWrite {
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
  move(from: string, to: string): Promise<void>;
  removePath(path: string): Promise<void>;
  all(): Promise<readonly PendingWrite[]>;
}

export interface RecoveryReport {
  readonly recovered: readonly string[];
  readonly cleared: number;
  readonly skipped: readonly string[];
}

const FOLDER = "private/pages-recovery/";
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
    ) return null;
    return {
      id: value.id,
      path: normalizeVaultPath(value.path),
      kind: value.kind,
      was: value.was,
      wanted: value.wanted,
      at: value.at,
    };
  } catch {
    return null;
  }
}

export function deviceJournal(storage: () => Local | undefined): WriteJournal {
  const local = () => {
    const open = storage();
    if (!open) throw new Error("The storage of this device is not open");
    return open;
  };
  const at = (id: string) => FOLDER + id + ".json";
  const paths = new Map<string, string>();
  const idsAt = (path: string) => [...paths].filter(([, note]) => note === path).map(([id]) => id);
  const drop = async (ids: readonly string[]) => {
    if (!ids.length) return;
    const removing = ids.map(id => [id, paths.get(id)] as const);
    for (const id of ids) paths.delete(id);
    try {
      await local().write(new Map(), ids.map(at));
    } catch (error) {
      for (const [id, path] of removing) if (path) paths.set(id, path);
      throw error;
    }
  };
  return {
    async begin(entry) {
      const id = crypto.randomUUID();
      const record: PendingWrite = { ...entry, id, path: normalizeVaultPath(entry.path) };
      const device = local(), key = at(id), encoded = JSON.stringify(record);
      let committed = false;
      paths.set(id, record.path);
      try {
        await device.write(new Map([[key, encoded]]));
        committed = true;
        if ((await device.read([key])).get(key) !== encoded) throw new Error("Could not verify the recovery record");
        return id;
      } catch (error) {
        paths.delete(id);
        if (committed) await device.write(new Map(), [key]);
        throw error;
      }
    },
    clear: id => drop([id]),
    removePath: path => drop(idsAt(normalizeVaultPath(path))),
    async move(from, to) {
      const cleanFrom = normalizeVaultPath(from);
      const cleanTo = normalizeVaultPath(to);
      const ids = idsAt(cleanFrom);
      if (cleanFrom === cleanTo || !ids.length) return;
      for (const id of ids) paths.set(id, cleanTo);
      const device = local();
      const found = await device.read(ids.map(at));
      const moved = new Map<string, string>();
      for (const id of ids) {
        const entry = parsePending(found.get(at(id)));
        if (entry && paths.get(id) === cleanTo) moved.set(at(id), JSON.stringify({ ...entry, path: cleanTo }));
      }
      if (moved.size) await device.write(moved);
    },
    async all() {
      const device = local();
      const keys = await device.keys(FOLDER);
      if (!keys.length) return [];
      const found = await device.read(keys);
      const out: PendingWrite[] = [];
      const broken: string[] = [];
      for (const [key, value] of found) {
        const entry = parsePending(value);
        if (entry && key === at(entry.id)) {
          paths.set(entry.id, entry.path);
          out.push(entry);
        } else broken.push(key);
      }
      if (broken.length) await device.write(new Map(), broken);
      out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
      return out;
    },
  };
}
