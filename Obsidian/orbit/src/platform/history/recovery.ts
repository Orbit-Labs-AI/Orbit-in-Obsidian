import type { NoteSource, SourceList, SourceState, VersionText } from "../../contracts/history.ts";
import { historyPath } from "./path.ts";
import type { Moment } from "../../kernel/index.ts";

const STORE = "backups";
const INDEX = "path";
const PREFIX = "recovery:";
const MAX_BYTES = 1_048_576;
const MAX_KEYS = 4_000;
const MIN_MS = -62_167_219_200_000;
const MAX_MS = 253_402_300_799_999;
const EPOCH: Moment = "1970-01-01T00:00:00.000Z";
const encoder = new TextEncoder();

interface RecoveryRecord {
  readonly path: string;
  readonly ts: number;
  readonly data: string;
}

interface RecoveryCursor {
  readonly primaryKey: unknown;
  readonly value: unknown;
  continue(): Promise<RecoveryCursor | null>;
}

interface RecoveryIndex {
  openCursor?(query: string): Promise<RecoveryCursor | null>;
  getAll?(query: string): Promise<readonly unknown[]>;
}

interface RecoveryStore {
  index?(name: string): RecoveryIndex | null | undefined;
  get?(key: unknown): Promise<unknown>;
}

interface RecoveryDb {
  transaction(name: string, mode?: string): { readonly store?: RecoveryStore } | null | undefined;
}

type PluginProbe =
  | { readonly state: "ok"; readonly db: RecoveryDb }
  | { readonly state: "off" | "unreadable" | "not-here" };

interface SnapshotMeta {
  readonly id: string;
  readonly key: unknown;
  readonly ts: number;
  readonly order: number;
  readonly path: string;
  readonly print: string;
  readonly large: boolean;
}

export interface RecoveryNoteSource extends NoteSource {
  dispose(): void;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function toMoment(ms: number): Moment {
  return Number.isFinite(ms) && ms >= MIN_MS && ms <= MAX_MS ? new Date(ms).toISOString() : EPOCH;
}

export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return text.length + ":" + hash.toString(16);
}

function fitsBytes(text: string): boolean {
  if (text.length > MAX_BYTES) return false;
  return encoder.encode(text).byteLength <= MAX_BYTES;
}

function normalizeString(raw: string): VersionText {
  if (!fitsBytes(raw)) return { is: "too-large" };
  if (raw.includes("\0")) return { is: "unreadable" };
  let text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  text = text.replace(/\r\n?/g, "\n");
  if (text.length > MAX_BYTES) return { is: "too-large" };
  return { is: "text", text };
}

function recoveryId(ts: number, order: number): string {
  return PREFIX + ts + (order ? "." + order : "");
}

function parseRecoveryId(id: string): { readonly ts: number; readonly order: number } | null {
  if (!id.startsWith(PREFIX)) return null;
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(id.slice(PREFIX.length));
  if (!match) return null;
  const ts = Number(match[1]);
  const order = match[2] ? Number(match[2]) : 0;
  if (!Number.isFinite(ts) || !Number.isSafeInteger(order) || order < 0) return null;
  return { ts, order };
}

function compareDesc(a: { readonly ts: number; readonly order: number }, b: { readonly ts: number; readonly order: number }): number {
  return b.ts - a.ts || b.order - a.order;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

export function probeRecoveryPlugin(app: unknown): PluginProbe {
  const plugins = asRecord(asRecord(app)?.["internalPlugins"]);
  if (!plugins) return { state: "off" };
  let recovery: Record<string, unknown> | undefined;
  if (typeof plugins["getEnabledPluginById"] === "function") {
    try {
      recovery = asRecord((plugins["getEnabledPluginById"] as (id: string) => unknown).call(plugins, "file-recovery"));
    } catch {
      recovery = undefined;
    }
  }
  if (!recovery) {
    const entry = asRecord(asRecord(plugins["plugins"])?.["file-recovery"]);
    if (entry?.["enabled"] === true) recovery = asRecord(entry["instance"]);
  }
  if (!recovery) return { state: "off" };
  const db = asRecord(recovery["db"]);
  if (!db) return { state: "unreadable" };
  if (typeof db["transaction"] !== "function") return { state: "not-here" };
  return { state: "ok", db: db as unknown as RecoveryDb };
}

class UnsupportedRecoveryError extends Error {}

function readIndex(db: RecoveryDb): { readonly store: RecoveryStore; readonly index: RecoveryIndex } {
  const store = db.transaction(STORE, "readonly")?.store;
  const index = typeof store?.index === "function" ? store.index(INDEX) : null;
  if (!store || !index || (typeof index.openCursor !== "function" && typeof index.getAll !== "function")) {
    throw new UnsupportedRecoveryError();
  }
  return { store, index };
}

function emptyList(state: SourceState, mark: string | null = null): SourceList {
  return { state, versions: [], next: null, mark };
}

export function recoverySource(app: unknown): RecoveryNoteSource {
  const cacheKey = (path: string, id: string) => path + "\0" + id;
  const keys = new Map<string, SnapshotMeta>();
  let disposed = false;

  function remember(meta: SnapshotMeta): void {
    const key = cacheKey(meta.path, meta.id);
    keys.delete(key);
    keys.set(key, meta);
    if (keys.size > MAX_KEYS) {
      const oldest = keys.keys().next().value;
      if (oldest !== undefined) keys.delete(oldest);
    }
  }

  async function snapshots(db: RecoveryDb, path: string, signal: AbortSignal) {
    let partial = false;
    const { index } = readIndex(db);
    const found: { key: unknown; ts: number; path: string; print: string; large: boolean }[] = [];
    const add = (key: unknown, value: unknown) => {
      if (!value || typeof value !== "object") return;
      const item = value as Partial<RecoveryRecord>;
      if (typeof item.data !== "string" || typeof item.ts !== "number" || !Number.isFinite(item.ts) || item.path !== path) return;
      found.push({ key, ts: item.ts, path, print: fingerprint(item.data), large: !fitsBytes(item.data) });
    };
    if (typeof index.openCursor === "function") {
      let cursor = await index.openCursor(path);
      while (cursor && !disposed) {
        if (signal.aborted) throw abortError(signal);
        add(cursor.primaryKey, cursor.value);
        try {
          cursor = await cursor.continue();
        } catch (error) {
          if (signal.aborted || !found.length) throw error;
          partial = true;
          break;
        }
      }
    } else if (typeof index.getAll === "function") {
      const rows = await index.getAll(path);
      if (signal.aborted) throw abortError(signal);
      if (Array.isArray(rows)) {
        for (const row of rows) add(null, row);
      }
    }
    found.sort((a, b) => a.ts - b.ts);
    const deduped: typeof found = [];
    for (const item of found) {
      if (!deduped.length || deduped[deduped.length - 1]!.print !== item.print) deduped.push(item);
    }
    const seenTs = new Map<number, number>();
    const withIds: SnapshotMeta[] = deduped.map(item => {
      const order = seenTs.get(item.ts) ?? 0;
      seenTs.set(item.ts, order + 1);
      return { id: recoveryId(item.ts, order), key: item.key, ts: item.ts, order, path: item.path, print: item.print, large: item.large };
    });
    withIds.sort(compareDesc);
    return { entries: withIds, partial };
  }

  return {
    id: "recovery",

    async list(path, ask, signal) {
      if (signal.aborted) throw abortError(signal);
      if (disposed) return emptyList("off");
      if (!historyPath(path)) return emptyList("empty");
      const found = probeRecoveryPlugin(app);
      if (found.state !== "ok") return emptyList(found.state);
      const limit = Number.isFinite(ask.most) && ask.most >= 1 ? Math.floor(ask.most) : 50;

      let all: SnapshotMeta[], partial: boolean;
      try {
        ({ entries: all, partial } = await snapshots(found.db, path, signal));
      } catch (error) {
        if (signal.aborted) throw abortError(signal);
        return emptyList(error instanceof UnsupportedRecoveryError ? "not-here" : "unreadable");
      }
      if (signal.aborted) throw abortError(signal);
      for (const item of all) remember(item);
      const mark = partial ? null : all[0]?.id ?? null;
      if (!all.length) return emptyList("empty", null);

      const afterParsed = ask.after !== null ? parseRecoveryId(ask.after) : null;
      if (ask.after !== null && !afterParsed) return emptyList("empty", mark);
      const remaining = afterParsed ? all.filter(item => compareDesc(item, afterParsed) > 0) : all;
      const slice = remaining.slice(0, limit);
      const hasMore = remaining.length > limit;
      const sinceParsed = ask.since !== null ? parseRecoveryId(ask.since) : null;

      return {
        state: partial ? "partial" : "ready",
        versions: slice.map(item => ({
          id: item.id,
          at: toMoment(item.ts),
          path: item.path,
          by: null,
          message: null,
          isNew: sinceParsed !== null ? compareDesc(item, sinceParsed) < 0 : false,
        })),
        next: hasMore && slice.length ? slice[slice.length - 1]!.id : null,
        mark,
      };
    },

    async read(versions, signal) {
      if (signal.aborted) throw abortError(signal);
      const out = new Map<string, VersionText>();
      if (!versions.length) return out;
      if (disposed) {
        for (const item of versions) out.set(item.id, { is: "unreadable" });
        return out;
      }
      const found = probeRecoveryPlugin(app);
      if (found.state !== "ok") {
        for (const item of versions) out.set(item.id, { is: "unreadable" });
        return out;
      }

      const scannedPaths = new Set<string>();
      for (const item of versions) {
        if (signal.aborted) throw abortError(signal);
        if (!historyPath(item.path) || !item.id.startsWith(PREFIX)) {
          out.set(item.id, { is: "gone" });
          continue;
        }
        const key = cacheKey(item.path, item.id);
        let meta = keys.get(key);
        if (!meta && !scannedPaths.has(item.path)) {
          scannedPaths.add(item.path);
          try {
            const listed = await snapshots(found.db, item.path, signal);
            for (const entry of listed.entries) remember(entry);
            meta = keys.get(key);
          } catch (error) {
            if (signal.aborted) throw abortError(signal);
            out.set(item.id, { is: "unreadable" });
            continue;
          }
        }
        if (!meta) {
          out.set(item.id, { is: "gone" });
          continue;
        }
        if (meta.large) {
          out.set(item.id, { is: "too-large" });
          continue;
        }
        try {
          const { store, index } = readIndex(found.db);
          let record: Partial<RecoveryRecord> | null = null;
          if (meta.key !== null && meta.key !== undefined && typeof store.get === "function") {
            const got = await store.get(meta.key);
            if (got && typeof got === "object") record = got as Partial<RecoveryRecord>;
          } else if (typeof index.getAll === "function") {
            const rows = await index.getAll(meta.path);
            if (Array.isArray(rows)) {
              for (const row of rows) {
                if (row && typeof row === "object") {
                  const candidate = row as Partial<RecoveryRecord>;
                  if (candidate.path === item.path && candidate.ts === meta.ts && typeof candidate.data === "string" && fingerprint(candidate.data) === meta.print) {
                    record = candidate;
                    break;
                  }
                }
              }
            }
          }
          if (signal.aborted) throw abortError(signal);
          if (!record || record.path !== item.path || record.ts !== meta.ts || typeof record.data !== "string" || fingerprint(record.data) !== meta.print) {
            out.set(item.id, { is: "gone" });
          } else {
            out.set(item.id, normalizeString(record.data));
          }
        } catch (error) {
          if (signal.aborted) throw abortError(signal);
          out.set(item.id, { is: "unreadable" });
        }
      }
      return out;
    },

    dispose() {
      disposed = true;
      keys.clear();
    },
  };
}
