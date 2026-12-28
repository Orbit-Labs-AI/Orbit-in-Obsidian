import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { build, type Metafile } from "esbuild";
import { desktopPackage, layer } from "./policy.ts";

const root = resolve(import.meta.dirname, "..");
const budgets = new Map([["main.js", 50_000], ["manifest.json", 2_000], ["styles.css", 10_000]]);
const syncLimit = 5_000_000;

export function checkSize(file: string, bytes: number, budget: number) {
  const limit = Math.min(budget, syncLimit);
  if (bytes > limit) throw new Error(`${file}: ${bytes} bytes exceed the limit of ${limit}`);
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
  visit("src/main.ts");
}

async function workerSources(dir: string) {
  const entryPoints = globSync("src/workers/**/*.ts", { cwd: dir }).filter(path => !path.endsWith(".d.ts")).sort();
  if (!entryPoints.length) return {};
  const outdir = join(dir, "workers");
  const result = await build({
    absWorkingDir: dir, entryPoints, bundle: true, platform: "browser", format: "esm",
    outbase: "src/workers", outdir, target: "es2022", minify: true, write: false,
  });
  return Object.fromEntries(result.outputFiles.map(file => [
    relative(outdir, file.path).split(sep).join("/").replace(/\.js$/, ""), file.text,
  ]));
}

export async function buildPlugin(dir = root) {
  const result = await build({
    absWorkingDir: dir, entryPoints: ["src/main.ts"], bundle: true, platform: "browser",
    format: "cjs", target: "es2022", minify: true, write: false, metafile: true,
    external: ["obsidian", "electron", "node:*", ...builtinModules],
    define: { ORBIT_WORKERS: JSON.stringify(await workerSources(dir)) },
  });
  checkPhoneGraph(result.metafile);
  const [main] = result.outputFiles;
  if (!main || result.outputFiles.length !== 1) throw new Error("Expected one JavaScript bundle");
  const files = new Map([
    ["main.js", Buffer.from(main.contents)],
    ["manifest.json", readFileSync(join(dir, "manifest.json"))],
  ]);
  const css = join(dir, "styles.css");
  if (existsSync(css)) files.set("styles.css", readFileSync(css));
  for (const [file, data] of files) checkSize(file, data.length, budgets.get(file)!);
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
  if (!values.check) writePlugin(values.out || join(root, "dist"), files);
  for (const [file, data] of files) console.log(`${file}: ${data.length} bytes (budget ${budgets.get(file)})`);
}
