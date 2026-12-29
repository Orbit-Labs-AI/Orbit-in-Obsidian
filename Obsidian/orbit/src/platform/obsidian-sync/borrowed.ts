import { logFolder as log } from "../../shared/orbit-root.ts";
import { sha256 } from "../../kernel/sha256.ts";
import type { CarrierState, Piece } from "../../contracts/sync.ts";

interface Native {
  initialized: boolean;
  conflictAction?: string;
  syncLog?: readonly { type?: string; info?: string; file?: string; ts?: number; error?: boolean }[];
  vaultId: unknown;
  getRemoteVaultId(): unknown;
  getStatus(): unknown;
  initial: boolean;
  ready: boolean;
  syncing: boolean;
  pause: boolean;
  error: boolean;
  syncStatus: string;
  version: number;
  server: { perFileMax: number; isConnected(): unknown } | null;
  localFiles: Record<string, { hash: string; size: number }>;
  serverFiles: Record<string, { path: string; uid: number; deleted: boolean; folder: boolean; hash: string; size: number }>;
  newServerFiles: unknown[];
  skippedFiles: Record<string, string>;
  fileRetry: Record<string, unknown>;
  filter: {
    allowTypes: Set<string>;
    ignoreFolders: string[];
    allowSyncFile(path: string, folder: boolean): unknown;
  };
  on(event: string, fn: () => void): unknown;
  offref(ref: unknown): void;
  setSyncType(type: string, enabled: boolean): unknown;
  forceSaveData?(): unknown;
  openSettings(): unknown;
}

type Plugin = { enabled: boolean; instance: Native };
const validNumber = (n: number) => Number.isSafeInteger(n) && n >= 0;
const dictionary = (o: object) => !!o && typeof o === "object" && [null, Object.prototype].includes(Object.getPrototypeOf(o));
const sample = log + "record.jsonl";
const encryptedOverhead = 12 + 16;
type Reason = CarrierState["phase"] | "unknown" | "other-types-off" | "excluded";
export type Reading = { reason: Reason } | ReturnType<typeof tooLarge>;
const tooLarge = (path: string) => ({ reason: "too-large" as const, file: path.slice(path.lastIndexOf("/") + 1) });

function immediate(value: unknown) {
  if (value && typeof (value as PromiseLike<unknown>).then === "function") {
    void Promise.resolve(value).catch(() => undefined);
    throw new TypeError("Expected a synchronous Sync API");
  }
  return value;
}

function read<T>(get: () => T): T | undefined {
  try { return get(); }
  catch { return undefined; }
}

function vault(sync: Native) {
  const id = immediate(sync.getRemoteVaultId());
  if (sync.vaultId === id && (id === null || typeof id === "string" && id.trim())) return id;
  return undefined;
}

function matches(sync: Native, { path, bytes, sum }: Piece) {
  if (!Object.hasOwn(sync.serverFiles, path)) return false;
  const entry = sync.serverFiles[path], local = sync.localFiles[path];
  if (!entry || entry.path !== path || entry.deleted !== false || entry.folder !== false ||
    !Number.isSafeInteger(entry.uid) || entry.uid < 1 || entry.uid > sync.version ||
    !validNumber(bytes) || !validNumber(entry.size) || (entry.size !== bytes && entry.size !== bytes + encryptedOverhead) ||
    typeof sum !== "string" || !/^(?:[a-f0-9]{20}|[a-f0-9]{64})$/.test(sum)) return false;
  const hash = entry.hash;
  return typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) && hash.startsWith(sum) &&
    (!local || local.size === bytes && local.hash === hash);
}

export function downloaded(app: unknown, path: string, text: string): boolean {
  return read(() => {
    const plugin = pluginOf(app);
    if (plugin.enabled !== true || plugin.instance.initialized !== true) return false;
    const sync = plugin.instance;
    if (!dictionary(sync.serverFiles) || !dictionary(sync.localFiles) || !Object.hasOwn(sync.serverFiles, path)) return false;
    const remote = sync.serverFiles[path], local = sync.localFiles[path];
    if (!remote || remote.deleted !== false || remote.folder !== false || typeof remote.hash !== "string" || !/^[a-f0-9]{64}$/.test(remote.hash)) return false;
    const bytes = new TextEncoder().encode(text).byteLength;
    if (!validNumber(remote.size) || (remote.size !== bytes && remote.size !== bytes + encryptedOverhead)) return false;
    if (local && (local.size !== bytes || local.hash !== remote.hash)) return false;
    return remote.hash === sha256(text);
  }) === true;
}

function observe(plugin: Plugin, online: boolean, original: string | null | undefined, path = sample, bytes = 1, piece?: Piece): Reason | ReturnType<typeof tooLarge> {
  if (plugin.enabled === false) return "not-set-up";
  if (plugin.enabled !== true) return "unknown";
  const sync = plugin.instance;
  const id = vault(sync), status = immediate(sync.getStatus());
  if (sync.initialized !== true || id === undefined) return "unknown";
  if (id === null) return status === "disconnected" ? "not-set-up" : "unknown";
  const { filter, server } = sync;
  if (!(filter.allowTypes instanceof Set) || ![...filter.allowTypes].every(t => typeof t === "string") ||
    !Array.isArray(filter.ignoreFolders) ||
    !filter.ignoreFolders.every(dir => typeof dir === "string" && dir.length > 0)) return "unknown";
  const allowed = immediate(filter.allowSyncFile(path, false));
  if (typeof allowed !== "boolean") return "unknown";
  if (path.endsWith(".jsonl") && !filter.allowTypes.has("unsupported")) return allowed ? "unknown" : "other-types-off";
  if (!online) return "offline";
  if (typeof sync.syncStatus !== "string") return "unknown";
  if (status === "paused") return "paused";
  if (status === "error") return "failed";
  if (status !== "synced" && status !== "syncing") return "unknown";
  if (!allowed || (path === sample && filter.ignoreFolders.some(dir => dir.startsWith(log)))) return "excluded";
  if (!server || immediate(server.isConnected()) !== true || !validNumber(server.perFileMax) || !validNumber(bytes)) return "unknown";
  if (bytes > server.perFileMax) return path === sample ? "excluded" : tooLarge(path);
  if (!dictionary(sync.localFiles) || !dictionary(sync.serverFiles) || !dictionary(sync.skippedFiles) ||
    !dictionary(sync.fileRetry) || !Array.isArray(sync.newServerFiles) || !validNumber(sync.version) ||
    [sync.initial, sync.ready, sync.syncing, sync.pause, sync.error].some(v => typeof v !== "boolean")) return "unknown";
  if (path === sample) {
    for (const key in sync.skippedFiles) if (key.startsWith(log)) {
      return sync.skippedFiles[key]?.startsWith("File too large to sync") ? tooLarge(key) : "unknown";
    }
  } else if (Object.hasOwn(sync.skippedFiles, path)) {
    return sync.skippedFiles[path]?.startsWith("File too large to sync") ? tooLarge(path) : "unknown";
  }
  if (sync.pause || sync.error || Object.keys(sync.fileRetry).length) return "unknown";
  if (sync.initial || !sync.ready || sync.newServerFiles.length || status === "syncing" || sync.syncing) return "working";
  if (sync.syncStatus !== "Fully synced") return "unknown";
  if (piece && (id !== original || !matches(sync, piece))) return "unknown";
  return "settled";
}

const pluginOf = (app: unknown) => (app as { internalPlugins: { plugins: { sync: Plugin } } }).internalPlugins.plugins.sync;

export function watchCopies(app: unknown, now: () => number) {
  const native = read(() => pluginOf(app).instance);
  const copies = new Map<string, number>();
  const enabled = () => !!native && read(() => {
    const plugin = pluginOf(app);
    return plugin.enabled && plugin.instance === native && native.conflictAction === "conflict";
  }) === true;
  let last = read(() => native?.syncLog?.at(-1));
  const heard = () => {
    const item = read(() => native?.syncLog?.at(-1));
    if (!enabled() || !item || item === last) return;
    last = item;
    if (item.info === "Fully synced") copies.clear();
    if (item.type !== "merge" || item.error || item.info !== "Conflicted copy stored" || !item.file || !item.ts) return;
    const elapsed = now() - item.ts;
    if (elapsed < 0 || elapsed > 10_000) return;
    copies.set(item.file, item.ts);
  };
  const ref = read(() => native?.on("new-log", heard));
  return {
    has(path: string) {
      const at = copies.get(path);
      if (!ref || at === undefined || !enabled() || now() < at || now() - at > 10_000) return false;
      copies.delete(path);
      return true;
    },
    stop() { copies.clear(); if (ref && native) native.offref(ref); },
  };
}

export function syncVault(app: unknown): string | null {
  return read(() => {
    const plugin = pluginOf(app);
    if (plugin.enabled === true && plugin.instance.initialized === true) return vault(plugin.instance);
  }) ?? null;
}

export function usesSync(app: unknown): boolean { return syncVault(app) !== null; }

export function borrow(app: unknown, online: () => boolean) {
  const plugin = () => pluginOf(app);
  const native = () => plugin().instance;
  let original = read(() => vault(native()));
  function check(path?: string, bytes?: number, piece?: Piece): Reading {
    const result = read<ReturnType<typeof observe>>(() => {
      if (path !== undefined && (!path || typeof path !== "string" || bytes === undefined)) return "unknown";
      const current = plugin();
      if (!original && current.enabled && current.instance.initialized) original = vault(current.instance);
      return observe(current, online(), original, path, bytes, piece);
    }) ?? "unknown";
    return typeof result === "string" ? { reason: result } : result;
  }
  function progress() {
    return read(() => {
      const current = plugin(), sync = current.instance;
      if (current.enabled !== true) return;
      if (sync.initialized === false) return "loading";
      if (!sync.initialized || !original || vault(sync) !== original || !Array.isArray(sync.newServerFiles)) return;
      const pending = sync.newServerFiles.length;
      if (pending || sync.initial === true || sync.ready === false || sync.syncing === true) return [sync.version, pending, sync.initial, sync.ready].join(":");
    });
  }
  function listen(changed: () => void) {
    const releases: (() => void)[] = [];
    const stop = () => { for (const release of releases.splice(0)) read(release); };
    const subscribed = read(() => {
      const sync = native(), off = sync.offref.bind(sync);
      for (const event of ["status-change", "new-log"]) {
        const ref = immediate(sync.on(event, changed));
        if (!ref || typeof ref !== "object") return false;
        releases.push(() => off(ref));
      }
      return true;
    });
    if (subscribed) return stop;
    stop();
    return undefined;
  }
  return {
    check, listen, progress,
    conflicts: () => read(() => {
      const current = plugin(), sync = current.instance;
      if (!original || !current.enabled || !sync.initialized || vault(sync) !== original || sync.conflictAction !== "merge") return;
      return { canChange: typeof sync.forceSaveData === "function" };
    }),
    saveCopies: () => read(() => {
      const current = plugin(), sync = current.instance;
      if (!original || !current.enabled || !sync.initialized || vault(sync) !== original ||
        sync.conflictAction !== "merge" || typeof sync.forceSaveData !== "function") return false;
      sync.conflictAction = "conflict";
      let saved = false;
      try {
        saved = immediate(sync.forceSaveData()) === undefined && native() === sync && vault(sync) === original &&
          sync.conflictAction === "conflict";
        return saved;
      } finally {
        if (!saved && sync.conflictAction === "conflict") sync.conflictAction = "merge";
      }
    }) === true,
    canOpen: () => read(() => typeof native().openSettings === "function") === true,
    canEnable: () => read(() => typeof native().setSyncType === "function") === true,
    open: () => read(() => immediate(native().openSettings()) === undefined) === true,
    enable: () => read(() => {
      const sync = native();
      return check().reason === "other-types-off" && immediate(sync.setSyncType("unsupported", true)) === undefined &&
        native() === sync && sync.filter.allowTypes instanceof Set && sync.filter.allowTypes.has("unsupported");
    }) === true,
  };
}
