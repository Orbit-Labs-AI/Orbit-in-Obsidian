import type { InstalledPlugin, LegacyEdition } from "../../contracts/transfer.ts";

export const ORBIT_PLUGIN_ID = "orbit";

export const TEAM_LEGACY_PLUGINS = [
  "orbit-identity",
  "orbit-board",
  "orbit-decisions",
  "orbit-comments",
  "orbit-notify",
  "orbit-sync",
  "orbit-projects",
  "orbit-tweet-card",
  "orbit-split-explorer",
  "orbit-diagrams",
] as const;

export const PERSONAL_CORE_PLUGINS = [
  "orbit-personal",
  "orbit-board",
  "orbit-notify",
  "orbit-split-explorer",
  "orbit-diagrams",
  "orbit-pdf",
] as const;

export const PERSONAL_OPTIONAL_PLUGINS = [
  "orbit-projects",
  "orbit-tweet-card",
] as const;

export const PERSONAL_LEGACY_PLUGINS = [
  ...PERSONAL_CORE_PLUGINS,
  ...PERSONAL_OPTIONAL_PLUGINS,
] as const;

export const ALL_LEGACY_PLUGINS = [
  ...new Set<string>([...TEAM_LEGACY_PLUGINS, ...PERSONAL_LEGACY_PLUGINS]),
] as const;

export const TEAM_ONLY_PLUGINS = new Set<string>([
  "orbit-identity",
  "orbit-decisions",
  "orbit-comments",
  "orbit-sync",
]);

export const PERSONAL_ONLY_PLUGINS = new Set<string>([
  "orbit-personal",
  "orbit-pdf",
]);

export const RETIRED_V001_PLUGIN_IDS = new Set<string>([
  "orbit-service",
  "orbit-core-service",
]);

/**
 * Shutdown invariant:
 * 1. Leaf UI renderers first (no dependents).
 * 2. Feature plugins depending on orbit-identity / orbit-personal next.
 * 3. orbit-identity BEFORE orbit-sync so bootstrapSync() (orbit-identity/src/plugin.js:1132-1149)
 *    can never re-enable orbit-sync at idle during shutdown or after a crash.
 * 4. orbit-sync strictly LAST so old sync runs until the instant before Orbit sync takes over.
 */
export const SHUTDOWN_PHASE_CONSUMERS = [
  "orbit-diagrams",
  "orbit-tweet-card",
  "orbit-pdf",
  "orbit-split-explorer",
  "orbit-projects",
  "orbit-decisions",
  "orbit-comments",
  "orbit-board",
  "orbit-notify",
] as const;

export const SHUTDOWN_PHASE_IDENTITY = [
  "orbit-identity",
  "orbit-personal",
] as const;

export const SHUTDOWN_PHASE_SYNC = [
  "orbit-sync",
] as const;

export const SHUTDOWN_ORDER = [
  ...SHUTDOWN_PHASE_CONSUMERS,
  ...SHUTDOWN_PHASE_IDENTITY,
  ...SHUTDOWN_PHASE_SYNC,
] as const;

/**
 * Handback boot invariant:
 * Core providers (orbit-identity / orbit-personal) start first, then orbit-sync,
 * then feature consumers, then leaf renderers.
 */
export const HANDBACK_BOOT_ORDER = [
  "orbit-identity",
  "orbit-personal",
  "orbit-sync",
  "orbit-notify",
  "orbit-board",
  "orbit-comments",
  "orbit-decisions",
  "orbit-projects",
  "orbit-split-explorer",
  "orbit-pdf",
  "orbit-tweet-card",
  "orbit-diagrams",
] as const;

const LEGACY_SET = new Set<string>(ALL_LEGACY_PLUGINS);

export function isLegacyPluginId(id: string): boolean {
  return LEGACY_SET.has(id);
}

export function sortForShutdown(ids: readonly string[]): string[] {
  const rank = (id: string): number => {
    const idx = (SHUTDOWN_ORDER as readonly string[]).indexOf(id);
    return idx >= 0 ? idx : SHUTDOWN_ORDER.length;
  };
  return [...new Set(ids)].filter(isLegacyPluginId).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function sortForHandback(ids: readonly string[]): string[] {
  const rank = (id: string): number => {
    const idx = (HANDBACK_BOOT_ORDER as readonly string[]).indexOf(id);
    return idx >= 0 ? idx : HANDBACK_BOOT_ORDER.length;
  };
  return [...new Set(ids)].filter(isLegacyPluginId).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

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
  options: {
    readonly workspaceKind: "solo" | "team";
    readonly hasLegacy001Store?: boolean;
  },
): LegacyDetection {
  const legacy = allInstalled.filter(plugin => isLegacyPluginId(plugin.id));
  const enabled = legacy.filter(plugin => plugin.enabled);
  const loaded = legacy.filter(plugin => plugin.loaded);
  const installedIds = new Set(legacy.map(plugin => plugin.id));

  const hasTeamOnly = legacy.some(plugin => TEAM_ONLY_PLUGINS.has(plugin.id));
  const hasPersonalOnly = legacy.some(plugin => PERSONAL_ONLY_PLUGINS.has(plugin.id));
  const preflightReasons: string[] = [];

  for (const plugin of allInstalled) {
    if (RETIRED_V001_PLUGIN_IDS.has(plugin.id)) {
      preflightReasons.push(`Unsupported retired 0.0.1 plugin installed: ${plugin.id}`);
    }
    if (plugin.id === "orbit-personal" && /^0\.0\.1(?:$|[+-])/.test(plugin.version.trim())) {
      preflightReasons.push(`Unsupported orbit-personal version: ${plugin.version}`);
    }
  }
  if (options.hasLegacy001Store) {
    preflightReasons.push("Unsupported 0.0.1 Personal store detected");
  }

  let edition: LegacyEdition = "none";
  if (hasTeamOnly && hasPersonalOnly) edition = "mixed";
  else if (hasTeamOnly) edition = "team";
  else if (hasPersonalOnly) edition = "personal";
  else if (legacy.length > 0) edition = options.workspaceKind === "team" ? "team" : "personal";

  const missingFromTeamSuite = TEAM_LEGACY_PLUGINS.filter(id => !installedIds.has(id));
  const missingFromPersonalCore = PERSONAL_CORE_PLUGINS.filter(id => !installedIds.has(id));

  return {
    edition,
    installed: legacy,
    enabled,
    loaded,
    missingFromTeamSuite,
    missingFromPersonalCore,
    preflightBlocked: preflightReasons.length > 0,
    preflightReasons,
  };
}
