import {
  collection, command, contract, dialog, flag, give, list, maybe, one, operation, service, shape, text, whole, writes,
  type Json, type Name, type Of, type Service, type Speaker,
} from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";

export type LegacyEdition = "team" | "personal" | "mixed" | "none";
export type TakeoverPhase =
  | "idle"
  | "preflight"
  | "snapshot"
  | "quiesce"
  | "disable-consumers"
  | "disable-identity"
  | "disable-sync"
  | "carry-settings"
  | "carry-hotkeys"
  | "carry-state"
  | "migrate-records"
  | "commit-complete"
  | "taken-over"
  | "handback-in-progress"
  | "handed-back"
  | "rolled-back";

export interface InstalledPlugin {
  readonly id: string;
  readonly version: string;
  readonly dir: string;
  readonly enabled: boolean;
  readonly loaded: boolean;
  readonly name?: string;
}

export interface PluginBusyState {
  readonly id: string;
  readonly busy: boolean;
  readonly reasons: readonly string[];
  readonly syncRunning?: boolean;
  readonly activeHolds?: readonly string[];
  readonly paused?: boolean;
  readonly unsavedViews?: number;
  readonly publishOutboxCount?: number;
}

export interface HotkeySpec {
  readonly modifiers: readonly string[];
  readonly key: string;
}

export type HotkeysMap = Readonly<Record<string, readonly HotkeySpec[]>>;

export interface TargetSchemaCapabilities {
  readonly taskPassages: boolean;
  readonly taskRepetition: boolean;
  readonly projectFolders: boolean;
  readonly projectRepositories: boolean;
  readonly projectBranches: boolean;
}

export interface RecordMigrationInput {
  readonly edition: LegacyEdition;
  readonly configDir: string;
  readonly missingFields: readonly string[];
  readonly dryRun: boolean;
}

export interface RecordMigrationResult {
  readonly status: "done" | "partial" | "skipped";
  readonly keys: readonly string[];
  readonly added: readonly string[];
  readonly pendingFields: readonly string[];
  readonly warnings: readonly string[];
}

export type RecordMigrator = (input: RecordMigrationInput, turn?: Speaker) => Promise<RecordMigrationResult>;

export interface HostNoticeAction {
  readonly id: string;
  readonly label: Name;
  readonly primary?: boolean;
  readonly run: () => void | Promise<void>;
}

export interface CarrierStatus {
  readonly available: boolean;
  readonly active: boolean;
  readonly kind: "git" | "obsidian-sync" | "none";
}

export type PluginListChannel = "orbit-sync" | "obsidian-sync-list" | "obsidian-sync-plugins" | "git";

export interface TransferHost {
  readonly configDir: string;
  deviceId?(): string;
  workspaceKind(): "solo" | "team";
  now(): number;
  listInstalled(): Promise<readonly InstalledPlugin[]>;
  readCommunityPlugins(): Promise<readonly string[] | null>;
  writeCommunityPlugins(list: readonly string[]): Promise<void>;
  enablePlugin(id: string): Promise<boolean>;
  disablePlugin(id: string): Promise<void>;
  enablePluginAndSave(id: string): Promise<boolean>;
  disablePluginAndSave(id: string): Promise<void>;
  inspectBusy(id: string): Promise<PluginBusyState>;
  flushPlugin(id: string): Promise<void>;
  resumePlugin?(id: string): Promise<void>;
  readFile(path: string): Promise<string | null>;
  writeFileAtomic(path: string, text: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  readLocalStorage(key: string): string | null;
  writeLocalStorage(key: string, value: string | null): void;
  listLocalStorageKeys(prefix?: string): readonly string[];
  sha256(text: string): Promise<string>;
  carrierState?(): CarrierStatus;
  pluginListChannels?(): Promise<readonly PluginListChannel[]>;
  isNewSyncActive(): boolean;
  setNewSyncActive(active: boolean): Promise<void>;
  wait?(ms: number): Promise<void>;
  reloadHotkeys?(): Promise<void>;
  notify?(message: Name, actions?: readonly HostNoticeAction[]): void;
  watchPluginList?(onChange: () => void, signal: AbortSignal): void;
  deferSelfUnload?(work: () => Promise<void>): void;
  readonly schemaFields?: TargetSchemaCapabilities;
  readonly migrateRecords?: RecordMigrator;
}

export const transferHost: Service<TransferHost> = service<TransferHost>("transfer.host", {
  en: "Legacy plugin management is not available on this device.",
  zh: "此设备无法管理旧版插件。",
});

export const transferState = collection({
  id: "transfer.state",
  feature: "transfer.handoff-journal",
  place: "device",
  name: { zh: "迁移状态", en: "Transfer state" },
  key: { key: one("here") },
  fields: {
    phase: one([
      "idle", "preflight", "snapshot", "quiesce", "disable-consumers", "disable-identity",
      "disable-sync", "carry-settings", "carry-hotkeys", "carry-state", "migrate-records",
      "commit-complete", "taken-over", "handback-in-progress", "handed-back", "rolled-back",
    ] as const, { zh: "当前阶段", en: "Current phase" }),
    edition: one(["team", "personal", "mixed", "none"] as const, { zh: "旧版类型", en: "Legacy edition" }),
    storeStatus: one(["pending", "partial", "done"] as const, { zh: "记录迁移进度", en: "Store migration state" }),
    takenPlugins: list(text(80), 32, { zh: "已接管的旧插件", en: "Taken-over legacy plugins" }),
    missingFields: list(text(80), 32, { zh: "尚未就绪的目标字段", en: "Missing target fields" }),
    updatedAt: whole(0, Number.MAX_SAFE_INTEGER, { zh: "更新时间", en: "Updated at" }),
  },
});

const summaryOut = shape({
  phase: text(64),
  edition: one(["team", "personal", "mixed", "none"] as const),
  offered: flag(),
  preflightBlocked: flag(),
  installedLegacy: list(text(80), 32),
  enabledLegacy: list(text(80), 32),
  missingFields: list(text(80), 32),
  storeStatus: one(["pending", "partial", "done"] as const),
  message: shape({ zh: text(500), en: text(500) }),
});

export const handback = operation({
  id: "transfer.handback",
  feature: "transfer.plugin-takeover",
  does: "reach",
  agent: "never",
  uses: [transferHost],
  name: { zh: "切回旧版插件", en: "Hand back to legacy plugins" },
  what: { zh: "停用新同步，恢复旧版插件列表与快捷键，并重新启用此前开启的旧版 Orbit 插件。", en: "Stops new sync, restores legacy plugin list and hotkeys, and re-enables the previous legacy Orbit plugins." },
  input: shape({
    keepOrbitEnabled: maybe(flag({ zh: "交还后保留 Orbit 处于开启状态", en: "Keep Orbit enabled after handback" })),
  }),
  output: shape({
    ok: flag(),
    restoredPlugins: list(text(80), 32),
    restoredHotkeys: whole(0, 100_000),
    preservedThirdPartyHotkeys: whole(0, 100_000),
    warnings: list(text(500), 200),
  }),
  says: (_input, language) => language === "zh" ? "切回旧版 Orbit 插件" : "Hand back to legacy Orbit plugins",
});

export const inspect = operation({
  id: "transfer.inspect",
  feature: "transfer.plugin-takeover",
  does: "read",
  agent: "may",
  uses: [transferHost],
  name: { zh: "检查旧版插件接管状态", en: "Inspect legacy plugin takeover" },
  what: { zh: "检查已安装的旧版插件、可接管内容、尚未支持的字段与中断恢复状态，不修改任何文件。", en: "Inspects installed legacy plugins, what would be carried over, missing target fields, and recovery status without modifying any file." },
  input: shape({}),
  output: summaryOut,
});

export const noteState = operation({
  id: "transfer.note-state",
  feature: "transfer.handoff-journal",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "记录接管状态", en: "Record takeover state" },
  what: { zh: "把磁盘上的接管日志摘要同步到本机状态表。", en: "Mirrors the on-disk handoff journal summary into the device state table." },
  input: shape({
    phase: transferState.fields.phase,
    edition: transferState.fields.edition,
    storeStatus: transferState.fields.storeStatus,
    takenPlugins: transferState.fields.takenPlugins,
    missingFields: transferState.fields.missingFields,
    updatedAt: transferState.fields.updatedAt,
  }),
  writes: [writes(transferState, { create: true, fields: ["phase", "edition", "storeStatus", "takenPlugins", "missingFields", "updatedAt"] })],
});

export const openTransfer = operation({
  id: "transfer.open",
  feature: "transfer.plugin-takeover",
  does: "read",
  agent: "may",
  uses: [transferHost],
  name: { zh: "打开旧版插件接管", en: "Open legacy plugin takeover" },
  what: { zh: "打开旧版插件接管状态与预览窗口。", en: "Opens the legacy plugin takeover status and preview dialog." },
  input: shape({}),
  output: shape({ shown: flag() }),
});

export const recover = operation({
  id: "transfer.recover",
  feature: "transfer.handoff-journal",
  does: "reach",
  imports: true,
  agent: "never",
  uses: [transferHost],
  name: { zh: "恢复中断的插件接管", en: "Recover interrupted plugin takeover" },
  what: { zh: "读取接管日志并按文件摘要安全继续或回滚上次中断的接管。", en: "Reads the handoff journal and safely resumes or rolls back an interrupted takeover using file digests." },
  input: shape({
    mode: maybe(one(["resume", "rollback"] as const, { zh: "恢复方式", en: "Recovery mode" })),
  }),
  output: shape({
    action: one(["none", "resumed", "rolled-back", "failed"] as const),
    phase: text(64),
    warnings: list(text(500), 200),
  }),
  says: (_input, language) => language === "zh" ? "恢复中断的插件接管" : "Recover interrupted plugin takeover",
});

export const takeover = operation({
  id: "transfer.takeover",
  feature: "transfer.plugin-takeover",
  does: "reach",
  imports: true,
  agent: "never",
  uses: [transferHost],
  name: { zh: "接管旧版插件", en: "Take over legacy plugins" },
  what: { zh: "按安全顺序停用旧版 Orbit 插件，承接设置、快捷键和设备状态，并保留全部旧文件以便随时切回。", en: "Disables legacy Orbit plugins in safe order, carries over settings, hotkeys and device state, and keeps every legacy file intact for handback." },
  input: shape({
    allowPartial: maybe(flag({ zh: "目标字段尚不完整时仍执行本机接管，不标记记录已完成", en: "Run device takeover even while target record fields are incomplete, without marking the store done" })),
    forceWhenBusy: maybe(flag({ zh: "忽略繁忙检查（仅用于测试）", en: "Ignore busy check (for tests only)" })),
  }),
  output: shape({
    ok: flag(),
    phase: text(64),
    storeStatus: one(["pending", "partial", "done"] as const),
    disabledPlugins: list(text(80), 32),
    translatedHotkeys: whole(0, 100_000),
    untranslatableHotkeys: whole(0, 100_000),
    warnings: list(text(500), 200),
  }),
  refuses: {
    busy: { zh: "旧版插件还有未保存的内容或正在同步，请先保存或等待同步完成。", en: "Legacy plugins have unsaved work or an active sync; save or wait for sync to finish first." },
    unsupported: { zh: "检测到不受支持的 0.0.1 旧仓库，已停止接管以防数据受损。", en: "Detected an unsupported 0.0.1 legacy vault; takeover stopped to protect your data." },
    "not-ready": { zh: "新版本尚缺少部分旧任务与项目字段，当前仅提供预览，尚未对全部记录开放一键接管。", en: "Some legacy task and project fields are not yet in the new schema; only preview is offered until they exist." },
    "no-carrier": { zh: "此仓库当前由旧版同步或 Obsidian Git 负责同步，但新版 Orbit 的同步通道尚未运行，已保持旧版运行。", en: "This vault is carried by legacy Orbit Sync or Obsidian Git, and no Orbit sync carrier is running yet; takeover stays closed." },
  },
  says: (_input, language) => language === "zh" ? "接管旧版 Orbit 插件" : "Take over legacy Orbit plugins",
});

export const transferDialog = dialog({
  id: "transfer.dialog",
  feature: "transfer.plugin-takeover",
  name: { zh: "旧版插件接管", en: "Legacy plugin takeover" },
  icon: "arrow-right-left",
  size: "medium",
  input: shape({}),
});

export const transferModule = contract({
  id: "transfer",
  fixed: true,
  name: { zh: "迁移", en: "Migration" },
  what: { zh: "把旧的 Orbit 插件的设置、快捷键、设备状态和记录一次性接管过来，并支持随时切回。", en: "Takes over legacy Orbit plugins, their settings, hotkeys, device state and records in one step, with full handback." },
  collections: [transferState],
  operations: { handback, inspect, noteState, open: openTransfer, recover, takeover },
  gives: [
    transferDialog,
    command(openTransfer, { icon: "arrow-right-left" }),
    give(startsWithOrbit, { id: "transfer.startup", feature: "transfer.handoff-journal", data: null }),
  ],
  skill: {
    zh: "先调用 transfer.inspect 查看旧版插件与尚未就绪的字段；不要替人执行接管或切回。",
    en: "Call transfer.inspect first to see legacy plugins and missing target fields; never run takeover or handback without the person.",
  },
});

export type TransferSummary = Of<typeof summaryOut>;
export type TransferStateRecord = Json;
