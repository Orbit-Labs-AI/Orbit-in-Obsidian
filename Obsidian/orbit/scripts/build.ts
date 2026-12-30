import { isEntryPoint } from "./entry.ts";
import { existsSync, globSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules, isBuiltin } from "node:module";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { build, type Metafile, type Plugin } from "esbuild";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { packGuide } from "./guide-pack.ts";
import { formatBanner, verifyNotices } from "./notices.ts";
import { desktopPackage, hostPackages, layer } from "./policy.ts";
import { validateOrbitManifest } from "./release.ts";
import { routerModels } from "../src/shared/model/routes.ts";

const root = resolve(import.meta.dirname, "..");
const shipped = new Set(["main.js", "manifest.json", "styles.css"]);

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

export function packWorker(source: string) {
  const compressed = gzipSync(source, { level: 9 });
  const pairs = Math.ceil(compressed.length * 8 / 13);
  const alphabet = Array.from({ length: 94 }, (_, i) => i + 33).filter(code => code !== 34 && code !== 39 && code !== 92);
  const header = 2 + alphabet.length;
  if (header + 2 * pairs >= 4 * Math.ceil(compressed.length / 3)) return compressed.toString("base64");
  const packed = Buffer.alloc(header + 2 * pairs);
  packed[0] = 126;
  packed[1] = 48 + Math.floor(pairs * 13 / 8) - compressed.length;
  packed.set(alphabet, 2);
  let value = 0, bits = 0, offset = header;
  for (const byte of compressed) {
    value |= byte << bits;
    bits += 8;
    if (bits >= 13) {
      const pair = value & 8191;
      packed[offset++] = alphabet[pair % 91]!;
      packed[offset++] = alphabet[Math.floor(pair / 91)]!;
      value >>>= 13;
      bits -= 13;
    }
  }
  if (bits) {
    packed[offset++] = alphabet[value % 91]!;
    packed[offset] = alphabet[Math.floor(value / 91)]!;
  }
  return packed.toString("ascii");
}

const workerData = "orbit:worker-data";

function workerDataPlugin(dir: string, packed: Record<string, string>): Plugin {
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

export async function compileBundle(dir = root, { usage, receiver } = buildOptions([])) {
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
  const result = await build({
    sourcemap: usage ? "external" : false, sourcesContent: usage,
    absWorkingDir: dir, entryPoints, entryNames: "[name]", outdir: "dist", bundle: true, platform: "browser",
    format: "cjs", target: "es2022", charset: "utf8", minify: true, write: false, metafile: true,
    supported: { "dynamic-import": false },
    external: [...hostPackages, "electron", "node:*", ...builtinModules],
    plugins: [workerDataPlugin(dir, packed)],
    define: { ORBIT_GUIDE: JSON.stringify(guide), ORBIT_USAGE: JSON.stringify(usage && { version, to: receiver }) },
    ...(banner ? { banner } : {}),
  });
  checkPhoneGraph(result.metafile);
  let usageMap: Uint8Array | undefined;
  const files = new Map([[manifest, description]]);
  for (const output of result.outputFiles) {
    const name = basename(output.path);
    if (name === "main.js.map") { usageMap = output.contents; continue; }
    if (name.endsWith(".map")) continue;
    files.set(name, Buffer.from(output.contents));
  }
  const metafiles = workers.metafile ? [result.metafile, workers.metafile] : [result.metafile];
  if (!usage) return { files, metafiles };
  const [{ modules }, { usageBuild }] = await Promise.all([import("../src/modules/index.ts"), import("../src/modules/usage.ts")]);
  if (!usageMap) throw new Error("A usage build needs a source map");
  return { files, metafiles, usage: { build: usageBuild(modules, version), map: usageMap } };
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

function checkOutputs(files: Map<string, Buffer>) {
  const extra = [...files.keys()].filter(file => !shipped.has(file));
  if (extra.length) throw new Error(`Unexpected build output: ${extra.join(", ")}`);
  const raw = files.get(manifest);
  if (!raw) throw new Error(`Missing build output: ${manifest}`);
  validateOrbitManifest(JSON.parse(raw.toString()));
}

export async function buildPlugin(dir = root, options = buildOptions([])) {
  const { files } = await compileBundle(dir, options);
  checkOutputs(files);
  return files;
}

export async function checkPlugin(dir = root, options = buildOptions([])) {
  const { files, metafiles } = await compileBundle(dir, options);
  checkOutputs(files);
  verifyNotices(dir, metafiles);
  return { files, parts: measureParts(metafiles[0]!) };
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
    out: { type: "string" }, check: { type: "boolean" }, distribution: { type: "string" }, usage: { type: "boolean" }, receiver: { type: "string" },
  } });
  const distribution = values.distribution ?? "community";
  if (distribution !== "direct" && distribution !== "community") throw new Error("Expected --distribution=community or --distribution=direct");
  if (!values.usage && values.receiver === undefined) return { ...values, distribution, usage: false, receiver: undefined };
  if (distribution !== "direct" || !values.usage || !values.receiver) {
    throw new Error("Usage reporting requires --distribution=direct --usage --receiver=HTTPS_URL");
  }
  const output = resolve(values.out ?? join(root, "dist"));
  const metadata = join(dirname(output), "usage");
  if (basename(output).toLowerCase() === "usage" || [output, metadata].some(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())) {
    throw new Error("Keep --out and its sibling usage folder separate and free of links");
  }
  const url = URL.parse(values.receiver);
  if (!url || url.protocol !== "https:" || !/^https:\/\/[^/]/i.test(values.receiver) || /[\s\\?#]/.test(values.receiver)
      || url.username || url.password) {
    throw new Error("--receiver must be an HTTPS base URL without credentials, a query or a fragment");
  }
  return { ...values, distribution, usage: true, receiver: url.href.replace(/\/+$/, "") };
}

if (isEntryPoint(import.meta)) {
  const values = buildOptions(process.argv.slice(2));
  if (values.check) {
    const { files, parts } = await checkPlugin(root, values);
    for (const [part, { bytes }] of [...parts].sort(([a], [b]) => a.localeCompare(b))) console.log(`${part}: ${bytes} bytes`);
    for (const [file, data] of files) console.log(`${file}: ${data.length} bytes`);
  } else {
    const { files, usage } = await compileBundle(root, values);
    checkOutputs(files);
    const out = resolve(values.out ?? join(root, "dist"));
    if (values.out === undefined) rmSync(out, { recursive: true, force: true });
    writePlugin(out, files);
    if (usage) writeUsage(join(dirname(out), "usage"), usage);
    for (const [file, data] of files) console.log(`${file}: ${data.length} bytes`);
  }
}
