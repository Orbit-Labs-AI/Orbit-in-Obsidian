import type { LegacyEdition } from "../../contracts/transfer.ts";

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


export const isLegacyPluginId = (id: string) => ALL_LEGACY_PLUGINS.includes(id) || RETIRED_V001_PLUGIN_IDS.has(id);

export function edition(ids: readonly string[], team: boolean): LegacyEdition {
  const hasTeam = ids.some(id => TEAM_ONLY_PLUGINS.has(id));
  if (ids.some(id => PERSONAL_ONLY_PLUGINS.has(id))) return hasTeam ? "mixed" : "personal";
  return ids.length === 0 ? "none" : hasTeam || team ? "team" : "personal";
}
