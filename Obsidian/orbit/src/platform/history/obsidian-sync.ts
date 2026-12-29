import type { NoteSource, SourceState, VersionInfo, VersionText } from "../../contracts/history.ts";
import { abortError, decodeBytes, emptyList, enabledPlugin } from "./shared.ts";
import type { Moment } from "../../kernel/index.ts";

const PAGES_MAX = 20;
const MAX_CACHE_ENTRIES = 64;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_CURSORS = 32;
const MIN_MS = -62_167_219_200_000;
const MAX_MS = 253_402_300_799_999;
const EPOCH: Moment = "1970-01-01T00:00:00.000Z";
const PREFIX = "obsidian-sync:";
const METHODS = ["getRemoteVaultId", "getHistory", "getContentForVersion"] as const;

type SyncUid = string | number;

interface SyncHistoryItem {
  readonly uid: SyncUid;
  readonly ts: number;
  readonly path: string;
  readonly deleted?: boolean;
  readonly relatedpath?: string;
  readonly size?: number;
}

interface SyncHistoryPage {
  readonly items?: readonly unknown[];
  readonly more?: boolean;
}

interface SyncPluginInstance {
  getRemoteVaultId(): unknown;
  getHistory(path: string, last: SyncUid | null): Promise<SyncHistoryPage | null | undefined>;
  getContentForVersion(uid: SyncUid): Promise<ArrayBuffer | ArrayBufferView | null | undefined>;
}

type PluginProbe =
  | { readonly state: "ok"; readonly sync: SyncPluginInstance }
  | { readonly state: "off" | "not-here" };

type RawEntry = Omit<VersionInfo, "source" | "isNew"> & { readonly uid: SyncUid };

interface CursorState {
  readonly path: string;
  readonly at: string;
  readonly last: SyncUid | null;
  readonly more: boolean;
  readonly seenPaths: readonly string[];
  readonly seenIds: readonly string[];
  readonly buffer: readonly RawEntry[];
  readonly seenSince: boolean;
  readonly topMark: string | null;
}

export interface ObsidianSyncSource extends NoteSource {
  dispose(): void;
}

function toMoment(ms: number): Moment {
  return Number.isFinite(ms) && ms >= MIN_MS && ms <= MAX_MS ? new Date(ms).toISOString() : EPOCH;
}

function validUid(uid: unknown): uid is SyncUid {
  if (typeof uid === "string") return uid.length > 0 && uid.length <= 200 && !/[\0\r\n]/.test(uid);
  return typeof uid === "number" && Number.isSafeInteger(uid) && uid >= 0;
}

function validItem(value: unknown): value is SyncHistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return validUid(item["uid"])
    && typeof item["ts"] === "number" && Number.isFinite(item["ts"])
    && typeof item["path"] === "string" && item["path"].length > 0;
}

function syncId(uid: SyncUid): string {
  return PREFIX + String(uid);
}

function numericUid(value: SyncUid | string): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function isSyncPlugin(value: Record<string, unknown>): value is Record<string, unknown> & SyncPluginInstance {
  return METHODS.every(name => typeof value[name] === "function");
}

export function probeSyncPlugin(app: unknown): PluginProbe {
  const sync = enabledPlugin(app, "sync");
  if (!sync) return { state: "off" };
  if (!isSyncPlugin(sync)) return { state: "not-here" };
  let remote: unknown = null;
  try {
    remote = sync.getRemoteVaultId();
  } catch {
    remote = null;
  }
  if (!remote || (typeof remote === "string" && !remote.trim())) return { state: "off" };
  return { state: "ok", sync };
}

export function obsidianSyncSource(app: unknown): ObsidianSyncSource {
  const uids = new Map<string, SyncUid>();
  const deletedIds = new Set<string>();
  const texts = new Map<string, { readonly value: VersionText; readonly bytes: number }>();
  const reading = new Map<string, Promise<VersionText>>();
  const cursors = new Map<string, CursorState>();
  let cachedBytes = 0;
  let cursorSeq = 0;
  let disposed = false;

  function cacheGet(id: string): VersionText | undefined {
    const hit = texts.get(id);
    if (!hit) return undefined;
    texts.delete(id);
    texts.set(id, hit);
    return hit.value;
  }

  function cacheSet(id: string, value: VersionText): VersionText {
    if (value.is !== "text" && value.is !== "too-large" && value.is !== "deleted") return value;
    const bytes = value.is === "text" ? value.text.length * 2 : 64;
    if (bytes > MAX_CACHE_BYTES) return value;
    const prev = texts.get(id);
    if (prev) {
      cachedBytes -= prev.bytes;
      texts.delete(id);
    }
    while (texts.size >= MAX_CACHE_ENTRIES || cachedBytes + bytes > MAX_CACHE_BYTES) {
      const oldest = texts.entries().next().value;
      if (!oldest) break;
      cachedBytes -= oldest[1].bytes;
      texts.delete(oldest[0]);
    }
    texts.set(id, { value, bytes });
    cachedBytes += bytes;
    return value;
  }

  function saveCursor(state: CursorState): string {
    const token = "s:" + String(++cursorSeq);
    cursors.set(token, state);
    if (cursors.size > MAX_CURSORS) {
      const oldest = cursors.keys().next().value;
      if (oldest !== undefined) cursors.delete(oldest);
    }
    return token;
  }

  async function fetchOne(id: string, signal: AbortSignal): Promise<VersionText> {
    if (signal.aborted) throw abortError(signal);
    if (disposed) return { is: "unreadable" };
    if (!id.startsWith(PREFIX)) return { is: "gone" };
    if (deletedIds.has(id)) return { is: "deleted" };
    const cached = cacheGet(id);
    if (cached) return cached;
    const rawPart = id.slice(PREFIX.length);
    const knownUid = uids.get(id);
    const uid: SyncUid | null = knownUid !== undefined ? knownUid : validUid(rawPart) ? rawPart : null;
    if (uid === null) return { is: "gone" };
    const found = probeSyncPlugin(app);
    if (found.state !== "ok") return { is: "unreadable" };
    let pending = reading.get(id);
    if (!pending) {
      pending = (async (): Promise<VersionText> => {
        let raw: ArrayBuffer | ArrayBufferView | null | undefined;
        try {
          raw = await found.sync.getContentForVersion(uid);
        } catch {
          return { is: "unreadable" };
        }
        if (disposed) return { is: "unreadable" };
        const bytes = raw instanceof ArrayBuffer
          ? new Uint8Array(raw)
          : ArrayBuffer.isView(raw)
            ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
            : null;
        if (!bytes) return { is: "gone" };
        return cacheSet(id, decodeBytes(bytes));
      })().finally(() => {
        reading.delete(id);
      });
      reading.set(id, pending);
    }
    const result = await pending;
    if (signal.aborted) throw abortError(signal);
    return result;
  }

  return {
    id: "obsidian-sync",

    async list(path, ask, signal) {
      if (signal.aborted) throw abortError(signal);
      if (disposed) return emptyList("off");
      const found = probeSyncPlugin(app);
      if (found.state !== "ok") return emptyList(found.state);
      const limit = Number.isFinite(ask.most) && ask.most >= 1 ? Math.floor(ask.most) : 50;

      let at = path;
      let last: SyncUid | null = null;
      let more = true;
      let seenPaths = new Set<string>([path]);
      let seenIds = new Set<string>();
      let buffer: RawEntry[] = [];
      let seenSince = false;
      let topMark: string | null = null;

      if (ask.after !== null) {
        const saved = cursors.get(ask.after);
        if (!saved || saved.path !== path) return emptyList("empty");
        at = saved.at;
        last = saved.last;
        more = saved.more;
        seenPaths = new Set(saved.seenPaths);
        seenIds = new Set(saved.seenIds);
        buffer = [...saved.buffer];
        seenSince = saved.seenSince;
        topMark = saved.topMark;
      }

      let pages = 0;
      let failed = false;
      while (buffer.length < limit && more && pages < PAGES_MAX && !disposed) {
        if (signal.aborted) throw abortError(signal);
        let page: SyncHistoryPage | null | undefined;
        try {
          page = await found.sync.getHistory(at, last);
        } catch {
          if (signal.aborted) throw abortError(signal);
          failed = true;
          break;
        }
        if (signal.aborted) throw abortError(signal);
        pages++;
        const rawItems = Array.isArray(page?.items) ? page.items : [];
        const items = rawItems.filter((item): item is SyncHistoryItem => validItem(item) && !seenIds.has(String(item.uid)));
        if (!items.length) {
          more = false;
          break;
        }
        const cut = items.findIndex(item => typeof item.relatedpath === "string" && item.relatedpath.length > 0 && !item.deleted);
        const taken = cut === -1 ? items : items.slice(0, cut + 1);
        for (const item of taken) {
          const id = syncId(item.uid);
          seenIds.add(String(item.uid));
          uids.set(id, item.uid);
          if (item.deleted) {
            deletedIds.add(id);
            buffer.push({ id, at: toMoment(item.ts), path: item.path, by: null, message: null, uid: item.uid });
            if (topMark === null) topMark = id;
          } else if (typeof item.relatedpath === "string" && item.relatedpath.length > 0) {
            continue;
          } else {
            buffer.push({ id, at: toMoment(item.ts), path: item.path, by: null, message: null, uid: item.uid });
            if (topMark === null) topMark = id;
          }
        }
        const tail = taken[taken.length - 1]!;
        const nextAt = cut !== -1 && typeof tail.relatedpath === "string" && tail.relatedpath ? tail.relatedpath : tail.path;
        if (cut !== -1 && seenPaths.has(nextAt)) {
          more = false;
          break;
        }
        seenPaths.add(nextAt);
        more = page?.more === true || cut !== -1;
        last = tail.uid;
        at = nextAt;
      }

      const slice = buffer.slice(0, limit);
      const rest = buffer.slice(limit);
      const since = ask.since;
      const sinceRaw = since && since.startsWith(PREFIX) ? since.slice(PREFIX.length) : null;
      const sinceNum = sinceRaw !== null ? numericUid(sinceRaw) : null;

      if (since && ask.after === null && topMark === since) seenSince = true;
      const versions: Omit<VersionInfo, "source">[] = slice.map(entry => {
        let isNew = false;
        if (since && !seenSince) {
          if (entry.id === since) {
            seenSince = true;
          } else {
            const entryNum = numericUid(entry.uid);
            if (sinceNum !== null && entryNum !== null && entryNum <= sinceNum) seenSince = true;
            else isNew = true;
          }
        }
        return { id: entry.id, at: entry.at, path: entry.path, by: entry.by, message: entry.message, isNew };
      });

      const hasMore = !failed && (rest.length > 0 || more);
      const next = hasMore ? saveCursor({
        path,
        at,
        last,
        more,
        seenPaths: [...seenPaths],
        seenIds: [...seenIds],
        buffer: rest,
        seenSince,
        topMark,
      }) : null;

      if (failed) {
        const state: SourceState = versions.length > 0 || ask.after !== null ? "partial" : "unreadable";
        return { state, versions, next: null, mark: topMark };
      }
      if (!versions.length && ask.after === null) return emptyList("empty", topMark);
      return { state: "ready", versions, next, mark: topMark };
    },

    async read(versions, signal) {
      if (signal.aborted) throw abortError(signal);
      const out = new Map<string, VersionText>();
      if (!versions.length) return out;
      const unique = [...new Set(versions.map(v => v.id))];
      const results = await Promise.all(unique.map(async id => [id, await fetchOne(id, signal)] as const));
      for (const [id, text] of results) out.set(id, text);
      return out;
    },

    dispose() {
      disposed = true;
      uids.clear();
      deletedIds.clear();
      texts.clear();
      reading.clear();
      cursors.clear();
      cachedBytes = 0;
    },
  };
}
