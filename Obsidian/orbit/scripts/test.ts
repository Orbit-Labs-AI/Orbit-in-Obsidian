import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, posix, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { API } from "typescript/sync";
import { bundleInputs } from "./build.ts";
import { imports, paths } from "./imports.ts";

const testPattern = "test/**/*.test.ts";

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
  const tests = paths(dir, testPattern);
  const affected = new Set(changed);
  if (["../../package.json", "../../package-lock.json", "package.json", "tsconfig.json", "scripts/test.ts"].some(file => affected.has(file))) return tests;
  if (!changed.some(file => !file.startsWith("../") && !file.endsWith(".md"))) return [];
  const callers = new Map<string, Set<string>>();
  const queue = new Set(tests);
  const api = new API();
  try {
    for (const file of queue) {
      if (!file.endsWith(".ts") || file.startsWith("../") || !existsSync(join(dir, file))) continue;
      const dependencies = imports(api, dir, file).map(edge => edge.target);
      if (file === "scripts/build.ts") dependencies.push(...bundleInputs(dir, changed));
      for (const target of dependencies) {
        if (!target) continue;
        queue.add(target);
        if (!callers.has(target)) callers.set(target, new Set());
        callers.get(target)!.add(file);
      }
    }
  } finally {
    api.close();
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
    execFileSync(process.execPath, ["--test", "--test-concurrency=2", "--test-timeout=60000", ...files.slice(index, index + 64)],
      { cwd: dir, stdio: "inherit", timeout: 300_000 });
  }
}
