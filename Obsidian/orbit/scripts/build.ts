import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { basename, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { runInNewContext } from "node:vm";
import { build, transform, type Metafile, type Plugin } from "esbuild";
import { desktopPackage, hostPackages, layer } from "./policy.ts";

const stripFeatureFields: Plugin = {
  name: "strip-feature-fields",
  setup(b) {
    b.onLoad({ filter: /[/\\]src[/\\]modules[/\\][^/\\]+[/\\]features\.ts$/ }, async ({ path }) => {
      const { code } = await transform(readFileSync(path, "utf8"), { loader: "ts", format: "cjs", target: "es2022" });
      const mod: { exports: Record<string, unknown> } = { exports: {} };
      runInNewContext(code, { exports: mod.exports, module: mod });
      const exported = mod.exports;
      if (!Array.isArray(exported["features"]) || Object.keys(exported).some(k => k !== "features")) {
        throw new Error(`${path}: expected features.ts to export only a features array`);
      }
      const stripped = exported["features"].map(row => {
        if (!row || typeof row !== "object" || Array.isArray(row)) return row;
        const { what: _what, platforms: _platforms, ...rest } = row as Record<string, unknown>;
        return rest;
      });
      return { contents: `export const features = ${JSON.stringify(stripped)};\n`, loader: "js" };
    });
  },
};

const root = resolve(import.meta.dirname, "..");
const budgets = new Map([["main.js", 4_000_000], ["manifest.json", 2_000], ["styles.css", 250_000]]);
const syncLimit = 5_000_000;

export function checkSize(file: string, bytes: number, budget: number) {
  const limit = Math.min(budget, syncLimit);
  if (bytes > limit) throw new Error(`${file}: ${bytes} bytes exceed the limit of ${limit}`);
}

const mainEntry = "src/main.ts";
const styleEntry = "src/ui/styles.css";
const manifest = "manifest.json";
const notices = "THIRD_PARTY_NOTICES.txt";

export function workerEntries(dir: string) {
  return globSync("src/workers/*.ts", { cwd: dir }).filter(file => !file.endsWith(".d.ts")).sort();
}

export function bundleInputs(dir: string, changed: string[]) {
  const assets = changed.filter(file => file.startsWith("src/") && (file.endsWith(".css") || file.startsWith("src/workers/")));
  return [mainEntry, styleEntry, manifest, notices, ...workerEntries(dir).map(file => file.split(sep).join("/")), ...assets];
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

async function workerSources(dir: string) {
  const entryPoints = workerEntries(dir);
  if (!entryPoints.length) return {};
  const outdir = join(dir, "workers");
  const result = await build({
    absWorkingDir: dir, entryPoints, bundle: true, platform: "browser", format: "esm",
    outbase: "src/workers", outdir, target: "es2022", charset: "utf8", minify: true, write: false,
  });
  return Object.fromEntries(result.outputFiles.map(file => [
    relative(outdir, file.path).split(sep).join("/").replace(/\.js$/, ""), file.text,
  ]));
}

export async function buildPlugin(dir = root) {
  const entryPoints = [mainEntry];
  if (existsSync(join(dir, styleEntry))) entryPoints.push(styleEntry);
  const noticeFile = join(dir, notices);
  const banner = existsSync(noticeFile)
    ? { js: `/*!\n${readFileSync(noticeFile, "utf8").replaceAll("*/", "* /").trimEnd()}\n*/` }
    : undefined;
  const result = await build({
    absWorkingDir: dir, entryPoints, entryNames: "[name]", outdir: "dist", bundle: true, platform: "browser",
    format: "cjs", target: "es2022", charset: "utf8", minify: true, write: false, metafile: true,
    supported: { "dynamic-import": false },
    external: [...hostPackages, "electron", "node:*", ...builtinModules],
    plugins: [stripFeatureFields],
    define: { ORBIT_WORKERS: JSON.stringify(await workerSources(dir)) },
    ...(banner ? { banner } : {}),
  });
  checkPhoneGraph(result.metafile);
  const files = new Map([[manifest, readFileSync(join(dir, manifest))]]);
  for (const output of result.outputFiles) files.set(basename(output.path), Buffer.from(output.contents));
  for (const [file, data] of files) {
    const budget = budgets.get(file);
    if (!budget) throw new Error(`Unbudgeted build output: ${file}`);
    checkSize(file, data.length, budget);
  }
  return files;
}

export function writePlugin(dir: string, files: Map<string, Buffer>) {
  mkdirSync(dir, { recursive: true });
  if (readdirSync(dir).length) throw new Error(`Expected an empty output folder: ${dir}`);
  for (const [file, data] of files) writeFileSync(join(dir, file), data, { flag: "wx" });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" }, check: { type: "boolean" } } });
  const files = await buildPlugin();
  if (!values.check) {
    const out = values.out ?? join(root, "dist");
    if (values.out === undefined) rmSync(out, { recursive: true, force: true });
    writePlugin(out, files);
  }
  for (const [file, data] of files) console.log(`${file}: ${data.length} bytes (budget ${budgets.get(file)})`);
}
