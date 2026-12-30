export type InstallPreflightIssueCode =
  | "team-vault-requires-override"
  | "team-uninstall-refused"
  | "not-a-folder"
  | "symlink-refused"
  | "missing-config-dir"
  | "invalid-store-marker"
  | "newer-store-layout"
  | "mixed-edition"
  | "invalid-settings-json"
  | "invalid-scan-scope"
  | "missing-build-file";

export interface InstallPreflightWords {
  readonly zh: string;
  readonly en: string;
}

export interface InstallPreflightIssue {
  readonly code: InstallPreflightIssueCode;
  readonly path?: string;
  readonly says: InstallPreflightWords;
}

export interface InstallPreflightReport {
  readonly ok: boolean;
  readonly kind: "solo" | "team";
  readonly teamMarkers: readonly string[];
  readonly issues: readonly InstallPreflightIssue[];
}

export interface InstallPreflightOptions {
  readonly mode: "install" | "uninstall";
  readonly teamVaultOverride?: boolean;
  readonly targetEdition?: "orbit" | "personal" | "team";
  readonly excludeFolders?: readonly string[];
  readonly expectedPluginIds?: readonly string[];
}

export type EntryKind = "folder" | "file" | "link" | "other" | null;

export interface PluginTargetSnapshot {
  readonly id: string;
  readonly kind: EntryKind;
  readonly files: Readonly<Record<string, EntryKind>>;
  readonly hasProgram: boolean;
  readonly manifestText?: string | null;
  readonly dataText?: string | null;
}

export interface BuildSourceSnapshot {
  readonly id: string;
  readonly files: Readonly<Record<string, EntryKind>>;
  readonly manifestText?: string | null;
}

export interface VaultPreflightSnapshot {
  readonly vaultKind: EntryKind;
  readonly configDirName: string;
  readonly configDirKind: EntryKind;
  readonly pluginsDirKind: EntryKind;
  readonly enabledFileKind: EntryKind;
  readonly enabledFileText?: string | null;
  readonly teamMarkerEntries: Readonly<Record<string, EntryKind>>;
  readonly orbitLogKind: EntryKind;
  readonly topLevelNames: readonly string[];
  readonly orbitDirKind: EntryKind;
  readonly orbitChildren: readonly { readonly name: string; readonly kind: EntryKind; readonly hasMemberMarker: boolean }[];
  readonly storeMarkerKind: EntryKind;
  readonly storeMarkerText?: string | null;
  readonly dataDirKind: EntryKind;
  readonly scopeFileKind: EntryKind;
  readonly scopeFileText?: string | null;
  readonly plugins: readonly PluginTargetSnapshot[];
  readonly buildSources?: readonly BuildSourceSnapshot[];
  readonly collaborationStoreKind?: EntryKind;
  readonly collaborationStoreText?: string | null;
}

export const TEAM_VAULT_MARKERS = Object.freeze([
  "Tools/obsidian/sync.json",
  "Tools/obsidian/collaboration-plugins.json",
  "Tools/obsidian/team-plugins.json",
  "Tools/obsidian/protection.json",
  "tools/obsidian/sync.json",
  "tools/obsidian/collaboration-plugins.json",
  "tools/obsidian/team-plugins.json",
  "tools/obsidian/protection.json",
  ".git/orbit-sync",
] as const);

export const PERSONAL_LEGACY_CONFLICTS = Object.freeze([
  "orbit-sync",
  "orbit-decisions",
  "orbit-comments",
] as const);

export const RETIRED_V001_PLUGIN_IDS: ReadonlySet<string> = new Set(["orbit-service", "orbit-core-service"]);

export const LEGACY_SUITE_IDS = Object.freeze([
  "orbit-identity",
  "orbit-personal",
  "orbit-sync",
  "orbit-board",
  "orbit-notify",
  "orbit-decisions",
  "orbit-comments",
  "orbit-split-explorer",
  "orbit-diagrams",
  "orbit-pdf",
  "orbit-projects",
  "orbit-tweet-card",
] as const);

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function isSafePreflightFolder(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 512 || value !== value.trim()) return false;
  if (/[\\:*?"<>|\u0000-\u001f\u007f]/.test(value)) return false;
  return value.split("/").every(part =>
    Boolean(part)
    && part !== "."
    && part !== ".."
    && !part.startsWith(".")
    && !part.endsWith(".")
    && part === part.trim()
    && !WINDOWS_RESERVED.test(part),
  );
}

function parseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkKind(
  issues: InstallPreflightIssue[],
  kind: EntryKind,
  expected: "folder" | "file",
  path: string,
  required = false,
): boolean {
  if (kind === "link") {
    issues.push({
      code: "symlink-refused",
      path,
      says: {
        zh: `路径 ${path} 是符号链接，安装程序拒绝通过符号链接写入。`,
        en: `${path} is a symbolic link; refusing to write through it.`,
      },
    });
    return false;
  }
  if (kind === null) {
    if (required) {
      issues.push({
        code: expected === "folder" ? "missing-config-dir" : "missing-build-file",
        path,
        says: {
          zh: `缺少必需路径：${path}。`,
          en: `Required path is missing: ${path}.`,
        },
      });
      return false;
    }
    return true;
  }
  if (kind !== expected) {
    issues.push({
      code: "not-a-folder",
      path,
      says: {
        zh: expected === "folder" ? `${path} 不是文件夹。` : `${path} 不是普通文件。`,
        en: expected === "folder" ? `${path} is not a folder.` : `${path} is not a regular file.`,
      },
    });
    return false;
  }
  return true;
}

function folderListValid(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length <= 100
    && value.every(item => item === "" || isSafePreflightFolder(item));
}

function personalStore(path: string): InstallPreflightIssue {
  return {
    code: "invalid-store-marker", path,
    says: {
      en: `This vault runs an unsupported Personal 0.0.1 with its old store (${path}). Upgrade to Orbit Personal 0.0.9 or later and open the vault in Obsidian once, then run the installer again.`,
      zh: `这个仓库保留了个人版 0.0.1 的旧存储（${path}）。请先升级到 Orbit Personal 0.0.9 或更高版本，并在 Obsidian 中打开一次仓库，再运行安装程序。`,
    },
  };
}

function personalMarker(snapshot: VaultPreflightSnapshot, productName: string): string | undefined {
  if (snapshot.topLevelNames.includes(".orbit-personal-v1")) return ".orbit-personal-v1";
  if (snapshot.orbitChildren.some(child => child.name === "store-v1.json")) return "Orbit/store-v1.json";
  for (const { id, manifestText } of snapshot.plugins) {
    if ((id !== "orbit-personal" && id !== "orbit-identity") || !manifestText) continue;
    const parsed = parseJson(manifestText), path = `${snapshot.configDirName}/plugins/${id}`;
    if (!parsed.ok || !isRecord(parsed.value)) return `${path}/manifest.json cannot be read as JSON`;
    if (id === "orbit-personal") {
      const version = parsed.value.version;
      if (typeof version === "string" && /^0\.0\.1(?:$|[+-])/.test(version)) return `${path} 0.0.1`;
    } else if (parsed.value.name === "Orbit Personal" || parsed.value.name === `${productName} Personal`) return path;
  }
}

export function evaluateInstallPreflight(
  snapshot: VaultPreflightSnapshot,
  options: InstallPreflightOptions,
  productName: string,
): InstallPreflightReport {
  const issues: InstallPreflightIssue[] = [];
  const targetEdition = options.targetEdition ?? "orbit";

  if (snapshot.vaultKind === "link") {
    issues.push({
      code: "symlink-refused",
      path: ".",
      says: { zh: "仓库路径是符号链接，拒绝安装。", en: "The vault path is a symbolic link; refusing to continue." },
    });
  } else if (snapshot.vaultKind !== "folder") {
    issues.push({
      code: "not-a-folder",
      path: ".",
      says: { zh: "指定的仓库路径不是文件夹。", en: "The vault path is not a folder." },
    });
  }

  checkKind(issues, snapshot.configDirKind, "folder", snapshot.configDirName, true);
  checkKind(issues, snapshot.pluginsDirKind, "folder", `${snapshot.configDirName}/plugins`);
  checkKind(issues, snapshot.enabledFileKind, "file", `${snapshot.configDirName}/community-plugins.json`);

  if (snapshot.enabledFileKind === "file" && snapshot.enabledFileText !== undefined && snapshot.enabledFileText !== null) {
    const parsed = parseJson(snapshot.enabledFileText);
    if (!parsed.ok || !Array.isArray(parsed.value) || parsed.value.some(id => typeof id !== "string")) {
      issues.push({
        code: "invalid-settings-json",
        path: `${snapshot.configDirName}/community-plugins.json`,
        says: {
          zh: "community-plugins.json 不是有效的插件编号列表。",
          en: "community-plugins.json is not a valid list of plugin IDs.",
        },
      });
    }
  }

  let storeIsPersonal = false;
  let storeIsSolo = false;
  const matchedOrbit = snapshot.topLevelNames.find(name => name.toLowerCase() === "orbit");
  if (matchedOrbit && (matchedOrbit !== "Orbit" || snapshot.orbitDirKind !== "folder")) {
    issues.push({
      code: snapshot.orbitDirKind === "link" ? "symlink-refused" : "invalid-store-marker",
      path: matchedOrbit,
      says: {
        zh: `仓库根目录已存在 ${matchedOrbit}，与 Orbit 数据文件夹 Orbit 冲突，请先重命名。`,
        en: `The vault has ${matchedOrbit} at its top where Orbit keeps its Orbit folder. Rename it first.`,
      },
    });
  } else if (matchedOrbit === "Orbit") {
    if (checkKind(issues, snapshot.storeMarkerKind, "file", "Orbit/store.json")) {
      if (snapshot.storeMarkerKind === "file" && snapshot.storeMarkerText !== undefined && snapshot.storeMarkerText !== null) {
        const parsed = parseJson(snapshot.storeMarkerText);
        if (!parsed.ok || !isRecord(parsed.value)) {
          issues.push({
            code: "invalid-store-marker",
            path: "Orbit/store.json",
            says: { zh: "Orbit/store.json 无法作为有效 JSON 对象读取。", en: "Orbit/store.json cannot be read as a valid JSON object." },
          });
        } else {
          const schema = parsed.value.schema;
          const layout = parsed.value.layout;
          const store = parsed.value.store;
          const workspace = parsed.value.workspace;
          if ((typeof schema === "number" && schema > 1) || (typeof layout === "number" && layout > 1)) {
            issues.push({
              code: "newer-store-layout",
              path: "Orbit/store.json",
              says: {
                zh: "Orbit/store.json 使用了更新的存储格式版本，当前安装程序无法修改。",
                en: "Orbit/store.json uses a newer store format or layout that this installer cannot modify.",
              },
            });
          } else if (schema === 1 && store === "orbit-personal" && layout === 1) {
            storeIsPersonal = true;
            storeIsSolo = true;
          } else if (schema === 1 && store === "orbit" && (workspace === "solo" || workspace === "team")) {
            storeIsSolo = workspace === "solo";
          } else {
            issues.push({
              code: "invalid-store-marker",
              path: "Orbit/store.json",
              says: { zh: "Orbit/store.json 不是有效的 Orbit 仓库标记。", en: "Orbit/store.json is not a recognized Orbit store marker." },
            });
          }
        }
      } else if (snapshot.storeMarkerKind === null && snapshot.orbitLogKind === null) {
        const skipOldStore = targetEdition === "orbit";
        for (const child of snapshot.orbitChildren) {
          if (child.name === ".DS_Store" || child.name === "data" || (skipOldStore && child.name === "store-v1.json")) continue;
          if (child.kind === "folder" && child.hasMemberMarker) continue;
          issues.push({
            code: "invalid-store-marker",
            path: `Orbit/${child.name}`,
            says: {
              zh: `仓库已有非 Orbit 创建的 Orbit 文件夹（包含 ${child.name}），请先重命名。`,
              en: `The vault has an Orbit folder not created by Orbit (contains ${child.name}). Rename it first.`,
            },
          });
          break;
        }
      }
    }
  }

  const teamMarkers: string[] = [];
  for (const marker of TEAM_VAULT_MARKERS) {
    const kind = snapshot.teamMarkerEntries[marker];
    if (kind !== undefined && kind !== null) teamMarkers.push(marker);
  }
  if (snapshot.orbitLogKind === "folder" && !storeIsPersonal && !storeIsSolo) {
    teamMarkers.push("Orbit/log/");
  }

  const kind: "solo" | "team" = teamMarkers.length > 0 ? "team" : "solo";
  if (kind === "team") {
    const firstMarker = teamMarkers[0]!;
    if (options.mode === "uninstall") {
      issues.push({
        code: "team-uninstall-refused",
        path: firstMarker,
        says: {
          zh: `检测到受管团队仓库（${teamMarkers.join(", ")}），拒绝卸载由团队维护的程序文件。`,
          en: `Managed team vault detected (${teamMarkers.join(", ")}); refusing to uninstall team-managed program files.`,
        },
      });
    } else if (!options.teamVaultOverride) {
      issues.push({
        code: "team-vault-requires-override",
        path: firstMarker,
        says: {
          zh: `检测到受管团队仓库（${teamMarkers.join(", ")}）。如需替换团队共享构建，请显式传入 --team-vault / -TeamVault。`,
          en: `Managed team vault detected (${teamMarkers.join(", ")}). Pass --team-vault or -TeamVault explicitly to replace shared builds.`,
        },
      });
    }
  }

  checkKind(issues, snapshot.dataDirKind, "folder", "Orbit/data");
  checkKind(issues, snapshot.scopeFileKind, "file", "Orbit/data/scope.json");

  let existingExcluded: string[] = [];
  if (snapshot.scopeFileKind === "file" && snapshot.scopeFileText !== undefined && snapshot.scopeFileText !== null) {
    const parsed = parseJson(snapshot.scopeFileText);
    const record = parsed.ok && isRecord(parsed.value) ? parsed.value : null;
    if (
      !record
      || (record.schema !== 1 && record.version !== 1)
      || !folderListValid(record.watchedFolders)
      || !folderListValid(record.excludedFolders)
    ) {
      issues.push({
        code: "invalid-scan-scope",
        path: "Orbit/data/scope.json",
        says: {
          zh: "Orbit/data/scope.json 不是有效的扫描范围配置。",
          en: "Orbit/data/scope.json is not a valid scan scope configuration.",
        },
      });
    } else {
      existingExcluded = record.excludedFolders;
    }
  }

  if (options.excludeFolders?.length) {
    for (const folder of options.excludeFolders) {
      if (!isSafePreflightFolder(folder)) {
        issues.push({
          code: "invalid-scan-scope",
          path: folder,
          says: {
            zh: `排除文件夹路径无效：${folder}。`,
            en: `Invalid excluded folder path: ${folder}.`,
          },
        });
      }
    }
    const merged = new Set([...existingExcluded, ...options.excludeFolders]);
    if (merged.size > 100) {
      issues.push({
        code: "invalid-scan-scope",
        path: "Orbit/data/scope.json",
        says: {
          zh: "排除文件夹总数超过 100 个限额。",
          en: "Combined excluded folders exceed the limit of 100.",
        },
      });
    }
  }

  for (const plugin of snapshot.plugins) {
    const base = `${snapshot.configDirName}/plugins/${plugin.id}`;
    checkKind(issues, plugin.kind, "folder", base);
    for (const [name, entryKind] of Object.entries(plugin.files)) {
      checkKind(issues, entryKind, "file", `${base}/${name}`);
    }
    if (plugin.dataText !== undefined && plugin.dataText !== null) {
      const parsed = parseJson(plugin.dataText);
      if (!parsed.ok || !isRecord(parsed.value)) {
        issues.push({
          code: "invalid-settings-json",
          path: `${base}/data.json`,
          says: {
            zh: `${plugin.id}/data.json 不是有效的设置 JSON 对象。`,
            en: `${plugin.id}/data.json is not a valid JSON settings object.`,
          },
        });
      }
    }
    if (options.mode === "install" && targetEdition === "personal") {
      if ((PERSONAL_LEGACY_CONFLICTS as readonly string[]).includes(plugin.id) && plugin.hasProgram) {
        issues.push({
          code: "mixed-edition",
          path: base,
          says: {
            zh: `这个仓库安装了旧团队插件 ${plugin.id}，不能与旧个人插件混装。`,
            en: `This vault contains Team edition plugin ${plugin.id}, which cannot be mixed with Personal edition.`,
          },
        });
      }
      if (plugin.id === "orbit-identity" && plugin.hasProgram) {
        const parsed = plugin.manifestText ? parseJson(plugin.manifestText) : { ok: false as const };
        const isOldPersonal = parsed.ok && isRecord(parsed.value)
          && (parsed.value.name === "Orbit Personal" || parsed.value.name === `${productName} Personal`);
        issues.push({
          code: "mixed-edition",
          path: base,
          says: isOldPersonal
            ? {
                zh: "这个仓库包含旧版 0.0.1 个人插件，请先升级至 0.0.9 并启动一次 Obsidian。",
                en: "This vault holds legacy Personal 0.0.1; upgrade to 0.0.9 and start Obsidian once before installing.",
              }
            : {
                zh: "这个仓库安装了旧团队插件 orbit-identity，不能与旧个人插件混装。",
                en: "This vault contains Team edition plugin orbit-identity, which cannot be mixed with Personal edition.",
              },
        });
      }
    }
  }

  if (options.mode === "install") {
    const retired = targetEdition === "orbit" && snapshot.plugins.find(plugin => RETIRED_V001_PLUGIN_IDS.has(plugin.id));
    if (retired) {
      const path = `${snapshot.configDirName}/plugins/${retired.id}`;
      issues.push({
        code: "invalid-store-marker", path,
        says: {
          en: `Orbit cannot migrate this Team 0.0.1 vault directly (${path}). Keep the original vault intact and ask a maintainer to plan the upgrade using a full backup.`,
          zh: `Orbit 无法直接迁移团队版 0.0.1 的仓库（${path}）。请保留原仓库，做好完整备份，再请维护者用备份规划升级步骤。`,
        },
      });
    } else {
      if (snapshot.collaborationStoreKind === "file" && snapshot.collaborationStoreText != null) {
        const parsed = parseJson(snapshot.collaborationStoreText);
        if (!parsed.ok || !isRecord(parsed.value)) issues.push(personalStore("Collaboration/store.json cannot be read as JSON"));
        else if (parsed.value.movedBy === "me") issues.push(personalStore("Collaboration/store.json"));
      }
      if (targetEdition === "orbit") {
        const marker = personalMarker(snapshot, productName);
        if (marker) issues.push(personalStore(marker));
      }
    }
  }

  if (options.mode === "install" && snapshot.buildSources) {
    const requiredIds = options.expectedPluginIds ?? snapshot.buildSources.map(src => src.id);
    const byId = new Map(snapshot.buildSources.map(src => [src.id, src]));
    for (const id of requiredIds) {
      const source = byId.get(id);
      if (!source) {
        issues.push({
          code: "missing-build-file",
          path: id,
          says: { zh: `缺少插件构建目录：${id}。`, en: `Missing plugin build source for ${id}.` },
        });
        continue;
      }
      for (const name of ["manifest.json", "main.js"]) {
        const fileKind = source.files[name] ?? null;
        if (fileKind === "link") {
          issues.push({
            code: "symlink-refused",
            path: `${id}/${name}`,
            says: { zh: `构建文件 ${id}/${name} 是符号链接，拒绝安装。`, en: `Build file ${id}/${name} is a symbolic link; refusing to install.` },
          });
        } else if (fileKind !== "file") {
          issues.push({
            code: "missing-build-file",
            path: `${id}/${name}`,
            says: { zh: `缺少构建文件：${id}/${name}。`, en: `Missing required build file: ${id}/${name}.` },
          });
        }
      }
      if (source.files["styles.css"] === "link") {
        issues.push({
          code: "symlink-refused",
          path: `${id}/styles.css`,
          says: { zh: `构建文件 ${id}/styles.css 是符号链接，拒绝安装。`, en: `Build file ${id}/styles.css is a symbolic link; refusing to install.` },
        });
      }
      if (source.files["manifest.json"] === "file") {
        const parsed = source.manifestText ? parseJson(source.manifestText) : { ok: false as const };
        if (!parsed.ok || !isRecord(parsed.value) || parsed.value.id !== id) {
          issues.push({
            code: "missing-build-file",
            path: `${id}/manifest.json`,
            says: { zh: `${id}/manifest.json 不包含匹配的插件构建编号。`, en: `${id}/manifest.json does not hold a matching build of ${id}.` },
          });
        }
      }
    }
  }

  return { ok: issues.length === 0, kind, teamMarkers, issues };
}
