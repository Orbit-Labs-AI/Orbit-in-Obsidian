import { execFileSync } from "node:child_process";
import { existsSync, globSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  ContractLike, Declaration, Feature, FeatureId, LabelEntry, Module, ModuleEntry, Old, OldKey, Owner, Ref, RegistryInput, ToolEntry, WordEntry,
} from "./types.ts";
import { check, parseOldKey, projectContract, projectOrbitContract, readTests, sortThings, text } from "./check.ts";
import { moduleLoaders } from "./code.ts";
import { checkSourceWords } from "./language.ts";
import { loadProof } from "./proof.ts";
import { checkVocabulary } from "./words.ts";

function readJsonLines<T>(file: string, label = file): T[] {
  if (!existsSync(file)) throw new Error(`${label}: missing required registry file`);
  const raw = readFileSync(file, "utf8");
  const out: T[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch (error) {
      throw new Error(`${label}:${i + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

const toolFields = new Set(["id", "feature", "at", "zh", "en", "replaces"]);

function readTools(
  rootDir: string,
  registryDir: string,
  validFeatures: ReadonlySet<FeatureId>,
  errors: string[],
): ToolEntry[] {
  const file = join(registryDir, "tools.jsonl");
  const label = "registry/tools.jsonl";
  if (!existsSync(file)) return [];
  const raw = readFileSync(file, "utf8");
  const lines = raw.split(/\r?\n/);
  const seenIds = new Set<string>();
  const out: ToolEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const loc = `${label}:${i + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      errors.push(`${loc}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      errors.push(`${loc}: expected a JSON object`);
      continue;
    }
    const row = parsed as Record<string, unknown>;
    let valid = true;
    const extra = Object.keys(row).filter(k => !toolFields.has(k));
    if (extra.length) {
      errors.push(`${loc}: unknown field(s) ${extra.join(", ")}; keep only id, feature, at, zh, en, and optional replaces`);
      valid = false;
    }
    const id = row["id"];
    if (typeof id !== "string" || !text(id) || id !== id.trim() || /\s/.test(id)) {
      errors.push(`${loc}: id must be a non-empty string without whitespace`);
      valid = false;
    } else if (seenIds.has(id)) {
      errors.push(`${loc}: duplicate tool id "${id}"`);
      valid = false;
    } else {
      seenIds.add(id);
    }
    const feature = row["feature"];
    if (typeof feature !== "string" || !validFeatures.has(feature as FeatureId)) {
      errors.push(`${loc}: unknown feature "${String(feature ?? "")}" (must exist in src/modules/<m>/features.ts)`);
      valid = false;
    }
    const at = row["at"];
    if (
      typeof at !== "string"
      || !text(at)
      || at !== at.trim()
      || at.startsWith("/")
      || at.includes("\\")
      || at.split("/").some(part => !part || part === "." || part === "..")
    ) {
      errors.push(`${loc}: at must be a repo-relative POSIX file path`);
      valid = false;
    } else {
      const absAt = join(rootDir, ...at.split("/"));
      if (!existsSync(absAt) || !statSync(absAt).isFile()) {
        errors.push(`${loc}: at path "${at}" does not exist in the repository`);
        valid = false;
      }
    }
    const zh = row["zh"];
    const en = row["en"];
    if (!text(zh) || !text(en)) {
      errors.push(`${loc}: give both a non-empty zh and en description`);
      valid = false;
    }
    let replaces: OldKey[] | undefined;
    if (row["replaces"] !== undefined) {
      const rawReplaces = row["replaces"];
      if (!Array.isArray(rawReplaces)) {
        errors.push(`${loc}: replaces must be an array of old keys`);
        valid = false;
      } else {
        replaces = [];
        for (const item of rawReplaces) {
          if (typeof item !== "string" || !parseOldKey(item)) {
            errors.push(`${loc}: invalid replaces old key "${String(item ?? "")}"`);
            valid = false;
          } else {
            replaces.push(item as OldKey);
          }
        }
      }
    }
    if (valid) {
      out.push({
        id: id as string,
        feature: feature as FeatureId,
        at: at as string,
        zh: zh as string,
        en: en as string,
        ...(replaces?.length ? { replaces } : {}),
      });
    }
  }
  return out;
}

function readKeyLines(file: string, optional = false, label = file): string[] {
  if (!existsSync(file)) {
    if (optional) return [];
    throw new Error(`${label}: missing required registry file`);
  }
  const lines = readFileSync(file, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!optional && !lines.length) throw new Error(`${label}: required registry file is empty`);
  return lines;
}

function extractRetired(exported: Record<string, unknown>, rel: string, errors: string[]): Old[] {
  const raw = exported["retired"];
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push(`${rel}: export retired as an array of { key, why }`);
    return [];
  }
  const out: Old[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i] as { key?: unknown; why?: unknown } | null;
    const key = entry && typeof entry === "object" && typeof entry.key === "string" ? entry.key : "";
    const why = entry && typeof entry === "object" && typeof entry.why === "string" ? entry.why : "";
    if (!key) {
      errors.push(`${rel}: retired[${i}] must have a string key`);
      continue;
    }
    out.push({ old: key, why, fromContract: true });
  }
  return out;
}

async function loadModule<T>(absPath: string, relPath: string): Promise<T> {
  try {
    return await import(pathToFileURL(absPath).href) as T;
  } catch (error) {
    throw new Error(`${relPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function findExportedContracts(exported: Record<string, unknown>, moduleId?: string): ContractLike[] {
  const seen = new Set<object>();
  const out: ContractLike[] = [];
  for (const value of Object.values(exported)) {
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    const candidate = value as Partial<ContractLike>;
    if (typeof candidate.id !== "string" || "kind" in candidate) continue;
    if (moduleId !== undefined && candidate.id !== moduleId) continue;
    if (!candidate.name && !candidate.words) continue;
    seen.add(value);
    out.push(candidate as ContractLike);
  }
  return out;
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
): { live: Set<OldKey>; unclaimedByPlugin: Record<string, number> } {
  const live = new Set<OldKey>();
  const counts = new Map<string, number>();
  const dirs = legacyPluginDirs(rootDir);
  const sourceCache = new Map<string, boolean>();

  const hasPluginSource = (plugin: string, dir: string): boolean => {
    let has = sourceCache.get(plugin);
    if (has === undefined) {
      const hasManifest = existsSync(join(dir, "manifest.json"));
      const scanDir = hasManifest ? join(dir, "src") : dir;
      if (!existsSync(scanDir)) {
        has = false;
      } else {
        const files = globSync("**/*.{js,mjs,cjs,ts}", { cwd: scanDir, exclude: ["node_modules", "test", "locales"] })
          .map(file => file.split(sep).join("/"))
          .filter(file => (hasManifest || file !== "main.js") && !file.startsWith("test/") && !file.includes("/test/") && !file.startsWith("locales/") && !file.includes("/locales/"));
        has = files.length > 0;
      }
      sourceCache.set(plugin, has);
    }
    return has;
  };

  for (const key of releasedTeam) {
    if (claimedKeys.has(key)) continue;
    const parsed = parseOldKey(key);
    if (!parsed || parsed.product !== "team") continue;
    const dir = dirs.get(parsed.plugin);
    if (!dir || !hasPluginSource(parsed.plugin, dir)) continue;
    live.add(key);
    counts.set(parsed.plugin, (counts.get(parsed.plugin) ?? 0) + 1);
  }
  const unclaimedByPlugin: Record<string, number> = {};
  for (const plugin of [...counts.keys()].sort()) unclaimedByPlugin[plugin] = counts.get(plugin)!;
  return { live, unclaimedByPlugin };
}

export function gitText(rootDir: string, args: readonly string[]): string {
  return execFileSync("git", args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function gitFind(rootDir: string, args: readonly string[]): string | null {
  try {
    return gitText(rootDir, args);
  } catch (error) {
    if ((error as { status?: unknown }).status === 1) return null;
    throw error;
  }
}

export const DEFAULT_BASE_REFS = ["core/noon-next", "next", "core/noon", "origin/next"] as const;

export function findBaseCommits(
  rootDir: string,
  refs: readonly string[] = DEFAULT_BASE_REFS,
): Map<string, string> {
  const bases = new Map<string, string>();
  if (!existsSync(join(rootDir, ".git"))) return bases;
  const head = gitFind(rootDir, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!head) return bases;
  for (const ref of refs) {
    const resolved = gitFind(rootDir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (!resolved) continue;
    const base = gitFind(rootDir, ["merge-base", "HEAD", resolved]);
    if (base && !bases.has(base)) bases.set(base, `merge-base with ${ref}`);
  }
  return bases;
}

export function findPullRequestBase(
  rootDir: string,
  refs: readonly string[] = DEFAULT_BASE_REFS,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly commit: string; readonly label: string } | null {
  if (!existsSync(join(rootDir, ".git"))) return null;
  const head = gitFind(rootDir, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!head) return null;
  const explicit = env["PR_BASE"]?.trim();
  const candidates = explicit ? [explicit, ...refs] : refs;
  const bases = findBaseCommits(rootDir, candidates);
  if (!bases.size) return null;
  if (explicit) {
    for (const [commit, label] of bases) {
      if (label === `merge-base with ${explicit}`) return { commit, label };
    }
  }
  let best: { readonly commit: string; readonly label: string } | null = null;
  for (const [commit, label] of bases) {
    if (!best) {
      best = { commit, label };
      continue;
    }
    const isNewer = gitFind(rootDir, ["merge-base", "--is-ancestor", best.commit, commit]) !== null;
    if (isNewer) best = { commit, label };
  }
  return best;
}

function mappedOriginsIn(
  rootDir: string,
  commit: string,
  cache: Map<string, ReadonlySet<string>>,
): ReadonlySet<string> {
  const listed = gitText(rootDir, [
    "ls-tree",
    "-r",
    "--format=%(objectname)	%(path)",
    commit,
    "Obsidian/orbit/registry/old.jsonl",
    "Obsidian/orbit/registry/old",
  ]);
  if (!listed) return new Set();
  const entries = listed
    .split(/\r?\n/)
    .map(line => line.split("	"))
    .filter((parts): parts is [string, string] => {
      const [oid, path] = parts;
      if (!oid || !path) return false;
      return path === "Obsidian/orbit/registry/old.jsonl" || (path.startsWith("Obsidian/orbit/registry/old/") && path.endsWith(".jsonl"));
    });
  if (!entries.length) return new Set();
  const signature = entries.map(([oid, path]) => `${oid}:${path}`).join("\n");
  const cached = cache.get(signature);
  if (cached !== undefined) return cached;

  const raw = execFileSync("git", ["cat-file", "--batch"], {
    cwd: rootDir,
    input: entries.map(([oid]) => oid).join("\n") + "\n",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });

  const seen = new Set<string>();
  let offset = 0;
  while (offset < raw.length) {
    const nl = raw.indexOf(0x0a, offset);
    if (nl < 0) break;
    const header = raw.subarray(offset, nl).toString("utf8");
    offset = nl + 1;
    const parts = header.split(" ");
    if (parts.length < 3) throw new Error(`registry/old: Git cannot read ${header} of ${commit}`);
    const size = Number(parts[2]);
    if (!Number.isFinite(size) || size < 0 || offset + size > raw.length) break;
    const body = raw.subarray(offset, offset + size).toString("utf8");
    offset += size + 1;
    for (const line of body.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as { old?: unknown };
        if (typeof parsed.old === "string") seen.add(parsed.old);
      } catch {
      }
    }
  }
  cache.set(signature, seen);
  return seen;
}

function checkOldOriginGrowth(
  rootDir: string,
  mapped: ReadonlySet<string>,
  released: ReadonlySet<string>,
  errors: string[],
): void {
  if (!existsSync(join(rootDir, ".git"))) return;
  const head = gitFind(rootDir, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!head) return;

  const baselines = new Map<string, string>();
  baselines.set(head, "HEAD");

  for (const [base, label] of findBaseCommits(rootDir, ["next", "core/noon", "origin/next"])) {
    if (!baselines.has(base)) baselines.set(base, label);
  }

  const parentsLine = gitText(rootDir, ["rev-list", "--parents", "-n", "1", "HEAD"]);
  const parentShas = parentsLine.split(" ").slice(1);
  for (const [i, sha] of parentShas.entries()) if (!baselines.has(sha)) baselines.set(sha, `HEAD^${i + 1}`);

  const cache = new Map<string, ReadonlySet<string>>();
  for (const [commit, label] of baselines) {
    const lost = [...mappedOriginsIn(rootDir, commit, cache)].filter(origin => !mapped.has(origin) && !released.has(origin)).sort();
    if (!lost.length) continue;
    errors.push(`registry/old: ${lost.length} old functions that have a place at ${label} have none here: ${lost.slice(0, 5).join(", ")}${lost.length > 5 ? " ..." : ""}`);
    return;
  }
}

export type RepoCheckOptions = {
  readonly release?: boolean;
  readonly full?: boolean;
  readonly prove?: (id: FeatureId, testFiles: readonly string[]) => boolean;
  readonly proof?: string;
};

export async function loadRepoRegistry(rootDir: string, options: RepoCheckOptions = {}) {
  const orbitDir = join(rootDir, "Obsidian", "orbit");
  const registryDir = join(orbitDir, "registry");
  const errors: string[] = [];
  const roundProof = options.proof === undefined ? undefined : loadProof(rootDir, options.proof);
  if (roundProof) errors.push(...roundProof.errors);

  const words = readJsonLines<WordEntry>(join(registryDir, "words.jsonl"), "registry/words.jsonl");
  const moduleEntries = readJsonLines<ModuleEntry>(join(registryDir, "modules.jsonl"), "registry/modules.jsonl");
  const releasedTeam = new Set(readKeyLines(join(registryDir, "released-team.txt"), false, "registry/released-team.txt") as OldKey[]);
  const releasedPersonal = new Set(readKeyLines(join(registryDir, "released-personal.txt"), false, "registry/released-personal.txt") as OldKey[]);
  const releasedOrbit = new Set(readKeyLines(join(registryDir, "released-orbit.txt"), true, "registry/released-orbit.txt") as OldKey[]);
  const origins = new Set(readKeyLines(join(registryDir, "origins.txt"), false, "registry/origins.txt"));

  errors.push(...checkVocabulary(words, moduleEntries), ...checkSourceWords(orbitDir));

  const validModuleIds = new Set(moduleEntries.map(m => m.id));
  const oldPath = join(registryDir, "old.jsonl");
  const oldDir = join(registryDir, "old");
  const hasOldFile = existsSync(oldPath);
  const hasOldDir = existsSync(oldDir);
  if (!hasOldFile && !hasOldDir) throw new Error("registry/old.jsonl: missing required registry file");
  const old: Old[] = [];
  const appendOld = (rows: Old[], label: string) => {
    let prevOld = "";
    for (const row of rows) {
      if (prevOld && row.old < prevOld) {
        errors.push(`${label}: keep rows in the order of their old keys (${row.old} comes before ${prevOld})`);
      }
      prevOld = row.old;
      old.push(row);
    }
  };
  if (hasOldFile) appendOld(readJsonLines<Old>(oldPath, "registry/old.jsonl"), "old.jsonl");
  if (hasOldDir) {
    const files = readdirSync(oldDir, { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith(".jsonl"))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of files) {
      const modId = entry.name.slice(0, -6);
      const rel = `registry/old/${entry.name}`;
      if (!validModuleIds.has(modId)) {
        errors.push(`${rel}: ${modId} is not a registered module in registry/modules.jsonl`);
        continue;
      }
      const rows = readJsonLines<Old>(join(oldDir, entry.name), rel);
      if (!rows.length) {
        errors.push(`${rel}: old origin file is empty; remove it if ${modId} has no old origins`);
        continue;
      }
      appendOld(rows, rel);
    }
  }
  if (!old.length && origins.size > 0) {
    errors.push("registry/old: no old origin mappings found");
  }
  const featuresByModule = new Map<string, readonly Feature[]>();
  const modulesDir = join(orbitDir, "src", "modules");
  if (existsSync(modulesDir)) {
    const entries = readdirSync(modulesDir, { withFileTypes: true }).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const featuresPath = join(modulesDir, entry.name, "features.ts");
      if (!existsSync(featuresPath)) continue;
      const rel = `src/modules/${entry.name}/features.ts`;
      if (!validModuleIds.has(entry.name)) {
        errors.push(`${rel}: ${entry.name} is not a registered module in registry/modules.jsonl`);
        continue;
      }
      const imported = await loadModule<{ features?: unknown }>(featuresPath, rel);
      if (!Array.isArray(imported.features)) {
        errors.push(`${rel}: export a features array`);
        continue;
      }
      featuresByModule.set(entry.name, imported.features as readonly Feature[]);
    }
  }

  const contractsByModule = new Map<string, { file: string; contract: ContractLike | null; declarations?: readonly Declaration[] }>();
  const registerContractFile = async (absPath: string, expectedId?: string) => {
    const rel = relative(orbitDir, absPath).split(sep).join("/");
    const imported = await loadModule<Record<string, unknown>>(absPath, rel);
    const foundList = findExportedContracts(imported);
    if (foundList.length > 1) {
      errors.push(`${rel}: export only one Contract per file (found ${foundList.map(c => c.id).join(", ")})`);
      return;
    }
    const found = foundList[0];
    if (found) {
      if (found.id === "orbit") {
        errors.push(`${rel}: only src/kernel/own.ts may declare the "orbit" contract`);
        return;
      }
      if (!validModuleIds.has(found.id)) {
        errors.push(`${rel}: module "${found.id}" is not a registered module in registry/modules.jsonl`);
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
      old.push(...extractRetired(imported, rel, errors));
      return;
    }
    if (Array.isArray(imported["declarations"])) {
      if (!expectedId || !validModuleIds.has(expectedId)) {
        errors.push(`${rel}: declarations must belong to a registered module in registry/modules.jsonl`);
        return;
      }
      if (contractsByModule.has(expectedId)) {
        errors.push(`${rel}: duplicate contract for module "${expectedId}" (already declared in ${contractsByModule.get(expectedId)!.file})`);
        return;
      }
      contractsByModule.set(expectedId, { file: rel, contract: null, declarations: imported["declarations"] as readonly Declaration[] });
      old.push(...extractRetired(imported, rel, errors));
      return;
    }
    if (expectedId && validModuleIds.has(expectedId)) {
      errors.push(`${rel}: export a Contract object or declarations array`);
    }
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
  const orbitLabels: LabelEntry[] = [];
  const orbitOwners: Owner[] = [];
  const ownPath = join(orbitDir, "src", "kernel", "own.ts");
  if (existsSync(ownPath)) {
    const imported = await loadModule<Record<string, unknown>>(ownPath, "src/kernel/own.ts");
    const foundList = findExportedContracts(imported);
    if (foundList.length > 1) {
      errors.push(`src/kernel/own.ts: export only one Contract per file (found ${foundList.map(c => c.id).join(", ")})`);
    } else if (foundList[0]) {
      const projected = projectOrbitContract(foundList[0], validModuleIds, {
        contractFile: "src/kernel/own.ts",
        implFile: "src/kernel/own.ts",
      });
      errors.push(...projected.errors);
      for (const [modId, bucket] of projected.byModule) orbitByModule.set(modId, bucket);
      orbitLabels.push(...projected.labels);
      orbitOwners.push(...projected.owners);
      old.push(...extractRetired(imported, "src/kernel/own.ts", errors));
    }
  }

  const runtime = join(modulesDir, "index.ts");
  const loaders = existsSync(runtime) ? moduleLoaders(readFileSync(runtime, "utf8")) : new Map<string, string>();
  const modules: Module[] = moduleEntries.map(entry => {
    const features = featuresByModule.get(entry.id) ?? [];
    const contractRec = contractsByModule.get(entry.id);
    const orbitExtra = orbitByModule.get(entry.id);
    let things: Declaration[] = [];
    const owners: Owner[] = entry.id === "runtime" ? [...orbitOwners] : [];
    let refs: { at: string; target: Ref }[] = [];
    let labels: LabelEntry[] = [];
    let contractFile: string | undefined;
    let implFile: string | undefined;
    let needs: readonly string[] = entry.needs ?? [];

    if (contractRec?.contract) {
      const projected = projectContract(contractRec.contract, features, {
        contractFile: contractRec.file,
        implFile: loaders.get(entry.id) ?? `src/modules/${entry.id}/index.ts`,
        ...(entry.shown !== undefined ? { shown: entry.shown } : {}),
      });
      errors.push(...projected.errors);
      things = [...projected.module.things];
      owners.push(...(projected.module.owners ?? []));
      refs = [...(projected.module.refs ?? [])];
      labels = [...(projected.module.labels ?? [])];
      contractFile = projected.module.contractFile;
      implFile = projected.module.implFile;
      needs = projected.module.needs;
    } else if (contractRec?.declarations) {
      things = contractRec.declarations.map(d => ({ ...d, at: d.at ?? `${contractRec.file}#${d.kind}:${d.id}` }));
      contractFile = contractRec.file;
      implFile = loaders.get(entry.id) ?? `src/modules/${entry.id}/index.ts`;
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
      owners,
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
  const { tests, errors: testErrors } = readTests(testFiles, options.prove ?? roundProof?.prove);
  errors.push(...testErrors);

  const validFeatures = new Set<FeatureId>([...featuresByModule.values()].flatMap(list => list.map(f => f.id)));
  const tools = readTools(rootDir, registryDir, validFeatures, errors);

  const released = new Set<OldKey>([...releasedTeam, ...releasedOrbit]);
  const claimedKeys = new Set<OldKey>([
    ...modules.flatMap(m => m.things.flatMap(t => t.replaces ?? [])),
    ...tools.flatMap(t => t.replaces ?? []),
    ...old.filter(o => !o.to && released.has(o.old as OldKey)).map(o => o.old as OldKey),
  ]);
  const liveScan = findLiveTeamKeys(rootDir, releasedTeam, claimedKeys);
  const live = options.release ? new Set<OldKey>() : liveScan.live;
  const partial = options.release || options.full ? false : featuresByModule.size < moduleEntries.length;

  const fileCache = new Map<string, string | null>();
  const readRepoFile = (repoRelPath: string): string | null => {
    if (fileCache.has(repoRelPath)) return fileCache.get(repoRelPath)!;
    const abs = join(rootDir, ...repoRelPath.split("/"));
    const content = existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : null;
    fileCache.set(repoRelPath, content);
    return content;
  };

  const input: RegistryInput = {
    modules,
    words,
    released,
    awaited: releasedPersonal,
    live,
    rows: origins,
    old,
    tools,
    tests,
    partial,
    readFile: readRepoFile,
  };

  const mapped = new Set(old.map(o => o.old)), ownedOrigins = [...mapped].filter(key => origins.has(key)).length;
  const releasedKeys = new Set<OldKey>([...releasedTeam, ...releasedPersonal, ...releasedOrbit]);
  checkOldOriginGrowth(rootDir, mapped, releasedKeys, errors);

  const result = check(input, Boolean(options.release));
  const handlers = new Set(result.rows.flatMap(row => row.items.flatMap(item => item.handler ? [item.handler.split("#")[0]!] : [])));
  for (const file of handlers) if (!readRepoFile(`Obsidian/orbit/${file}`)) errors.push(`registry: no implementation file for handlers at ${file}`);
  const checkedErrors = roundProof?.errors.length
    ? result.errors.filter(error => !error.endsWith("; no passing test proves it"))
    : result.errors;
  const allErrors = [...errors, ...checkedErrors];
  const counts = {
    open: result.rows.filter(r => r.state === "open").length,
    tested: result.rows.filter(r => r.state === "tested").length,
    proven: result.rows.filter(r => r.state === "proven").length,
  };
  const platformsMissingByModule: Record<string, number> = {};
  let platformsMissing = 0;
  for (const m of [...modules].sort((a, b) => a.id.localeCompare(b.id))) {
    const missing = m.features.filter(f => f.platforms === undefined).length;
    if (missing > 0) {
      platformsMissingByModule[m.id] = missing;
      platformsMissing += missing;
    }
  }

  return {
    input,
    result,
    errors: allErrors,
    summary: {
      partial,
      proofReader: options.prove ? "supplied" : roundProof ? (roundProof.errors.length ? "invalid" : `kept round ${options.proof}`) : "none (awaiting zone quality; all features stay unproven)",
      modulesLoaded: featuresByModule.size,
      modulesTotal: moduleEntries.length,
      contractsLoaded: contractsByModule.size + (orbitByModule.size ? 1 : 0),
      features: result.rows.length,
      ...counts,
      platformsMissing,
      platformsMissingByModule,
      originsOwned: ownedOrigins,
      originsUnmapped: origins.size - ownedOrigins,
      originsTotal: origins.size,
      releasedTeam: releasedTeam.size,
      releasedLive: live.size,
      releasedClaimed: result.claims.size,
      renamedLivesOn: result.renamedLivesOn.length,
      unclaimedByPlugin: liveScan.unclaimedByPlugin,
      awaitedPersonal: releasedPersonal.size,
      tools: tools.length,
      words: words.length,
      errors: allErrors.length,
    },
  };
}
