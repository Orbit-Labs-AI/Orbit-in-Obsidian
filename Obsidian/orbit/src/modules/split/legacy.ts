import type { GlobRule } from "../../contracts/split.ts";
import { conflictSides, lineToGlobRule } from "./rules.ts";

export function takeoverLegacyRules(text: string) {
  const patterns: GlobRule[] = [], skippedRegex: string[] = [];
  for (const line of conflictSides(text.split(/\r?\n/))) {
    const parsed = lineToGlobRule(line);
    if (parsed.ok) patterns.push(parsed.rule);
    else if (parsed.reason === "regex-unsupported") skippedRegex.push(line.trim());
  }
  return { patterns, skippedRegex };
}
