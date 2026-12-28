import type { Clock, Moment, Name } from "../../kernel/index.ts";
import {
  enableObsidianSyncOtherTypes,
  openObsidianSyncSettings,
  type FirstStartWaitResult,
  type ObsidianSyncAdapter,
  type ObsidianSyncConflict,
  type ObsidianSyncConflictMode,
  type ObsidianSyncContentResult,
  type ObsidianSyncHistoryItem,
  type ObsidianSyncHistoryResult,
  type ObsidianSyncPageVersion,
  type ObsidianSyncReport,
  type ObsidianSyncVaultInfo,
} from "../../contracts/obsidian-sync.ts";
import type { Arrived, CarrierPort, CarrierState, Piece } from "../../contracts/transport.ts";
import { probeSyncBorrowed, type RawSyncServerFile, type SyncBorrowedReport } from "./borrowed.ts";
import { detectSubscriptionExpired, evaluateCarries, isFolderExcluded, parseConflictCopyPath, STANDARD_MAX_FILE_BYTES } from "./filter.ts";
import { createBrowserHoldStore, createHoldController, type HoldStore } from "./hold.ts";

const DEFAULT_FIRST_WAIT_MS = 60_000;
const DEFAULT_HISTORY_LIMIT = 50;
const DEFAULT_HISTORY_MAX_PAGES = 20;

export interface ObsidianSyncAdapterOptions {
  readonly app: unknown;
  readonly clock: Clock;
  readonly isOnline?: () => boolean;
  readonly holdStore?: HoldStore;
  readonly configDir?: string;
}

export interface ObsidianSyncRuntime extends ObsidianSyncAdapter {
  readonly borrowed: SyncBorrowedReport;
  refreshOnline(): void;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function readConfigDir(app: unknown, override?: string): string {
  if (override) return override;
  const dir = asRecord(asRecord(app)?.["vault"])?.["configDir"];
  return typeof dir === "string" && dir.length > 0 ? dir : ".obsidian";
}

function holdStorageKey(app: unknown): string {
  const id = asRecord(app)?.["appId"];
  return typeof id === "string" && id.length > 0 ? `orbit:obsidian-sync:hold:${id}` : "orbit:obsidian-sync:hold";
}

function toMoment(ms: number): Moment {
  return new Date(ms).toISOString();
}

function sameState(a: CarrierState, b: CarrierState): boolean {
  return a.phase === b.phase
    && a.waiting === b.waiting
    && a.since === b.since
    && a.says?.en === b.says?.en
    && a.says?.zh === b.says?.zh
    && a.way?.id === b.way?.id;
}

function snapshotSignature(entry: RawSyncServerFile): string {
  return `${entry.uid ?? ""}|${entry.hash ?? ""}|${entry.deleted ? "1" : "0"}|${entry.folder ? "1" : "0"}`;
}

export function createObsidianSyncAdapter(options: ObsidianSyncAdapterOptions): ObsidianSyncRuntime {
  const { app, clock } = options;
  const configDir = readConfigDir(app, options.configDir);
  const borrowed = probeSyncBorrowed(app);
  const store = options.holdStore ?? createBrowserHoldStore(holdStorageKey(app));

  let disposed = false;
  let stopped = false;
  let activePort: CarrierPort | null = null;
  let portCleanup: (() => void) | null = null;
  const watchers = new Set<(report: ObsidianSyncReport) => void>();
  const statusWaiters = new Set<() => void>();
  let eventRefs: unknown[] = [];
  let subscribed = false;

  let currentPhase: CarrierState["phase"] | null = null;
  let phaseSince: Moment | null = null;
  let lastState: CarrierState | null = null;
  const knownServerFiles = new Map<string, string>();
  let seenLogLength = 0;

  const isPluginEnabled = (): boolean => borrowed.read("syncPlugin", p => p.enabled) ?? false;

  const readVaultId = (): string | null => {
    if (!isPluginEnabled()) return null;
    return borrowed.read("syncVault", v => v.getRemoteVaultId()) ?? null;
  };

  const isConnected = (): boolean => isPluginEnabled() && readVaultId() !== null;

  const readMaxBytes = (): number => {
    const serverMax = borrowed.read("syncServer", s => s.perFileMax);
    return typeof serverMax === "number" && serverMax > 0 ? serverMax : STANDARD_MAX_FILE_BYTES;
  };

  const holdCtrl = createHoldController({
    borrowed,
    clock,
    store,
    isConnected,
  });

  const isOnline = (): boolean => {
    if (options.isOnline) {
      try { return options.isOnline(); } catch { return true; }
    }
    return typeof navigator !== "undefined" ? navigator.onLine !== false : true;
  };

  const countWaiting = (): number => {
    if (!isConnected()) return 0;
    return borrowed.read("syncFiles", files => {
      const pendingDown = files.newServerFiles.length;
      const retries = Object.keys(files.fileRetry).length;
      let pendingUp = 0;
      const filter = borrowed.get("syncFilter");
      const maxBytes = readMaxBytes();
      for (const [path, local] of Object.entries(files.localFiles)) {
        if (!local || local.folder) continue;
        const size = typeof local.size === "number" ? local.size : 0;
        if (!evaluateCarries({ path, bytes: size, configDir, maxBytes, filter }).yes) continue;
        const remote = files.serverFiles[path];
        if (!remote || remote.deleted || (local.hash && remote.hash && local.hash !== remote.hash)) {
          pendingUp++;
        }
      }
      return pendingDown + retries + pendingUp;
    }) ?? 0;
  };

  const readSubscriptionExpired = (): boolean => {
    const logs = borrowed.read("syncLog", l => l.read()) ?? [];
    const syncStatus = borrowed.read("syncStatus", s => s.syncStatus) ?? "";
    const fileRetry = borrowed.read("syncFiles", f => f.fileRetry) ?? {};
    return detectSubscriptionExpired(logs, syncStatus, fileRetry);
  };

  const computeState = (): CarrierState => {
    if (stopped || disposed) {
      return { phase: "stopped", waiting: 0, since: phaseSince, says: null };
    }
    if (!isPluginEnabled() || !readVaultId()) {
      const phase: CarrierState["phase"] = "not-set-up";
      if (currentPhase !== phase) {
        currentPhase = phase;
        phaseSince = toMoment(clock.now());
      }
      return {
        phase,
        waiting: 0,
        since: phaseSince,
        says: {
          en: "Obsidian Sync is not set up in this vault.",
          zh: "此仓库尚未设置 Obsidian Sync。",
        },
        ...(borrowed.has("syncOpenSettings") ? { way: openObsidianSyncSettings } : {}),
      };
    }

    const online = isOnline();
    const rawStatus = borrowed.read("syncStatus", s => s.getStatus());
    const isInitial = borrowed.read("syncStatus", s => s.initial) ?? false;
    const isReady = borrowed.read("syncStatus", s => s.ready) ?? true;
    const waiting = countWaiting();
    const expired = readSubscriptionExpired();

    let phase: CarrierState["phase"];
    let says: Name | null = null;
    let way: CarrierState["way"];

    if (!online) {
      phase = "offline";
      says = { en: "This device is offline; changes wait locally until it reconnects.", zh: "这台设备当前离线，修改会暂存在本地，联网后继续同步。" };
    } else if (rawStatus === "paused" || holdCtrl.active) {
      phase = "paused";
      says = { en: "Obsidian Sync is paused on this device.", zh: "这台设备上的 Obsidian Sync 已暂停。" };
      if (borrowed.has("syncOpenSettings")) way = openObsidianSyncSettings;
    } else if (rawStatus === "error" || expired) {
      phase = "failed";
      says = expired
        ? { en: "Your Obsidian Sync subscription has expired.", zh: "你的 Obsidian Sync 订阅已过期。" }
        : { en: "Obsidian Sync reported an error and could not finish syncing.", zh: "Obsidian Sync 报告错误，未能完成同步。" };
      if (borrowed.has("syncOpenSettings")) way = openObsidianSyncSettings;
    } else if (rawStatus === "uninitialized" || rawStatus === "syncing" || isInitial || !isReady || waiting > 0) {
      phase = "working";
    } else if (rawStatus === "disconnected") {
      phase = "not-set-up";
      says = { en: "Obsidian Sync is not connected to a remote vault.", zh: "Obsidian Sync 尚未连接到远程库。" };
      if (borrowed.has("syncOpenSettings")) way = openObsidianSyncSettings;
    } else {
      phase = "settled";
    }

    if (currentPhase !== phase) {
      currentPhase = phase;
      phaseSince = toMoment(clock.now());
    }

    return {
      phase,
      waiting,
      since: phaseSince,
      says,
      ...(way ? { way } : {}),
    };
  };

  const carries = (path: string, bytes: number) => evaluateCarries({
    path,
    bytes,
    configDir,
    maxBytes: readMaxBytes(),
    filter: borrowed.get("syncFilter"),
  });

  const arrived = (piece: Piece): Arrived => {
    if (!isConnected() || !borrowed.has("syncFiles")) return "never";
    if (!carries(piece.path, piece.bytes).yes) return "never";
    const remote = borrowed.read("syncFiles", files => files.serverFiles[piece.path]);
    if (!remote || remote.deleted || remote.folder || typeof remote.hash !== "string" || !remote.hash) {
      return "not-yet";
    }
    const want = piece.sum.toLowerCase();
    const got = remote.hash.toLowerCase();
    const hashMatches = want.length > 0 && (got === want || got.startsWith(want));
    if (!hashMatches) return "not-yet";
    if (typeof remote.size === "number" && remote.size !== piece.bytes) return "not-yet";
    return "yes";
  };

  const vaultInfo = (): ObsidianSyncVaultInfo => {
    const enabled = isPluginEnabled();
    const vaultId = readVaultId();
    const initialized = borrowed.read("syncVault", v => v.initialized) ?? false;
    const vaultName = enabled ? (borrowed.read("syncVault", v => v.getRemoteVaultName()) ?? null) : null;
    const deviceName = borrowed.read("syncVault", v => v.deviceName) ?? "";
    const rawUserId = borrowed.read("syncVault", v => v.userId);
    const userId = typeof rawUserId === "number" && rawUserId >= 0 ? rawUserId : null;
    const version = borrowed.read("syncStatus", s => s.version) ?? 0;
    const initial = borrowed.read("syncStatus", s => s.initial) ?? true;
    const ready = borrowed.read("syncStatus", s => s.ready) ?? false;
    return {
      enabled,
      connected: enabled && vaultId !== null,
      initialized,
      vaultId,
      vaultName,
      deviceName,
      userId,
      version,
      initial,
      ready,
      provenance: vaultId ? "expected-with-account" : "tested-no-account",
    };
  };

  const pageVersion = (path: string): ObsidianSyncPageVersion | null => {
    if (!isConnected()) return null;
    return borrowed.read("syncFiles", files => {
      const remote = files.serverFiles[path];
      const local = files.localFiles[path];
      if (!remote && !local) return null;
      const hash = typeof remote?.hash === "string" ? remote.hash : null;
      const localHash = typeof local?.hash === "string" ? local.hash : null;
      return {
        path,
        uid: typeof remote?.uid === "number" ? remote.uid : null,
        hash,
        size: typeof remote?.size === "number" ? remote.size : null,
        mtime: typeof remote?.mtime === "number" && Number.isFinite(remote.mtime) ? toMoment(remote.mtime) : null,
        deleted: Boolean(remote?.deleted),
        device: typeof remote?.device === "string" && remote.device.length > 0 ? remote.device : null,
        user: typeof remote?.user === "number" && remote.user >= 0 ? remote.user : null,
        localHash,
        synced: Boolean(hash && localHash && hash === localHash && !remote?.deleted),
        provenance: "expected-with-account" as const,
      };
    }) ?? null;
  };

  const conflictMode = (): ObsidianSyncConflictMode => {
    return borrowed.read("syncConflictAction", c => c.read()) ?? "unknown";
  };

  const conflicts = (): readonly ObsidianSyncConflict[] => {
    const out: ObsidianSyncConflict[] = [];
    const logs = borrowed.read("syncLog", l => l.read()) ?? [];
    for (const entry of logs) {
      if (entry.type !== "merge" || typeof entry.file !== "string" || !entry.file) continue;
      out.push({
        kind: "merge-log",
        path: entry.file,
        at: typeof entry.ts === "number" && Number.isFinite(entry.ts) ? toMoment(entry.ts) : null,
        info: typeof entry.info === "string" ? entry.info : "",
        provenance: "observed-code",
      });
    }
    const serverFiles = borrowed.read("syncFiles", f => f.serverFiles) ?? {};
    for (const [path, file] of Object.entries(serverFiles)) {
      if (!file || file.deleted || file.folder) continue;
      const parsed = parseConflictCopyPath(path);
      if (!parsed) continue;
      out.push({
        kind: "conflict-copy",
        path: parsed.originalPath,
        copyPath: parsed.copyPath,
        ...(parsed.device ? { device: parsed.device } : {}),
        at: typeof file.mtime === "number" && Number.isFinite(file.mtime) ? toMoment(file.mtime) : null,
        info: "Conflicted copy",
        provenance: "observed-code",
      });
    }
    return out;
  };

  const inspect = (): ObsidianSyncReport => {
    const state = computeState();
    const vault = vaultInfo();
    const filter = borrowed.get("syncFilter");
    const otherTypesEnabled = filter ? filter.allowTypes.has("unsupported") : null;
    const carriesCommunityPlugins = filter ? filter.allowSpecialFiles.has("community-plugin-data") : false;
    const orbitExcluded = filter ? isFolderExcluded("Orbit", filter.ignoreFolders) : false;
    const carriesOrbitRecords = vault.connected && otherTypesEnabled === true && !orbitExcluded;
    const subscriptionExpired = readSubscriptionExpired();
    const maxFileBytes = readMaxBytes();

    let summary: Name;
    let warning: Name | null = null;

    if (!vault.connected) {
      summary = {
        en: "Obsidian Sync is not set up in this vault; Orbit work stays on this device unless another sync method carries it.",
        zh: "此仓库尚未设置 Obsidian Sync；若没有其他同步方式，Orbit 的数据只会留在这台设备上。",
      };
    } else if (subscriptionExpired) {
      summary = {
        en: "Your Obsidian Sync subscription has expired, so changes are no longer reaching your other devices.",
        zh: "你的 Obsidian Sync 订阅已过期，修改已无法同步到其他设备。",
      };
      warning = summary;
    } else if (orbitExcluded) {
      summary = {
        en: "Obsidian Sync excludes the Orbit folder, so tasks, comments, and records do not reach your other devices.",
        zh: "Obsidian Sync 排除了 Orbit 文件夹，任务、评论和记录不会同步到其他设备。",
      };
      warning = summary;
    } else if (otherTypesEnabled === false) {
      summary = {
        en: "Obsidian Sync does not carry Orbit's records yet because “Sync all other types” is off on this device.",
        zh: "这台设备的 Obsidian Sync 尚未开启“同步所有其他文件类型”，Orbit 的记录还不会同步到其他设备。",
      };
      warning = summary;
    } else if (state.phase === "paused") {
      summary = {
        en: "Obsidian Sync is paused; changes stay on this device until you resume it.",
        zh: "Obsidian Sync 已暂停；修改会留在这台设备上，恢复后才会继续同步。",
      };
      warning = summary;
    } else if (state.phase === "offline") {
      summary = {
        en: "This device is offline; changes wait locally and will sync when it reconnects.",
        zh: "这台设备当前离线；修改会暂存在本地，联网后会自动同步。",
      };
    } else if (state.phase === "failed") {
      summary = {
        en: "Obsidian Sync reported an error; some changes may not have reached your other devices yet.",
        zh: "Obsidian Sync 报告了错误，部分修改可能尚未到达其他设备。",
      };
      warning = summary;
    } else if (state.phase === "working") {
      const label = vault.vaultName ?? vault.vaultId ?? "Obsidian Sync";
      summary = state.waiting > 0
        ? {
            en: `Obsidian Sync is syncing with “${label}” (${state.waiting} waiting).`,
            zh: `Obsidian Sync 正在与“${label}”同步（还有 ${state.waiting} 项待同步）。`,
          }
        : {
            en: `Obsidian Sync is syncing with “${label}”.`,
            zh: `Obsidian Sync 正在与“${label}”同步。`,
          };
    } else {
      const label = vault.vaultName ?? vault.vaultId ?? "Obsidian Sync";
      summary = {
        en: `Obsidian Sync is up to date with “${label}” and carries Orbit's records to your other devices.`,
        zh: `Obsidian Sync 已与“${label}”保持同步，Orbit 的记录会传到你的其他设备。`,
      };
    }

    return {
      state,
      vault,
      carriesOrbitRecords,
      carriesCommunityPlugins,
      orbitExcluded,
      otherTypesEnabled,
      conflictMode: conflictMode(),
      subscriptionExpired,
      missingMembers: borrowed.missing,
      maxFileBytes,
      summary,
      warning,
      canEnableOtherTypes: vault.connected && otherTypesEnabled === false && borrowed.has("syncTypeToggle"),
      canOpenSettings: borrowed.has("syncOpenSettings"),
      provenance: vault.connected ? "expected-with-account" : "tested-no-account",
    };
  };

  const notifyAll = () => {
    if (disposed) return;
    const state = computeState();
    const stateChanged = !lastState || !sameState(lastState, state);
    lastState = state;
    if (stateChanged && activePort) activePort.state(state);
    if (watchers.size > 0) {
      const report = inspect();
      for (const listener of [...watchers]) listener(report);
    }
    for (const waiter of [...statusWaiters]) waiter();
  };

  const diffServerFiles = () => {
    if (!activePort || !isConnected()) return;
    const serverFiles = borrowed.read("syncFiles", f => f.serverFiles);
    if (!serverFiles) return;
    const changed: Array<{ readonly path: string; readonly gone?: true; readonly author?: string }> = [];
    let anyProven = false;

    for (const [path, entry] of Object.entries(serverFiles)) {
      if (!entry || entry.folder) continue;
      const sig = snapshotSignature(entry);
      const prev = knownServerFiles.get(path);
      if (prev === sig) continue;
      knownServerFiles.set(path, sig);
      anyProven = true;
      const author = typeof entry.device === "string" && entry.device.length > 0
        ? entry.device
        : typeof entry.user === "number" && entry.user >= 0
          ? String(entry.user)
          : undefined;
      changed.push({
        path,
        ...(entry.deleted ? { gone: true as const } : {}),
        ...(author ? { author } : {}),
      });
    }

    for (const oldPath of [...knownServerFiles.keys()]) {
      if (!Object.hasOwn(serverFiles, oldPath)) {
        knownServerFiles.delete(oldPath);
        changed.push({ path: oldPath, gone: true });
      }
    }

    if (changed.length > 0) activePort.brought(changed, false);
    if (anyProven) activePort.proven();
  };

  const onStatusEvent = () => {
    diffServerFiles();
    notifyAll();
  };

  const onLogEvent = () => {
    const logs = borrowed.read("syncLog", l => l.read()) ?? [];
    if (logs.length !== seenLogLength) {
      seenLogLength = logs.length;
      notifyAll();
    }
  };

  const ensureSubscribed = () => {
    if (subscribed || disposed) return;
    subscribed = true;
    borrowed.read("syncEvents", events => {
      eventRefs = [
        events.on("status-change", onStatusEvent),
        events.on("new-log", onLogEvent),
      ];
    });
  };

  const unsubscribeAll = () => {
    if (!subscribed) return;
    subscribed = false;
    const refs = eventRefs.splice(0);
    borrowed.read("syncEvents", events => {
      for (const ref of refs) events.offref(ref);
    });
  };

  const seedKnownServerFiles = () => {
    knownServerFiles.clear();
    const serverFiles = borrowed.read("syncFiles", f => f.serverFiles);
    if (!serverFiles) return;
    for (const [path, entry] of Object.entries(serverFiles)) {
      if (!entry || entry.folder) continue;
      knownServerFiles.set(path, snapshotSignature(entry));
    }
    seenLogLength = borrowed.read("syncLog", l => l.read().length) ?? 0;
  };

  const versions = async (
    path: string,
    opts: { readonly limit?: number; readonly maxPages?: number } = {},
    signal?: AbortSignal,
  ): Promise<ObsidianSyncHistoryResult> => {
    if (signal?.aborted) return { ok: false, reason: "aborted", says: { en: "Version lookup was cancelled.", zh: "已取消版本历史查询。" } };
    if (!isConnected()) return { ok: false, reason: "not-set-up", says: { en: "Obsidian Sync is not connected to a remote vault.", zh: "Obsidian Sync 尚未连接到远程库。" } };
    if (!isOnline()) return { ok: false, reason: "offline", says: { en: "Version history requires an internet connection.", zh: "查看版本历史需要网络连接。" } };
    const status = borrowed.read("syncStatus", s => s.getStatus());
    if (status === "paused") return { ok: false, reason: "paused", says: { en: "Resume Obsidian Sync to view version history.", zh: "请先恢复 Obsidian Sync 再查看版本历史。" } };
    const historyApi = borrowed.get("syncHistory");
    if (!historyApi) return { ok: false, reason: "unsupported", says: borrowed.explain("syncHistory") };

    const limit = opts.limit ?? DEFAULT_HISTORY_LIMIT;
    const maxPages = opts.maxPages ?? DEFAULT_HISTORY_MAX_PAGES;
    const items: ObsidianSyncHistoryItem[] = [];
    const seenUids = new Set<number>();
    const seenPaths = new Set<string>([path]);
    let currentPath = path;
    let lastUid: number | null = null;
    let more = true;
    let pages = 0;

    try {
      while (more && items.length < limit && pages < maxPages) {
        if (signal?.aborted) return { ok: false, reason: "aborted", says: { en: "Version lookup was cancelled.", zh: "已取消版本历史查询。" } };
        const page = await historyApi.getHistory(currentPath, lastUid);
        pages++;
        const rawList = Array.isArray(page?.items) ? page.items : [];
        const fresh = rawList.filter(item => item && typeof item.uid === "number" && !seenUids.has(item.uid));
        if (fresh.length === 0) {
          more = false;
          break;
        }
        const renameAt = fresh.findIndex(item => typeof item.relatedpath === "string" && item.relatedpath.length > 0 && !item.deleted);
        const slice = renameAt === -1 ? fresh : fresh.slice(0, renameAt + 1);
        for (const item of slice) {
          if (items.length >= limit) break;
          seenUids.add(item.uid);
          items.push({
            uid: item.uid,
            path: item.path,
            relatedPath: typeof item.relatedpath === "string" && item.relatedpath.length > 0 ? item.relatedpath : null,
            at: toMoment(item.ts),
            bytes: item.size,
            deleted: Boolean(item.deleted),
            device: typeof item.device === "string" && item.device.length > 0 ? item.device : null,
            user: typeof item.user === "number" && item.user >= 0 ? item.user : null,
            provenance: "expected-with-account",
          });
        }
        const tail = slice[slice.length - 1]!;
        if (renameAt !== -1 && tail.relatedpath) {
          if (seenPaths.has(tail.relatedpath)) {
            more = false;
            break;
          }
          seenPaths.add(tail.relatedpath);
          currentPath = tail.relatedpath;
          lastUid = tail.uid;
          more = true;
        } else {
          lastUid = tail.uid;
          more = page?.more === true;
        }
      }
      return { ok: true, items, more: more && items.length >= limit };
    } catch {
      return { ok: false, reason: "failed", says: { en: "Could not read version history from Obsidian Sync.", zh: "未能从 Obsidian Sync 读取版本历史。" } };
    }
  };

  const readVersion = async (uid: number, signal?: AbortSignal): Promise<ObsidianSyncContentResult> => {
    if (signal?.aborted) return { ok: false, reason: "aborted", says: { en: "Reading version was cancelled.", zh: "已取消读取版本内容。" } };
    if (!isConnected()) return { ok: false, reason: "not-set-up", says: { en: "Obsidian Sync is not connected to a remote vault.", zh: "Obsidian Sync 尚未连接到远程库。" } };
    if (!isOnline()) return { ok: false, reason: "offline", says: { en: "Reading an older version requires an internet connection.", zh: "读取较早版本需要网络连接。" } };
    const historyApi = borrowed.get("syncHistory");
    if (!historyApi) return { ok: false, reason: "unsupported", says: borrowed.explain("syncHistory") };
    try {
      const buf = await historyApi.getContentForVersion(uid);
      if (signal?.aborted) return { ok: false, reason: "aborted", says: { en: "Reading version was cancelled.", zh: "已取消读取版本内容。" } };
      const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(0);
      return { ok: true, bytes, text: new TextDecoder("utf-8").decode(bytes) };
    } catch {
      return { ok: false, reason: "failed", says: { en: "Could not download that version from Obsidian Sync.", zh: "未能从 Obsidian Sync 下载该版本内容。" } };
    }
  };

  const restoreVersion = async (uid: number, path?: string, signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly says?: Name }> => {
    if (signal?.aborted) return { ok: false, says: { en: "Restore was cancelled.", zh: "已取消恢复版本。" } };
    if (!isConnected()) return { ok: false, says: { en: "Obsidian Sync is not connected to a remote vault.", zh: "Obsidian Sync 尚未连接到远程库。" } };
    const historyApi = borrowed.get("syncHistory");
    if (!historyApi?.restoreVersion) return { ok: false, says: borrowed.explain("syncHistory") };
    try {
      await historyApi.restoreVersion(uid, path);
      return { ok: true };
    } catch {
      return { ok: false, says: { en: "Could not restore that version from Obsidian Sync.", zh: "未能从 Obsidian Sync 恢复该版本。" } };
    }
  };

  const usernames = async (signal?: AbortSignal): Promise<Readonly<Record<string, string>> | null> => {
    if (signal?.aborted || !isConnected()) return null;
    const api = borrowed.get("syncUsernames");
    if (!api) return null;
    try {
      return await api.getUsernames();
    } catch {
      return null;
    }
  };

  const waitForFirstDownload = async (
    opts: { readonly timeoutMs?: number } = {},
    signal?: AbortSignal,
  ): Promise<FirstStartWaitResult> => {
    const started = clock.now();
    const timeoutMs = opts.timeoutMs ?? DEFAULT_FIRST_WAIT_MS;
    const check = (): FirstStartWaitResult | null => {
      if (signal?.aborted) return { settled: false, reason: "aborted", waitedMs: clock.now() - started };
      const state = computeState();
      if (state.phase === "not-set-up" || state.phase === "stopped") return { settled: false, reason: "not-set-up", waitedMs: clock.now() - started };
      if (state.phase === "paused") return { settled: false, reason: "paused", waitedMs: clock.now() - started };
      if (state.phase === "offline") return { settled: false, reason: "offline", waitedMs: clock.now() - started };
      if (state.phase === "failed") return { settled: false, reason: "failed", waitedMs: clock.now() - started };
      const initial = borrowed.read("syncStatus", s => s.initial) ?? false;
      const ready = borrowed.read("syncStatus", s => s.ready) ?? true;
      const pending = borrowed.read("syncFiles", f => f.newServerFiles.length) ?? 0;
      if (state.phase === "settled" || (!initial && ready && pending === 0)) {
        return { settled: true, reason: "settled", waitedMs: clock.now() - started };
      }
      return null;
    };

    const immediate = check();
    if (immediate) return immediate;

    ensureSubscribed();
    const waitCtrl = new AbortController();
    const combined = signal ? AbortSignal.any([signal, waitCtrl.signal]) : waitCtrl.signal;

    return await new Promise<FirstStartWaitResult>(resolve => {
      let finished = false;
      const done = (result: FirstStartWaitResult) => {
        if (finished) return;
        finished = true;
        statusWaiters.delete(onTick);
        signal?.removeEventListener("abort", onAbort);
        waitCtrl.abort();
        if (!activePort && watchers.size === 0 && statusWaiters.size === 0) unsubscribeAll();
        resolve(result);
      };
      const onTick = () => {
        const res = check();
        if (res) done(res);
      };
      const onAbort = () => {
        done({ settled: false, reason: "aborted", waitedMs: clock.now() - started });
      };
      statusWaiters.add(onTick);
      signal?.addEventListener("abort", onAbort, { once: true });
      void clock.wait(timeoutMs, combined).then(() => {
        const finalCheck = check();
        done(finalCheck ?? { settled: false, reason: "timeout", waitedMs: clock.now() - started });
      });
    });
  };

  return {
    kind: "obsidian-sync",
    borrowed,
    get most() { return readMaxBytes(); },
    get state() { return computeState(); },

    async start(port, signal) {
      if (disposed || signal.aborted) return;
      stopped = false;
      portCleanup?.();
      activePort = port;
      await holdCtrl.recover();
      if (disposed || signal.aborted) {
        activePort = null;
        return;
      }
      seedKnownServerFiles();
      ensureSubscribed();
      const initial = computeState();
      lastState = initial;
      port.state(initial);

      const onAbort = () => {
        if (activePort === port) activePort = null;
        stopped = true;
        portCleanup = null;
        if (watchers.size === 0 && statusWaiters.size === 0) unsubscribeAll();
        void holdCtrl.releaseAll();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      portCleanup = () => {
        signal.removeEventListener("abort", onAbort);
        if (activePort === port) activePort = null;
      };
    },

    carries,
    arrived,

    nudge() {
      if (disposed || !isConnected() || holdCtrl.active) return;
      const paused = borrowed.read("syncPause", p => p.getPause()) ?? false;
      if (paused) return;
      borrowed.read("syncRequest", r => { void r.requestSync(); });
    },

    hold: (why, signal) => holdCtrl.hold(why, signal),
    vaultInfo,
    pageVersion,
    conflictMode,
    conflicts,
    versions,
    readVersion,
    restoreVersion,
    usernames,
    waitForFirstDownload,
    inspect,

    openSettings() {
      return borrowed.read("syncOpenSettings", s => s.open()) ?? false;
    },

    enableOtherTypes() {
      if (!isConnected()) return false;
      const changed = borrowed.read("syncTypeToggle", t => {
        t.setSyncType("unsupported", true);
        return true;
      }) ?? false;
      if (changed) notifyAll();
      return changed;
    },

    watch(listener) {
      if (disposed) return () => {};
      watchers.add(listener);
      ensureSubscribed();
      return () => {
        watchers.delete(listener);
        if (!activePort && watchers.size === 0 && statusWaiters.size === 0) unsubscribeAll();
      };
    },

    refreshOnline() {
      notifyAll();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      stopped = true;
      portCleanup?.();
      portCleanup = null;
      activePort = null;
      watchers.clear();
      statusWaiters.clear();
      unsubscribeAll();
      void holdCtrl.releaseAll();
    },
  };
}
