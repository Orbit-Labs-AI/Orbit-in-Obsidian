import type { Version } from "../../contracts/guard.ts";
import type { NoteSource, SourceList, SourceState, VersionText } from "../../contracts/history.ts";
import { Refusal, type Moment } from "../../kernel/index.ts";
import type { Local } from "../host/local.ts";
import { readVersion } from "../host/versions.ts";
import { historyPath } from "./path.ts";

const INDEX_PREFIX = "private/versions/";
const TOTAL_KEY = "private/version-room";
const LIFETIME = 30 * 86_400_000;
const MAX_BYTES = 1_048_576;
const PREFIX = "kept:";
const MIN_MS = -62_167_219_200_000;
const MAX_MS = 253_402_300_799_999;
const EPOCH: Moment = "1970-01-01T00:00:00.000Z";

interface Usage {
  readonly used?: number;
  readonly count?: number;
  readonly oldest?: number;
  readonly last?: number;
}

export interface KeptNoteSource extends NoteSource {
  dispose(): void;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function toMoment(at: string): Moment {
  const ms = Date.parse(at);
  return Number.isFinite(ms) && ms >= MIN_MS && ms <= MAX_MS ? new Date(ms).toISOString() : EPOCH;
}

function decodeBytes(bytes: Uint8Array): VersionText {
  if (bytes.byteLength > MAX_BYTES) return { is: "too-large" };
  if (bytes.includes(0)) return { is: "unreadable" };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { is: "unreadable" };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, "\n");
  if (text.length > MAX_BYTES) return { is: "too-large" };
  return { is: "text", text };
}

function emptyList(state: SourceState, mark: string | null = null): SourceList {
  return { state, versions: [], next: null, mark };
}

function compareVersionsDesc(a: Version, b: Version): number {
  return b.at.localeCompare(a.at) || b.id.localeCompare(a.id);
}

function timestampOfId(id: string): number | null {
  const dash = id.indexOf("-");
  if (dash <= 0) return null;
  const ms = Number(id.slice(0, dash));
  return Number.isFinite(ms) ? ms : null;
}

export const personOnlyKeptSource: NoteSource = {
  id: "kept",
  async list(_path, _ask, signal) {
    if (signal.aborted) throw abortError(signal);
    return emptyList("person-only");
  },
  async read(versions, signal) {
    if (signal.aborted) throw abortError(signal);
    const out = new Map<string, VersionText>();
    for (const item of versions) out.set(item.id, { is: "gone" });
    return out;
  },
};

export function keptSource(storage: () => Local | undefined, now: () => number): KeptNoteSource {
  let cachedLocal: Local | undefined;
  const known = new Map<string, Version>();
  const byPath = new Map<string, Map<string, Version>>();
  let disposed = false;

  function reset(): void {
    known.clear();
    byPath.clear();
  }

  function addEntry(storageKey: string, info: Version): void {
    known.set(storageKey, info);
    let bucket = byPath.get(info.path);
    if (!bucket) {
      bucket = new Map();
      byPath.set(info.path, bucket);
    }
    bucket.set(info.id, info);
  }

  function removeEntry(storageKey: string): void {
    const prev = known.get(storageKey);
    if (!prev) return;
    known.delete(storageKey);
    const bucket = byPath.get(prev.path);
    if (bucket) {
      bucket.delete(prev.id);
      if (!bucket.size) byPath.delete(prev.path);
    }
  }

  async function syncCache(local: Local, signal: AbortSignal): Promise<Usage | undefined> {
    if (cachedLocal !== local) {
      reset();
      cachedLocal = local;
    }
    const [allKeys, usageMap] = await Promise.all([
      local.keys(INDEX_PREFIX),
      local.read([TOTAL_KEY]),
    ]);
    if (signal.aborted) throw abortError(signal);

    if (cachedLocal !== local || disposed) return;
    const missing: string[] = [];
    for (const key of allKeys) {
      if (!known.has(key)) missing.push(key);
    }
    if (known.size > allKeys.length - missing.length) {
      const live = new Set(allKeys);
      for (const key of [...known.keys()]) {
        if (!live.has(key)) removeEntry(key);
      }
    }
    if (missing.length) {
      const fetched = await local.read(missing);
      if (signal.aborted) throw abortError(signal);
      if (cachedLocal !== local || disposed) return;
      for (const [key, value] of fetched) {
        if (value && typeof value === "object") {
          const info = value as Partial<Version>;
          if (typeof info.id === "string" && key === INDEX_PREFIX + info.id && typeof info.path === "string" && typeof info.at === "string" && typeof info.bytes === "number") {
            addEntry(key, info as Version);
          }
        }
      }
    }
    const usage = usageMap.get(TOTAL_KEY);
    return usage && typeof usage === "object" ? usage as Usage : undefined;
  }

  return {
    id: "kept",

    async list(path, ask, signal) {
      if (signal.aborted) throw abortError(signal);
      if (disposed) return emptyList("off");
      if (!historyPath(path)) return emptyList("empty");
      const limit = Number.isFinite(ask.most) && ask.most >= 1 ? Math.floor(ask.most) : 50;

      let usage: Usage | undefined;
      try {
        const local = storage();
        if (!local) return emptyList("off");
        usage = await syncCache(local, signal);
        if (disposed || cachedLocal !== local || storage() !== local) return emptyList("off");
      } catch (error) {
        if (signal.aborted) throw abortError(signal);
        return emptyList("unreadable");
      }

      const nowMs = now();
      const base = usage?.last ?? usage?.oldest;
      const jumped = base !== undefined && Math.abs(nowMs - base) > LIFETIME;
      const bucket = byPath.get(path);
      if (!bucket || !bucket.size) return emptyList("empty");

      const valid: Version[] = [];
      for (const info of bucket.values()) {
        const at = Date.parse(info.at);
        if (!jumped && Number.isFinite(at) && at <= nowMs && at + LIFETIME <= nowMs) continue;
        valid.push(info);
      }
      if (!valid.length) return emptyList("empty");
      valid.sort(compareVersionsDesc);

      const mark = PREFIX + valid[0]!.id;
      let start = 0;
      if (ask.after !== null) {
        if (!ask.after.startsWith(PREFIX)) return emptyList("empty", mark);
        const afterRaw = ask.after.slice(PREFIX.length);
        const idx = valid.findIndex(item => item.id === afterRaw);
        if (idx >= 0) {
          start = idx + 1;
        } else {
          const afterMs = timestampOfId(afterRaw);
          if (afterMs === null) return emptyList("empty", mark);
          start = valid.findIndex(item => {
            const ms = Date.parse(item.at);
            return ms < afterMs || (ms === afterMs && item.id.localeCompare(afterRaw) < 0);
          });
          if (start < 0) return emptyList("empty", mark);
        }
      }

      const slice = valid.slice(start, start + limit);
      const hasMore = start + slice.length < valid.length;
      const sinceRaw = ask.since !== null && ask.since.startsWith(PREFIX) ? ask.since.slice(PREFIX.length) : null;
      const sinceIdx = sinceRaw !== null ? valid.findIndex(item => item.id === sinceRaw) : -1;
      const sinceMs = sinceRaw !== null && sinceIdx < 0 ? timestampOfId(sinceRaw) : null;

      return {
        state: "ready",
        versions: slice.map((item, offset) => {
          const pos = start + offset;
          let isNew = false;
          if (sinceRaw !== null) {
            if (sinceIdx >= 0) isNew = pos < sinceIdx;
            else if (sinceMs !== null) {
              const itemMs = timestampOfId(item.id) ?? Date.parse(item.at);
              isNew = Number.isFinite(itemMs) && itemMs > sinceMs;
            }
          }
          return {
            id: PREFIX + item.id,
            at: toMoment(item.at),
            path: item.path,
            by: null,
            message: null,
            isNew,
          };
        }),
        next: hasMore && slice.length ? PREFIX + slice[slice.length - 1]!.id : null,
        mark,
      };
    },

    async read(versions, signal) {
      if (signal.aborted) throw abortError(signal);
      const out = new Map<string, VersionText>();
      if (!versions.length) return out;
      let local: Local | undefined;
      try {
        if (!disposed) local = storage();
      } catch {
        if (signal.aborted) throw abortError(signal);
      }
      if (!local) {
        for (const item of versions) out.set(item.id, { is: "unreadable" });
        return out;
      }
      const nowMs = now();
      for (const item of versions) {
        if (signal.aborted) throw abortError(signal);
        if (!historyPath(item.path) || !item.id.startsWith(PREFIX)) {
          out.set(item.id, { is: "gone" });
          continue;
        }
        const rawId = item.id.slice(PREFIX.length);
        try {
          const { info, bytes } = await readVersion(local, rawId, nowMs);
          if (signal.aborted) throw abortError(signal);
          out.set(item.id, !disposed && storage() === local && info.path === item.path ? decodeBytes(bytes) : { is: "gone" });
        } catch (error) {
          if (signal.aborted) throw abortError(signal);
          if (error instanceof Refusal && error.code === "missing") out.set(item.id, { is: "gone" });
          else out.set(item.id, { is: "unreadable" });
        }
      }
      return out;
    },

    dispose() {
      disposed = true;
      reset();
      cachedLocal = undefined;
    },
  };
}
