import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PRODUCT_NAME } from "../../kernel/brand.ts";
import {
  evaluateInstallPreflight,
  LEGACY_SUITE_IDS,
  RETIRED_V001_PLUGIN_IDS,
  TEAM_VAULT_MARKERS,
  type BuildSourceSnapshot,
  type EntryKind,
  type InstallPreflightOptions,
  type InstallPreflightReport,
  type PluginTargetSnapshot,
  type VaultPreflightSnapshot,
} from "../../shared/install-preflight.ts";

const PLUGIN_FILES = ["main.js", "manifest.json", "styles.css", "data.json"] as const;
const PROGRAM_FILES = ["main.js", "manifest.json", "styles.css"] as const;

export interface DesktopInstallPreflightOptions extends InstallPreflightOptions {
  readonly configDir?: string;
  readonly sourceDir?: string;
  readonly pluginIds?: readonly string[];
}

export interface InstallPreflightHost {
  check(options: { readonly mode: "install" | "uninstall"; readonly teamVaultOverride?: boolean }): Promise<InstallPreflightReport>;
}

async function entryKind(filePath: string): Promise<EntryKind> {
  try {
    const stat = await lstat(filePath);
    if (stat.isSymbolicLink()) return "link";
    if (stat.isDirectory()) return "folder";
    if (stat.isFile()) return "file";
    return "other";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

async function readTextIfFile(filePath: string, kind: EntryKind): Promise<string | null> {
  if (kind !== "file") return null;
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

export async function runInstallPreflight(
  vaultPath: string,
  options: DesktopInstallPreflightOptions,
): Promise<InstallPreflightReport> {
  const configDirName = options.configDir ?? ".obsidian";
  const vaultKind = await entryKind(vaultPath);
  const configPath = path.join(vaultPath, configDirName);
  const configDirKind = vaultKind === "folder" ? await entryKind(configPath) : null;
  const pluginsPath = path.join(configPath, "plugins");
  const pluginsDirKind = configDirKind === "folder" ? await entryKind(pluginsPath) : null;
  const enabledPath = path.join(configPath, "community-plugins.json");
  const enabledFileKind = configDirKind === "folder" ? await entryKind(enabledPath) : null;
  const enabledFileText = await readTextIfFile(enabledPath, enabledFileKind);

  const teamMarkerEntries: Record<string, EntryKind> = {};
  if (vaultKind === "folder") {
    for (const marker of TEAM_VAULT_MARKERS) {
      teamMarkerEntries[marker] = await entryKind(path.join(vaultPath, ...marker.split("/")));
    }
  }

  const topLevelNames = vaultKind === "folder" ? await readdir(vaultPath) : [];
  const collaborationName = topLevelNames.find(name => name.toLowerCase() === "collaboration");
  const collaborationDirKind = collaborationName ? await entryKind(path.join(vaultPath, collaborationName)) : null;
  const collaborationStorePath = collaborationName && collaborationDirKind === "folder" ? path.join(vaultPath, collaborationName, "store.json") : null;
  const collaborationStoreKind = collaborationStorePath ? await entryKind(collaborationStorePath) : null;
  const collaborationStoreText = collaborationStorePath ? await readTextIfFile(collaborationStorePath, collaborationStoreKind) : null;
  const orbitPath = path.join(vaultPath, "Orbit");
  const orbitDirKind = vaultKind === "folder" ? await entryKind(orbitPath) : null;
  const orbitLogKind = orbitDirKind === "folder" ? await entryKind(path.join(orbitPath, "log")) : null;
  const storeMarkerPath = path.join(orbitPath, "store.json");
  const storeMarkerKind = orbitDirKind === "folder" ? await entryKind(storeMarkerPath) : null;
  const storeMarkerText = await readTextIfFile(storeMarkerPath, storeMarkerKind);

  const orbitChildren: { name: string; kind: EntryKind; hasMemberMarker: boolean }[] = [];
  if (orbitDirKind === "folder") {
    for (const name of await readdir(orbitPath)) {
      const childPath = path.join(orbitPath, name);
      const kind = await entryKind(childPath);
      const hasMemberMarker = kind === "folder" && await entryKind(path.join(childPath, "orbit-member-folder.json")) === "file";
      orbitChildren.push({ name, kind, hasMemberMarker });
    }
  }

  const dataDirPath = path.join(orbitPath, "data");
  const dataDirKind = orbitDirKind === "folder" ? await entryKind(dataDirPath) : null;
  const scopeFilePath = path.join(dataDirPath, "scope.json");
  const scopeFileKind = dataDirKind === "folder" ? await entryKind(scopeFilePath) : null;
  const scopeFileText = await readTextIfFile(scopeFilePath, scopeFileKind);

  const pluginIds = new Set<string>([
    "orbit",
    ...LEGACY_SUITE_IDS,
    ...RETIRED_V001_PLUGIN_IDS,
    ...(options.pluginIds ?? []),
    ...(options.expectedPluginIds ?? []),
  ]);
  const plugins: PluginTargetSnapshot[] = [];
  if (pluginsDirKind === "folder") {
    for (const id of [...pluginIds].sort()) {
      const target = path.join(pluginsPath, id);
      const kind = await entryKind(target);
      if (kind === null) continue;
      const files: Record<string, EntryKind> = {};
      let hasProgram = false;
      if (kind === "folder") {
        for (const name of PLUGIN_FILES) {
          const fk = await entryKind(path.join(target, name));
          if (fk !== null) files[name] = fk;
          if ((PROGRAM_FILES as readonly string[]).includes(name) && fk !== null) hasProgram = true;
        }
      }
      const manifestText = await readTextIfFile(path.join(target, "manifest.json"), files["manifest.json"] ?? null);
      const dataText = await readTextIfFile(path.join(target, "data.json"), files["data.json"] ?? null);
      plugins.push({ id, kind, files, hasProgram, manifestText, dataText });
    }
  }

  let buildSources: BuildSourceSnapshot[] | undefined;
  if (options.sourceDir) {
    const ids = options.expectedPluginIds ?? options.pluginIds ?? ["orbit"];
    buildSources = [];
    for (const id of ids) {
      const base = ids.length === 1 && await entryKind(path.join(options.sourceDir, "manifest.json")) !== null
        ? options.sourceDir
        : path.join(options.sourceDir, id);
      const files: Record<string, EntryKind> = {};
      for (const name of PROGRAM_FILES) {
        files[name] = await entryKind(path.join(base, name));
      }
      const manifestText = await readTextIfFile(path.join(base, "manifest.json"), files["manifest.json"] ?? null);
      buildSources.push({ id, files, manifestText });
    }
  }

  const snapshot: VaultPreflightSnapshot = {
    vaultKind,
    configDirName,
    configDirKind,
    pluginsDirKind,
    enabledFileKind,
    enabledFileText,
    teamMarkerEntries,
    orbitLogKind,
    topLevelNames,
    orbitDirKind,
    orbitChildren,
    storeMarkerKind,
    storeMarkerText,
    dataDirKind,
    scopeFileKind,
    scopeFileText,
    plugins,
    ...(buildSources ? { buildSources } : {}),
    ...(collaborationStorePath ? { collaborationStoreKind, collaborationStoreText } : {}),
  };

  return evaluateInstallPreflight(snapshot, options, PRODUCT_NAME);
}

export function createInstallPreflightHost(
  vaultPath: string,
  defaults: Omit<DesktopInstallPreflightOptions, "mode" | "teamVaultOverride"> = {},
): InstallPreflightHost {
  return {
    check: ({ mode, teamVaultOverride }) => runInstallPreflight(vaultPath, {
      ...defaults,
      mode,
      ...(teamVaultOverride !== undefined ? { teamVaultOverride } : {}),
    }),
  };
}
