import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "obsidian-sync.adapter",
    zh: "Obsidian Sync 状态与文件承载适配",
    en: "Obsidian Sync carrier and state adapter",
    what: "Read the live carrier, native filter and Sync status without polling. Check the record digest against the current server entry and accept only plain or encrypted lengths.",
  },
  {
    id: "obsidian-sync.first-start-wait",
    zh: "首次启动等待 Obsidian Sync 下载",
    en: "Wait for Obsidian Sync on first start",
    what: "Wait up to a minute on a new device's first startup while Obsidian Sync downloads remote files before creating a new store, and never create a second store because the wait ran out.",
  },
  {
    id: "obsidian-sync.settings-status",
    zh: "在设置中查看本机 Obsidian Sync 状态",
    en: "Show truthful Obsidian Sync status in settings",
    what: "Show this device’s Sync status, exclusions and size limits. Warn once and above Orbit pages and lists when other file types are off, with a button to turn them on.",
  },
  {
    id: "obsidian-sync.versions",
    zh: "读取 Obsidian Sync 历史版本",
    en: "Read page version history from Obsidian Sync",
    what: "List version history of a page across renames, read earlier version contents and restore versions from Obsidian Sync with graceful fallback when unavailable.",
  },
] as const satisfies readonly Feature<"obsidian-sync">[];
