export const OBSIDIAN_CONFIG_FILES = Object.freeze([
  "app.json",
  "appearance.json",
  "community-plugins.json",
  "core-plugins.json",
  "hotkeys.json",
  "types.json",
] as const);

export const THEME_FILES = Object.freeze(["theme.css", "manifest.json"] as const);

export type ObsidianPathKind =
  | { readonly kind: "config"; readonly name: (typeof OBSIDIAN_CONFIG_FILES)[number] }
  | { readonly kind: "snippet"; readonly name: string }
  | { readonly kind: "theme"; readonly name: string };

export const safeSegment = (segment: string) => segment.length > 0 && !segment.startsWith(".") && !/[\\/:\0\r\n]/.test(segment) && segment !== "..";

export function normalizeObsidianRelative(path: string, configDir = ".obsidian"): string | null {
  if (typeof path !== "string" || !path || /^[\\/]/.test(path)) return null;
  const clean = path.replaceAll("\\", "/");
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
