import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { LabelPair, PageEntry } from "./types.ts";

function walkSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full));
    } else if (
      entry.name.endsWith(".ts")
      && !entry.name.endsWith(".d.ts")
      && !entry.name.endsWith(".test.ts")
      && entry.name !== "features.ts"
    ) {
      out.push(full);
    }
  }
  return out;
}

function moduleOfSource(relPosix: string, folders: ReadonlySet<string>): string {
  const mod = /^modules\/([a-z0-9-]+)\//.exec(relPosix);
  if (mod) return mod[1]!;
  const contract = /^contracts\/([a-z0-9-]+)\.ts$/.exec(relPosix);
  if (contract) {
    let id = contract[1]!;
    while (!folders.has(id) && id.includes("-")) id = id.slice(0, id.lastIndexOf("-"));
    return folders.has(id) ? id : contract[1]!;
  }
  if (relPosix === "platform/word-adapter.ts" || relPosix.startsWith("platform/desktop/pdf-") || relPosix.startsWith("platform/desktop/word-")) {
    return "export";
  }
  return "ui";
}

function camelToKebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function dictionary(body: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const m of body.matchAll(/(?:^|,)\s*(?:"([^"]+)"|(\w+))\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    values.set(m[1] ?? m[2]!, m[3]!);
  }
  return values;
}

export function extractLabelsFromSource(code: string, module: string): LabelPair[] {
  const out: LabelPair[] = [];
  const add = (zh: string, en: string) => {
    if (zh && en) out.push({ zh, en, module });
  };
  for (const m of code.matchAll(/"?zh"?:\s*"([^"\r\n]+)",\s*"?en"?:\s*"([^"\r\n]+)"/g)) {
    add(m[1]!, m[2]!);
  }
  for (const m of code.matchAll(/"?en"?:\s*"([^"\r\n]+)",\s*"?zh"?:\s*"([^"\r\n]+)"/g)) {
    add(m[2]!, m[1]!);
  }
  for (const m of code.matchAll(/\["([^"\r\n]*\p{Script=Han}[^"\r\n]*)",\s*"([^"\r\n]+)"\]/gu)) {
    add(m[1]!, m[2]!);
  }
  for (const m of code.matchAll(/\["([^"\r\n]+)",\s*"([^"\r\n]*\p{Script=Han}[^"\r\n]*)"\]/gu)) {
    if (!/\p{Script=Han}/u.test(m[1]!)) add(m[2]!, m[1]!);
  }
  for (const m of code.matchAll(/\bsaid\("([^"\r\n]*\p{Script=Han}[^"\r\n]*)",\s*"([^"\r\n]+)"\)/gu)) {
    add(m[1]!, m[2]!);
  }
  const split = /"?(zh|en)"?\s*:\s*\{([^{}]*)\}\s*,\s*"?(zh|en)"?\s*:\s*\{([^{}]*)\}/g;
  const rest = code.replace(split, (match, first, left, second, right) => {
    if (first === second) return match;
    const zh = dictionary(first === "zh" ? left : right);
    const en = dictionary(first === "en" ? left : right);
    for (const [key, value] of zh) {
      const label = en.get(key);
      if (label) add(value, label);
    }
    return "";
  });
  for (const m of rest.matchAll(/(?:"([^"\r\n]+)"|\b([A-Z][a-z]+)):\s*"([^"\r\n]*\p{Script=Han}[^"\r\n]*)"/gu)) {
    const en = m[1] ?? m[2] ?? "";
    if (en && en !== "zh" && en !== "zhMeans" && en !== "zhDuty") add(m[3]!, en);
  }
  return out;
}

export function collectInterfaceLabels(orbitSrcDir: string): {
  readonly labels: readonly LabelPair[];
  readonly needsByModule: ReadonlyMap<string, readonly string[]>;
} {
  const labels: LabelPair[] = [], folders = new Set(readdirSync(join(orbitSrcDir, "modules")));
  const needsByModule = new Map<string, string[]>();
  for (const absPath of walkSourceFiles(orbitSrcDir)) {
    const rel = relative(orbitSrcDir, absPath).split(sep).join("/");
    const module = moduleOfSource(rel, folders);
    const code = readFileSync(absPath, "utf8");
    labels.push(...extractLabelsFromSource(code, module));
    const contract = /^contracts\/([a-z0-9-]+)\.ts$/.exec(rel);
    if (contract) {
      const modId = contract[1]!;
      const deps: string[] = [];
      for (const needsMatch of code.matchAll(/\bneeds:\s*\[([^\]]*)\]/g)) {
        for (const dep of needsMatch[1]!.matchAll(/\b([a-zA-Z0-9]+?)Module\b|\b(config)\b/g)) {
          const id = dep[2] ?? camelToKebab(dep[1]!);
          if (id && id !== modId && !deps.includes(id)) deps.push(id);
        }
      }
      if (deps.length) needsByModule.set(modId, deps);
    }
  }
  return { labels, needsByModule };
}

export function allowedModulesForPage(
  page: PageEntry,
  needsByModule: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  const allowed = new Set<string>(["ui", "config"]);
  const queue = [
    ...new Set(page.sections.flatMap(s => [...s.from, ...s.owns.map(f => f.split(".")[0]!)])),
  ];
  for (let i = 0; i < queue.length; i++) {
    const mod = queue[i]!;
    if (!mod || allowed.has(mod)) continue;
    allowed.add(mod);
    for (const dep of needsByModule.get(mod) ?? []) {
      if (!allowed.has(dep)) queue.push(dep);
    }
  }
  return allowed;
}
