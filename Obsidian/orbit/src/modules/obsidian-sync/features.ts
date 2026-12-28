import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"obsidian-sync.first-start-wait","zh":"首次启动等待 Obsidian Sync 下载","en":"Wait for Obsidian Sync on first start","what":"Wait up to a minute on a new device's first startup while Obsidian Sync downloads remote files before creating a new store, and never create a second store because the wait ran out."},
] as const satisfies readonly Feature<"obsidian-sync">[];
