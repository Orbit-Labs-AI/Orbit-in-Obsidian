import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { API } from "typescript/sync";
import { bundleInputs } from "./build.ts";
import { imports, paths } from "./imports.ts";

const testPattern = "test/**/*.test.{ts,mts,cts,js,mjs,cjs}";
const globalFiles = new Set(["../../package.json", "../../package-lock.json", "package.json", "tsconfig.json", "scripts/test.ts"]);

export type Selection = { tests: string[]; unread: string[] };

function isFile(path: string) {
  try { return statSync(path).isFile(); } catch { return false; }
}

function isDirectory(path: string) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function realRoot(dir: string) {
  try { return realpathSync(dir); } catch { return resolve(dir); }
}

function resolveRequire(
  root: string,
  importer: string,
  specifier: string,
  deleted: readonly (readonly [string, string])[],
) {
  const importerAbs = join(root, importer);
  const targets: string[] = [];
  const pathCache = (Module as unknown as { _pathCache?: Record<string, string> })._pathCache;
  if (pathCache) delete pathCache[`${specifier}\0${dirname(importerAbs)}`];
  try {
    const resolved = createRequire(importerAbs).resolve(specifier);
    targets.push(relative(root, resolved).split(sep).join("/"));
  } catch {
  }
  const baseAbs = resolve(dirname(importerAbs), specifier);
  const pkg = join(baseAbs, "package.json");
  if (isFile(pkg)) targets.push(relative(root, pkg).split(sep).join("/"));
  const basePrefix = baseAbs.endsWith(sep) ? baseAbs : baseAbs + sep;
  const dirOnly = specifier.endsWith("/");
  for (const [file, abs] of deleted) {
    if (abs === baseAbs || abs.startsWith(basePrefix)
      || (!dirOnly && (abs === `${baseAbs}.js` || abs === `${baseAbs}.json` || abs === `${baseAbs}.node`))) {
      targets.push(file);
    }
  }
  return targets;
}

function enclosingTests(tests: readonly string[], start: string, floor = "test") {
  let folder = start;
  while (folder !== floor && folder.startsWith(floor + "/") && !tests.some(test => test.startsWith(folder + "/"))) {
    folder = posix.dirname(folder);
  }
  return tests.filter(test => test.startsWith(folder + "/"));
}

function mirroredFloor(file: string) {
  const parts = file.split("/");
  if (parts[0] !== "src" || parts.length < 3) return;
  if (parts[1] === "modules") return parts.length >= 4 ? `test/modules/${parts[2]}` : undefined;
  return `test/${parts[1]}`;
}

export function namedTests(dir: string, filters: string[]) {
  const tests = paths(dir, testPattern);
  if (!filters.length) return tests;
  const selected = new Set<string>();
  for (const filter of filters) {
    const name = filter.split(sep).join("/");
    const exact = tests.find(file => file === name || resolve(filter) === join(dir, file));
    const matches = exact ? [exact] : tests.filter(file => file.includes(name));
    if (!matches.length) throw new Error(`No test matches ${filter}`);
    for (const file of matches) selected.add(file);
  }
  return tests.filter(file => selected.has(file));
}

export function selectTests(dir: string, changed: string[]): Selection {
  if (!changed.length) return { tests: [], unread: [] };
  const root = realRoot(dir);
  const tests = paths(root, testPattern);
  const testSet = new Set(tests);
  const affected = new Set(changed);
  if (changed.some(file => globalFiles.has(file))) return { tests, unread: [] };
  const deleted = changed
    .filter(file => !existsSync(resolve(root, file)))
    .map(file => [file, resolve(root, file)] as const);
  const callers = new Map<string, Set<string>>();
  const urlTargets = new Set<string>();
  const queue = new Set(tests);
  const api = new API();
  try {
    for (const file of queue) {
      if (!/\.[cm]?[jt]s$/.test(file) || !isFile(join(root, file))) continue;
      const dependencies: string[] = [];
      for (const edge of imports(api, root, file, true)) {
        if (edge.mode === "url") {
          if (edge.target) {
            urlTargets.add(edge.target);
            dependencies.push(edge.target);
          } else if (!edge.name) {
            const folder = posix.dirname(file);
            const target = folder === "." ? "." : `${folder}/`;
            urlTargets.add(target);
            dependencies.push(target);
          }
        } else if (edge.mode === "require" && edge.name.startsWith(".")) {
          dependencies.push(...resolveRequire(root, file, edge.name, deleted));
        } else if (edge.target) {
          dependencies.push(edge.target);
        }
      }
      if (file === "scripts/build.ts") dependencies.push(...bundleInputs(root, changed));
      for (const target of dependencies) {
        queue.add(target);
        if (!callers.has(target)) callers.set(target, new Set());
        callers.get(target)!.add(file);
      }
    }
  } finally {
    api.close();
  }
  const directories: [string, string, string][] = [];
  for (const entry of callers.keys()) {
    const abs = resolve(root, entry);
    if (entry.endsWith("/") || isDirectory(abs) || (urlTargets.has(entry) && !existsSync(abs))) {
      directories.push([entry, abs, abs.endsWith(sep) ? abs : abs + sep]);
    }
  }
  const unread: string[] = [];
  for (const file of changed) {
    let tracked = queue.has(file);
    const abs = resolve(root, file);
    for (const [entry, entryAbs, prefix] of directories) {
      if (abs === entryAbs || abs.startsWith(prefix)) {
        affected.add(entry);
        tracked = true;
      }
    }
    const snapshot = file.endsWith(".snapshot") ? file.slice(0, -".snapshot".length) : "";
    if (snapshot && testSet.has(snapshot)) {
      affected.add(snapshot);
      tracked = true;
    }
    if (tracked) continue;
    unread.push(file);
    if (file.startsWith("test/")) {
      for (const test of enclosingTests(tests, posix.dirname(file))) affected.add(test);
    } else if (file.startsWith("scripts/")) {
      for (const test of enclosingTests(tests, "test/build")) affected.add(test);
    } else if (file.startsWith("src/")) {
      const floor = mirroredFloor(file);
      if (floor) {
        const start = posix.dirname("test/" + file.slice("src/".length));
        for (const test of enclosingTests(tests, start, floor)) affected.add(test);
      }
    }
  }
  for (const file of affected) {
    for (const caller of callers.get(file) ?? []) affected.add(caller);
  }
  return { tests: tests.filter(file => affected.has(file)), unread };
}

export function affectedTests(dir: string, changed: string[]) {
  return selectTests(dir, changed).tests;
}

function changes(base: string) {
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: resolve(import.meta.dirname, "../../.."), encoding: "utf8", timeout: 30_000, maxBuffer: 16_000_000,
  });
  const commit = git("rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim();
  const files = git("diff", "--name-only", "--no-renames", "-z", commit, "--")
    + git("ls-files", "--others", "--exclude-standard", "-z");
  return files.split("\0").filter(Boolean).map(file => posix.relative("Obsidian/orbit", file));
}

if (import.meta.main && process.argv[2] === "--apps") {
  try {
    const { values } = parseArgs({ args: process.argv.slice(3), options: { "at-once": { type: "string", default: "2" }, json: { type: "string" } } });
    const { runApps } = await import("./apps.ts");
    process.exitCode = await runApps(resolve(import.meta.dirname, ".."), { atOnce: Number(values["at-once"]), json: values.json });
  } catch (error) {
    console.error(error);
    process.exitCode = 2;
  }
} else if (import.meta.main) {
  const dir = resolve(import.meta.dirname, "..");
  const { values, positionals } = parseArgs({
    options: { changed: { type: "boolean" }, base: { type: "string" } }, allowPositionals: true,
  });
  if (values.changed && (!values.base || positionals.length)) throw new Error("Use npm run test:changed -- --base <commit>");
  let files: string[];
  if (values.changed) {
    const selection = selectTests(dir, changes(values.base!));
    files = selection.tests;
    if (selection.unread.length) console.log(`Changed files without a known test reader: ${selection.unread.join(", ")}`);
  } else {
    files = namedTests(dir, positionals);
  }
  if (!files.length) console.log("No Orbit tests affected.");
  for (let index = 0; index < files.length; index += 64) {
    const batch = spawnSync(process.execPath, ["--test", "--test-concurrency=2", "--test-timeout=60000", ...files.slice(index, index + 64)],
      { cwd: dir, stdio: "inherit", timeout: 300_000 });
    if (batch.error) console.error(batch.error);
    if (batch.status !== 0) process.exitCode = 1;
  }
}
