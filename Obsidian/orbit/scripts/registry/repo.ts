import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  ContractLike, Declaration, Feature, FeatureId, Module, ModuleEntry, Old, OldKey, Ref, RegistryInput, WordEntry,
} from "./types.ts";
import { check, parseOldKey, projectContract, projectOrbitContract, readTests, sortThings } from "./check.ts";
import { checkVocabulary } from "./words.ts";

function readJsonLines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  const raw = readFileSync(file, "utf8");
  const out: T[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch (error) {
      throw new Error(`${file}:${i + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

function readKeyLines(file: string): string[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function findExportedContract(exported: Record<string, unknown>, moduleId?: string): ContractLike | null {
  for (const value of Object.values(exported)) {
    if (!value || typeof value !== "object") continue;
    const candidate = value as Partial<ContractLike>;
    if (typeof candidate.id !== "string") continue;
    if (moduleId !== undefined && candidate.id !== moduleId) continue;
    if (!candidate.name && !candidate.words) continue;
    if (candidate.collections || candidate.operations || candidate.events || candidate.settings || candidate.properties || candidate.gives) {
      return candidate as ContractLike;
    }
  }
  return null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const QUOTE_CLASS = "[" + '"' + "'" + "`" + "]";

function hasLegacyRegistration(corpus: string, kind: string, id: string): boolean {
  const escaped = escapeRegExp(id);
  if (kind === "command") {
    return new RegExp(String.raw`\badd(?:Localized)?Command\s*\([^)]{0,240}\bid\s*:\s*` + QUOTE_CLASS + escaped + QUOTE_CLASS).test(corpus);
  }
  if (kind === "view") {
    if (id.startsWith("settings:")) return /\baddSettingTab\s*\(/.test(corpus);
    return new RegExp(String.raw`\bregisterView\s*\(\s*` + QUOTE_CLASS + escaped + QUOTE_CLASS).test(corpus);
  }
  if (kind === "fence") {
    return new RegExp(String.raw`\bregisterMarkdownCodeBlockProcessor\s*\(\s*` + QUOTE_CLASS + escaped + QUOTE_CLASS).test(corpus);
  }
  if (kind === "link") {
    const protocol = escapeRegExp(id.replace(/^obsidian:\/\//, ""));
    return new RegExp(String.raw`\bregisterObsidianProtocolHandler\s*\(\s*` + QUOTE_CLASS + protocol + QUOTE_CLASS).test(corpus);
  }
  return false;
}

function legacyPluginDirs(rootDir: string): Map<string, string> {
  const dirs = new Map<string, string>();
  const obsidianDir = join(rootDir, "Obsidian");
  if (!existsSync(obsidianDir)) return dirs;
  for (const entry of readdirSync(obsidianDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "orbit" || entry.name === "orbit-personal") continue;
    const full = join(obsidianDir, entry.name);
    dirs.set(entry.name, full);
    const manifestPath = join(full, "manifest.json");
    if (existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { id?: unknown };
        if (typeof parsed.id === "string" && parsed.id && parsed.id !== "orbit") dirs.set(parsed.id, full);
      } catch {
      }
    }
  }
  return dirs;
}

export function findLiveTeamKeys(
  rootDir: string,
  releasedTeam: ReadonlySet<OldKey>,
  claimedKeys: ReadonlySet<OldKey>,
): Set<OldKey> {
  const live = new Set<OldKey>();
  const dirs = legacyPluginDirs(rootDir);
  const corpusCache = new Map<string, string>();

  const pluginCorpus = (plugin: string, dir: string) => {
    let text = corpusCache.get(plugin);
    if (text === undefined) {
      const files = globSync("**/*.{js,mjs,cjs,ts}", { cwd: dir, exclude: ["node_modules", "test", "locales"] })
        .map(file => file.split(sep).join("/"))
        .filter(file => file !== "main.js" && !file.startsWith("test/") && !file.includes("/test/") && !file.startsWith("locales/") && !file.includes("/locales/"));
      text = files.map(file => readFileSync(join(dir, file), "utf8")).join("\n");
      corpusCache.set(plugin, text);
    }
    return text;
  };

  for (const key of releasedTeam) {
    const parsed = parseOldKey(key);
    if (!parsed || parsed.product !== "team") continue;
    const dir = dirs.get(parsed.plugin);
    if (!dir) continue;
    if (!claimedKeys.has(key)) {
      live.add(key);
      continue;
    }
    if (hasLegacyRegistration(pluginCorpus(parsed.plugin, dir), parsed.kind, parsed.id)) {
      live.add(key);
    }
  }
  return live;
}

export type RepoCheckOptions = {
  readonly release?: boolean;
  readonly full?: boolean;
  readonly prove?: (id: FeatureId, testFiles: readonly string[]) => boolean;
};

export async function loadRepoRegistry(rootDir: string, options: RepoCheckOptions = {}) {
  const orbitDir = join(rootDir, "Obsidian", "orbit");
  const registryDir = join(orbitDir, "registry");
  const errors: string[] = [];

  const words = readJsonLines<WordEntry>(join(registryDir, "words.jsonl"));
  const moduleEntries = readJsonLines<ModuleEntry>(join(registryDir, "modules.jsonl"));
  const releasedTeam = new Set(readKeyLines(join(registryDir, "released-team.txt")) as OldKey[]);
  const releasedPersonal = new Set(readKeyLines(join(registryDir, "released-personal.txt")) as OldKey[]);
  const releasedOrbit = new Set(readKeyLines(join(registryDir, "released-orbit.txt")) as OldKey[]);
  const origins = new Set(readKeyLines(join(registryDir, "origins.txt")));
  const old = readJsonLines<Old>(join(registryDir, "old.jsonl"));

  errors.push(...checkVocabulary(words, moduleEntries));

  let prevOld = "";
  for (const row of old) {
    if (prevOld && row.old < prevOld) {
      errors.push(`old.jsonl: keep rows in the order of their old keys (${row.old} comes before ${prevOld})`);
    }
    prevOld = row.old;
  }

  const validModuleIds = new Set(moduleEntries.map(m => m.id));
  const featuresByModule = new Map<string, readonly Feature[]>();
  const modulesDir = join(orbitDir, "src", "modules");
  if (existsSync(modulesDir)) {
    const entries = readdirSync(modulesDir, { withFileTypes: true }).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const featuresPath = join(modulesDir, entry.name, "features.ts");
      if (!existsSync(featuresPath)) continue;
      if (!validModuleIds.has(entry.name)) {
        errors.push(`src/modules/${entry.name}/features.ts: ${entry.name} is not one of the 65 modules in registry/modules.jsonl`);
        continue;
      }
      const imported = await import(pathToFileURL(featuresPath).href) as { features?: unknown };
      if (!Array.isArray(imported.features)) {
        errors.push(`src/modules/${entry.name}/features.ts: export a features array`);
        continue;
      }
      featuresByModule.set(entry.name, imported.features as readonly Feature[]);
    }
  }

  const contractsByModule = new Map<string, { file: string; contract: ContractLike | null; declarations?: readonly Declaration[] }>();
  const registerContractFile = async (absPath: string, expectedId?: string) => {
    const rel = relative(orbitDir, absPath).split(sep).join("/");
    const imported = await import(pathToFileURL(absPath).href) as Record<string, unknown>;
    const found = findExportedContract(imported);
    if (found) {
      if (found.id === "orbit") {
        errors.push(`${rel}: only src/kernel/own.ts may declare the "orbit" contract`);
        return;
      }
      if (!validModuleIds.has(found.id)) {
        errors.push(`${rel}: module "${found.id}" is not one of the 65 modules in registry/modules.jsonl`);
        return;
      }
      if (expectedId && found.id !== expectedId) {
        errors.push(`${rel}: contract id "${found.id}" does not match filename "${expectedId}"`);
        return;
      }
      if (contractsByModule.has(found.id)) {
        errors.push(`${rel}: duplicate contract for module "${found.id}" (already declared in ${contractsByModule.get(found.id)!.file})`);
        return;
      }
      contractsByModule.set(found.id, { file: rel, contract: found });
      return;
    }
    if (Array.isArray(imported["declarations"])) {
      if (!expectedId || !validModuleIds.has(expectedId)) {
        errors.push(`${rel}: declarations must belong to one of the 65 modules in registry/modules.jsonl`);
        return;
      }
      if (contractsByModule.has(expectedId)) {
        errors.push(`${rel}: duplicate contract for module "${expectedId}" (already declared in ${contractsByModule.get(expectedId)!.file})`);
        return;
      }
      contractsByModule.set(expectedId, { file: rel, contract: null, declarations: imported["declarations"] as readonly Declaration[] });
      return;
    }
    errors.push(`${rel}: export a Contract object or declarations array`);
  };

  const contractsDir = join(orbitDir, "src", "contracts");
  if (existsSync(contractsDir)) {
    const files = readdirSync(contractsDir, { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith(".ts") && !e.name.endsWith(".d.ts"))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of files) {
      await registerContractFile(join(contractsDir, entry.name), entry.name.slice(0, -3));
    }
  }

  if (existsSync(modulesDir)) {
    const entries = readdirSync(modulesDir, { withFileTypes: true }).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const modContract = join(modulesDir, entry.name, "contract.ts");
      if (existsSync(modContract)) await registerContractFile(modContract, entry.name);
    }
  }

  const orbitByModule = new Map<string, { things: Declaration[]; refs: { at: string; target: Ref }[] }>();
  const orbitLabels: { readonly zh: string; readonly en: string }[] = [];
  const ownPath = join(orbitDir, "src", "kernel", "own.ts");
  if (existsSync(ownPath)) {
    const imported = await import(pathToFileURL(ownPath).href) as Record<string, unknown>;
    const found = findExportedContract(imported);
    if (found) {
      const projected = projectOrbitContract(found, validModuleIds, {
        contractFile: "src/kernel/own.ts",
        implFile: "src/kernel/own.ts",
      });
      errors.push(...projected.errors);
      for (const [modId, bucket] of projected.byModule) orbitByModule.set(modId, bucket);
      orbitLabels.push(...projected.labels);
    }
  }

  const modules: Module[] = moduleEntries.map(entry => {
    const features = featuresByModule.get(entry.id) ?? [];
    const contractRec = contractsByModule.get(entry.id);
    const orbitExtra = orbitByModule.get(entry.id);
    let things: Declaration[] = [];
    let refs: { at: string; target: Ref }[] = [];
    let labels: { readonly zh: string; readonly en: string }[] = [];
    let contractFile: string | undefined;
    let implFile: string | undefined;
    let needs: readonly string[] = entry.needs ?? [];

    if (contractRec?.contract) {
      const projected = projectContract(contractRec.contract, features, {
        contractFile: contractRec.file,
        implFile: `src/modules/${entry.id}/index.ts`,
        ...(entry.shown !== undefined ? { shown: entry.shown } : {}),
        extraNeeds: entry.needs ?? [],
      });
      errors.push(...projected.errors);
      things = [...projected.module.things];
      refs = [...(projected.module.refs ?? [])];
      labels = [...(projected.module.labels ?? [])];
      contractFile = projected.module.contractFile;
      implFile = projected.module.implFile;
      needs = projected.module.needs;
    } else if (contractRec?.declarations) {
      things = contractRec.declarations.map(d => ({ ...d, at: d.at ?? `${contractRec.file}#${d.kind}:${d.id}` }));
      contractFile = contractRec.file;
      implFile = `src/modules/${entry.id}/index.ts`;
    }

    if (orbitExtra) {
      things = sortThings([...things, ...orbitExtra.things]);
      refs = [...refs, ...orbitExtra.refs];
    }
    if (entry.id === "runtime" && orbitLabels.length) {
      labels = [...labels, ...orbitLabels];
    }

    return {
      id: entry.id,
      zh: entry.zh,
      en: entry.en,
      ...(entry.shown !== undefined ? { shown: entry.shown } : {}),
      needs,
      features,
      things,
      ...(refs.length ? { refs } : {}),
      ...(labels.length ? { labels } : {}),
      ...(contractFile ? { contractFile } : {}),
      ...(implFile ? { implFile } : {}),
    };
  });

  const testFiles: { testFile: string; source: string }[] = [];
  const testDir = join(orbitDir, "test");
  if (existsSync(testDir)) {
    const foundTests = globSync("**/*.test.{ts,mts,cts,js,mjs,cjs}", { cwd: testDir })
      .map(file => file.split(sep).join("/"))
      .sort();
    for (const file of foundTests) {
      testFiles.push({ testFile: `test/${file}`, source: readFileSync(join(testDir, file), "utf8") });
    }
  }
  const { tests } = readTests(testFiles, options.prove);

  const released = new Set<OldKey>([...releasedTeam, ...releasedOrbit]);
  const claimedKeys = new Set<OldKey>([
    ...modules.flatMap(m => m.things.flatMap(t => t.replaces ?? [])),
    ...old.filter(o => !o.to && released.has(o.old as OldKey)).map(o => o.old as OldKey),
  ]);
  const live = findLiveTeamKeys(rootDir, releasedTeam, claimedKeys);
  const partial = options.release || options.full ? false : featuresByModule.size < moduleEntries.length;

  const input: RegistryInput = {
    modules,
    words,
    released,
    awaited: releasedPersonal,
    live,
    rows: origins,
    old,
    tests,
    partial,
  };

  const result = check(input, Boolean(options.release));
  const allErrors = [...errors, ...result.errors];
  const counts = {
    open: result.rows.filter(r => r.state === "open").length,
    tested: result.rows.filter(r => r.state === "tested").length,
    proven: result.rows.filter(r => r.state === "proven").length,
  };
  const ownedOrigins = new Set(old.filter(o => origins.has(o.old)).map(o => o.old)).size;

  return {
    input,
    result,
    errors: allErrors,
    summary: {
      partial,
      proofReader: options.prove ? "supplied" : "none (awaiting zone quality; all features stay unproven)",
      modulesLoaded: featuresByModule.size,
      modulesTotal: moduleEntries.length,
      contractsLoaded: contractsByModule.size + (orbitByModule.size ? 1 : 0),
      features: result.rows.length,
      ...counts,
      originsOwned: ownedOrigins,
      originsTotal: origins.size,
      releasedTeam: releasedTeam.size,
      releasedLive: live.size,
      releasedClaimed: result.claims.size,
      awaitedPersonal: releasedPersonal.size,
      words: words.length,
      errors: allErrors.length,
    },
  };
}
