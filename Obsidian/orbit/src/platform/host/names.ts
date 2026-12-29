import { isOrbitRoot, legacyOrbitRoot, orbitRoot, taskPage } from "../../shared/orbit-root.ts";
import { Refusal } from "../../kernel/index.ts";
import { vaultPathInput } from "../../shared/path.ts";

export { vaultPathInput as normalizeVaultPath };

const IGNORED_IN_NAMES = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/gu;
const CONTROL_CHARS = /\p{Cc}/u;
const WINDOWS_FORBIDDEN = /[\\/:*?"<>|\p{Cc}]/gu;
const RESERVED_STEM = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\s*\.|$)/i;
const SHORT_NAME = /^([^~.\s]{1,6})~\d{1,6}(?:\.[^.]{0,3})?$/u;
const MAX_VAULT_PATH_LENGTH = 1024;
const MAX_SUGGESTED_NAME_LENGTH = 200;

export type RawPathIssue = "empty" | "length" | "control" | "unc" | "absolute" | "drive" | "trailing-slash";

export interface VaultPathOptions {
  readonly configDir?: string;
  readonly allowProtected?: boolean;
}

export interface NameClash {
  readonly path: string;
  readonly with: string;
}

export interface PathClashOptions {
  readonly configDir?: string;
  readonly guarded?: readonly string[];
}

export function nameKey(name: string): string {
  return name.normalize("NFC").replace(IGNORED_IN_NAMES, "").toLowerCase().replace(/[. ]+$/u, "");
}

export function pathKey(path: string): string {
  return path.split("/").map(nameKey).join("/");
}

export function portable(part: string): boolean {
  if (!part || part === "." || part === "..") return false;
  if (/[\\/:*?"<>|\p{Cc}]/u.test(part)) return false;
  if (/[. ]$/.test(part)) return false;
  return !RESERVED_STEM.test(part);
}

export function rawPathIssue(path: string): RawPathIssue | null {
  if (typeof path !== "string" || !path) return "empty";
  if (path.length > MAX_VAULT_PATH_LENGTH) return "length";
  if (CONTROL_CHARS.test(path)) return "control";
  if (path.startsWith("\\\\") || path.startsWith("//")) return "unc";
  if (path.startsWith("/") || path.startsWith("\\")) return "absolute";
  if (/^[a-zA-Z]:/.test(path)) return "drive";
  if (path.endsWith("/") || path.endsWith("\\")) return "trailing-slash";
  return null;
}

export function portablePath(path: string): boolean {
  if (rawPathIssue(path) !== null || path.includes("\\")) return false;
  if (path !== path.normalize("NFC")) return false;
  return path.split("/").every(portable);
}

export function portableParts(path: string): string[] {
  if (rawPathIssue(path) !== null || path.includes("\\")) {
    throw new Refusal("invalid", { en: `Invalid Orbit path: ${path}`, zh: `无效的 Orbit 路径：${path}` });
  }
  const names = path.split("/");
  if (!names.every(part => portable(part) && !part.startsWith("."))) {
    throw new Refusal("invalid", { en: `Invalid Orbit path: ${path}`, zh: `无效的 Orbit 路径：${path}` });
  }
  return [orbitRoot, ...names];
}

function cleanSuggestedBase(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(IGNORED_IN_NAMES, "")
    .replace(WINDOWS_FORBIDDEN, "_")
    .replace(/^[.\s]+|[.\s]+$/gu, "");
}

export function portableName(name: string, fallback = "export"): string {
  const safeFallback = cleanSuggestedBase(String(fallback || "export")) || "export";
  let cleaned = cleanSuggestedBase(String(name ?? ""));
  if (!cleaned) cleaned = safeFallback;
  if (cleaned.length > MAX_SUGGESTED_NAME_LENGTH) {
    const dot = cleaned.lastIndexOf(".");
    const ext = dot > 0 && cleaned.length - dot <= 32 ? cleaned.slice(dot) : "";
    const stemLimit = Math.max(1, MAX_SUGGESTED_NAME_LENGTH - ext.length);
    const stem = cleaned.slice(0, stemLimit).replace(/[.\s]+$/gu, "");
    cleaned = stem ? stem + ext : safeFallback;
    cleaned = cleaned.replace(/^[.\s]+|[.\s]+$/gu, "") || safeFallback;
  }
  if (RESERVED_STEM.test(cleaned)) {
    cleaned = "_" + cleaned;
    if (cleaned.length > MAX_SUGGESTED_NAME_LENGTH) {
      const dot = cleaned.lastIndexOf(".");
      const ext = dot > 1 && cleaned.length - dot <= 32 ? cleaned.slice(dot) : "";
      cleaned = cleaned.slice(0, Math.max(2, MAX_SUGGESTED_NAME_LENGTH - ext.length)).replace(/[.\s]+$/gu, "") + ext;
    }
  }
  return portable(cleaned) ? cleaned : "export";
}

export function shortNameTwin(name: string, siblings: Iterable<string> | undefined): string {
  const match = SHORT_NAME.exec(name);
  if (!match || !siblings) return "";
  const head = match[1]!.toLowerCase().slice(0, 2);
  for (const other of siblings) {
    const stem = nameKey(other).replace(/^\.+/u, "").replace(/[\s.+,;=[\]]/gu, "");
    if (other !== name && stem.length > 2 && stem.slice(0, 2) === head) return other;
  }
  return "";
}

export function isProtectedVaultPath(cleanPath: string, configDir = ".obsidian", target = cleanPath): boolean {
  if (!cleanPath) return false;
  const parts = cleanPath.split("/");
  const configParts = vaultPathInput(configDir).split("/").filter(Boolean).map(nameKey);
  if (configParts.length > 0 && parts.length >= configParts.length && configParts.every((seg, idx) => nameKey(parts[idx]!) === seg)) {
    return true;
  }
  if (parts.slice(0, -1).some(part => nameKey(part).startsWith("."))) return true;
  const first = parts[0]!;
  const firstKey = nameKey(first);
  if (isOrbitRoot(firstKey)) return target !== taskPage || (cleanPath !== orbitRoot && cleanPath !== target);
  if (shortNameTwin(first, [configDir, ".obsidian", ".git", orbitRoot, legacyOrbitRoot])) return true;
  for (const part of parts) {
    const key = nameKey(part);
    if (key === ".git" || key === ".obsidian" || key === ".trash") return true;
  }
  return false;
}

export function assertVaultPath(path: string, options: VaultPathOptions = {}): string {
  const issue = rawPathIssue(path);
  if (issue === "empty") {
    throw new Refusal("invalid", { en: "File path cannot be empty.", zh: "文件路径不能为空。" });
  }
  if (issue !== null) {
    throw new Refusal("invalid", { en: `Invalid file path: ${path}`, zh: `无效的文件路径：${path}` });
  }
  const clean = path.replaceAll("\\", "/");
  for (const part of clean.split("/")) {
    if (!part || part === "." || part === ".." || part.includes(":") || !nameKey(part)) {
      throw new Refusal("invalid", { en: `Invalid file path: ${path}`, zh: `无效的文件路径：${path}` });
    }
  }
  if (!options.allowProtected && isProtectedVaultPath(clean, options.configDir)) {
    throw new Refusal("forbidden", {
      en: `This path is inside a protected folder: ${clean}`,
      zh: `该路径位于受保护文件夹内：${clean}`,
    });
  }
  return clean;
}

export function physicalVaultCheck(raw: unknown, configDir: string, desktop?: boolean) {
  const adapter = raw as { getBasePath?: () => unknown } | undefined;
  const local = desktop ?? (typeof adapter?.getBasePath === "function");
  return async (clean: string) => {
    if (!local) return;
    const base = adapter?.getBasePath?.();
    if (typeof base !== "string" || !base) throw new Refusal("forbidden", {
      en: "Cannot verify vault path boundaries without a base path.",
      zh: "缺少仓库根目录，无法校验路径边界。",
    });
    const { verifyPhysicalPath } = await import("../desktop/paths.ts");
    await verifyPhysicalPath(base, clean, { configDir });
  };
}

export function pathClashes(
  listed: readonly string[],
  changed: readonly string[],
  options?: string | PathClashOptions,
): NameClash[] {
  const configDir = typeof options === "string" ? options : options?.configDir ?? ".obsidian";
  const guardedRaw = typeof options === "object" && options.guarded
    ? options.guarded
    : [configDir, "Tools/obsidian", orbitRoot, legacyOrbitRoot];
  const guardedKeys = guardedRaw.map(item => pathKey(vaultPathInput(item))).filter(Boolean);
  const isGuarded = (key: string) => guardedKeys.some(folder => key === folder || key.startsWith(folder + "/"));

  const spellings = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  const priorFolders = new Set<string>();
  const changedSet = new Set(changed);
  const clashes: NameClash[] = [];

  const note = (map: Map<string, Set<string>>, key: string, value: string) => {
    let set = map.get(key);
    if (!set) map.set(key, set = new Set());
    set.add(value);
  };

  const walk = (
    target: string,
    visit: (step: { parent: string; parentKey: string; seg: string; exact: string; key: string }) => boolean | void,
  ) => {
    let exact = "";
    let key = "";
    for (const seg of String(target).split("/")) {
      const parent = exact;
      const parentKey = key;
      exact = parent ? parent + "/" + seg : seg;
      key = key ? key + "/" + nameKey(seg) : nameKey(seg);
      if (visit({ parent, parentKey, seg, exact, key }) === false) return;
    }
  };

  for (const item of listed) {
    if (changedSet.has(item)) continue;
    walk(item, ({ exact }) => { if (exact !== item) priorFolders.add(exact); });
  }
  for (const item of [configDir, orbitRoot, legacyOrbitRoot, ...listed, ...changed]) {
    if (!item) continue;
    walk(item, ({ parent, seg, exact, key }) => {
      note(spellings, key, exact);
      note(children, parent, seg);
    });
  }

  for (const item of changed) {
    let hit = "";
    let folderHit = "";
    walk(item, ({ parent, parentKey, seg, exact, key }) => {
      const spelled = [...(spellings.get(key) ?? [])].find(other => other !== exact) ?? "";
      const short = shortNameTwin(seg, children.get(parent));
      const shortKey = short ? (parentKey ? parentKey + "/" + nameKey(short) : nameKey(short)) : "";
      const primary = spelled && (exact === item || isGuarded(key))
        ? spelled
        : short && (isGuarded(key) || isGuarded(shortKey)) ? (parent ? parent + "/" + short : short) : "";
      if (primary) { hit = primary; return false; }
      if (!folderHit && spelled && !priorFolders.has(exact)) folderHit = spelled;
    });
    if (hit || folderHit) clashes.push({ path: item, with: hit || folderHit });
  }
  return clashes;
}
