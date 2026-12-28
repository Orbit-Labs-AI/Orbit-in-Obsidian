import { contract, operation, service, settingsPart, shape, type Moment, type Name } from "../kernel/index.ts";
import type { Carrier, CarrierState } from "./transport.ts";

export type ObsidianSyncProvenance = "observed-code" | "tested-no-account" | "expected-with-account";

export type ObsidianSyncConflictMode = "merge" | "conflict" | "unknown";

export interface ObsidianSyncVaultInfo {
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly initialized: boolean;
  readonly vaultId: string | null;
  readonly vaultName: string | null;
  readonly deviceName: string;
  readonly userId: number | null;
  readonly version: number;
  readonly initial: boolean;
  readonly ready: boolean;
  readonly provenance: ObsidianSyncProvenance;
}

export interface ObsidianSyncPageVersion {
  readonly path: string;
  readonly uid: number | null;
  readonly hash: string | null;
  readonly size: number | null;
  readonly mtime: Moment | null;
  readonly deleted: boolean;
  readonly device: string | null;
  readonly user: number | null;
  readonly localHash: string | null;
  readonly synced: boolean;
  readonly provenance: ObsidianSyncProvenance;
}

export interface ObsidianSyncConflict {
  readonly kind: "merge-log" | "conflict-copy";
  readonly path: string;
  readonly copyPath?: string;
  readonly device?: string;
  readonly at: Moment | null;
  readonly info: string;
  readonly provenance: ObsidianSyncProvenance;
}

export interface ObsidianSyncHistoryItem {
  readonly uid: number;
  readonly path: string;
  readonly relatedPath: string | null;
  readonly at: Moment;
  readonly bytes: number;
  readonly deleted: boolean;
  readonly device: string | null;
  readonly user: number | null;
  readonly provenance: ObsidianSyncProvenance;
}

export type ObsidianSyncHistoryResult =
  | { readonly ok: true; readonly items: readonly ObsidianSyncHistoryItem[]; readonly more: boolean }
  | { readonly ok: false; readonly reason: "not-set-up" | "paused" | "offline" | "failed" | "unsupported" | "aborted"; readonly says: Name };

export type ObsidianSyncContentResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly text: string }
  | { readonly ok: false; readonly reason: "not-set-up" | "paused" | "offline" | "failed" | "unsupported" | "aborted"; readonly says: Name };

export interface ObsidianSyncReport {
  readonly state: CarrierState;
  readonly vault: ObsidianSyncVaultInfo;
  readonly carriesOrbitRecords: boolean;
  readonly carriesCommunityPlugins: boolean;
  readonly orbitExcluded: boolean;
  readonly otherTypesEnabled: boolean | null;
  readonly conflictMode: ObsidianSyncConflictMode;
  readonly subscriptionExpired: boolean;
  readonly missingMembers: readonly string[];
  readonly maxFileBytes: number;
  readonly summary: Name;
  readonly warning: Name | null;
  readonly canEnableOtherTypes: boolean;
  readonly canOpenSettings: boolean;
  readonly provenance: ObsidianSyncProvenance;
}

export interface FirstStartWaitResult {
  readonly settled: boolean;
  readonly reason: "not-set-up" | "settled" | "timeout" | "paused" | "offline" | "failed" | "aborted";
  readonly waitedMs: number;
}

export interface ObsidianSyncAdapter extends Carrier {
  vaultInfo(): ObsidianSyncVaultInfo;
  pageVersion(path: string): ObsidianSyncPageVersion | null;
  conflictMode(): ObsidianSyncConflictMode;
  conflicts(): readonly ObsidianSyncConflict[];
  versions(path: string, options?: { readonly limit?: number; readonly maxPages?: number }, signal?: AbortSignal): Promise<ObsidianSyncHistoryResult>;
  readVersion(uid: number, signal?: AbortSignal): Promise<ObsidianSyncContentResult>;
  restoreVersion(uid: number, path?: string, signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly says?: Name }>;
  usernames(signal?: AbortSignal): Promise<Readonly<Record<string, string>> | null>;
  waitForFirstDownload(options?: { readonly timeoutMs?: number }, signal?: AbortSignal): Promise<FirstStartWaitResult>;
  inspect(): ObsidianSyncReport;
  openSettings(): boolean;
  enableOtherTypes(): boolean;
  watch(listener: (report: ObsidianSyncReport) => void): () => void;
  dispose(): void;
}

export const obsidianSync = service<ObsidianSyncAdapter>("obsidianSync", {
  en: "Obsidian Sync observation is not available on this device.",
  zh: "此设备当前无法读取 Obsidian Sync 状态。",
}, "named", [
  "carries",
  "arrived",
  "nudge",
  "vaultInfo",
  "pageVersion",
  "conflictMode",
  "conflicts",
  "inspect",
  "openSettings",
  "enableOtherTypes",
  "watch",
  "dispose",
]);

export const enableObsidianSyncOtherTypes = operation({
  id: "obsidian-sync.enable-other-types",
  feature: "obsidian-sync.settings-status",
  does: "reach",
  agent: "never",
  uses: [obsidianSync],
  name: { zh: "开启“同步所有其他文件类型”", en: "Turn on “Sync all other types”" },
  what: { zh: "在当前设备的 Obsidian Sync 中开启“同步所有其他文件类型”，使 Orbit 的记录可以同步到其他设备。", en: "Turns on “Sync all other types” in Obsidian Sync on this device so Orbit records reach other devices." },
  says: (_input, lang) => lang === "zh" ? "在 Obsidian Sync 中开启“同步所有其他文件类型”" : "Turn on “Sync all other types” in Obsidian Sync",
  input: shape({}),
  example: { input: {} },
});

export const openObsidianSyncSettings = operation({
  id: "obsidian-sync.open-settings",
  feature: "obsidian-sync.settings-status",
  does: "reach",
  agent: "may",
  uses: [obsidianSync],
  name: { zh: "打开 Obsidian Sync 设置", en: "Open Obsidian Sync settings" },
  what: { zh: "打开 Obsidian 原生的 Sync 设置页，方便查看或更改同步选项。", en: "Opens Obsidian's native Sync settings page to inspect or change sync switches." },
  says: (_input, lang) => lang === "zh" ? "打开 Obsidian Sync 设置" : "Open Obsidian Sync settings",
  input: shape({}),
  example: { input: {} },
});

export const obsidianSyncState = settingsPart({
  id: "obsidian-sync.state",
  feature: "obsidian-sync.settings-status",
  name: { zh: "Obsidian Sync 状态", en: "Obsidian Sync status" },
  icon: "refresh-cw",
  at: "sync/method",
  order: 20,
});

export const obsidianSyncModule = contract({
  id: "obsidian-sync",
  name: { zh: "Obsidian Sync", en: "Obsidian Sync" },
  what: { zh: "读取 Obsidian Sync 的状态，在它没有同步记录时提醒，并处理它的冲突副本。", en: "Reads the state of Obsidian Sync, warns when it does not carry the records and takes in its conflict copies." },
  operations: {
    enableOtherTypes: enableObsidianSyncOtherTypes,
    openSettings: openObsidianSyncSettings,
  },
  gives: [obsidianSyncState],
});
