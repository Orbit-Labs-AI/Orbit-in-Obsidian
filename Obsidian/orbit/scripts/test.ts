import { isEntryPoint } from "./entry.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { API } from "typescript/sync";
import { bundleInputs } from "./build.ts";
import { imports } from "./imports.ts";
import { discoverTestFiles, namedTests, quickModuleTest } from "./test-files.ts";
import { begin, handOut, isGood, joinShares, keep, kept, report, shares, tell, timesOf, type Round } from "./test-round.ts";
import { runTests, type Verdict } from "./test-run.ts";

export { namedTests };

const globalFiles = new Set(["../../package.json", "../../package-lock.json", "package.json", "tsconfig.json", "scripts/test.ts", "scripts/test-files.ts", "scripts/test-run.ts", "scripts/test-round.ts", "scripts/test-guard.mjs"]);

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

export function selectTests(dir: string, changed: string[], candidates?: string[]): Selection {
  if (!changed.length) return { tests: [], unread: [] };
  const root = realRoot(dir);
  const tests = candidates ?? discoverTestFiles(root);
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
      if (file === "scripts/guide-pack.ts") dependencies.push("skills/");
      if (!candidates && file === "scripts/build.ts") dependencies.push(...bundleInputs(root, changed));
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

const git = (...args: string[]) => execFileSync("git", args, {
  cwd: resolve(import.meta.dirname, "../../.."), encoding: "utf8", timeout: 30_000, maxBuffer: 16_000_000,
});

function changes(base?: string) {
  if (base === undefined) {
    const next = git("for-each-ref", "--format=%(objectname)", "refs/remotes/origin/next").trim();
    if (!next) throw new Error("No origin/next. Specify a comparison commit: npm run test:changed -- --base <commit>");
    base = git("merge-base", next, "HEAD").trim();
  }
  const commit = git("rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim();
  const files = git("diff", "--name-only", "--no-renames", "-z", commit, "--")
    + git("ls-files", "--others", "--exclude-standard", "-z");
  return files.split("\0").filter(Boolean).map(file => posix.relative("Obsidian/orbit", file));
}

function staticChecks() {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Use npm run test:changed for static checks");
  for (const name of ["typecheck", "check:boundaries", "check:settings", "check:registry", "check:docs", "check:budgets", "check:craft"]) {
    const result = spawnSync(process.execPath, [npm, "run", name], {
      cwd: resolve(import.meta.dirname, "../../.."), stdio: "inherit", timeout: 300_000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(1);
  }
}

if (isEntryPoint(import.meta) && process.argv[2] === "--apps") {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: {
        on: { type: "string" }, "at-once": { type: "string", default: "2" }, json: { type: "string" },
        "package-dir": { type: "string" }, shard: { type: "string" },
      },
    });
    const { runApps } = await import("./apps.ts");
    process.exitCode = await runApps(resolve(import.meta.dirname, ".."), {
      atOnce: Number(values["at-once"]), on: values.on, json: values.json,
      packageDir: values["package-dir"], shard: values.shard,
    });
  } catch (error) {
    console.error(error);
    process.exitCode = 2;
  }
} else if (isEntryPoint(import.meta)) {
  const dir = resolve(import.meta.dirname, "..");
  const { values, positionals } = parseArgs({
    options: {
      all: { type: "boolean" }, release: { type: "boolean" },
      distribution: { type: "string" }, usage: { type: "boolean" }, receiver: { type: "string" },
      changed: { type: "boolean" }, base: { type: "string" }, list: { type: "boolean" }, "at-once": { type: "string" }, limit: { type: "string", default: "60" },
      times: { type: "string" }, share: { type: "string" }, on: { type: "string", multiple: true, default: [] }, out: { type: "string" }, lines: { type: "boolean" },
      join: { type: "string", multiple: true }, check: { type: "boolean" },
    },
    allowPositionals: true,
  });
  if (!values.release && (values.distribution !== undefined || values.usage || values.receiver !== undefined)) {
    throw Error("Direct build options belong to test:release");
  }
  if (values.release || (values.all && !positionals.length && !values.changed && !values.join && !values.list && !values.share && !values.lines)) {
    if (values.release && positionals.length !== 1) throw Error("Use npm run test:release -- COMMIT");
    const { everything } = await import("./release-proof.ts");
    process.exit(await everything(positionals[0], values));
  }
  if (values.changed && positionals.length) throw new Error("Use npm run test:changed [-- --base <commit>]");
  const prior = values.times ? kept(values.times).files : [];
  const times = timesOf(prior);
  let files: string[];
  if (values.changed) {
    const changed = changes(values.base);
    if (values.check && !values.list && !values.join) staticChecks();
    const selection = selectTests(dir, changed);
    files = selection.tests;
    if (changed.some(file => /^src\/(?:kernel|contracts|shared|platform)\//.test(file))) {
      const reached = new Set(files);
      files = discoverTestFiles(dir).filter(file => reached.has(file) || quickModuleTest(dir, file, times));
    }
    if (!values.list && selection.unread.length) console.log(`Changed files without a known test reader: ${selection.unread.join(", ")}`);
  } else {
    files = namedTests(dir, positionals);
  }
  if (values.list) {
    for (const file of files) console.log(file);
    process.exit(0);
  }
  if (!files.length) {
    console.log("No Orbit tests affected.");
    process.exit();
  }
  if (values.join) {
    const round = joinShares(values.join.map(kept), files);
    if (values.out) keep(round, values.out);
    console.log(report(round));
    process.exit(isGood(round) ? 0 : 1);
  }
  const [part, of] = (values.share ?? "1/1").split("/").map(Number) as [number, number];
  const history = new Map(prior.map(row => [row.file, row]));
  const chosen = shares(files, times, of)[part - 1];
  if (!chosen) throw new Error("--share takes 1/3, 2/3 or 3/3");
  const began = Date.now(), judged: Verdict[] = [], stop = new AbortController(), { signal } = stop;
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, () => stop.abort(new Error(name)));
  const told = (verdict: Verdict) => {
    judged.push(verdict);
    if (values.lines) tell(verdict);
    else if (verdict.red) console.log(`✖ ${verdict.file}`);
  };
  const atOnce = Number(values["at-once"] ?? Math.max(2, availableParallelism() >> 2)), limit = Number(values.limit) * 1000;
  if (values.lines) begin();
  const { jobs, unjudged } = values.on.length
    ? await handOut(dir, chosen, { on: values.on, times, args: ["--at-once", String(atOnce), "--limit", values.limit], signal, told })
    : { jobs: [], unjudged: await runTests(dir, chosen, { atOnce, limit, signal, told, history }) };
  const round: Round = { at: new Date(began).toISOString(), seconds: Math.round((Date.now() - began) / 1000), jobs, files: judged, unjudged };
  if (values.out) keep({ commit: git("rev-parse", "HEAD").trim(), clean: !git("status", "--porcelain", "--untracked-files=no"), ...round }, values.out);
  if (!values.lines) console.log(report(round));
  process.exitCode = isGood(round) ? 0 : 1;
}
