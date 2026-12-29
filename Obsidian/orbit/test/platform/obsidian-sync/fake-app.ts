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

export function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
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
  readonly allowTypes?: readonly string[];
  readonly ignoreFolders?: readonly string[];
  readonly perFileMax?: number;
  readonly pause?: boolean;
  readonly syncing?: boolean;
  readonly error?: boolean;
  readonly ready?: boolean;
  readonly initial?: boolean;
  readonly version?: number;
}

export function createFakeObsidianSyncApp(options: FakeSyncOptions = {}) {
  const listeners = new Map<string, Set<() => void>>();
  let openSettingsCount = 0;
  let settingTabOpened: string | null = null;
  let nextUid = options.version ?? 0;

  const filter = {
    allowTypes: new Set<string>(options.allowTypes ?? []),
    ignoreFolders: [...(options.ignoreFolders ?? [])],
    allowSyncFile(path: string, isFolder = false): boolean {
      for (const dir of this.ignoreFolders) {
        if ((isFolder && path === dir) || path.startsWith(dir + "/")) return false;
      }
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
    getStatus() {
      if (!this.initialized) return "uninitialized";
      if (!this.vaultId) return "disconnected";
      if (this.error || Object.keys(this.fileRetry).length > 0) return "error";
      if (this.pause) return "paused";
      if (this.syncing) return "syncing";
      return "synced";
    },
    setSyncType(type: string, allow: boolean) {
      if (allow) this.filter.allowTypes.add(type);
      else this.filter.allowTypes.delete(type);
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
  };

  const syncPluginWrapper = {
    enabled: options.enabled ?? true,
    instance,
  };

  const app: Record<string, any> = {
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
      folder: false,
      hash,
      size: bytes.byteLength + 28,
      mtime: extra.mtime ?? Date.now(),
      ctime: extra.ctime ?? Date.now(),
      uid,
      device: extra.device ?? "iPhone",
      user: extra.user ?? 42,
      ...extra,
    };
    instance.serverFiles[path] = entry;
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
      case "syncTypeToggle":
        delete instance.setSyncType;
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
    logEntry,
    listenerCount,
    omitMember,
    get openSettingsCount() { return openSettingsCount; },
    get settingTabOpened() { return settingTabOpened; },
  };
}
