import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, posix, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { API } from "typescript/sync";
import { bundleInputs } from "./build.ts";
import { imports, paths } from "./imports.ts";

const testPattern = "test/**/*.test.{ts,mts,cts,js,mjs,cjs}";

function isFile(path: string) {
  try { return statSync(path).isFile(); } catch { return false; }
}

function isDirectory(path: string) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function resolveRequire(dir: string, target: string) {
  const candidates = [
    target, `${target}.js`, `${target}.cjs`, `${target}.json`,
    posix.join(target, "index.js"), posix.join(target, "index.cjs"), posix.join(target, "index.json"),
  ];
  const found = candidates.find(candidate => isFile(join(dir, candidate)));
  return found ? [found] : /\.[cm]?[jt]s$|\.json$/.test(target) ? [target] : candidates;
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

export function affectedTests(dir: string, changed: string[]) {
  if (!changed.length) return [];
  const tests = paths(dir, testPattern);
  const affected = new Set(changed);
  if (["../../package.json", "../../package-lock.json", "package.json", "tsconfig.json", "scripts/test.ts"].some(file => affected.has(file))) return tests;
  const callers = new Map<string, Set<string>>();
  const queue = new Set(tests);
  const api = new API();
  try {
    for (const file of queue) {
      if (!/\.[cm]?[jt]s$/.test(file) || !existsSync(join(dir, file))) continue;
      const dependencies = imports(api, dir, file, true)
        .flatMap(edge => !edge.target ? [] : edge.mode === "require" ? resolveRequire(dir, edge.target) : [edge.target]);
      if (file === "scripts/build.ts") dependencies.push(...bundleInputs(dir, changed));
      for (const target of dependencies) {
        queue.add(target);
        if (!callers.has(target)) callers.set(target, new Set());
        callers.get(target)!.add(file);
      }
    }
  } finally {
    api.close();
  }
  const directories = [...callers.keys()]
    .filter(entry => entry.endsWith("/") || isDirectory(join(dir, entry)))
    .map(entry => [entry, entry === "." ? "" : entry.endsWith("/") ? entry : `${entry}/`] as const);
  for (const file of changed) {
    let tracked = queue.has(file);
    for (const [entry, prefix] of directories) {
      if (prefix ? !file.startsWith(prefix) : file.startsWith("../")) continue;
      affected.add(entry);
      tracked = true;
    }
    if (tracked || !file.startsWith("test/")) continue;
    const snapshot = file.endsWith(".snapshot") && file.slice(0, -".snapshot".length);
    if (snapshot && tests.includes(snapshot)) {
      affected.add(snapshot);
      continue;
    }
    let folder = posix.dirname(file);
    while (folder !== "test" && !tests.some(test => test.startsWith(folder + "/"))) folder = posix.dirname(folder);
    for (const test of tests) if (test.startsWith(folder + "/")) affected.add(test);
  }
  for (const file of affected) {
    for (const caller of callers.get(file) ?? []) affected.add(caller);
  }
  return tests.filter(file => affected.has(file));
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

if (import.meta.main) {
  const dir = resolve(import.meta.dirname, "..");
  const { values, positionals } = parseArgs({
    options: { changed: { type: "boolean" }, base: { type: "string" } }, allowPositionals: true,
  });
  if (values.changed && (!values.base || positionals.length)) throw new Error("Use npm run test:changed -- --base <commit>");
  const files = values.changed ? affectedTests(dir, changes(values.base!)) : namedTests(dir, positionals);
  if (!files.length) console.log("No Orbit tests affected.");
  for (let index = 0; index < files.length; index += 64) {
    const batch = spawnSync(process.execPath, ["--test", "--test-concurrency=2", "--test-timeout=60000", ...files.slice(index, index + 64)],
      { cwd: dir, stdio: "inherit", timeout: 300_000 });
    if (batch.error) console.error(batch.error);
    if (batch.status !== 0) process.exitCode = 1;
  }
}
