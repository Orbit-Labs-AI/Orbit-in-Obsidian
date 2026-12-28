import type { InstalledPlugin, LegacyEdition } from "../../contracts/transfer.ts";

export const ORBIT_PLUGIN_ID = "orbit";
export const TEAM_LEGACY_PLUGINS = [
  "orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify",
  "orbit-sync", "orbit-projects", "orbit-tweet-card", "orbit-split-explorer", "orbit-diagrams",
] as const;
export const PERSONAL_CORE_PLUGINS = [
  "orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-diagrams", "orbit-pdf",
] as const;
export const PERSONAL_OPTIONAL_PLUGINS = ["orbit-projects", "orbit-tweet-card"] as const;
export const PERSONAL_LEGACY_PLUGINS = [...PERSONAL_CORE_PLUGINS, ...PERSONAL_OPTIONAL_PLUGINS] as const;
export const ALL_LEGACY_PLUGINS = [...new Set<string>([...TEAM_LEGACY_PLUGINS, ...PERSONAL_LEGACY_PLUGINS])] as const;
export const TEAM_ONLY_PLUGINS = new Set<string>(["orbit-identity", "orbit-decisions", "orbit-comments", "orbit-sync"]);
export const PERSONAL_ONLY_PLUGINS = new Set<string>(["orbit-personal", "orbit-pdf"]);
export const RETIRED_V001_PLUGIN_IDS = new Set<string>(["orbit-service", "orbit-core-service"]);

/** Consumers first, orbit-identity before orbit-sync (blocks bootstrapSync), orbit-sync strictly last. */
export const SHUTDOWN_PHASE_CONSUMERS = [
  "orbit-diagrams", "orbit-tweet-card", "orbit-pdf", "orbit-split-explorer",
  "orbit-projects", "orbit-decisions", "orbit-comments", "orbit-board", "orbit-notify",
] as const;
export const SHUTDOWN_PHASE_IDENTITY = ["orbit-identity", "orbit-personal"] as const;
export const SHUTDOWN_PHASE_SYNC = ["orbit-sync"] as const;
export const SHUTDOWN_ORDER = [...SHUTDOWN_PHASE_CONSUMERS, ...SHUTDOWN_PHASE_IDENTITY, ...SHUTDOWN_PHASE_SYNC] as const;

export const HANDBACK_BOOT_ORDER = [
  "orbit-identity", "orbit-personal", "orbit-sync", "orbit-notify", "orbit-board", "orbit-comments",
  "orbit-decisions", "orbit-projects", "orbit-split-explorer", "orbit-pdf", "orbit-tweet-card", "orbit-diagrams",
] as const;

const LEGACY_SET = new Set<string>(ALL_LEGACY_PLUGINS);
export const isLegacyPluginId = (id: string): boolean => LEGACY_SET.has(id);

const sortBy = (ids: readonly string[], order: readonly string[]): string[] => {
  const rank = (id: string) => { const i = order.indexOf(id); return i >= 0 ? i : order.length; };
  return [...new Set(ids)].filter(isLegacyPluginId).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
};
export const sortForShutdown = (ids: readonly string[]): string[] => sortBy(ids, SHUTDOWN_ORDER);
export const sortForHandback = (ids: readonly string[]): string[] => sortBy(ids, HANDBACK_BOOT_ORDER);

export interface LegacyDetection {
  readonly edition: LegacyEdition;
  readonly installed: readonly InstalledPlugin[];
  readonly enabled: readonly InstalledPlugin[];
  readonly loaded: readonly InstalledPlugin[];
  readonly missingFromTeamSuite: readonly string[];
  readonly missingFromPersonalCore: readonly string[];
  readonly preflightBlocked: boolean;
  readonly preflightReasons: readonly string[];
}

export function detectLegacyPlugins(
  allInstalled: readonly InstalledPlugin[],
  options: { readonly workspaceKind: "solo" | "team"; readonly hasLegacy001Store?: boolean },
): LegacyDetection {
  const legacy = allInstalled.filter(p => isLegacyPluginId(p.id));
  const enabled = legacy.filter(p => p.enabled);
  const loaded = legacy.filter(p => p.loaded);
  const installedIds = new Set(legacy.map(p => p.id));
  const hasTeamOnly = legacy.some(p => TEAM_ONLY_PLUGINS.has(p.id));
  const hasPersonalOnly = legacy.some(p => PERSONAL_ONLY_PLUGINS.has(p.id));
  const preflightReasons: string[] = [];

  for (const plugin of allInstalled) {
    if (RETIRED_V001_PLUGIN_IDS.has(plugin.id)) preflightReasons.push(`Unsupported retired 0.0.1 plugin installed: ${plugin.id}`);
    if (plugin.id === "orbit-personal" && /^0\.0\.1(?:$|[+-])/.test(plugin.version.trim())) {
      preflightReasons.push(`Unsupported orbit-personal version: ${plugin.version}`);
    }
  }
  if (options.hasLegacy001Store) preflightReasons.push("Unsupported 0.0.1 Personal store detected");

  const edition: LegacyEdition = hasTeamOnly && hasPersonalOnly ? "mixed"
    : hasTeamOnly ? "team"
    : hasPersonalOnly ? "personal"
    : legacy.length > 0 ? (options.workspaceKind === "team" ? "team" : "personal")
    : "none";

  return {
    edition,
    installed: legacy,
    enabled,
    loaded,
    missingFromTeamSuite: TEAM_LEGACY_PLUGINS.filter(id => !installedIds.has(id)),
    missingFromPersonalCore: PERSONAL_CORE_PLUGINS.filter(id => !installedIds.has(id)),
    preflightBlocked: preflightReasons.length > 0,
    preflightReasons,
  };
}
