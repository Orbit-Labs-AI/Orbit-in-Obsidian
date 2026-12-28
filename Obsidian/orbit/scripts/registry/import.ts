import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { validateMergeRows } from "./check.ts";
import type { Feature, MergeRow, ModuleEntry, Old } from "./types.ts";

const defaultRootDir = resolve(import.meta.dirname, "../../../..");

function readJsonLines<T>(file: string): T[] {
  const raw = readFileSync(file, "utf8");
  const out: T[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    out.push(JSON.parse(line) as T);
  }
  return out;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function formatFeaturesTs(moduleId: string, features: readonly Feature[]): string {
  const rows = features.map(row => `  ${JSON.stringify(row)},`).join("\n");
  return [
    'import type { Feature } from "../../shared/registry.ts";',
    "",
    "export const features = [",
    ...(rows ? [rows] : []),
    `] as const satisfies readonly Feature<${JSON.stringify(moduleId)}>[];`,
    "",
  ].join("\n");
}

function formatOldJsonl(rows: readonly Old[]): string {
  const sorted = [...rows].sort((a, b) => compareStrings(a.old, b.old));
  return sorted.length ? sorted.map(row => JSON.stringify(row)).join("\n") + "\n" : "";
}

export type ImportOptions = {
  readonly stagingDir: string;
  readonly rootDir?: string;
  readonly modules: readonly string[];
  readonly replace?: boolean;
  readonly syncVocab?: boolean;
  readonly clearLegacyOld?: boolean;
};

export type ImportSummary = {
  readonly modules: readonly string[];
  readonly features: number;
  readonly dropped: number;
  readonly oldLines: number;
  readonly oldFiles: number;
};

export function importStagingRegistry(options: ImportOptions): ImportSummary {
  const rootDir = resolve(options.rootDir ?? defaultRootDir);
  const stagingDir = resolve(options.stagingDir);
  const orbitDir = join(rootDir, "Obsidian", "orbit");
  const registryDir = join(orbitDir, "registry");
  const featuresDir = join(stagingDir, "features");
  if (!existsSync(featuresDir)) throw new Error(`${featuresDir}: missing staging features folder`);

  const modulesPath = join(stagingDir, "modules.jsonl");
  const wordsPath = join(stagingDir, "words.jsonl");
  const moduleEntries = readJsonLines<ModuleEntry>(existsSync(modulesPath) ? modulesPath : join(registryDir, "modules.jsonl"));
  const validIds = new Set(moduleEntries.map(m => m.id));

  const selected = [...new Set(options.modules)].sort(compareStrings);
  if (!selected.length) throw new Error("specify at least one module name to import");

  const errors: string[] = [];
  const prepared: { moduleId: string; features: Feature[]; old: Old[]; dropped: number }[] = [];
  for (const moduleId of selected) {
    if (!validIds.has(moduleId)) {
      errors.push(`${moduleId}: not a registered module in modules.jsonl`);
      continue;
    }
    const existingFeatures = join(orbitDir, "src", "modules", moduleId, "features.ts");
    if (!options.replace && existsSync(existingFeatures)) {
      errors.push(`${moduleId}: src/modules/${moduleId}/features.ts already exists; pass --replace to overwrite`);
      continue;
    }
    const file = join(featuresDir, `${moduleId}.jsonl`);
    if (!existsSync(file)) {
      errors.push(`${file}: missing staging feature list`);
      continue;
    }
    const mergeRows = readJsonLines<MergeRow>(file);
    if (!mergeRows.length) {
      errors.push(`${file}: refusing empty feature list`);
      continue;
    }
    const split = validateMergeRows(moduleId, mergeRows, errors);
    if (!split.features.length && !split.old.length) {
      errors.push(`${file}: refusing list with no product features or origins`);
      continue;
    }
    prepared.push({
      moduleId,
      features: split.features,
      old: split.old,
      dropped: mergeRows.length - split.features.length,
    });
  }
  if (errors.length) throw new Error(errors.join("\n"));

  mkdirSync(join(registryDir, "old"), { recursive: true });
  if (options.syncVocab) {
    if (existsSync(wordsPath)) copyFileSync(wordsPath, join(registryDir, "words.jsonl"));
    if (existsSync(modulesPath)) copyFileSync(modulesPath, join(registryDir, "modules.jsonl"));
  }

  let featureCount = 0;
  let droppedCount = 0;
  let oldLines = 0;
  let oldFiles = 0;

  for (const item of prepared) {
    const modDir = join(orbitDir, "src", "modules", item.moduleId);
    mkdirSync(modDir, { recursive: true });
    writeFileSync(join(modDir, "features.ts"), formatFeaturesTs(item.moduleId, item.features));
    featureCount += item.features.length;
    droppedCount += item.dropped;

    const oldFile = join(registryDir, "old", `${item.moduleId}.jsonl`);
    if (item.old.length) {
      writeFileSync(oldFile, formatOldJsonl(item.old));
      oldLines += item.old.length;
      oldFiles++;
    } else if (existsSync(oldFile)) {
      rmSync(oldFile);
    }
  }

  if (options.clearLegacyOld) {
    const legacyOldPath = join(registryDir, "old.jsonl");
    if (existsSync(legacyOldPath)) writeFileSync(legacyOldPath, "");
  }

  return {
    modules: prepared.map(p => p.moduleId),
    features: featureCount,
    dropped: droppedCount,
    oldLines,
    oldFiles,
  };
}

export async function verifyStagingParity(options: { readonly stagingDir: string; readonly rootDir?: string; readonly modules?: readonly string[] }) {
  const rootDir = resolve(options.rootDir ?? defaultRootDir);
  const stagingDir = resolve(options.stagingDir);
  const orbitDir = join(rootDir, "Obsidian", "orbit");
  const registryDir = join(orbitDir, "registry");
  const featuresDir = join(stagingDir, "features");

  const available = readdirSync(featuresDir, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith(".jsonl"))
    .map(e => e.name.slice(0, -6))
    .sort(compareStrings);
  const selected = options.modules?.length ? [...new Set(options.modules)].sort(compareStrings) : available;

  const errors: string[] = [];
  let stagingFeatures = 0;
  let repoFeatures = 0;
  let stagingOld = 0;
  let repoOld = 0;
  const legacyOld = existsSync(join(registryDir, "old.jsonl")) ? readJsonLines<Old>(join(registryDir, "old.jsonl")) : [];
  const legacyByKey = new Map(legacyOld.map(row => [row.old, row]));

  for (const moduleId of selected) {
    const mergeRows = readJsonLines<MergeRow>(join(featuresDir, `${moduleId}.jsonl`));
    const split = validateMergeRows(moduleId, mergeRows, errors);
    stagingFeatures += split.features.length;
    stagingOld += split.old.length;

    const featuresPath = join(orbitDir, "src", "modules", moduleId, "features.ts");
    if (!existsSync(featuresPath)) {
      errors.push(`${moduleId}: missing ${featuresPath}`);
      continue;
    }
    const imported = await import(`${pathToFileURL(featuresPath).href}?t=${Date.now()}`) as { features?: Feature[] };
    const actualFeatures = imported.features ?? [];
    repoFeatures += actualFeatures.length;
    if (JSON.stringify(actualFeatures) !== JSON.stringify(split.features)) {
      errors.push(`${moduleId}: features.ts differs from staging split (repo=${actualFeatures.length}, staging=${split.features.length})`);
    }

    const oldFile = join(registryDir, "old", `${moduleId}.jsonl`);
    const actualOld = existsSync(oldFile)
      ? readJsonLines<Old>(oldFile)
      : split.old.map(o => legacyByKey.get(o.old)).filter((o): o is Old => Boolean(o));
    repoOld += actualOld.length;
    const expectedOld = [...split.old].sort((a, b) => compareStrings(a.old, b.old));
    const sortedActualOld = [...actualOld].sort((a, b) => compareStrings(a.old, b.old));
    if (JSON.stringify(sortedActualOld) !== JSON.stringify(expectedOld)) {
      errors.push(`${moduleId}: old origins differ from staging split (repo=${actualOld.length}, staging=${expectedOld.length})`);
    }
  }

  return {
    modules: selected.length,
    stagingFeatures,
    repoFeatures,
    stagingOld,
    repoOld,
    errors,
  };
}

function isEntryPoint(): boolean {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      staging: { type: "string" },
      verify: { type: "boolean", default: false },
      replace: { type: "boolean", default: false },
      "sync-vocab": { type: "boolean", default: false },
      "clear-legacy-old": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const stagingDir = values.staging ?? positionals[0];
  const modules = values.staging ? positionals : positionals.slice(1);
  if (!stagingDir) {
    throw new Error("Usage: node Obsidian/orbit/scripts/registry/import.ts [--replace] [--sync-vocab] [--clear-legacy-old] [--verify] <staging-registry-dir> <module...>");
  }
  if (values.verify) {
    const res = await verifyStagingParity({ stagingDir, modules });
    console.log(JSON.stringify(res, null, 2));
    if (res.errors.length) process.exitCode = 1;
    return;
  }
  const summary = importStagingRegistry({
    stagingDir,
    modules,
    replace: values.replace,
    syncVocab: values["sync-vocab"],
    clearLegacyOld: values["clear-legacy-old"],
  });
  console.log(`imported ${summary.modules.length} module(s): ${summary.features} features (${summary.dropped} dropped), ${summary.oldLines} old origin rows across ${summary.oldFiles} file(s)`);
}

if (isEntryPoint()) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
