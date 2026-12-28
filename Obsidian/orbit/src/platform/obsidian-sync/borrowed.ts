import type { Name } from "../../kernel/index.ts";
import type { ObsidianSyncProvenance } from "../../contracts/obsidian-sync.ts";

export const SYNC_OBSERVED_VERSION = "1.16.2";

export interface RawSyncServerFile {
  readonly path?: string;
  readonly folder?: boolean;
  readonly deleted?: boolean;
  readonly hash?: string;
  readonly size?: number;
  readonly ctime?: number;
  readonly mtime?: number;
  readonly uid?: number;
  readonly device?: string;
  readonly user?: number;
}

export interface RawSyncLocalFile {
  readonly path?: string;
  readonly folder?: boolean;
  readonly hash?: string;
  readonly size?: number;
  readonly ctime?: number;
  readonly mtime?: number;
  readonly synctime?: number;
  readonly previouspath?: string;
}

export interface RawSyncLogEntry {
  readonly file?: string;
  readonly info?: string;
  readonly ts?: number;
  readonly error?: boolean;
  readonly type?: string;
}

export interface RawSyncHistoryItem {
  readonly uid: number;
  readonly ts: number;
  readonly size: number;
  readonly path: string;
  readonly relatedpath?: string;
  readonly deleted?: boolean;
  readonly folder?: boolean;
  readonly device?: string;
  readonly user?: number;
}

export interface SyncPluginHandle {
  readonly enabled: boolean;
  readonly instance?: Record<string, unknown>;
}

export interface SyncVaultHandle {
  readonly initialized: boolean;
  getRemoteVaultId(): string | null;
  getRemoteVaultName(): string | null;
  readonly deviceName: string;
  readonly userId: number;
}

export interface SyncStatusHandle {
  getStatus(): string;
  readonly syncStatus: string;
  readonly pause: boolean;
  readonly syncing: boolean;
  readonly error: boolean;
  readonly ready: boolean;
  readonly initial: boolean;
  readonly version: number;
}

export interface SyncEventsHandle {
  on(event: "status-change" | "new-log", callback: () => void): unknown;
  offref(ref: unknown): void;
}

export interface SyncFilesHandle {
  readonly localFiles: Readonly<Record<string, RawSyncLocalFile>>;
  readonly serverFiles: Readonly<Record<string, RawSyncServerFile>>;
  readonly newServerFiles: readonly RawSyncServerFile[];
  readonly fileRetry: Readonly<Record<string, { readonly count?: number; readonly error?: string; readonly ts?: number }>>;
  readonly skippedFiles: Readonly<Record<string, string>>;
}

export interface SyncServerHandle {
  readonly perFileMax: number | null;
  isConnected(): boolean | null;
}

export interface SyncFilterHandle {
  readonly allowTypes: ReadonlySet<string>;
  readonly allowSpecialFiles: ReadonlySet<string>;
  readonly ignoreFolders: readonly string[];
  allowSyncFile?(path: string, isFolder?: boolean): boolean;
}

export interface SyncPauseHandle {
  setPause(paused: boolean): void;
  getPause(): boolean;
}

export interface SyncRequestHandle {
  requestSync(): void | Promise<void>;
}

export interface SyncTypeToggleHandle {
  setSyncType(type: string, allow: boolean): void;
}

export interface SyncConflictActionHandle {
  read(): "merge" | "conflict" | "unknown";
}

export interface SyncLogHandle {
  read(): readonly RawSyncLogEntry[];
}

export interface SyncHistoryHandle {
  getHistory(path: string, lastUid: number | null): Promise<{ readonly items: readonly RawSyncHistoryItem[]; readonly more: boolean }>;
  getContentForVersion(uid: number): Promise<ArrayBuffer>;
  restoreVersion?(uid: number, path?: string): Promise<void>;
}

export interface SyncUsernamesHandle {
  getUsernames(): Promise<Readonly<Record<string, string>>>;
}

export interface SyncOpenSettingsHandle {
  open(): boolean;
}

export interface SyncBorrowedMap {
  readonly syncPlugin: SyncPluginHandle;
  readonly syncVault: SyncVaultHandle;
  readonly syncStatus: SyncStatusHandle;
  readonly syncEvents: SyncEventsHandle;
  readonly syncFiles: SyncFilesHandle;
  readonly syncServer: SyncServerHandle;
  readonly syncFilter: SyncFilterHandle;
  readonly syncPause: SyncPauseHandle;
  readonly syncRequest: SyncRequestHandle;
  readonly syncTypeToggle: SyncTypeToggleHandle;
  readonly syncConflictAction: SyncConflictActionHandle;
  readonly syncLog: SyncLogHandle;
  readonly syncHistory: SyncHistoryHandle;
  readonly syncUsernames: SyncUsernamesHandle;
  readonly syncOpenSettings: SyncOpenSettingsHandle;
}

export type SyncBorrowedId = keyof SyncBorrowedMap;

export interface SyncBorrowedEntry<K extends SyncBorrowedId = SyncBorrowedId> {
  readonly id: K;
  readonly path: string;
  readonly appVersion: string;
  readonly provenance: ObsidianSyncProvenance;
  readonly codeSignatures: readonly string[];
  readonly missing: Name;
  readonly read: (app: unknown) => SyncBorrowedMap[K] | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function getSyncWrapper(app: unknown): Record<string, unknown> | undefined {
  const plugins = asRecord(asRecord(asRecord(app)?.["internalPlugins"])?.["plugins"]);
  return asRecord(plugins?.["sync"]);
}

function getSyncInstance(app: unknown): Record<string, unknown> | undefined {
  return asRecord(getSyncWrapper(app)?.["instance"]);
}

export const SYNC_BORROWED: readonly SyncBorrowedEntry[] = [
  {
    id: "syncPlugin",
    path: "app.internalPlugins.plugins.sync.{enabled,instance}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ['this.id="sync"', "this.defaultOn=!0"],
    missing: {
      en: "Orbit cannot find Obsidian's built-in Sync plugin in this version of Obsidian.",
      zh: "Orbit 无法在此版本的 Obsidian 中找到内置的 Sync 插件。",
    },
    read(app) {
      const wrapper = getSyncWrapper(app);
      if (!wrapper || typeof wrapper["enabled"] !== "boolean") return;
      const inst = asRecord(wrapper["instance"]);
      return {
        get enabled() { return Boolean(wrapper["enabled"]); },
        ...(inst ? { instance: inst } : {}),
      };
    },
  },
  {
    id: "syncVault",
    path: "sync.instance.{initialized,vaultId,vaultName,deviceName,userId,getRemoteVaultId,getRemoteVaultName}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ["getRemoteVaultId(){return this.vaultId}", "getRemoteVaultName(){return this.vaultName}"],
    missing: {
      en: "Orbit cannot read which remote vault Obsidian Sync is connected to.",
      zh: "Orbit 无法读取 Obsidian Sync 所连接的远程库信息。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst) return;
      const hasGetter = typeof inst["getRemoteVaultId"] === "function";
      const hasField = "vaultId" in inst;
      if (!hasGetter && !hasField) return;
      return {
        get initialized() { return Boolean(inst["initialized"]); },
        getRemoteVaultId() {
          const val = hasGetter ? (inst["getRemoteVaultId"] as () => unknown).call(inst) : inst["vaultId"];
          return typeof val === "string" && val.length > 0 ? val : null;
        },
        getRemoteVaultName() {
          const val = typeof inst["getRemoteVaultName"] === "function"
            ? (inst["getRemoteVaultName"] as () => unknown).call(inst)
            : inst["vaultName"];
          return typeof val === "string" && val.length > 0 ? val : null;
        },
        get deviceName() { return typeof inst["deviceName"] === "string" ? inst["deviceName"] : ""; },
        get userId() { return typeof inst["userId"] === "number" ? inst["userId"] : -1; },
      };
    },
  },
  {
    id: "syncStatus",
    path: "sync.instance.{getStatus,syncStatus,pause,syncing,error,ready,initial,version}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ["getStatus(){return this.initialized?this.vaultId?"],
    missing: {
      en: "Orbit cannot read live Obsidian Sync status in this version of Obsidian.",
      zh: "Orbit 无法在此版本的 Obsidian 中读取 Obsidian Sync 的实时状态。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["getStatus"] !== "function") return;
      return {
        getStatus: () => String((inst["getStatus"] as () => unknown).call(inst)),
        get syncStatus() { return typeof inst["syncStatus"] === "string" ? inst["syncStatus"] : ""; },
        get pause() { return Boolean(inst["pause"]); },
        get syncing() { return Boolean(inst["syncing"]); },
        get error() { return Boolean(inst["error"]); },
        get ready() { return Boolean(inst["ready"]); },
        get initial() { return Boolean(inst["initial"]); },
        get version() { return typeof inst["version"] === "number" && Number.isFinite(inst["version"]) ? inst["version"] : 0; },
      };
    },
  },
  {
    id: "syncEvents",
    path: "sync.instance.{on,offref}(status-change|new-log)",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ['this.trigger("status-change")', 'this.trigger("new-log")'],
    missing: {
      en: "Orbit cannot subscribe to live Obsidian Sync events; status updates will only refresh on direct checks.",
      zh: "Orbit 无法订阅 Obsidian Sync 的实时事件，状态只会在主动检查时刷新。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["on"] !== "function" || typeof inst["offref"] !== "function") return;
      return {
        on: (event, cb) => (inst["on"] as (e: string, c: () => void) => unknown).call(inst, event, cb),
        offref: ref => { (inst["offref"] as (r: unknown) => void).call(inst, ref); },
      };
    },
  },
  {
    id: "syncFiles",
    path: "sync.instance.{localFiles,serverFiles,newServerFiles,fileRetry,skippedFiles}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "observed-code",
    codeSignatures: ["this.localFiles=Object.create(null);this.serverFiles=Object.create(null);this.newServerFiles=[]"],
    missing: {
      en: "Orbit cannot inspect which files Obsidian Sync has uploaded to the server.",
      zh: "Orbit 无法检查哪些文件已上传到 Obsidian Sync 服务器。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst) return;
      const serverFiles = asRecord(inst["serverFiles"]);
      const localFiles = asRecord(inst["localFiles"]);
      if (!serverFiles || !localFiles) return;
      return {
        get localFiles() { return (asRecord(inst["localFiles"]) ?? {}) as Readonly<Record<string, RawSyncLocalFile>>; },
        get serverFiles() { return (asRecord(inst["serverFiles"]) ?? {}) as Readonly<Record<string, RawSyncServerFile>>; },
        get newServerFiles() { return Array.isArray(inst["newServerFiles"]) ? (inst["newServerFiles"] as readonly RawSyncServerFile[]) : []; },
        get fileRetry() { return (asRecord(inst["fileRetry"]) ?? {}) as SyncFilesHandle["fileRetry"]; },
        get skippedFiles() { return (asRecord(inst["skippedFiles"]) ?? {}) as Readonly<Record<string, string>>; },
      };
    },
  },
  {
    id: "syncServer",
    path: "sync.instance.server.{perFileMax,isConnected}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "expected-with-account",
    codeSignatures: ["this.perFileMax=199*1024*1024", 'Object.hasOwn(k,"perFileMax")'],
    missing: {
      en: "Orbit cannot read the remote server's file size limit; using the 5 MB Standard limit.",
      zh: "Orbit 无法读取远程服务器的文件大小上限，将按 Standard 套餐的 5 MB 上限判断。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      const server = asRecord(inst?.["server"]);
      if (!server) return;
      return {
        get perFileMax() {
          const cur = asRecord(inst?.["server"]);
          const max = cur?.["perFileMax"];
          return typeof max === "number" && Number.isInteger(max) && max > 0 ? max : null;
        },
        isConnected() {
          const cur = asRecord(inst?.["server"]);
          if (!cur || typeof cur["isConnected"] !== "function") return null;
          return Boolean((cur["isConnected"] as () => unknown).call(cur));
        },
      };
    },
  },
  {
    id: "syncFilter",
    path: "sync.instance.filter.{allowTypes,allowSpecialFiles,ignoreFolders,allowSyncFile}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ["_allowSyncFile(t,e)", "this.allowTypes=new Set(BR)", "this.allowSpecialFiles=new Set($Y)"],
    missing: {
      en: "Orbit cannot read Obsidian Sync's file type filters and excluded folders.",
      zh: "Orbit 无法读取 Obsidian Sync 的文件类型开关与排除文件夹列表。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      const filter = asRecord(inst?.["filter"]);
      if (!filter || !(filter["allowTypes"] instanceof Set) || !(filter["allowSpecialFiles"] instanceof Set)) return;
      return {
        get allowTypes() { return filter["allowTypes"] as ReadonlySet<string>; },
        get allowSpecialFiles() { return filter["allowSpecialFiles"] as ReadonlySet<string>; },
        get ignoreFolders() { return Array.isArray(filter["ignoreFolders"]) ? (filter["ignoreFolders"] as readonly string[]) : []; },
        ...(typeof filter["allowSyncFile"] === "function"
          ? { allowSyncFile: (p: string, isFolder = false) => Boolean((filter["allowSyncFile"] as (a: string, b?: boolean) => unknown).call(filter, p, isFolder)) }
          : {}),
      };
    },
  },
  {
    id: "syncPause",
    path: "sync.instance.{setPause,getPause}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "observed-code",
    codeSignatures: ["setPause(e){", "getPause(){return this.pause}"],
    missing: {
      en: "Orbit cannot pause or resume Obsidian Sync during large changes.",
      zh: "Orbit 无法在批量变更期间暂停或恢复 Obsidian Sync。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["setPause"] !== "function") return;
      return {
        setPause: paused => { (inst["setPause"] as (v: boolean) => void).call(inst, paused); },
        getPause: () => typeof inst["getPause"] === "function"
          ? Boolean((inst["getPause"] as () => unknown).call(inst))
          : Boolean(inst["pause"]),
      };
    },
  },
  {
    id: "syncRequest",
    path: "sync.instance.requestSync",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "observed-code",
    codeSignatures: ["async requestSync(){"],
    missing: {
      en: "Orbit cannot trigger an immediate Obsidian Sync pass.",
      zh: "Orbit 无法立即触发一次 Obsidian Sync 同步。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["requestSync"] !== "function") return;
      return {
        requestSync: () => (inst["requestSync"] as () => void | Promise<void>).call(inst),
      };
    },
  },
  {
    id: "syncTypeToggle",
    path: "sync.instance.setSyncType",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "observed-code",
    codeSignatures: ["setSyncType(e,i){"],
    missing: {
      en: "Orbit cannot toggle Obsidian Sync file types directly; open Obsidian Sync settings to change them.",
      zh: "Orbit 无法直接切换 Obsidian Sync 文件类型开关，请打开 Obsidian Sync 设置手动修改。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["setSyncType"] !== "function") return;
      return {
        setSyncType: (type, allow) => { (inst["setSyncType"] as (t: string, a: boolean) => void).call(inst, type, allow); },
      };
    },
  },
  {
    id: "syncConflictAction",
    path: "sync.instance.conflictAction",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ['this.conflictAction="merge"', 'e.conflictAction==="conflict"'],
    missing: {
      en: "Orbit cannot read how Obsidian Sync handles note conflicts in this version of Obsidian.",
      zh: "Orbit 无法在此版本的 Obsidian 中读取 Obsidian Sync 的冲突处理方式。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["conflictAction"] !== "string") return;
      return {
        read() {
          const val = inst["conflictAction"];
          return val === "merge" || val === "conflict" ? val : "unknown";
        },
      };
    },
  },
  {
    id: "syncLog",
    path: "sync.instance.syncLog",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ["this.syncLog=[]", 'logMerge(e,i,r=!1){this.logTags(e,"merge",i,r)}'],
    missing: {
      en: "Orbit cannot read Obsidian Sync's activity log for conflicts or errors.",
      zh: "Orbit 无法读取 Obsidian Sync 的活动日志以检查冲突或错误。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || !Array.isArray(inst["syncLog"])) return;
      return {
        read: () => Array.isArray(inst["syncLog"]) ? (inst["syncLog"] as readonly RawSyncLogEntry[]) : [],
      };
    },
  },
  {
    id: "syncHistory",
    path: "sync.instance.{getHistory,getContentForVersion,restoreVersion}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "expected-with-account",
    codeSignatures: ["getHistory(", "async getContentForVersion(e)", "async restoreVersion(e,i)"],
    missing: {
      en: "Orbit cannot read Obsidian Sync version history in this version of Obsidian.",
      zh: "Orbit 无法在此版本的 Obsidian 中读取 Obsidian Sync 的版本历史。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["getHistory"] !== "function" || typeof inst["getContentForVersion"] !== "function") return;
      return {
        getHistory: (path, lastUid) => (inst["getHistory"] as SyncHistoryHandle["getHistory"]).call(inst, path, lastUid),
        getContentForVersion: uid => (inst["getContentForVersion"] as SyncHistoryHandle["getContentForVersion"]).call(inst, uid),
        ...(typeof inst["restoreVersion"] === "function"
          ? { restoreVersion: (uid: number, path?: string) => (inst["restoreVersion"] as NonNullable<SyncHistoryHandle["restoreVersion"]>).call(inst, uid, path) }
          : {}),
      };
    },
  },
  {
    id: "syncUsernames",
    path: "sync.instance.getUsernames",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "expected-with-account",
    codeSignatures: ["async getUsernames(){"],
    missing: {
      en: "Orbit cannot look up collaborator names from Obsidian Sync.",
      zh: "Orbit 无法从 Obsidian Sync 查询协作者名称。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      if (!inst || typeof inst["getUsernames"] !== "function") return;
      return {
        getUsernames: () => (inst["getUsernames"] as SyncUsernamesHandle["getUsernames"]).call(inst),
      };
    },
  },
  {
    id: "syncOpenSettings",
    path: "sync.instance.openSettings / app.setting.{open,openTabById}",
    appVersion: SYNC_OBSERVED_VERSION,
    provenance: "tested-no-account",
    codeSignatures: ["openSettings(){this.app.setting.openTabById(this.id)}"],
    missing: {
      en: "Orbit cannot open Obsidian Sync settings automatically; open Settings -> Sync yourself.",
      zh: "Orbit 无法自动打开 Obsidian Sync 设置，请手动前往设置 → Sync。",
    },
    read(app) {
      const inst = getSyncInstance(app);
      const setting = asRecord(asRecord(app)?.["setting"]);
      const hasOpenSettings = Boolean(inst && typeof inst["openSettings"] === "function");
      const hasTab = Boolean(setting && typeof setting["openTabById"] === "function");
      if (!hasOpenSettings && !hasTab) return;
      return {
        open() {
          if (setting && typeof setting["open"] === "function") {
            (setting["open"] as () => void).call(setting);
          }
          if (hasOpenSettings) {
            (inst!["openSettings"] as () => void).call(inst);
            return true;
          }
          if (hasTab) {
            (setting!["openTabById"] as (id: string) => void).call(setting, "sync");
            return true;
          }
          return false;
        },
      };
    },
  },
];

export interface SyncBorrowedReport {
  readonly checked: readonly SyncBorrowedId[];
  readonly available: readonly SyncBorrowedId[];
  readonly missing: readonly SyncBorrowedId[];
  has(id: SyncBorrowedId): boolean;
  get<K extends SyncBorrowedId>(id: K): SyncBorrowedMap[K] | undefined;
  read<K extends SyncBorrowedId, V>(id: K, use: (member: SyncBorrowedMap[K]) => V): V | undefined;
  disable(id: SyncBorrowedId): void;
  explain(id: SyncBorrowedId): Name;
}

export function probeSyncBorrowed(app: unknown): SyncBorrowedReport {
  const found = new Map<SyncBorrowedId, unknown>();
  const checked: SyncBorrowedId[] = [];
  for (const entry of SYNC_BORROWED) {
    checked.push(entry.id);
    try {
      const value = entry.read(app);
      if (value !== undefined) found.set(entry.id, value);
    } catch {
      found.delete(entry.id);
    }
  }
  return {
    checked,
    get available() { return checked.filter(id => found.has(id)); },
    get missing() { return checked.filter(id => !found.has(id)); },
    has: id => found.has(id),
    get: <K extends SyncBorrowedId>(id: K) => found.get(id) as SyncBorrowedMap[K] | undefined,
    read(id, use) {
      const member = found.get(id) as SyncBorrowedMap[typeof id] | undefined;
      if (member === undefined) return undefined;
      try {
        return use(member);
      } catch {
        found.delete(id);
        return undefined;
      }
    },
    disable(id) {
      found.delete(id);
    },
    explain(id) {
      const entry = SYNC_BORROWED.find(one => one.id === id);
      return entry?.missing ?? { en: "This Obsidian Sync capability is unavailable in this version.", zh: "此版本的 Obsidian 不支持这项 Obsidian Sync 能力。" };
    },
  };
}
