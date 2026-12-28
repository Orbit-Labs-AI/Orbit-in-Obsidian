import type { GlobRule, PaneConfig, PlaceEntry } from "../../contracts/split.ts";
import { matchGlob } from "./glob.ts";
import { lineToGlobRule, parsePatternSpec, parseSwitcherGroups, splitLines } from "./rules.ts";

export interface LegacyTakeoverResult {
  readonly places: Record<string, PlaceEntry>;
  readonly patterns: GlobRule[];
  readonly omittedOverruled: readonly string[];
  readonly skippedRegex: readonly string[];
}

/**
 * Takes over legacy .split-explorer text into per-path places + ordered glob patterns.
 * Leaves out exact path lines that a later glob pattern overrules (verdict #11)
 * so the migrated rules classify identically to dev.23's last-match-wins semantics.
 */
export function takeoverLegacyRules(text: string): LegacyTakeoverResult {
  const parsed: {
    readonly index: number;
    readonly rule: GlobRule;
    readonly isLiteral: boolean;
    readonly literalPath: string | null;
    readonly isKind: boolean;
  }[] = [];
  const skippedRegex: string[] = [];

  for (const line of splitLines(text)) {
    const res = lineToGlobRule(line);
    if (!res.ok) {
      if (res.reason === "regex-unsupported") skippedRegex.push(line.trim());
      continue;
    }
    const isKind = res.rule.target === "record" || res.rule.target === "audit" || res.rule.target === "clear-kind";
    parsed.push({
      index: parsed.length,
      rule: res.rule,
      isLiteral: res.isLiteral,
      literalPath: res.literalPath,
      isKind,
    });
  }

  const compiledGlobs = parsed
    .filter(entry => !entry.isLiteral)
    .map(entry => ({
      entry,
      spec: parsePatternSpec(`${entry.rule.negated ? "!" : ""}${entry.rule.pattern}${entry.rule.foldersOnly ? "/" : ""}`),
    }))
    .filter((item): item is { entry: (typeof parsed)[number]; spec: NonNullable<ReturnType<typeof parsePatternSpec>> } => item.spec !== null);

  const places: Record<string, PlaceEntry> = {};
  const patterns: GlobRule[] = [];
  const omittedOverruled: string[] = [];

  for (const item of parsed) {
    if (!item.isLiteral || !item.literalPath) {
      patterns.push(item.rule);
      continue;
    }

    const literalPath = item.literalPath;
    const literalName = literalPath.slice(literalPath.lastIndexOf("/") + 1);
    const laterOverrules = compiledGlobs.some(({ entry, spec }) => {
      if (entry.index <= item.index || entry.isKind !== item.isKind) return false;
      if (spec.foldersOnly && !item.rule.foldersOnly) return false;
      return matchGlob(spec.glob, spec.anchored ? literalPath : literalName);
    });

    if (laterOverrules) {
      omittedOverruled.push(literalPath);
      continue;
    }

    const existing = places[literalPath] ?? {};
    if (item.isKind) {
      if (item.rule.target === "clear-kind") {
        const next: PlaceEntry = existing.section ? { section: existing.section } : {};
        if (next.section) places[literalPath] = next;
        else delete places[literalPath];
      } else if (item.rule.target === "record" || item.rule.target === "audit") {
        places[literalPath] = { ...existing, kind: item.rule.target };
      }
    } else if (item.rule.target === "human" || item.rule.target === "agent") {
      places[literalPath] = { ...existing, section: item.rule.target };
    }
  }

  return { places, patterns, omittedOverruled, skippedRegex };
}

export function panesFromLegacySwitcher(switcherText: string, workspaceKind: "solo" | "team"): PaneConfig[] {
  const groups = parseSwitcherGroups(switcherText);
  const upperFolders = groups[0] ?? [];
  const middleFolders = groups[1] ?? [];
  const agentFolders = groups[2] ?? [];
  return [
    {
      id: "upper",
      name: { zh: "常用", en: "Pinned" },
      section: "human",
      folders: upperFolders,
      order: 0,
      hidden: false,
      catchAll: false,
    },
    {
      id: "middle",
      name: { zh: workspaceKind === "team" ? "团队资料" : "资料", en: workspaceKind === "team" ? "Team" : "Files" },
      section: "human",
      folders: middleFolders,
      order: 1,
      hidden: false,
      catchAll: true,
    },
    {
      id: "agent",
      name: { zh: "Agent", en: "Agent" },
      section: "agent",
      folders: agentFolders,
      order: 2,
      hidden: false,
      catchAll: false,
    },
  ];
}
