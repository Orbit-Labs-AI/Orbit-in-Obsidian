import { foldVaultPath } from "./protected.ts";
import type { HeldConfigReason } from "./held-config.ts";

export const PLUGIN_BUILD_ASSETS = Object.freeze(["main.js", "manifest.json", "styles.css"] as const);
export type PluginBuildAsset = (typeof PLUGIN_BUILD_ASSETS)[number];

export interface ApprovedBuildSpec {
  readonly pluginId: string;
  readonly version?: string;
  readonly assets: Readonly<Record<string, string>>;
  readonly source: "team-plugins" | "collaboration-plugins" | "orbit";
}

export type ConfigPathClassification =
  | { readonly kind: "plugin-build"; readonly pluginId: string; readonly asset: PluginBuildAsset }
  | { readonly kind: "plugin-data"; readonly pluginId: string; readonly file: string }
  | { readonly kind: "team-config"; readonly file: string }
  | { readonly kind: "other" };

const TEAM_CONFIG_FILES = new Set([
  "app.json",
  "appearance.json",
  "community-plugins.json",
  "core-plugins.json",
  "hotkeys.json",
]);

const SHA256_RE = /^[a-f0-9]{64}$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

export function classifyConfigPath(vaultPath: string, configDir = ".obsidian"): ConfigPathClassification {
  const folded = foldVaultPath(vaultPath);
  const prefix = `${foldVaultPath(configDir).replace(/\/+$/, "")}/`;
  if (!folded.startsWith(prefix)) return { kind: "other" };
  const inside = folded.slice(prefix.length);
  if (TEAM_CONFIG_FILES.has(inside)) return { kind: "team-config", file: inside };
  if (inside.startsWith("plugins/")) {
    const rest = inside.slice("plugins/".length).split("/");
    if (rest.length === 2 && rest[0] && rest[1]) {
      const [pluginId, file] = rest;
      if ((PLUGIN_BUILD_ASSETS as readonly string[]).includes(file)) {
        return { kind: "plugin-build", pluginId, asset: file as PluginBuildAsset };
      }
      return { kind: "plugin-data", pluginId, file };
    }
  }
  return { kind: "other" };
}

export function validateApprovedBuildInput(input: {
  readonly pluginId: string;
  readonly version?: string;
  readonly assets: Readonly<Record<string, string>>;
}): { readonly ok: true; readonly normalized: Readonly<Record<string, string>> } | { readonly ok: false; readonly reason: string } {
  if (!PLUGIN_ID_RE.test(input.pluginId)) return { ok: false, reason: "invalid-plugin-id" };
  if (input.version !== undefined && (!input.version || input.version.length > 60)) return { ok: false, reason: "invalid-version" };
  const normalized: Record<string, string> = {};
  const entries = Object.entries(input.assets);
  if (entries.length === 0) return { ok: false, reason: "empty-assets" };
  for (const [name, digest] of entries) {
    if (!(PLUGIN_BUILD_ASSETS as readonly string[]).includes(name)) return { ok: false, reason: `unexpected-asset:${name}` };
    const clean = digest.trim().toLowerCase();
    if (!SHA256_RE.test(clean)) return { ok: false, reason: `invalid-digest:${name}` };
    normalized[name] = clean;
  }
  if (!normalized["manifest.json"] || !normalized["main.js"]) return { ok: false, reason: "missing-required-assets" };
  return { ok: true, normalized };
}

export type PluginBuildCheckResult =
  | { readonly ok: true; readonly kind: "personal-untouched" }
  | { readonly ok: true; readonly kind: "approved-team-build" }
  | { readonly ok: false; readonly reason: HeldConfigReason; readonly unverifiable: boolean; readonly detail: string };

export function verifyTeamPluginBuild(input: {
  readonly pluginId: string;
  readonly trackedByGit: boolean;
  readonly commitMaintained: boolean | null;
  readonly approvedBuilds: ReadonlyMap<string, ApprovedBuildSpec>;
  readonly presentDigests: Readonly<Record<string, string>>;
}): PluginBuildCheckResult {
  if (!input.trackedByGit) {
    return { ok: true, kind: "personal-untouched" };
  }
  if (input.commitMaintained === null) {
    return { ok: false, reason: "unverified", unverifiable: true, detail: "maintainer-authority-unknown" };
  }
  if (input.commitMaintained === false) {
    return { ok: false, reason: "untrusted", unverifiable: false, detail: "not-committed-by-maintainer" };
  }
  const approved = input.approvedBuilds.get(input.pluginId.toLowerCase()) ?? input.approvedBuilds.get(input.pluginId);
  if (!approved) {
    return { ok: false, reason: "manifest", unverifiable: false, detail: "plugin-not-in-approved-list" };
  }
  for (const [asset, expected] of Object.entries(approved.assets)) {
    const actual = input.presentDigests[asset]?.trim().toLowerCase();
    if (!actual || actual !== expected.trim().toLowerCase()) {
      return { ok: false, reason: "manifest", unverifiable: false, detail: `digest-mismatch:${asset}` };
    }
  }
  for (const asset of Object.keys(input.presentDigests)) {
    if (!(asset in approved.assets)) {
      return { ok: false, reason: "manifest", unverifiable: false, detail: `unapproved-asset:${asset}` };
    }
  }
  return { ok: true, kind: "approved-team-build" };
}

export async function quarantineUnapprovedPluginBuild(options: {
  readonly pluginId: string;
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly verdict: PluginBuildCheckResult;
  readonly beforeWrite: (path: string, previous: Uint8Array, reason: string) => Promise<void>;
  readonly removeFile: (path: string) => Promise<void>;
}): Promise<{ readonly quarantined: readonly string[] }> {
  if (options.verdict.ok) return { quarantined: [] };
  const quarantined: string[] = [];
  for (const file of options.files) {
    await options.beforeWrite(file.path, file.bytes, options.verdict.reason);
    await options.removeFile(file.path);
    quarantined.push(file.path);
  }
  return { quarantined };
}
