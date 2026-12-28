import type { Json, Name } from "../../kernel/index.ts";
import type { TransferHost } from "../../contracts/transfer.ts";

export type SurfaceCategory =
  | "team-config"
  | "plugin-settings"
  | "sync-device"
  | "device-queue"
  | "device-cache"
  | "git-binary"
  | "draft"
  | "frontmatter-property"
  | "personal-state";

export interface CarryoverSurfaceSpec {
  readonly id: string;
  readonly category: SurfaceCategory;
  readonly edition: "team" | "personal" | "both";
  readonly source: string;
  readonly target: string;
  readonly preserveOriginal: true;
  readonly what: Name;
}

export const LEGACY_FRONTMATTER_PROPERTIES = [
  "orbit_folder_token",
  "orbit_document_id",
  "orbit_published",
  "orbit_owner",
  "orbit_member",
  "orbit_editors",
  "orbit_reviewers",
  "orbit_review_round",
  "orbit_review_decision",
  "orbit_related",
  "orbit_period",
  "orbit_author",
  "orbit_permission",
  "orbit_priority",
] as const;

export const TEAM_MANAGED_FILES = [
  "Tools/obsidian/sync.json",
  "Tools/obsidian/layout.json",
  "Tools/obsidian/protection.json",
  "Tools/obsidian/access.json",
  "Tools/obsidian/projects.json",
  "Tools/obsidian/registries.json",
] as const;

export const CARRYOVER_SURFACE_TABLE: readonly CarryoverSurfaceSpec[] = [
  {
    id: "team.managed-registries",
    category: "team-config",
    edition: "team",
    source: "Tools/obsidian/registries.json",
    target: "transfer.carryover.teamManaged.registries",
    preserveOriginal: true,
    what: { zh: "第六份签名团队配置文件（registries.json）", en: "Sixth signed team-managed file (Tools/obsidian/registries.json)" },
  },
  {
    id: "team.managed-files",
    category: "team-config",
    edition: "team",
    source: "Tools/obsidian/{sync,layout,protection,access,projects}.json",
    target: "transfer.carryover.teamManaged",
    preserveOriginal: true,
    what: { zh: "团队同步策略、布局、保护、权限与项目绑定文件", en: "Team sync policy, layout, protection, access, and projects files" },
  },
  {
    id: "sync.plugin-local",
    category: "sync-device",
    edition: "team",
    source: "<configDir>/plugins/orbit-sync/local.json",
    target: "transfer.carryover.syncDevice.local",
    preserveOriginal: true,
    what: { zh: "插件目录内第二份本机同步设置（orbit-sync/local.json）", en: "Plugin-folder device-local sync settings (orbit-sync/local.json)" },
  },
  {
    id: "sync.plugin-device",
    category: "sync-device",
    edition: "team",
    source: "<configDir>/plugins/orbit-sync/device.json",
    target: "transfer.carryover.syncDevice.device",
    preserveOriginal: true,
    what: { zh: "本机同步开关、分支、gitBinary 与保存的 Obsidian Git 定时值", en: "Device sync toggle, branch, gitBinary, and saved Obsidian Git timer values" },
  },
  {
    id: "sync.plugin-config-state",
    category: "sync-device",
    edition: "team",
    source: "<configDir>/plugins/orbit-sync/config-state.json",
    target: "transfer.carryover.syncDevice.configState",
    preserveOriginal: true,
    what: { zh: "团队设置三方合并基准状态（config-state.json）", en: "Team config three-way merge baseline (config-state.json)" },
  },
  {
    id: "sync.git-local",
    category: "sync-device",
    edition: "team",
    source: ".git/orbit-sync/local.json",
    target: "transfer.carryover.syncDevice.gitLocal",
    preserveOriginal: true,
    what: { zh: ".git 目录内的旧同步状态与本机设置", en: "Legacy .git/orbit-sync/local.json sync state" },
  },
  {
    id: "lifecycle.retries",
    category: "device-queue",
    edition: "team",
    source: "localStorage:orbit-lifecycle-retries",
    target: "transfer.carryover.deviceQueues.lifecycleRetries",
    preserveOriginal: true,
    what: { zh: "中断的归档/删除/恢复重试队列", en: "Crash-safe retry queue for interrupted archive/delete/restore operations" },
  },
  {
    id: "sync.layout-cache-and-latch",
    category: "device-cache",
    edition: "team",
    source: "localStorage:orbit-sync-team-layout & orbit-sync-workspace-applied",
    target: "transfer.carryover.deviceCaches.layout",
    preserveOriginal: true,
    what: { zh: "已验证团队布局缓存与一次性工作区应用闩锁", en: "Verified team-layout cache and one-time workspace apply latch" },
  },
  {
    id: "git.obsidian-git-binary",
    category: "git-binary",
    edition: "both",
    source: "localStorage:obsidian-git:gitPath & <configDir>/plugins/obsidian-git/data.json",
    target: "transfer.carryover.gitBinary",
    preserveOriginal: true,
    what: { zh: "Obsidian Git 配置的自定义 Git 程序路径", en: "Custom git binary configured in Obsidian Git" },
  },
  {
    id: "identity.team-cache",
    category: "device-cache",
    edition: "team",
    source: "localStorage:orbit-identity-team & orbit-identity-device",
    target: "transfer.carryover.deviceCaches.identity",
    preserveOriginal: true,
    what: { zh: "团队平票人缓存与本机设备编号", en: "Team tie-breaker cache and device identifier" },
  },
  {
    id: "projects.last-login-and-outbox",
    category: "device-cache",
    edition: "both",
    source: "localStorage:orbit-projects-last-login & orbit-projects-publication:*",
    target: "transfer.carryover.deviceCaches.projects",
    preserveOriginal: true,
    what: { zh: "上次 GitHub 登录名与未完成发布队列", en: "Last GitHub login and pending publication outbox" },
  },
  {
    id: "decisions.drafts",
    category: "draft",
    edition: "team",
    source: "localStorage:orbit-decisions-drafts:* & orbit-comments-drafts:orbit-decisions",
    target: "transfer.carryover.drafts",
    preserveOriginal: true,
    what: { zh: "未发送的决策与评论草稿", en: "Unsent decision and comment drafts" },
  },
  {
    id: "split.device-state",
    category: "device-cache",
    edition: "both",
    source: "localStorage:split-explorer-sections*, split-explorer-own-history, split-explorer-history-pruned",
    target: "transfer.carryover.deviceCaches.split",
    preserveOriginal: true,
    what: { zh: "分栏比例、折叠状态与本机移动历史", en: "Split pane proportions, fold state, and local move history" },
  },
  {
    id: "notify.actors-and-schema",
    category: "plugin-settings",
    edition: "both",
    source: "<configDir>/plugins/orbit-notify/data.json (actors, schema) & localStorage:orbit-notify-device",
    target: "transfer.carryover.pluginSettings.orbit-notify",
    preserveOriginal: true,
    what: { zh: "通知按成员分桶的已读与折叠状态", en: "Per-actor notification inbox/fold buckets and banner check state" },
  },
  {
    id: "personal.publications-and-account-state",
    category: "personal-state",
    edition: "personal",
    source: "localStorage:orbit-projects-publications & account-state:notify/personal",
    target: "transfer.carryover.personalState",
    preserveOriginal: true,
    what: { zh: "个人版已删除发布笔记恢复缓存与账号状态", en: "Personal deleted-publication recovery cache and replicated account state" },
  },
  {
    id: "frontmatter.legacy-properties",
    category: "frontmatter-property",
    edition: "both",
    source: LEGACY_FRONTMATTER_PROPERTIES.join(", "),
    target: "document.legacy-properties (preserved in notes, never stripped)",
    preserveOriginal: true,
    what: { zh: "旧版笔记属性键名（原样保留并可继续读取）", en: "Legacy frontmatter property names (kept readable and never stripped)" },
  },
];

export const OBSIDIAN_GIT_TIMER_KEYS = [
  "autoSaveInterval",
  "autoPullInterval",
  "autoPushInterval",
  "autoPullOnBoot",
  "autoBackupAfterFileChange",
] as const;

export const OBSIDIAN_GIT_SUPPRESSED = {
  autoSaveInterval: 0,
  autoPullInterval: 0,
  autoPushInterval: 0,
  autoPullOnBoot: false,
  autoBackupAfterFileChange: false,
} as const;

export interface LegacySurfaceSnapshot {
  readonly capturedAt: number;
  readonly pluginData: Readonly<Record<string, Json>>;
  readonly syncDeviceFiles: {
    readonly device: Json | null;
    readonly local: Json | null;
    readonly configState: Json | null;
    readonly gitLocal: Json | null;
  };
  readonly teamManagedPresent: readonly string[];
  readonly obsidianGit: {
    readonly gitPath: string | null;
    readonly savedTimers: Readonly<Record<string, Json>> | null;
    readonly currentTimers: Readonly<Record<string, Json>> | null;
  };
  readonly localStorage: Readonly<Record<string, string>>;
  readonly unreadableFiles: readonly string[];
}

function parseJsonSafe(raw: string | null): { readonly ok: true; readonly value: Json | null } | { readonly ok: false } {
  if (raw === null || raw.trim() === "") return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(raw) as Json };
  } catch {
    return { ok: false };
  }
}

function isObject(value: unknown): value is Record<string, Json> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const TRACKED_STORAGE_EXACT = [
  "orbit-identity-device",
  "orbit-identity-team",
  "orbit-lifecycle-retries",
  "orbit-sync-team-layout",
  "orbit-sync-workspace-applied",
  "orbit-projects-last-login",
  "orbit-projects-publications",
  "orbit-comments-show-resolved",
  "orbit-personal-comments-show-resolved",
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
  "orbit-projects-publication:",
  "split-explorer-sections:",
  "account-state:",
] as const;

export async function snapshotLegacySurface(
  host: TransferHost,
  pluginIds: readonly string[],
): Promise<LegacySurfaceSnapshot> {
  const unreadableFiles: string[] = [];
  const pluginData: Record<string, Json> = {};

  const readJson = async (path: string): Promise<Json | null> => {
    const raw = await host.readFile(path);
    const parsed = parseJsonSafe(raw);
    if (!parsed.ok) {
      unreadableFiles.push(path);
      return null;
    }
    return parsed.value;
  };

  for (const id of [...pluginIds].sort()) {
    const dataPath = `${host.configDir}/plugins/${id}/data.json`;
    const val = await readJson(dataPath);
    if (val !== null) pluginData[id] = val;
  }

  const syncBase = `${host.configDir}/plugins/orbit-sync`;
  const [device, local, configState, gitLocal, obsidianGitData] = await Promise.all([
    readJson(`${syncBase}/device.json`),
    readJson(`${syncBase}/local.json`),
    readJson(`${syncBase}/config-state.json`),
    readJson(".git/orbit-sync/local.json"),
    readJson(`${host.configDir}/plugins/obsidian-git/data.json`),
  ]);

  const teamManagedPresent: string[] = [];
  for (const path of TEAM_MANAGED_FILES) {
    if (await host.exists(path)) teamManagedPresent.push(path);
  }

  const lsGitPath = host.readLocalStorage("obsidian-git:gitPath");
  const dataGitPath = isObject(obsidianGitData) && typeof obsidianGitData.gitPath === "string" ? obsidianGitData.gitPath : null;
  const deviceGitBinary = isObject(device) && typeof device.gitBinary === "string" ? device.gitBinary : null;
  const localGitBinary = isObject(local) && typeof local.gitBinary === "string" ? local.gitBinary : null;
  const gitPath = [deviceGitBinary, localGitBinary, lsGitPath, dataGitPath].find(v => typeof v === "string" && v.trim().length > 0)?.trim() ?? null;

  const savedTimers = isObject(device) && isObject(device.obsidianGit)
    ? device.obsidianGit
    : isObject(local) && isObject(local.obsidianGit)
      ? local.obsidianGit
      : null;

  let currentTimers: Record<string, Json> | null = null;
  if (isObject(obsidianGitData)) {
    const found: Record<string, Json> = {};
    for (const key of OBSIDIAN_GIT_TIMER_KEYS) {
      if (Object.hasOwn(obsidianGitData, key)) found[key] = obsidianGitData[key]!;
    }
    if (Object.keys(found).length > 0) currentTimers = found;
  }

  const localStorage: Record<string, string> = {};
  const keys = new Set<string>(TRACKED_STORAGE_EXACT);
  for (const prefix of TRACKED_STORAGE_PREFIXES) {
    for (const key of host.listLocalStorageKeys(prefix)) keys.add(key);
  }
  for (const key of [...keys].sort()) {
    const val = host.readLocalStorage(key);
    if (val !== null) localStorage[key] = val;
  }

  return {
    capturedAt: host.now(),
    pluginData,
    syncDeviceFiles: { device, local, configState, gitLocal },
    teamManagedPresent,
    obsidianGit: { gitPath, savedTimers, currentTimers },
    localStorage,
    unreadableFiles,
  };
}
