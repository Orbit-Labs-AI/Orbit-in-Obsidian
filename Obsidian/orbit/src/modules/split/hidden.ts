import { isLiteralLineFor, parseRules, ruleMatch, ruleSection, type CompiledRule, type CompiledRuleSet } from "./rules.ts";

export const NEVER_SHOWN = new Set([".git", ".ds_store", "thumbs.db"]);
export const HISTORY_DIR = ".split-explorer-history";
export const TRASH_DIR = ".trash";

export function isHiddenPath(path: string): boolean {
  return /(?:^|\/)\./.test(path);
}

export function safeVaultPath(path: string): boolean {
  return typeof path === "string"
    && path.length > 0
    && !/[\\\x00-\x1f]/.test(path)
    && path.split("/").every(seg => seg.length > 0 && seg !== "." && seg !== "..");
}

export function parentOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function parseShowList(lines: readonly string[]): CompiledRuleSet {
  return parseRules(lines.map(line => String(line).trim().replace(/\/+$/, "")));
}

export function protectedPath(path: string, configDir?: string): boolean {
  const parts = String(path).split("/");
  const low = String(path).toLowerCase();
  const cfg = configDir?.toLowerCase().replace(/\/+$/, "");
  if (parts.some(name => NEVER_SHOWN.has(name.toLowerCase()))) return true;
  if (cfg && (low === cfg || low.startsWith(`${cfg}/`))) return true;
  const root = parts[0]!.toLowerCase();
  return root === HISTORY_DIR || root === TRASH_DIR;
}

export type HiddenDecision =
  | { readonly shown: true; readonly by: "shown" }
  | { readonly shown: false; readonly by: "unsafe" | "protected" | "off" }
  | { readonly shown: false; readonly by: "line"; readonly rule: CompiledRule };

export function hiddenVisibility(path: string, rules: CompiledRuleSet, configDir?: string, showAll = false): HiddenDecision {
  if (!safeVaultPath(path)) return { shown: false, by: "unsafe" };
  if (protectedPath(path, configDir)) return { shown: false, by: "protected" };
  const parts = path.split("/");
  const firstDot = parts.findIndex(name => name.startsWith("."));
  if (firstDot < 0) return { shown: true, by: "shown" };
  for (let i = firstDot; i < parts.length; i += 1) {
    const hit = ruleMatch(rules, { path: parts.slice(0, i + 1).join("/"), name: parts[i]!, folder: true });
    if (hit?.section === "human") return { shown: false, by: "line", rule: hit };
    if (!hit && !showAll && parts[i]!.startsWith(".")) return { shown: false, by: "off" };
  }
  return { shown: true, by: "shown" };
}

export function linesForShow(lines: readonly string[], path: string, show: boolean | null): string[] {
  const kept = lines.filter(line => !isLiteralLineFor(line, path));
  if (show === null) return kept;
  const want = show ? "agent" : "human";
  const current = ruleSection(parseShowList(kept), { path, name: path.split("/").pop() ?? "", folder: true });
  return current === want ? kept : [...kept, `${show ? "" : "!"}/${path}`];
}

export function normalizeExtensions(raw: readonly string[]): readonly string[] {
  const out = new Set<string>();
  for (const item of raw) {
    for (const piece of String(item).split(/[\s,;]+/)) {
      const clean = piece.trim().replace(/^\.+/, "").toLowerCase();
      if (/^[a-z0-9][a-z0-9._+-]*$/.test(clean)) out.add(clean);
    }
  }
  return [...out];
}

export function hasHiddenExtension(path: string, hiddenExts: ReadonlySet<string>): boolean {
  if (!hiddenExts.size) return false;
  const lower = path.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  for (const ext of hiddenExts) {
    if (base.length > ext.length + 1 && base.endsWith(`.${ext}`)) return true;
  }
  return false;
}
