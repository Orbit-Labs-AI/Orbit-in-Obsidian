import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeNewlines } from "./pairs.ts";
import type { DocFault } from "./types.ts";

const VALUE_MARK = /<!--\s*value\s+setting:([a-z0-9._-]+)\s*-->([\s\S]*?)<!--\s*end\s*-->/g;

export async function loadSettingDefaults(rootDir: string): Promise<Map<string, string>> {
  const file = join(rootDir, "Obsidian", "orbit", "scripts", "settings", "all.ts");
  if (existsSync(file)) {
    const { allSettings } = await import(pathToFileURL(file).href);
    return new Map(allSettings().map(({ id, normal }: { id: string; normal: unknown }) => [id, String(normal)]));
  }
  const out = new Map<string, string>();
  const regPath = join(rootDir, "Obsidian", "orbit", "scripts", "settings", "register.jsonl");
  if (!existsSync(regPath)) return out;
  for (const line of readFileSync(regPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as { id?: unknown; normal?: unknown };
      if (typeof row.id === "string" && row.normal !== undefined) {
        out.set(row.id, String(row.normal));
      }
    } catch {
    }
  }
  return out;
}

export function syncGuideValues(
  rootDir: string,
  guideFiles: readonly string[],
  defaults: ReadonlyMap<string, string>,
): string[] {
  const changed: string[] = [];
  for (const rel of guideFiles) {
    const abs = join(rootDir, ...rel.split("/"));
    const original = normalizeNewlines(readFileSync(abs, "utf8"));
    let updated = original;
    updated = updated.replace(VALUE_MARK, (full, id: string) => {
      const val = defaults.get(id);
      return val === undefined ? full : `<!-- value setting:${id} -->${val}<!-- end -->`;
    });
    if (updated !== original) {
      writeFileSync(abs, updated, "utf8");
      changed.push(rel);
    }
  }
  return changed;
}

export function checkGuideValues(
  guideFiles: readonly string[],
  readFile: (rel: string) => string,
  defaults: ReadonlyMap<string, string>,
): readonly DocFault[] {
  const faults: DocFault[] = [];
  for (const rel of guideFiles) {
    const text = normalizeNewlines(readFile(rel));
    for (const match of text.matchAll(VALUE_MARK)) {
      const id = match[1]!;
      const actual = match[2]!;
      const line = text.slice(0, match.index ?? 0).split("\n").length;
      const expected = defaults.get(id);
      if (expected === undefined) {
        faults.push({
          file: rel,
          line,
          message: `unknown setting "${id}" in value marker`,
          fix: "use a setting ID from a module contract or scripts/settings/register.jsonl",
        });
      } else if (actual !== expected) {
        faults.push({
          file: rel,
          line,
          message: `stale value for setting "${id}" (has "${actual}", expected "${expected}")`,
          fix: "run npm run docs to update generated values",
        });
      }
    }
  }
  return faults;
}
