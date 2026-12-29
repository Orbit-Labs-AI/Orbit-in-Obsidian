import type { Json } from "../contracts/config.ts";

const EXEC_KEY = /^(?:gitpath|commitmessagescript|scriptfolderpath|storescriptfilesasjavascript|(?:shell|custom|hook|commit)?command|scriptpath|execpath|executablepath)$/i;
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|credential|cookie|session)/i;
const DEVICE_PATH = /^(?:\/(?:Users|home|private|var|tmp|opt|Volumes)\/|[A-Za-z]:[\\/]|\\\\|~\/)/;
const UNSAFE_KEY = new Set(["__proto__", "constructor", "prototype"]);
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const GITIGNORE_BEGIN = "# BEGIN Orbit: shared Obsidian files (written on maintainer devices; edit outside this block)";
const GITIGNORE_END = "# END Orbit";

export const OBSIDIAN_CONFIG_FILES = Object.freeze([
  "app.json",
  "appearance.json",
  "community-plugins.json",
  "core-plugins.json",
  "hotkeys.json",
  "types.json",
] as const);

const GIT_CONFIG_FILES = Object.freeze([
  "app.json",
  "community-plugins.json",
  "core-plugins.json",
  "hotkeys.json",
  "types.json",
] as const);

const PLUGIN_BUILD = Object.freeze(["main.js", "manifest.json", "styles.css"] as const);
const THEME_FILES = Object.freeze(["theme.css", "manifest.json"] as const);

export type BlockedSharedReason = "secret" | "executable" | "device-path";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  return "{" + Object.keys(value as Record<string, unknown>).sort()
    .filter(key => (value as Record<string, unknown>)[key] !== undefined)
    .map(key => JSON.stringify(key) + ":" + stableJson((value as Record<string, unknown>)[key])).join(",") + "}";
}

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || (a !== undefined && b !== undefined && stableJson(a) === stableJson(b));
}

function hasSecretValue(value: unknown): boolean {
  if (typeof value === "string") return value !== "" && !/^\d+(?:\.\d+)?$/.test(value);
  if (value !== null && typeof value === "object") {
    const raw = JSON.stringify(value);
    return raw !== "{}" && raw !== "[]";
  }
  return false;
}

export function isExecutableKey(name: string): boolean {
  return typeof name === "string" && name.length > 0 && name.split(".").some(part => EXEC_KEY.test(part));
}

export function isSecretKey(name: string): boolean {
  return typeof name === "string" && name.length > 0 && name.split(".").some(part => SECRET_KEY.test(part));
}

export function isDevicePath(value: unknown): boolean {
  return typeof value === "string" && DEVICE_PATH.test(value);
}

export function hasBlockedSharedValue(name: string, value: unknown, depth = 0): BlockedSharedReason | null {
  if (value === null || value === undefined) return null;
  if (isExecutableKey(name)) return "executable";
  if (isSecretKey(name) && hasSecretValue(value)) return "secret";
  if (isDevicePath(value)) return "device-path";
  if (depth >= 16 || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isDevicePath(item)) return "device-path";
      if (typeof item === "object" && item !== null) {
        const hit = hasBlockedSharedValue("", item, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const hit = hasBlockedSharedValue(key, nested, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export function scrubSharedObject<T>(input: T): { readonly value: T; readonly removed: readonly string[] } {
  const removed: string[] = [];
  const walk = (value: unknown, prefix: string, depth: number): unknown => {
    if (depth > 16) return value;
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        const path = `${prefix}[${i}]`;
        if (isDevicePath(item)) removed.push(path);
        else out.push(walk(item, path, depth + 1));
      }
      return out;
    }
    if (!isPlainObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (UNSAFE_KEY.has(key)) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      if (isExecutableKey(key) || (isSecretKey(key) && hasSecretValue(nested)) || isDevicePath(nested)) {
        removed.push(path);
      } else {
        out[key] = walk(nested, path, depth + 1);
      }
    }
    return out;
  };
  const value = walk(input, "", 0) as T;
  return { value, removed };
}

export type ObsidianPathKind =
  | { readonly kind: "config"; readonly name: (typeof OBSIDIAN_CONFIG_FILES)[number] }
  | { readonly kind: "snippet"; readonly name: string }
  | { readonly kind: "theme"; readonly name: string };

const safeSegment = (segment: string) => segment.length > 0 && !segment.startsWith(".") && !/[\\/\0\n]/.test(segment) && segment !== "..";

export function normalizeObsidianRelative(path: string, configDir = ".obsidian"): string | null {
  if (typeof path !== "string" || !path) return null;
  const clean = path.replaceAll("\\", "/").replace(/^\/+/, "");
  const prefix = configDir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") + "/";
  const rel = clean.startsWith(prefix) ? clean.slice(prefix.length) : clean;
  const parts = rel.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /\0/.test(part))) return null;
  return rel;
}

export function classifyObsidianPath(path: string, configDir = ".obsidian"): ObsidianPathKind | null {
  if (typeof path !== "string" || !path) return null;
  const prefix = configDir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") + "/";
  const clean = path.replaceAll("\\", "/");
  const rel = clean.startsWith(prefix) ? clean.slice(prefix.length) : clean;
  if (rel.startsWith("/") || rel.includes("..")) return null;
  const parts = rel.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /\0/.test(part))) return null;
  const [a, b, c, extra] = parts;
  if (b === undefined) {
    return (OBSIDIAN_CONFIG_FILES as readonly string[]).includes(a!)
      ? { kind: "config", name: a as (typeof OBSIDIAN_CONFIG_FILES)[number] }
      : null;
  }
  if (a === "snippets" && c === undefined && safeSegment(b) && b.endsWith(".css") && b.length > 4) {
    return { kind: "snippet", name: b.slice(0, -4) };
  }
  if (a === "themes" && c !== undefined && extra === undefined && safeSegment(b) && (THEME_FILES as readonly string[]).includes(c)) {
    return { kind: "theme", name: b };
  }
  return null;
}

export function filterObsidianPaths(
  paths: readonly string[],
  options: { readonly role: "maintainer" | "member"; readonly managed?: ReadonlySet<string>; readonly configDir?: string },
): { readonly publish: readonly string[]; readonly revert: readonly string[]; readonly keepLocal: readonly string[] } {
  const configDir = options.configDir ?? ".obsidian";
  const publish: string[] = [], revert: string[] = [], keepLocal: string[] = [];
  for (const path of paths) {
    const kind = classifyObsidianPath(path, configDir);
    const rel = normalizeObsidianRelative(path, configDir);
    if (!kind || !rel) {
      keepLocal.push(path);
      continue;
    }
    if (options.role === "maintainer") {
      publish.push(path);
      continue;
    }
    if (kind.kind === "config" && kind.name === "appearance.json") {
      keepLocal.push(path);
      continue;
    }
    if (kind.kind === "config" && kind.name === "types.json") {
      publish.push(path);
      continue;
    }
    if (options.managed && !options.managed.has(rel)) {
      keepLocal.push(path);
      continue;
    }
    revert.push(path);
  }
  return { publish, revert, keepLocal };
}

const ignoreEscape = (name: string) => name.replace(/[\\*?[\]!#]/g, ch => `\\${ch}`).replace(/ +$/, match => "\\ ".repeat(match.length));

export function obsidianGitignoreBlock(options: {
  readonly configDir?: string;
  readonly plugins?: readonly string[];
  readonly theme?: string;
  readonly snippets?: readonly string[];
} = {}): string {
  const dir = options.configDir ?? ".obsidian";
  const lines: string[] = [GITIGNORE_BEGIN, `${dir}/*`, ...[...GIT_CONFIG_FILES].sort().map(name => `!${dir}/${name}`)];
  const plugins = [...new Set(options.plugins ?? [])].filter(id => PLUGIN_ID.test(id)).sort();
  if (plugins.length) lines.push(`!${dir}/plugins/`, `${dir}/plugins/*`);
  for (const id of plugins) {
    lines.push(`!${dir}/plugins/${id}/`, `${dir}/plugins/${id}/*`, ...PLUGIN_BUILD.map(file => `!${dir}/plugins/${id}/${file}`));
  }
  if (options.theme && safeSegment(options.theme)) {
    const escaped = ignoreEscape(options.theme);
    lines.push(`!${dir}/themes/`, `${dir}/themes/*`, `${dir}/themes/*/*`, `!${dir}/themes/${escaped}/`, `${dir}/themes/${escaped}/*`, ...THEME_FILES.map(file => `!${dir}/themes/${escaped}/${file}`));
  }
  const snippets = [...new Set(options.snippets ?? [])].filter(safeSegment).sort();
  if (snippets.length) {
    lines.push(`!${dir}/snippets/`, `${dir}/snippets/*`, ...snippets.map(name => `!${dir}/snippets/${ignoreEscape(name)}.css`));
  }
  lines.push(GITIGNORE_END);
  return lines.join("\n");
}

function splitGitignoreBlock(text: string): { before: string; block: string; after: string } {
  const start = text.indexOf(GITIGNORE_BEGIN);
  if (start < 0) return { before: text, block: "", after: "" };
  const endAt = text.indexOf(GITIGNORE_END, start);
  if (endAt >= 0) {
    const end = endAt + GITIGNORE_END.length;
    return { before: text.slice(0, start), block: text.slice(start, end), after: text.slice(end) };
  }
  return { before: text.slice(0, start), block: text.slice(start), after: "" };
}

export function withObsidianGitignoreBlock(text: string, block: string): string {
  const parts = splitGitignoreBlock(text);
  if (parts.block) {
    let after = parts.after;
    for (let next = splitGitignoreBlock(after); next.block; next = splitGitignoreBlock(after)) {
      after = next.before.replace(/\n+$/, "\n") + next.after.replace(/^\n/, "");
    }
    return `${parts.before}${block}${after}`;
  }
  const base = parts.before.replace(/\n*$/, "");
  return `${base}${base ? "\n\n" : ""}${block}\n`;
}

export interface AppearanceOverrides {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly set: Readonly<Record<string, Json>>;
  readonly unset: readonly string[];
}

const snippetsOf = (value: unknown): string[] =>
  isPlainObject(value) && Array.isArray(value.enabledCssSnippets)
    ? value.enabledCssSnippets.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

const appearanceKey = (key: string) => !UNSAFE_KEY.has(key) && key !== "enabledCssSnippets";

export function normalizeAppearanceOverrides(raw: unknown): AppearanceOverrides | null {
  if (!isPlainObject(raw)) return null;
  const listOf = (items: unknown) => Array.isArray(items) ? [...new Set(items.filter((x): x is string => typeof x === "string" && x.length > 0))] : [];
  const set: Record<string, Json> = {};
  if (isPlainObject(raw.set)) {
    for (const [key, val] of Object.entries(raw.set)) {
      if (appearanceKey(key)) set[key] = cloneJson(val as Json);
    }
  }
  const added = listOf(raw.added);
  const removed = listOf(raw.removed);
  const unset = listOf(raw.unset).filter(key => appearanceKey(key) && !(key in set));
  if (!added.length && !removed.length && !Object.keys(set).length && !unset.length) return null;
  return { added, removed, set, unset };
}

export function diffAppearance(mine: unknown, team: unknown): AppearanceOverrides | null {
  if (!isPlainObject(mine) || !isPlainObject(team)) return null;
  const mySnippets = snippetsOf(mine), teamSnippets = snippetsOf(team);
  const set: Record<string, Json> = {};
  const unset: string[] = [];
  for (const key of new Set([...Object.keys(mine), ...Object.keys(team)])) {
    if (!appearanceKey(key)) continue;
    if (Object.hasOwn(mine, key)) {
      if (!sameJson(mine[key], team[key])) set[key] = cloneJson(mine[key] as Json);
    } else {
      unset.push(key);
    }
  }
  return normalizeAppearanceOverrides({
    added: mySnippets.filter(name => !teamSnippets.includes(name)),
    removed: teamSnippets.filter(name => !mySnippets.includes(name)),
    set,
    unset,
  });
}

export function applyAppearance(team: unknown, overrides: unknown, keepOwn: boolean): Record<string, Json> {
  const base = isPlainObject(team) ? cloneJson(team as Record<string, Json>) : {};
  if (!keepOwn) return base;
  const normalized = normalizeAppearanceOverrides(overrides);
  if (!normalized) return base;
  for (const key of normalized.unset) delete base[key];
  for (const [key, value] of Object.entries(normalized.set)) base[key] = cloneJson(value);
  if (normalized.added.length || normalized.removed.length) {
    const teamSnippets = snippetsOf(team);
    base.enabledCssSnippets = [
      ...teamSnippets.filter(name => !normalized.removed.includes(name)),
      ...normalized.added.filter(name => !teamSnippets.includes(name)),
    ];
  }
  return base;
}

export function mergeHotkeys(
  mine: Readonly<Record<string, Json>>,
  team: Readonly<Record<string, Json>>,
  base: Readonly<Record<string, Json>> = {},
): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const [key, val] of Object.entries(mine)) {
    if (UNSAFE_KEY.has(key)) continue;
    const wasBase = Object.hasOwn(base, key);
    if (wasBase && !Object.hasOwn(team, key) && sameJson(val, base[key])) continue;
    out[key] = cloneJson(val);
  }
  for (const [key, val] of Object.entries(team)) {
    if (UNSAFE_KEY.has(key)) continue;
    const localCustomized = Object.hasOwn(mine, key) && (!Object.hasOwn(base, key) || !sameJson(mine[key], base[key]));
    if (!localCustomized) out[key] = cloneJson(val);
  }
  return out;
}
