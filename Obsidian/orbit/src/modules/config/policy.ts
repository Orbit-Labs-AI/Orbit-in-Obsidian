import { same, type Json } from "../../kernel/index.ts";
import { classifyObsidianPath, normalizeObsidianRelative, safeSegment, THEME_FILES } from "../../shared/obsidian-settings.ts";
export { classifyObsidianPath, normalizeObsidianRelative, OBSIDIAN_CONFIG_FILES, type ObsidianPathKind } from "../../shared/obsidian-settings.ts";
export {
  hasBlockedSharedValue,
  isDevicePath,
  isExecutableKey,
  isSecretKey,
  scrubSharedObject,
  type BlockedSharedReason,
} from "../../kernel/index.ts";

const UNSAFE_KEY = new Set(["__proto__", "constructor", "prototype"]);
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const GITIGNORE_BEGIN = "# BEGIN Orbit: shared Obsidian files (written on maintainer devices; edit outside this block)";
const GITIGNORE_END = "# END Orbit";

const GIT_CONFIG_FILES = Object.freeze([
  "app.json",
  "community-plugins.json",
  "core-plugins.json",
  "hotkeys.json",
  "types.json",
] as const);

const PLUGIN_BUILD = Object.freeze(["main.js", "manifest.json", "styles.css"] as const);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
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
      if (!same(mine[key], team[key])) set[key] = cloneJson(mine[key] as Json);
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
    if (wasBase && !Object.hasOwn(team, key) && same(val, base[key])) continue;
    out[key] = cloneJson(val);
  }
  for (const [key, val] of Object.entries(team)) {
    if (UNSAFE_KEY.has(key)) continue;
    const localCustomized = Object.hasOwn(mine, key) && (!Object.hasOwn(base, key) || !same(mine[key], base[key]));
    if (!localCustomized) out[key] = cloneJson(val);
  }
  return out;
}
