import { isEntryPoint } from "./entry.ts";
import { execFileSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules, isBuiltin, SourceMap } from "node:module";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { build, type Metafile, type Plugin } from "esbuild";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { partCaps } from "./bundle-caps.ts";
import { packGuide } from "./guide-pack.ts";
import { packBytes, packTextWithMap } from "./pack-text.ts";
import { PINYIN_TABLE } from "../src/shared/match/pinyin-data.ts";
import { T2S_SIMP, T2S_TRAD } from "../src/shared/match/t2s-data.ts";
import { formatBanner, verifyNotices } from "./notices.ts";
import { desktopPackage, hostPackages, layer } from "./policy.ts";
import { validateOrbitManifest } from "./release.ts";
import { routerModels } from "../src/shared/model/routes.ts";

const root = resolve(import.meta.dirname, "..");
const budgets = new Map([["main.js", 4_960_000], ["manifest.json", 2_000], ["styles.css", 250_000]]);
const syncLimit = 5_000_000;

export function checkSize(file: string, bytes: number, budget: number) {
  const limit = Math.min(budget, syncLimit);
  if (bytes > limit) throw new Error(`${file}: ${bytes} bytes exceed the limit of ${limit}`);
}

const mainEntry = "src/main.ts";
const styleEntry = "src/ui/styles.css";
const manifest = "manifest.json";
const notices = "THIRD_PARTY_NOTICES.txt";

interface WorkerShimRule {
  readonly id: string;
  readonly pkg: string;
  readonly subpath: string;
  readonly version: string;
  readonly shim: string;
  readonly allowedImporters: readonly string[];
  readonly expectedExports?: readonly string[];
  readonly expectedImports?: Readonly<Record<string, readonly string[]>>;
}

export const workerShims: readonly WorkerShimRule[] = Object.freeze([
  {
    id: "@earendil-works/pi-ai/dist/utils/provider-env.js",
    pkg: "@earendil-works/pi-ai",
    subpath: "dist/utils/provider-env.js",
    version: "1.12.0",
    shim: "src/workers/alphaino/shims/provider-env.ts",
    allowedImporters: [
      "@earendil-works/pi-ai/dist/api/anthropic-messages.js",
      "@earendil-works/pi-ai/dist/api/openai-completions.js",
      "@earendil-works/pi-ai/dist/api/openai-responses.js",
    ],
    expectedExports: ["getProviderEnvValue"],
  },
  {
    id: "@earendil-works/pi-ai/dist/env-api-keys.js",
    pkg: "@earendil-works/pi-ai",
    subpath: "dist/env-api-keys.js",
    version: "1.12.0",
    shim: "src/workers/alphaino/shims/env-api-keys.ts",
    allowedImporters: [
      "@earendil-works/pi-ai/dist/api/anthropic-messages.js",
    ],
    expectedExports: [
      "ANTHROPIC_API_KEY_ENV",
      "ANTHROPIC_AUTH_TOKEN_ENV",
      "ANTHROPIC_FEDERATION_RULE_ID_ENV",
      "ANTHROPIC_IDENTITY_TOKEN_FILE_ENV",
      "ANTHROPIC_OAUTH_TOKEN_ENV",
      "ANTHROPIC_ORGANIZATION_ID_ENV",
      "ANTHROPIC_SERVICE_ACCOUNT_ID_ENV",
      "ANTHROPIC_WORKSPACE_ID_ENV",
      "findEnvKeys",
      "getEnvApiKey",
    ],
  },
  {
    id: "@google/genai",
    pkg: "@google/genai",
    subpath: "dist/web/index.mjs",
    version: "3.6.1",
    shim: "src/workers/alphaino/shims/google-genai.ts",
    allowedImporters: [
      "@earendil-works/pi-ai/dist/api/google-generative-ai.js",
      "@earendil-works/pi-ai/dist/api/google-shared.js",
    ],
    expectedImports: {
      "@earendil-works/pi-ai/dist/api/google-generative-ai.js": ["GoogleGenAI"],
      "@earendil-works/pi-ai/dist/api/google-shared.js": ["FinishReason", "FunctionCallingConfigMode", "ThinkingLevel"],
    },
  },
  {
    id: "@anthropic-ai/sdk",
    pkg: "@anthropic-ai/sdk",
    subpath: "index.mjs",
    version: "0.129.0",
    shim: "src/workers/alphaino/shims/anthropic-sdk.ts",
    allowedImporters: [
      "@earendil-works/pi-ai/dist/api/anthropic-messages.js",
    ],
    expectedImports: {
      "@earendil-works/pi-ai/dist/api/anthropic-messages.js": ["default"],
    },
  },
  {
    id: "openai",
    pkg: "openai",
    subpath: "index.mjs",
    version: "7.59.0",
    shim: "src/workers/alphaino/shims/openai-sdk.ts",
    allowedImporters: [
      "@earendil-works/pi-ai/dist/api/openai-completions.js",
      "@earendil-works/pi-ai/dist/api/openai-responses.js",
    ],
    expectedImports: {
      "@earendil-works/pi-ai/dist/api/openai-completions.js": ["default"],
      "@earendil-works/pi-ai/dist/api/openai-responses.js": ["default"],
    },
  },
]);

function normalizeModulePath(file: string, dir: string): string {
  const slash = file.split(sep).join("/");
  const marker = "/node_modules/";
  const at = slash.lastIndexOf(marker);
  if (at >= 0) return slash.slice(at + marker.length);
  return relative(dir, file).split(sep).join("/");
}

function findPackageRoot(startDir: string, pkg: string): string | undefined {
  const segments = pkg.split("/");
  let current = startDir;
  for (;;) {
    const candidate = join(current, "node_modules", ...segments);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function exportedNames(api: API, file: string): string[] {
  const lease = api.createSourceFile(file, readFileSync(file, "utf8"));
  const names = new Set<string>();
  try {
    for (const stmt of lease.sourceFile.statements) {
      const modifiers = "modifiers" in stmt && Array.isArray(stmt.modifiers) ? stmt.modifiers as readonly { readonly kind: ts.SyntaxKind }[] : undefined;
      const hasExport = modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
      const hasDefault = modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ?? false;
      if (hasDefault) {
        names.add("default");
        continue;
      }
      if (hasExport) {
        if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name) {
          names.add(stmt.name.text);
        } else if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name)) names.add(decl.name.text);
          }
        }
      } else if (ts.isExportDeclaration(stmt)) {
        if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
          for (const spec of stmt.exportClause.elements) names.add(spec.name.text);
        } else {
          names.add("*");
        }
      } else if (ts.isExportAssignment(stmt)) {
        names.add("default");
      }
    }
  } finally {
    lease.dispose();
  }
  return [...names].sort();
}

function importedNamesFor(api: API, file: string, specifier: string): string[] {
  const lease = api.createSourceFile(file, readFileSync(file, "utf8"));
  const names = new Set<string>();
  try {
    for (const stmt of lease.sourceFile.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteralLikeNode(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === specifier) {
        const clause = stmt.importClause;
        if (!clause) continue;
        if (clause.name) names.add("default");
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) names.add("*");
          else {
            for (const el of clause.namedBindings.elements) {
              names.add((el.propertyName ?? el.name).text);
            }
          }
        }
      } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteralLikeNode(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === specifier) {
        if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) names.add((el.propertyName ?? el.name).text);
        } else {
          names.add("*");
        }
      }
    }
  } finally {
    lease.dispose();
  }
  return [...names].sort();
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function resolveUpstreamTarget(rule: WorkerShimRule, resolveDir: string, specifier: string): { pkgRoot: string; target: string } {
  if (specifier.startsWith(".")) {
    const target = resolve(resolveDir, specifier);
    const pkgRoot = findPackageRoot(resolveDir, rule.pkg);
    if (!pkgRoot) throw new Error(`Worker shim ${rule.id}: package ${rule.pkg} not found from ${resolveDir}`);
    const expected = resolve(pkgRoot, rule.subpath);
    if (target !== expected) {
      throw new Error(`Worker shim ${rule.id}: resolved ${target} does not match expected ${expected}`);
    }
    if (!existsSync(target)) throw new Error(`Worker shim ${rule.id}: upstream module not found at ${target}`);
    return { pkgRoot, target };
  }
  const pkgRoot = findPackageRoot(resolveDir, rule.pkg);
  if (!pkgRoot) throw new Error(`Worker shim ${rule.id}: package ${rule.pkg} not found from ${resolveDir}`);
  const target = resolve(pkgRoot, rule.subpath);
  if (!existsSync(target)) throw new Error(`Worker shim ${rule.id}: upstream module not found at ${target}`);
  return { pkgRoot, target };
}

function verifyRule(api: API, rule: WorkerShimRule, dir: string, importer: string, resolveDir: string, specifier: string): string {
  const { pkgRoot, target } = resolveUpstreamTarget(rule, resolveDir, specifier);
  const pkgJson = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")) as { version?: unknown };
  if (pkgJson.version !== rule.version) {
    throw new Error(`Worker shim ${rule.id}: ${rule.pkg} version is ${String(pkgJson.version)}, expected ${rule.version}`);
  }
  const importerRel = normalizeModulePath(importer, dir);
  if (!rule.allowedImporters.includes(importerRel)) {
    throw new Error(`Worker shim ${rule.id}: unexpected importer ${importerRel}`);
  }
  if (rule.expectedExports) {
    const actual = exportedNames(api, target);
    const expected = [...rule.expectedExports].sort();
    if (!sameList(actual, expected)) {
      throw new Error(`Worker shim ${rule.id}: upstream exports changed (expected ${expected.join(", ")}; found ${actual.join(", ")})`);
    }
  }
  if (rule.expectedImports) {
    const expected = [...(rule.expectedImports[importerRel] ?? [])].sort();
    const actual = importedNamesFor(api, importer, specifier);
    if (!sameList(actual, expected)) {
      throw new Error(`Worker shim ${rule.id}: unexpected imports from ${rule.id} in ${importerRel} (expected ${expected.join(", ")}; found ${actual.join(", ")})`);
    }
  }
  const shimPath = resolve(root, rule.shim);
  if (!existsSync(shimPath)) throw new Error(`Worker shim ${rule.id}: replacement file missing at ${shimPath}`);
  return shimPath;
}

function matchRule(specifier: string, resolveDir: string): WorkerShimRule | undefined {
  for (const rule of workerShims) {
    if (specifier === rule.id) return rule;
    if (specifier.startsWith(".")) {
      const resolved = resolve(resolveDir, specifier).split(sep).join("/");
      if (resolved.endsWith("/" + rule.id)) return rule;
    }
  }
  return undefined;
}

function workerShimPlugin(dir: string, matched: Set<string>): Plugin {
  return {
    name: "orbit-worker-shims",
    setup(buildApi) {
      const tsApi = new API();
      buildApi.onEnd(() => {
        tsApi.close();
      });
      buildApi.onLoad({ filter: /[\\/]pi-ai[\\/]dist[\\/]providers[\\/]data[\\/]openrouter\.json$/ }, ({ path }) => {
        const api = "openai-completions";
        const catalogue = JSON.parse(readFileSync(path, "utf8")) as Record<string, Record<string, unknown>>;
        const selected = routerModels.map(id => {
          const key = "chat:" + id, model = catalogue[api]?.[key];
          if (!model) throw new Error("Missing OpenRouter model: " + id);
          return [key, model];
        });
        return { contents: JSON.stringify({ [api]: Object.fromEntries(selected) }), loader: "json" };
      });
      buildApi.onResolve({ filter: /.*/ }, args => {
        if (args.kind === "entry-point") return undefined;
        if (args.path.startsWith("node:") || isBuiltin(args.path)) {
          throw new Error(`Worker bundle cannot import Node builtin ${args.path} from ${normalizeModulePath(args.importer, dir)}`);
        }
        const rule = matchRule(args.path, args.resolveDir);
        if (!rule) return undefined;
        const shimPath = verifyRule(tsApi, rule, dir, args.importer, args.resolveDir, args.path);
        matched.add(rule.id);
        return { path: shimPath };
      });
    },
  };
}

export function workerEntries(dir: string) {
  return globSync("src/workers/*.ts", { cwd: dir }).filter(file => !file.endsWith(".d.ts")).sort();
}

export function bundleInputs(dir: string, changed: string[]) {
  const assets = changed.filter(file => file.startsWith("src/") && (file.endsWith(".css") || file.startsWith("src/workers/")));
  const guides = changed.filter(file => /^\.\.\/\.\.\/docs\/guide\/(?:pages\.json|[^/]+\.(?:md|svg))$/.test(file));
  return [mainEntry, styleEntry, manifest, notices, ...workerEntries(dir).map(file => file.split(sep).join("/")), ...assets, ...guides];
}

function checkPhoneGraph({ inputs }: Metafile) {
  const seen = new Set<string>();
  function visit(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    const input = inputs[file];
    if (!input) throw new Error(`Missing bundle input: ${file}`);
    for (const edge of input.imports) {
      if (edge.kind === "dynamic-import" && layer(file) === "platform" && layer(edge.path) === "desktop") continue;
      if (!edge.external) visit(edge.path);
      else if (desktopPackage(edge.path)) {
        throw new Error(`${file} imports ${edge.path} on the phone path`);
      }
    }
  }
  visit(mainEntry);
}

export async function buildWorkers(dir = root, entries = workerEntries(dir)) {
  if (!entries.length) return { sources: {} as Record<string, string>, metafile: undefined as Metafile | undefined, matchedShims: new Set<string>() };
  const outdir = join(dir, "workers");
  const matchedShims = new Set<string>();
  const result = await build({
    absWorkingDir: dir, entryPoints: entries, bundle: true, platform: "browser", format: "esm",
    outbase: "src/workers", outdir, target: "es2022", charset: "utf8", minify: true, write: false, metafile: true,
    plugins: [workerShimPlugin(dir, matchedShims)],
  });
  for (const [outPath, output] of Object.entries(result.metafile.outputs)) {
    if (output.imports.length > 0) {
      throw new Error(`Worker bundle ${outPath} has external imports: ${output.imports.map(i => i.path).join(", ")}`);
    }
  }
  for (const file of result.outputFiles) {
    const nodeRefs = file.text.match(/["'`]node:[\w/-]+/g);
    if (nodeRefs?.length) {
      throw new Error(`Worker bundle ${basename(file.path)} contains forbidden Node reference: ${nodeRefs[0]}`);
    }
  }
  const sources = Object.fromEntries(result.outputFiles.map(file => [
    relative(outdir, file.path).split(sep).join("/").replace(/\.js$/, ""), file.text,
  ]));
  return { sources, metafile: result.metafile, matchedShims };
}

export function createWorkerBundlePlugin(dir = root) {
  return workerShimPlugin(dir, new Set());
}

export const receiver = "http://127.0.0.1:8411";

function packWorker(source: string) {
  const tables = [PINYIN_TABLE, T2S_SIMP, T2S_TRAD].map(value => ({ value, at: source.indexOf(value) }))
    .filter(table => table.at >= 0).sort((a, b) => a.at - b.at);
  if (!tables.length) return packBytes(source);
  const parts: string[] = [];
  let offset = 0;
  for (const { value, at } of tables) {
    parts.push(packBytes(source.slice(offset, at)), value);
    offset = at + value.length;
  }
  parts.push(packBytes(source.slice(offset)));
  return parts;
}

type InputSizes = Metafile["outputs"][string]["inputs"];

function packMain(source: string, mappings: string, inputs: InputSizes, usage = false) {
  const map = new SourceMap(JSON.parse(mappings));
  const weights = new Map<string, number>();
  let line = 0, start = 0, next = source.indexOf("\n"), total = 0;
  const packed = packTextWithMap(source, usage ? mappings : undefined, (offset, bytes) => {
    while (next >= 0 && next < offset) {
      line++;
      start = next + 1;
      next = source.indexOf("\n", start);
    }
    const entry = map.findEntry(line, offset - start);
    if (!("originalSource" in entry) || !entry.originalSource) return;
    const input = posix.join("dist", entry.originalSource);
    if (!inputs[input]) return;
    weights.set(input, (weights.get(input) ?? 0) + bytes);
    total += bytes;
  });
  const file = Buffer.from(packed.code);
  const saved = Buffer.byteLength(source) - file.length;
  if (saved > 0) {
    for (const [input, weight] of weights) {
      const size = inputs[input]!;
      size.bytesInOutput -= Math.min(size.bytesInOutput, Math.floor(saved * weight / total));
    }
  }
  return { file, map: packed.map };
}

const workerData = "orbit:worker-data";

function workerDataPlugin(dir: string, packed: Record<string, string | string[]>): Plugin {
  return {
    name: "orbit-worker-data",
    setup(api) {
      api.onLoad({ filter: /[/\\]src[/\\]platform[/\\]worker\.ts$/ }, ({ path }) => {
        if (path !== resolve(dir, "src/platform/worker.ts")) return;
        return { loader: "ts", contents: readFileSync(path, "utf8") + `\nimport { ORBIT_WORKERS } from "${workerData}";` };
      });
      api.onResolve({ filter: /^orbit:worker-data$/ }, () => ({ path: "worker-data", namespace: "orbit", sideEffects: false }));
      api.onLoad({ filter: /^worker-data$/, namespace: "orbit" }, () => ({
        contents: "export const ORBIT_WORKERS = " + JSON.stringify(packed),
      }));
    },
  };
}

export async function compileBundle(dir = root, usage = false) {
  const entryPoints = [mainEntry];
  if (existsSync(join(dir, styleEntry))) entryPoints.push(styleEntry);
  const noticeFile = join(dir, notices);
  const bannerJs = existsSync(noticeFile) ? formatBanner(readFileSync(noticeFile, "utf8")) : "";
  const banner = usage || bannerJs ? { js: usage ? "\n" + bannerJs : bannerJs } : undefined;
  const description = readFileSync(join(dir, manifest));
  const version: string = usage ? JSON.parse(description.toString()).version : "";
  if (usage && (typeof version !== "string" || !version)) throw new Error("A usage build needs a manifest version");
  const workers = await buildWorkers(dir);
  const packed = Object.fromEntries(Object.entries(workers.sources).map(([id, source]) =>
    [id, packWorker(source)]));
  const guide = packGuide(resolve(dir, "../.."), { usage });
  const table = join(dir, "src/platform/text-table.ts"), pack = existsSync(table);
  const result = await build({
    inject: pack ? [table] : [], sourcemap: pack || usage ? "external" : false, sourcesContent: usage,
    absWorkingDir: dir, entryPoints, entryNames: "[name]", outdir: "dist", bundle: true, platform: "browser",
    format: "cjs", target: "es2022", charset: "utf8", minify: true, write: false, metafile: true,
    supported: { "dynamic-import": false },
    external: [...hostPackages, "electron", "node:*", ...builtinModules],
    plugins: [workerDataPlugin(dir, packed)],
    define: { ORBIT_GUIDE: JSON.stringify(guide), ORBIT_USAGE: JSON.stringify(usage && { version, to: receiver }) },
    ...(banner ? { banner } : {}),
  });
  checkPhoneGraph(result.metafile);
  const rawMap = usage ? result.outputFiles.find(file => basename(file.path) === "main.js.map") : undefined;
  let usageMap: Uint8Array | undefined = rawMap?.contents;
  const files = new Map([[manifest, description]]);
  for (const output of result.outputFiles) {
    const name = basename(output.path);
    const key = relative(dir, output.path).split(sep).join("/");
    if (name.endsWith(".map")) {
      delete result.metafile.outputs[key];
      continue;
    }
    const meta = result.metafile.outputs[key]!;
    const packedMain = pack && name === "main.js"
      ? packMain(output.text, result.outputFiles.find(item => item.path === output.path + ".map")!.text, meta.inputs, usage)
      : undefined;
    if (packedMain?.map !== undefined) usageMap = Buffer.from(packedMain.map);
    const file = packedMain ? packedMain.file : Buffer.from(output.contents);
    meta.bytes = file.length;
    files.set(name, file);
  }
  const metafiles = workers.metafile ? [result.metafile, workers.metafile] : [result.metafile];
  if (!usage) return { files, metafiles };
  const [{ modules }, { usageBuild }] = await Promise.all([import("../src/modules/index.ts"), import("../src/modules/usage.ts")]);
  if (!usageMap) throw new Error("A usage build needs a source map");
  return { files, metafiles, usage: { build: usageBuild(modules, version), map: usageMap } };
}

export interface PartUsage {
  readonly part: string;
  readonly bytes: number;
  readonly cap: number;
  readonly top: readonly { readonly file: string; readonly bytes: number }[];
}

export function partOfInput(input: string): string {
  const clean = input.split(sep).join("/");
  if (clean === workerData || clean.startsWith("src/workers/")) return "workers";
  if (clean === "<define:ORBIT_GUIDE>") return "guide";
  if (/(?:^|\/)node_modules\//.test(clean)) return "packages";
  if (clean.startsWith("src/contracts/")) return "contracts";
  if (clean.startsWith("src/kernel/")) return "kernel";
  if (clean.startsWith("src/shared/")) return "shared";
  if (clean.startsWith("src/ui/")) return "ui-kit";
  if (clean.startsWith("src/platform/")) return "platform";
  if (clean.startsWith("src/modules/")) {
    const rest = clean.slice("src/modules/".length);
    const slash = rest.indexOf("/");
    return slash >= 0 ? `module:${rest.slice(0, slash)}` : "glue";
  }
  return "glue";
}

export function partOfFile(file: string): string | null {
  const clean = file.split(sep).join("/").replace(/^\.\//, "");
  if (clean === "package.json" || clean === "package-lock.json" || clean === "../../package.json" || clean === "../../package-lock.json") return "packages";
  const rel = clean.startsWith("Obsidian/orbit/") ? clean.slice("Obsidian/orbit/".length) : clean;
  if (!rel.startsWith("src/")) return null;
  return partOfInput(rel);
}

export function measureParts(metafile: Metafile): Map<string, { bytes: number; files: { file: string; bytes: number }[] }> {
  const entry = Object.entries(metafile.outputs).find(([output]) => basename(output) === "main.js");
  if (!entry) throw new Error("Missing main.js in build metafile");
  const measured = new Map<string, { bytes: number; files: { file: string; bytes: number }[] }>();
  for (const [input, info] of Object.entries(entry[1].inputs)) {
    const part = partOfInput(input);
    const bucket = measured.get(part) ?? { bytes: 0, files: [] };
    bucket.bytes += info.bytesInOutput;
    bucket.files.push({ file: input, bytes: info.bytesInOutput });
    measured.set(part, bucket);
  }
  for (const bucket of measured.values()) {
    bucket.files.sort((a, b) => b.bytes - a.bytes || a.file.localeCompare(b.file));
  }
  return measured;
}

export function checkPartCaps(
  metafile: Metafile,
  caps: Readonly<Record<string, number>> = partCaps,
  changed: readonly string[] | null = null,
): PartUsage[] {
  const measured = measureParts(metafile);
  const enforced = changed === null ? null : new Set(changed.map(partOfFile).filter((part): part is string => part !== null));
  const rows: PartUsage[] = [];
  const violations: string[] = [];
  for (const part of [...measured.keys()].sort()) {
    const bucket = measured.get(part)!;
    const cap = caps[part];
    if (cap === undefined) {
      violations.push(`${part}: ${bucket.bytes} bytes (missing cap in scripts/bundle-caps.ts)`);
      continue;
    }
    const top = bucket.files.slice(0, 3);
    rows.push({ part, bytes: bucket.bytes, cap, top });
    if (bucket.bytes > cap && (enforced === null || enforced.has(part))) {
      const largest = top.map(item => `${item.file} (${item.bytes} B)`).join(", ");
      violations.push(`${part}: ${bucket.bytes} bytes exceed its cap of ${cap} bytes; largest: ${largest}`);
    }
  }
  if (violations.length) throw new Error(`Bundle part cap exceeded:\n${violations.join("\n")}`);
  return rows;
}

function changedFromGit(dir: string): string[] | null {
  const repoRoot = resolve(dir, "../..");
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: repoRoot, encoding: "utf8", timeout: 15_000, maxBuffer: 16_000_000, stdio: ["ignore", "pipe", "ignore"],
  });
  let base = "";
  for (const ref of ["core/noon-next", "next"]) {
    try {
      base = git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
      if (base) break;
    } catch {}
  }
  if (!base) return null;
  try {
    const raw = git("diff", "--name-only", "--no-renames", "-z", base, "--")
      + git("ls-files", "--others", "--exclude-standard", "-z");
    const files = raw.split("\0").filter(Boolean).map(file => {
      const clean = file.split(sep).join("/");
      return clean.startsWith("Obsidian/orbit/") ? posix.relative("Obsidian/orbit", clean) : clean;
    });
    return files.length ? files : null;
  } catch {
    return null;
  }
}

function checkBudgets(files: Map<string, Buffer>) {
  for (const [file, data] of files) {
    const budget = budgets.get(file);
    if (!budget) throw new Error(`Unbudgeted build output: ${file}`);
    checkSize(file, data.length, budget);
    if (file === manifest) validateOrbitManifest(JSON.parse(data.toString()));
  }
}

export async function buildPlugin(dir = root, usage = false) {
  const { files } = await compileBundle(dir, usage);
  checkBudgets(files);
  return files;
}

export async function checkPluginReport(
  dir = root,
  usage = false,
  options: { changed?: readonly string[] | null; caps?: Readonly<Record<string, number>> } = {},
) {
  const { files, metafiles } = await compileBundle(dir, usage);
  checkBudgets(files);
  const changed = options.changed === undefined ? changedFromGit(dir) : options.changed;
  const parts = checkPartCaps(metafiles[0]!, options.caps ?? partCaps, changed);
  verifyNotices(dir, metafiles);
  return { files, parts };
}

export async function checkPlugin(
  dir = root,
  usage = false,
  options: { changed?: readonly string[] | null; caps?: Readonly<Record<string, number>> } = {},
) {
  const { files } = await checkPluginReport(dir, usage, options);
  return files;
}

export function writePlugin(dir: string, files: Map<string, Buffer>) {
  mkdirSync(dir, { recursive: true });
  if (readdirSync(dir).length) throw new Error(`Expected an empty output folder: ${dir}`);
  for (const [file, data] of files) writeFileSync(join(dir, file), data, { flag: "wx" });
}

export function writeUsage(folder: string, { build, map }: NonNullable<Awaited<ReturnType<typeof compileBundle>>["usage"]>) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, build.version + ".map"), map);
  writeFileSync(join(folder, build.version + ".json"), JSON.stringify(build) + "\n");
}

export function buildOptions(args: string[]) {
  const { values } = parseArgs({ args, options: {
    out: { type: "string" }, check: { type: "boolean" }, all: { type: "boolean" }, distribution: { type: "string" }, usage: { type: "boolean" },
  } });
  const distribution = values.distribution ?? (values.usage ? "direct" : "community");
  if (distribution !== "direct" && distribution !== "community") throw new Error("Expected --distribution=community or --distribution=direct");
  if (values.usage && distribution !== "direct") throw new Error("--usage is only for direct releases");
  return { ...values, all: values.all ?? false, distribution, usage: values.usage ?? false };
}

if (isEntryPoint(import.meta)) {
  const values = buildOptions(process.argv.slice(2));
  if (values.check) {
    const { files, parts } = await checkPluginReport(root, values.usage, values.all ? { changed: null } : {});
    for (const row of parts) console.log(`${row.part}: ${row.bytes} / ${row.cap} bytes`);
    for (const [file, data] of files) console.log(`${file}: ${data.length} bytes (budget ${budgets.get(file)})`);
  } else {
    const { files, usage } = await compileBundle(root, values.usage);
    checkBudgets(files);
    const out = values.out ?? join(root, "dist");
    if (values.out === undefined) rmSync(out, { recursive: true, force: true });
    writePlugin(out, files);
    if (usage) writeUsage(join(dirname(out), "usage"), usage);
    for (const [file, data] of files) console.log(`${file}: ${data.length} bytes (budget ${budgets.get(file)})`);
  }
}
