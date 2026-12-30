import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "obsidian-sync.adapter", code: "src/platform/obsidian-sync/adapter.ts#createObsidianSyncAdapter",
    zh: "Obsidian Sync 状态与文件承载适配",
    en: "Obsidian Sync carrier and state adapter",
    what: "Read the live carrier, native filter and Sync status without polling. Check the record digest against the current server entry and accept only plain or encrypted lengths.",
    platforms: "all",
  },
  {
    id: "obsidian-sync.first-start-wait", code: "src/platform/host/records.ts#beforeFirstStore",
    zh: "首次启动等待 Obsidian Sync 下载",
    en: "Wait for Obsidian Sync on first start",
    what: "Wait only for an active first download. After one idle minute start with a notice and accept later arrivals. Ask about sharing after an early start, keeping private work local until ownership is known.",
    platforms: "all",
  },
  {
    id: "obsidian-sync.settings-status",
    zh: "在设置中查看本机 Obsidian Sync 状态",
    en: "Show truthful Obsidian Sync status in settings",
    what: "Show ordinary activity and no setup without an alert. Name oversized files and explain blocked records above Orbit pages and lists. In a personal vault, offer separate, explicit choices to sync other file types and keep conflict copies on this device.",
    platforms: "all",
  },
  {
    id: "obsidian-sync.versions", code: "src/platform/history/obsidian-sync.ts#obsidianSyncSource",
    zh: "读取 Obsidian Sync 历史版本",
    en: "Read page version history from Obsidian Sync",
    what: "List version history of a page across renames, read earlier version contents and restore versions from Obsidian Sync with graceful fallback when unavailable.",
    platforms: "all",
  },
] as const satisfies readonly Feature<"obsidian-sync">[];
