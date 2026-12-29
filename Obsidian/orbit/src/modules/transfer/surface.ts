import type { Device } from "./engine.ts";

export const TEAM_MANAGED_FILES = [
  "Tools/obsidian/sync.json",
  "Tools/obsidian/layout.json",
  "Tools/obsidian/protection.json",
  "Tools/obsidian/access.json",
  "Tools/obsidian/projects.json",
  "Tools/obsidian/registries.json",
] as const;

const TRACKED_STORAGE_EXACT = [
  "orbit-identity-device",
  "orbit-identity-team",
  "orbit-personal-device",
  "orbit-personal-started",
  "orbit-lifecycle-retries",
  "orbit-sync-team-layout",
  "orbit-sync-workspace-applied",
  "orbit-projects-last-login",
  "orbit-projects-publications",
  "orbit-comments-show-resolved",
  "orbit-personal-comments-show-resolved",
  "orbit-comments-drafts",
  "orbit-comments-drafts:orbit-decisions",
  "orbit-notify-device",
  "orbit-tweet-card-offline",
  "orbit-cards-offline",
  "orbit-board-view",
  "obsidian-git:gitPath",
  "split-explorer-sections-account",
  "split-explorer-own-history",
  "split-explorer-history-pruned",
] as const;

const TRACKED_STORAGE_PREFIXES = [
  "orbit-decisions-drafts:",
  "orbit-comments-drafts:",
  "orbit-ui-draft:",
  "orbit-projects-publication:",
  "split-explorer-sections:",
  "account-state:",
] as const;

export async function readSources(host: Device, ids: readonly string[]) {
  const plugins = host.config + "/plugins/";
  const files = [
    ...ids.filter(id => id !== "orbit-pdf").map(id => plugins + id + "/data.json"),
    ...["device", "local", "config-state"].map(name => plugins + "orbit-sync/" + name + ".json"),
    plugins + "obsidian-git/data.json", ".git/orbit-sync/local.json", ...TEAM_MANAGED_FILES,
  ];
  const found = new Set<string>();
  await Promise.all(files.map(async path => {
    if (await host.read(path) !== null) found.add(path);
  }));
  const snapshots = plugins + "orbit-projects/snapshots";
  if (await host.exists(snapshots)) found.add(snapshots);
  const wanted = (key: string) => TRACKED_STORAGE_EXACT.some(name => name === key) || TRACKED_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix));
  for (const [key, value] of Object.entries(host.local(wanted))) if (value !== null) found.add(key);
  return [...found].sort();
}
