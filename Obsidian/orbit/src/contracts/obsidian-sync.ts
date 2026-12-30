import { contract, operation, service, settingsPart, shape, type Name } from "../kernel/index.ts";
import type { CarrierState } from "./sync.ts";

export interface ObsidianSyncReport {
  readonly phase: CarrierState["phase"] | "unknown";
  readonly summary: Name;
  readonly otherTypesOff: boolean;
  readonly canEnableOtherTypes: boolean;
  readonly conflictCopiesOff: boolean;
  readonly canEnableConflictCopies: boolean;
  readonly canOpenSettings: boolean;
}

export interface ObsidianSyncAdapter {
  inspect(): ObsidianSyncReport;
  openSettings(): boolean;
  enableOtherTypes(): boolean;
  enableConflictCopies(): boolean;
  watch(listener: (report: ObsidianSyncReport) => void): () => void;
}

export const obsidianSync = service<ObsidianSyncAdapter>("obsidianSync", {
  en: "Obsidian Sync observation is not available on this device.",
  zh: "这台设备当前无法读取 Obsidian Sync 状态。",
}, "named", ["inspect", "openSettings", "enableOtherTypes", "enableConflictCopies", "watch"]);

export const enableConflictCopies = operation({
  id: "obsidian-sync.enable-conflict-copies",
  feature: "obsidian-sync.settings-status",
  does: "reach", agent: "never", uses: [obsidianSync],
  name: { zh: "冲突时另存一份", en: "Save a separate copy on conflict" },
  what: {
    zh: "将本机 Obsidian Sync 的冲突处理从自动合并改为另存副本。已有笔记和副本不变。",
    en: "Changes Obsidian Sync on this device from automatic merging to saving a separate conflict copy. Existing notes and copies stay as they are.",
  },
  says: (_, lang) => lang === "zh" ? "冲突时另存一份" : "Save a separate copy on conflict",
  input: shape({}), example: { input: {} },
});

export const enableObsidianSyncOtherTypes = operation({
  id: "obsidian-sync.enable-other-types",
  feature: "obsidian-sync.settings-status",
  does: "reach",
  agent: "never",
  uses: [obsidianSync],
  name: { zh: "开启“同步所有其他文件类型”", en: "Turn on “Sync all other types”" },
  what: { zh: "在当前设备的 Obsidian Sync 中开启“同步所有其他文件类型”，以允许同步 Orbit 记录。", en: "Turns on “Sync all other types” in Obsidian Sync on this device to allow Orbit records." },
  says: (_input, lang) => lang === "zh" ? "在 Obsidian Sync 中开启“同步所有其他文件类型”" : "Turn on “Sync all other types” in Obsidian Sync",
  input: shape({}),
  example: { input: {} },
});

export const openObsidianSyncSettings = operation({
  id: "obsidian-sync.open-settings",
  feature: "obsidian-sync.settings-status",
  does: "reach", stays: "here",
  agent: "may",
  uses: [obsidianSync],
  name: { zh: "打开 Obsidian Sync 设置", en: "Open Obsidian Sync settings" },
  what: { zh: "打开 Obsidian Sync 设置页，方便查看或更改同步选项。", en: "Opens Obsidian's native Sync settings page to inspect or change sync switches." },
  says: (_input, lang) => lang === "zh" ? "打开 Obsidian Sync 设置" : "Open Obsidian Sync settings",
  input: shape({}),
  example: { input: {} },
});

export const obsidianSyncState = settingsPart({
  id: "obsidian-sync.state",
  feature: "obsidian-sync.settings-status",
  name: { zh: "Obsidian Sync 状态", en: "Obsidian Sync status" },
  icon: "refresh-cw",
  at: "sync",
  order: 10,
});

export const obsidianSyncModule = contract({
  id: "obsidian-sync", when: { workspace: "solo" },
  name: { zh: "Obsidian Sync", en: "Obsidian Sync" },
  what: { zh: "查看这台设备的 Obsidian Sync 状态和记录同步限制。", en: "Shows Obsidian Sync status and limits on this device." },
  operations: {
    enableConflictCopies, enableOtherTypes: enableObsidianSyncOtherTypes,
    openSettings: openObsidianSyncSettings,
  },
  gives: [obsidianSyncState],
});
