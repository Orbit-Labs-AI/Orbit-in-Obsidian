import type { AgentItemKind, FileSection, HiddenBy, PaneId } from "../../contracts/split.ts";
import { parentOf } from "../../shared/paths.ts";
import { parseRules, ruleMatch, type CompiledRule, type CompiledRuleSet } from "./rules.ts";

export const NEVER_SHOWN = new Set([".git", ".obsidian", ".trash", ".split-explorer", ".ds_store", "thumbs.db"]);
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
  | { readonly shown: false; readonly by: "unsafe" | "protected" | "off" | "records" }
  | { readonly shown: false; readonly by: "line"; readonly rule: CompiledRule };

export interface RecordFolder {
  readonly isRoot: (path: string) => boolean;
  readonly show: boolean;
}

export function hiddenVisibility(path: string, rules: CompiledRuleSet, configDir?: string, showAll = false, records?: RecordFolder): HiddenDecision {
  if (!safeVaultPath(path)) return { shown: false, by: "unsafe" };
  if (protectedPath(path, configDir)) return { shown: false, by: "protected" };
  if (records?.isRoot(path) && !records.show) return { shown: false, by: "records" };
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

export function revealKey(kind: AgentItemKind, pane: PaneId | null, folder: string | null): string {
  return `${kind}:${pane ?? "*"}:${folder ?? "*"}`;
}

export function isKindRevealed(reveals: ReadonlySet<string>, kind: AgentItemKind, pane: PaneId, path: string): boolean {
  if (reveals.has(revealKey(kind, null, null)) || reveals.has(revealKey(kind, pane, null))) return true;
  let cur = parentOf(path);
  while (cur) {
    if (reveals.has(revealKey(kind, null, cur)) || reveals.has(revealKey(kind, pane, cur))) return true;
    cur = parentOf(cur);
  }
  return false;
}

export function visibilityOf(
  path: string,
  folder: boolean,
  section: FileSection,
  kind: AgentItemKind | null,
  pane: PaneId,
  input: {
    hiddenExtensions: ReadonlySet<string>; desktop: boolean; showHidden: boolean; showRecords: boolean;
    isStoreRoot: (path: string) => boolean; hiddenRules: CompiledRuleSet; configDir: string;
    reveals: ReadonlySet<string>; hasAgentPane: boolean;
  },
): { readonly visible: boolean; readonly hiddenBy: HiddenBy } {
  if (!folder && hasHiddenExtension(path, input.hiddenExtensions)) {
    return { visible: false, hiddenBy: "extension" };
  }
  const records: RecordFolder = { isRoot: input.isStoreRoot, show: input.showRecords };
  if (isHiddenPath(path) || records.isRoot(path)) {
    if (isHiddenPath(path) && !input.desktop) return { visible: false, hiddenBy: "dot-off" };
    const vis = hiddenVisibility(path, input.hiddenRules, input.configDir, input.showHidden, records);
    if (!vis.shown) {
      if (vis.by === "protected" || vis.by === "unsafe") return { visible: false, hiddenBy: "dot-protected" };
      if (vis.by === "line") return { visible: false, hiddenBy: "dot-rule" };
      if (vis.by === "records") return { visible: false, hiddenBy: "records-off" };
      return { visible: false, hiddenBy: "dot-off" };
    }
  }
  if (!folder && kind && section === "human" && input.hasAgentPane && !isKindRevealed(input.reveals, kind, pane, path)) {
    return { visible: false, hiddenBy: "collapsed-kind" };
  }
  return { visible: true, hiddenBy: "shown" };
}
