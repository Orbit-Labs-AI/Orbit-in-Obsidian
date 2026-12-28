import type { AnyOperation, Name } from "../../kernel/index.ts";
import { enableObsidianSyncOtherTypes, openObsidianSyncSettings } from "../../contracts/obsidian-sync.ts";
import type { LeftOut } from "../../contracts/transport.ts";
import type { RawSyncLogEntry, SyncFilterHandle } from "./borrowed.ts";

export const STANDARD_MAX_FILE_BYTES = 5 * 1024 * 1024;

const IMAGE_EXTS = new Set(["bmp", "png", "jpg", "jpeg", "gif", "svg", "webp", "avif"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "3gp", "flac", "ogg", "oga", "opus"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "ogv", "mov", "mkv"]);
const PDF_EXTS = new Set(["pdf"]);
const ALWAYS_EXTS = new Set(["md", "canvas", "base"]);

export type CarriesResult =
  | { readonly yes: true }
  | { readonly yes: false; readonly why: LeftOut; readonly says: Name; readonly way?: AnyOperation };

function extensionOf(path: string): string {
  const base = path.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

function isPluginFile(name: string): boolean {
  return name === "manifest.json" || name === "main.js" || name === "styles.css" || name === "data.json";
}

function invalidPath(path: string): boolean {
  if (!path || path.includes("\0") || path.startsWith("/") || path.endsWith("/")) return true;
  return path.split("/").some(seg => seg.length === 0 || seg === "." || seg === ".." || seg.length > 255);
}

export function isFolderExcluded(path: string, ignoreFolders: readonly string[]): boolean {
  for (const raw of ignoreFolders) {
    const dir = raw.replace(/\/+$/, "");
    if (!dir) continue;
    if (path === dir || path.startsWith(dir + "/")) return true;
  }
  return false;
}

export function evaluateCarries(options: {
  readonly path: string;
  readonly bytes: number;
  readonly configDir: string;
  readonly maxBytes: number;
  readonly filter: SyncFilterHandle | undefined;
}): CarriesResult {
  const { path, bytes, configDir, maxBytes, filter } = options;

  if (invalidPath(path)) {
    return {
      yes: false,
      why: "name",
      says: {
        en: "This path cannot be synced because it contains an invalid name or segment.",
        zh: "此路径包含无效的名称或目录段，无法通过 Obsidian Sync 同步。",
      },
    };
  }

  if (bytes > maxBytes) {
    const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    return {
      yes: false,
      why: "too-large",
      says: {
        en: `Obsidian Sync skips files larger than ${limitMb} MB on this plan.`,
        zh: `当前 Obsidian Sync 套餐会跳过大于 ${limitMb} MB 的文件。`,
      },
    };
  }

  const ignoreFolders = filter?.ignoreFolders ?? [];
  if (isFolderExcluded(path, ignoreFolders)) {
    return {
      yes: false,
      why: "excluded",
      says: {
        en: "This folder is listed under Obsidian Sync's excluded folders.",
        zh: "此文件夹已被列入 Obsidian Sync 的排除文件夹。",
      },
      way: openObsidianSyncSettings,
    };
  }

  const configPrefix = configDir + "/";
  if (path.startsWith(configPrefix)) {
    const sub = path.slice(configPrefix.length);
    const parts = sub.split("/");
    if (parts.some(p => p === "node_modules" || p.startsWith(".")) || sub === "workspace.json" || sub === "workspace-mobile.json") {
      return {
        yes: false,
        why: "hidden",
        says: {
          en: "Obsidian Sync never carries workspace layout files or hidden configuration folders.",
          zh: "Obsidian Sync 从不同步工作区布局文件或隐藏的配置目录。",
        },
      };
    }
    const base = parts[parts.length - 1] ?? "";
    const ext = extensionOf(base);
    let special: string | null = null;
    if (sub === "app.json" || sub === "types.json") special = "app";
    else if (sub === "appearance.json") special = "appearance";
    else if (sub === "hotkeys.json") special = "hotkey";
    else if (sub === "core-plugins.json" || sub === "core-plugins-migration.json") special = "core-plugin";
    else if (sub === "community-plugins.json") special = "community-plugin";
    else if ((parts[0] === "themes" && parts.length === 3 && (base === "theme.css" || base === "manifest.json")) || (parts[0] === "snippets" && parts.length === 2 && ext === "css")) special = "appearance-data";
    else if (parts.length === 1 && ext === "json") special = "core-plugin-data";
    else if (parts[0] === "plugins" && parts.length === 3 && isPluginFile(base)) special = "community-plugin-data";

    if (!special) {
      return {
        yes: false,
        why: "hidden",
        says: {
          en: "Obsidian Sync does not carry this configuration file.",
          zh: "Obsidian Sync 不会同步这个配置文件。",
        },
      };
    }
    if (filter && !filter.allowSpecialFiles.has(special)) {
      return {
        yes: false,
        why: "type-off",
        says: {
          en: "Syncing this configuration category is switched off in Obsidian Sync on this device.",
          zh: "这台设备的 Obsidian Sync 未开启此配置项的同步开关。",
        },
        way: openObsidianSyncSettings,
      };
    }
    return { yes: true };
  }

  if (path.split("/").some(seg => seg.startsWith("."))) {
    return {
      yes: false,
      why: "hidden",
      says: {
        en: "Obsidian Sync never carries hidden files or folders whose name starts with a dot.",
        zh: "Obsidian Sync 从不同步名称以点开头的隐藏文件或文件夹。",
      },
    };
  }

  const ext = extensionOf(path);
  if (ALWAYS_EXTS.has(ext)) return { yes: true };

  if (!filter) {
    return {
      yes: false,
      why: "type-off",
      says: {
        en: "Orbit cannot verify Obsidian Sync file type switches on this device.",
        zh: "Orbit 无法确认这台设备上 Obsidian Sync 的文件类型开关。",
      },
      way: openObsidianSyncSettings,
    };
  }

  const { allowTypes } = filter;
  if (IMAGE_EXTS.has(ext)) {
    return allowTypes.has("image")
      ? { yes: true }
      : { yes: false, why: "type-off", says: { en: "Syncing images is switched off in Obsidian Sync.", zh: "Obsidian Sync 未开启图片同步。" }, way: openObsidianSyncSettings };
  }
  if (ext === "webm") {
    return (allowTypes.has("audio") || allowTypes.has("video"))
      ? { yes: true }
      : { yes: false, why: "type-off", says: { en: "Syncing audio and video is switched off in Obsidian Sync.", zh: "Obsidian Sync 未开启音频与视频同步。" }, way: openObsidianSyncSettings };
  }
  if (AUDIO_EXTS.has(ext)) {
    return allowTypes.has("audio")
      ? { yes: true }
      : { yes: false, why: "type-off", says: { en: "Syncing audio is switched off in Obsidian Sync.", zh: "Obsidian Sync 未开启音频同步。" }, way: openObsidianSyncSettings };
  }
  if (VIDEO_EXTS.has(ext)) {
    return allowTypes.has("video")
      ? { yes: true }
      : { yes: false, why: "type-off", says: { en: "Syncing video is switched off in Obsidian Sync.", zh: "Obsidian Sync 未开启视频同步。" }, way: openObsidianSyncSettings };
  }
  if (PDF_EXTS.has(ext)) {
    return allowTypes.has("pdf")
      ? { yes: true }
      : { yes: false, why: "type-off", says: { en: "Syncing PDFs is switched off in Obsidian Sync.", zh: "Obsidian Sync 未开启 PDF 同步。" }, way: openObsidianSyncSettings };
  }

  if (allowTypes.has("unsupported")) return { yes: true };

  return {
    yes: false,
    why: "type-off",
    says: {
      en: "Obsidian Sync does not carry this file type until “Sync all other types” is turned on.",
      zh: "在开启“同步所有其他文件类型”之前，Obsidian Sync 不会同步这类文件。",
    },
    way: enableObsidianSyncOtherTypes,
  };
}

export interface ParsedConflictCopy {
  readonly originalPath: string;
  readonly copyPath: string;
  readonly device: string | null;
  readonly stamp: string | null;
}

const DATED_CONFLICT_RE = /^(.*?) \(Conflicted copy (.+?) (\d{12})\)(\.[^./]+)?$/;
const PLAIN_CONFLICT_RE = /^(.*?) \(Conflicted copy\)(\.[^./]+)?$/;

export function parseConflictCopyPath(path: string): ParsedConflictCopy | null {
  const dated = DATED_CONFLICT_RE.exec(path);
  if (dated) {
    const [, base, device, stamp, ext = ""] = dated;
    if (base) return { originalPath: base + ext, copyPath: path, device: device ?? null, stamp: stamp ?? null };
  }
  const plain = PLAIN_CONFLICT_RE.exec(path);
  if (plain) {
    const [, base, ext = ""] = plain;
    if (base) return { originalPath: base + ext, copyPath: path, device: null, stamp: null };
  }
  return null;
}

export function detectSubscriptionExpired(
  logs: readonly RawSyncLogEntry[],
  syncStatus: string,
  fileRetry: Readonly<Record<string, { readonly error?: string }>>,
): boolean {
  const re = /subscription.*expired|no active.*subscription|not subscribed/i;
  if (re.test(syncStatus)) return true;
  for (const entry of Object.values(fileRetry)) {
    if (entry?.error && re.test(entry.error)) return true;
  }
  for (let i = logs.length - 1; i >= Math.max(0, logs.length - 20); i--) {
    const item = logs[i];
    if (!item) continue;
    if (item.error && typeof item.info === "string" && re.test(item.info)) return true;
    if (!item.error && item.info === "Fully synced") return false;
  }
  return false;
}
