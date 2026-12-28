import { createHash } from "node:crypto";
import type { Clock } from "../../../src/kernel/index.ts";

export interface FakeServerFile {
  path: string;
  folder?: boolean;
  deleted?: boolean;
  hash?: string;
  size?: number;
  ctime?: number;
  mtime?: number;
  uid?: number;
  device?: string;
  user?: number;
}

export interface FakeLocalFile {
  path: string;
  folder?: boolean;
  hash?: string;
  size?: number;
  ctime?: number;
  mtime?: number;
  synctime?: number;
  previouspath?: string;
}

export interface FakeLogEntry {
  file?: string;
  info: string;
  ts: number;
  error: boolean;
  type: string;
}

export interface FakeHistoryEntry {
  uid: number;
  ts: number;
  size: number;
  path: string;
  relatedpath?: string;
  deleted?: boolean;
  folder?: boolean;
  device?: string;
  user?: number;
}

const IMAGE_EXTS = new Set(["bmp", "png", "jpg", "jpeg", "gif", "svg", "webp", "avif"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "3gp", "flac", "ogg", "oga", "opus"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "ogv", "mov", "mkv"]);
const PDF_EXTS = new Set(["pdf"]);
const DEFAULT_TYPES = ["image", "audio", "pdf", "video"];
const DEFAULT_SPECIAL = ["app", "appearance", "appearance-data", "hotkey", "core-plugin", "core-plugin-data"];

export function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function extOf(path: string): string {
  const base = path.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

function isHiddenPath(path: string): boolean {
  return path.split("/").some(seg => seg.startsWith("."));
}

function isPluginFile(name: string): boolean {
  return name === "manifest.json" || name === "main.js" || name === "styles.css" || name === "data.json";
}

export interface FakeClock extends Clock {
  advance(ms: number): Promise<void>;
  triggerWake(): void;
  readonly activeTimers: number;
  readonly totalWaitsScheduled: number;
  readonly totalWakeUps: number;
}

export function createFakeClock(startAt = Date.UTC(2026, 11, 29, 8, 0, 0)): FakeClock {
  let now = startAt;
  let totalWaitsScheduled = 0;
  let totalWakeUps = 0;
  const timers = new Set<{ due: number; done: () => void }>();
  const wakeListeners = new Set<() => void>();

  return {
    now: () => now,
    get activeTimers() { return timers.size; },
    get totalWaitsScheduled() { return totalWaitsScheduled; },
    get totalWakeUps() { return totalWakeUps; },
    wait(ms: number, signal: AbortSignal): Promise<void> {
      if (signal.aborted) return Promise.resolve();
      totalWaitsScheduled++;
      return new Promise<void>(resolve => {
        const entry = {
          due: now + Math.max(0, ms),
          done: () => {
            if (!timers.delete(entry)) return;
            signal.removeEventListener("abort", onAbort);
            totalWakeUps++;
            resolve();
          },
        };
        const onAbort = () => {
          if (!timers.delete(entry)) return;
          resolve();
        };
        timers.add(entry);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    },
    woke(run: () => void, signal: AbortSignal) {
      if (signal.aborted) return;
      wakeListeners.add(run);
      signal.addEventListener("abort", () => { wakeListeners.delete(run); }, { once: true });
    },
    async frame() {},
    async idle() {},
    async advance(ms: number) {
      const target = now + ms;
      while (true) {
        let next: { due: number; done: () => void } | undefined;
        for (const t of timers) {
          if (t.due <= target && (!next || t.due < next.due)) next = t;
        }
        if (!next) break;
        now = next.due;
        next.done();
        await Promise.resolve();
      }
      now = target;
      await Promise.resolve();
    },
    triggerWake() {
      for (const fn of [...wakeListeners]) fn();
    },
  };
}

export interface FakeSyncOptions {
  readonly enabled?: boolean;
  readonly initialized?: boolean;
  readonly vaultId?: string | null;
  readonly vaultName?: string | null;
  readonly deviceName?: string;
  readonly userId?: number;
  readonly configDir?: string;
  readonly allowTypes?: readonly string[];
  readonly allowSpecialFiles?: readonly string[];
  readonly ignoreFolders?: readonly string[];
  readonly perFileMax?: number;
  readonly conflictAction?: "merge" | "conflict";
  readonly pause?: boolean;
  readonly syncing?: boolean;
  readonly error?: boolean;
  readonly ready?: boolean;
  readonly initial?: boolean;
  readonly version?: number;
  readonly usernames?: Readonly<Record<string, string>>;
}

export function createFakeObsidianSyncApp(options: FakeSyncOptions = {}) {
  const configDir = options.configDir ?? ".obsidian";
  const listeners = new Map<string, Set<() => void>>();
  let requestSyncCount = 0;
  let openSettingsCount = 0;
  let settingTabOpened: string | null = null;
  let nextUid = options.version ?? 0;

  const historyByPath = new Map<string, FakeHistoryEntry[]>();
  const contentByUid = new Map<number, Uint8Array>();
  const restoredCalls: Array<{ uid: number; path?: string }> = [];

  const filter = {
    allowTypes: new Set<string>(options.allowTypes ?? DEFAULT_TYPES),
    allowSpecialFiles: new Set<string>(options.allowSpecialFiles ?? DEFAULT_SPECIAL),
    ignoreFolders: [...(options.ignoreFolders ?? [])],
    allowSyncFile(path: string, isFolder = false): boolean {
      for (const dir of this.ignoreFolders) {
        if ((isFolder && path === dir) || path.startsWith(dir + "/")) return false;
      }
      if (!isFolder && path.startsWith(configDir + "/")) {
        const sub = path.slice(configDir.length + 1);
        const parts = sub.split("/");
        if (parts.some(p => p === "node_modules" || p.startsWith("."))) return false;
        const base = parts[parts.length - 1] ?? "";
        const ext = extOf(base);
        if (sub === "workspace.json" || sub === "workspace-mobile.json") return false;
        let special: string | null = null;
        if (sub === "app.json" || sub === "types.json") special = "app";
        else if (sub === "appearance.json") special = "appearance";
        else if (sub === "hotkeys.json") special = "hotkey";
        else if (sub === "core-plugins.json" || sub === "core-plugins-migration.json") special = "core-plugin";
        else if (sub === "community-plugins.json") special = "community-plugin";
        else if ((parts[0] === "themes" && parts.length === 3 && (base === "theme.css" || base === "manifest.json")) || (parts[0] === "snippets" && parts.length === 2 && ext === "css")) special = "appearance-data";
        else if (parts.length === 1 && ext === "json") special = "core-plugin-data";
        else if (parts[0] === "plugins" && parts.length === 3 && isPluginFile(base)) special = "community-plugin-data";
        return Boolean(special && this.allowSpecialFiles.has(special));
      }
      if (isHiddenPath(path)) return false;
      if (isFolder) return true;
      const ext = extOf(path);
      if (ext === "md" || ext === "canvas" || ext === "base") return true;
      if (IMAGE_EXTS.has(ext)) return this.allowTypes.has("image");
      if (ext === "webm") return this.allowTypes.has("audio") || this.allowTypes.has("video");
      if (AUDIO_EXTS.has(ext)) return this.allowTypes.has("audio");
      if (VIDEO_EXTS.has(ext)) return this.allowTypes.has("video");
      if (PDF_EXTS.has(ext)) return this.allowTypes.has("pdf");
      return this.allowTypes.has("unsupported");
    },
  };

  const emit = (event: string) => {
    const set = listeners.get(event);
    if (!set) return;
    for (const cb of [...set]) cb();
  };

  const instance: Record<string, any> = {
    id: "sync",
    initialized: options.initialized ?? true,
    vaultId: options.vaultId === undefined ? "vault-remote-1" : options.vaultId,
    vaultName: options.vaultName === undefined ? "Personal Vault" : options.vaultName,
    deviceName: options.deviceName ?? "MacBook Pro",
    userId: options.userId ?? 42,
    conflictAction: options.conflictAction ?? "merge",
    version: options.version ?? 0,
    initial: options.initial ?? false,
    ready: options.ready ?? true,
    pause: options.pause ?? false,
    syncing: options.syncing ?? false,
    error: options.error ?? false,
    syncStatus: options.vaultId === null ? "Uninitialized" : "Fully synced",
    localFiles: Object.create(null) as Record<string, FakeLocalFile>,
    serverFiles: Object.create(null) as Record<string, FakeServerFile>,
    newServerFiles: [] as FakeServerFile[],
    fileRetry: Object.create(null) as Record<string, { count: number; error: string; ts: number }>,
    skippedFiles: Object.create(null) as Record<string, string>,
    syncLog: [] as FakeLogEntry[],
    server: options.vaultId === null ? null : {
      perFileMax: options.perFileMax ?? 5 * 1024 * 1024,
      isConnected: () => true,
    },
    filter,
    getRemoteVaultId() { return this.vaultId; },
    getRemoteVaultName() { return this.vaultName; },
    getStatus() {
      if (!this.initialized) return "uninitialized";
      if (!this.vaultId) return "disconnected";
      if (this.error || Object.keys(this.fileRetry).length > 0) return "error";
      if (this.pause) return "paused";
      if (this.syncing) return "syncing";
      return "synced";
    },
    getPause() { return this.pause; },
    setPause(paused: boolean) {
      this.pause = paused;
      this.syncStatus = paused ? "Paused" : "Resumed";
      this.syncLog.push({ info: paused ? "Paused" : "Resumed. Detecting changes...", ts: Date.now(), error: false, type: "" });
      emit("new-log");
      emit("status-change");
    },
    requestSync() {
      requestSyncCount++;
      emit("status-change");
    },
    setSyncType(type: string, allow: boolean) {
      if (allow) this.filter.allowTypes.add(type);
      else this.filter.allowTypes.delete(type);
      emit("status-change");
    },
    setAllowSpecialFile(type: string, allow: boolean) {
      if (allow) this.filter.allowSpecialFiles.add(type);
      else this.filter.allowSpecialFiles.delete(type);
      emit("status-change");
    },
    openSettings() {
      openSettingsCount++;
      app.setting.open();
      app.setting.openTabById("sync");
    },
    on(event: string, cb: () => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(cb);
      return { event, cb };
    },
    offref(ref: { event: string; cb: () => void }) {
      listeners.get(ref.event)?.delete(ref.cb);
    },
    async getHistory(path: string, lastUid: number | null) {
      const all = historyByPath.get(path) ?? [];
      const filtered = lastUid == null ? all : all.filter(item => item.uid < lastUid);
      const pageSize = 2;
      const items = filtered.slice(0, pageSize);
      return { items, more: filtered.length > pageSize };
    },
    async getContentForVersion(uid: number) {
      const bytes = contentByUid.get(uid);
      if (!bytes) throw new Error(`Version ${uid} not found`);
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    async restoreVersion(uid: number, path?: string) {
      restoredCalls.push(path !== undefined ? { uid, path } : { uid });
    },
    async getUsernames() {
      return { ...(options.usernames ?? { "42": "Alice" }) };
    },
  };

  const syncPluginWrapper = {
    enabled: options.enabled ?? true,
    instance,
  };

  const app: Record<string, any> = {
    vault: {
      configDir,
      getName: () => "TestVault",
    },
    internalPlugins: {
      plugins: {
        sync: syncPluginWrapper,
      },
    },
    setting: {
      opened: false,
      open() { this.opened = true; },
      openTabById(id: string) { settingTabOpened = id; },
    },
  };

  const pushServerFile = (path: string, content: string | Uint8Array | null, extra: Partial<FakeServerFile> = {}) => {
    const uid = extra.uid ?? ++nextUid;
    instance.version = Math.max(instance.version, uid);
    if (content === null) {
      const entry: FakeServerFile = {
        path,
        deleted: true,
        uid,
        mtime: extra.mtime ?? Date.now(),
        device: extra.device ?? "iPhone",
        user: extra.user ?? 42,
        ...extra,
      };
      instance.serverFiles[path] = entry;
      return entry;
    }
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const hash = extra.hash ?? sha256Hex(bytes);
    const entry: FakeServerFile = {
      path,
      deleted: false,
      hash,
      size: bytes.byteLength,
      mtime: extra.mtime ?? Date.now(),
      ctime: extra.ctime ?? Date.now(),
      uid,
      device: extra.device ?? "iPhone",
      user: extra.user ?? 42,
      ...extra,
    };
    instance.serverFiles[path] = entry;
    contentByUid.set(uid, bytes);
    const list = historyByPath.get(path) ?? [];
    list.unshift({
      uid,
      ts: entry.mtime!,
      size: bytes.byteLength,
      path,
      ...(entry.device !== undefined ? { device: entry.device } : {}),
      ...(entry.user !== undefined ? { user: entry.user } : {}),
    });
    historyByPath.set(path, list);
    return entry;
  };

  const putLocalFile = (path: string, content: string | Uint8Array, extra: Partial<FakeLocalFile> = {}) => {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const entry: FakeLocalFile = {
      path,
      hash: extra.hash ?? sha256Hex(bytes),
      size: bytes.byteLength,
      mtime: extra.mtime ?? Date.now(),
      ctime: extra.ctime ?? Date.now(),
      ...extra,
    };
    instance.localFiles[path] = entry;
    return entry;
  };

  const addHistoryEntry = (path: string, entry: FakeHistoryEntry, content?: string | Uint8Array) => {
    const list = historyByPath.get(path) ?? [];
    list.push(entry);
    historyByPath.set(path, list);
    if (content !== undefined) {
      contentByUid.set(entry.uid, typeof content === "string" ? new TextEncoder().encode(content) : content);
    }
  };

  const logEntry = (entry: Partial<FakeLogEntry> & { info: string }) => {
    instance.syncLog.push({
      ts: entry.ts ?? Date.now(),
      error: entry.error ?? false,
      type: entry.type ?? "",
      ...(entry.file !== undefined ? { file: entry.file } : {}),
      info: entry.info,
    });
    emit("new-log");
  };

  const listenerCount = () => {
    let total = 0;
    for (const set of listeners.values()) total += set.size;
    return total;
  };

  const omitMember = (memberId: string) => {
    switch (memberId) {
      case "syncPlugin":
        delete app.internalPlugins.plugins.sync;
        break;
      case "syncVault":
        delete instance.getRemoteVaultId;
        delete instance.vaultId;
        break;
      case "syncStatus":
        delete instance.getStatus;
        break;
      case "syncEvents":
        delete instance.on;
        delete instance.offref;
        break;
      case "syncFiles":
        delete instance.serverFiles;
        delete instance.localFiles;
        break;
      case "syncServer":
        instance.server = null;
        break;
      case "syncFilter":
        delete instance.filter;
        break;
      case "syncPause":
        delete instance.setPause;
        break;
      case "syncRequest":
        delete instance.requestSync;
        break;
      case "syncTypeToggle":
        delete instance.setSyncType;
        break;
      case "syncConflictAction":
        delete instance.conflictAction;
        break;
      case "syncLog":
        delete instance.syncLog;
        break;
      case "syncHistory":
        delete instance.getHistory;
        delete instance.getContentForVersion;
        break;
      case "syncUsernames":
        delete instance.getUsernames;
        break;
      case "syncOpenSettings":
        delete instance.openSettings;
        delete app.setting;
        break;
      default:
        throw new Error(`Unknown member id: ${memberId}`);
    }
  };

  return {
    app,
    instance,
    syncPluginWrapper,
    emit,
    pushServerFile,
    putLocalFile,
    addHistoryEntry,
    logEntry,
    listenerCount,
    omitMember,
    get requestSyncCount() { return requestSyncCount; },
    get openSettingsCount() { return openSettingsCount; },
    get settingTabOpened() { return settingTabOpened; },
    get restoredCalls() { return restoredCalls; },
  };
}
