import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "obsidian-sync.adapter",
    zh: "Obsidian Sync 状态与文件承载适配",
    en: "Obsidian Sync carrier and state adapter",
    what: "Observe Obsidian Sync connection, state, file eligibility, delivery proof, vault and page versions, conflicts and crash-safe holds without polling or mutating settings.",
  },
  {
    id: "obsidian-sync.first-start-wait",
    zh: "首次启动等待 Obsidian Sync 下载",
    en: "Wait for Obsidian Sync on first start",
    what: "Wait up to a minute on a new device's first startup while Obsidian Sync downloads remote files before creating a new store, and never create a second store because the wait ran out.",
  },
  {
    id: "obsidian-sync.settings-status",
    zh: "在设置中如实显示 Obsidian Sync 送达状态",
    en: "Show truthful Obsidian Sync status in settings",
    what: "Show truthfully in Orbit settings whether work on this device reaches other devices via Obsidian Sync, warn when “Sync all other types” is off or Orbit is excluded, and offer a direct button to open Sync settings or turn on the missing switch with the user's confirmation.",
  },
  {
    id: "obsidian-sync.versions",
    zh: "读取 Obsidian Sync 历史版本",
    en: "Read page version history from Obsidian Sync",
    what: "List version history of a page across renames, read earlier version contents and restore versions from Obsidian Sync with graceful fallback when unavailable.",
  },
] as const satisfies readonly Feature<"obsidian-sync">[];
