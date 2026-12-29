import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { discoverTestFiles } from "../Obsidian/orbit/scripts/test-files.ts";
import { checkRange, checkTitle } from "./repo-check.mjs";
import { checkProvenance } from "./provenance-guard.mjs";
import { checkLicenses, hostedTestGroups, PACKAGE_TEST_GROUPS, partitionLegacyTests, partitionPackageTests, plan } from "./ci-plan.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 30000 });
const names = value => value.split("\0").filter(Boolean);
const GROUP_MODES = ["full", "changed"];
const LINUX_PARTS = Array.from({ length: 18 }, (_, i) => String(i + 1));
const legacyGroup = /^legacy-([1-9]\d*)$/;
const commandTimeout = 540_000;

function checkGroup(group, push) {
  if (push) {
    if (!LINUX_PARTS.includes(group)) throw new Error(`Unknown Linux part: ${group}`);
    return;
  }
  if (!PACKAGE_TEST_GROUPS.includes(group) && !legacyGroup.test(group)) {
    throw new Error(`Unknown package test group: ${group || "(missing)"} (expected ${PACKAGE_TEST_GROUPS.join(", ")} or legacy-N)`);
  }
}

export function testAnnotations(output) {
  const annotations = new Set();
  const lines = stripVTControlCharacters(output).replaceAll("\\", "/");
  for (const [, path, line, col] of lines.matchAll(/^test at ((?:test|Obsidian|scripts)\/[\w./ -]+):([1-9]\d*):([1-9]\d*)\r?$/gm)) {
    if (path.split("/").includes("..")) continue;
    const file = path.startsWith("test/") ? "Obsidian/orbit/" + path : path;
    annotations.add(`::error file=${file},line=${line},col=${col}::Test failed at ${file}:${line}`);
  }
  return [...annotations];
}

function runCommand(program, args, env) {
  console.log(">", program, ...args);
  const hostedTest = process.env.GITHUB_ACTIONS === "true" && args.some(arg => ["test", "test:changed", "--test"].includes(arg));
  const options = { timeout: commandTimeout, stdio: "inherit", env };
  if (!hostedTest) return execFileSync(program, args, options);
  try {
    const output = execFileSync(program, args, { ...options, stdio: ["ignore", "pipe", "inherit"], maxBuffer: 32 * 1024 * 1024 });
    process.stdout.write(output);
  } catch (error) {
    if (error.stdout) {
      process.stdout.write(error.stdout);
      for (const annotation of testAnnotations(error.stdout.toString())) console.error(annotation);
    }
    throw error;
  }
}

function run(program, ...args) {
  return runCommand(program, args, process.env);
}

function runWithEnv(extraEnv, program, ...args) {
  return runCommand(program, args, { ...process.env, ...extraEnv });
}

function npm(...args) {
  if (process.platform === "win32") {
    const cli = join(process.execPath, "../node_modules/npm/bin/npm-cli.js");
    run(process.execPath, cli, ...args);
  } else run("npm", ...args);
}

export function fingerprints(dir) {
  const result = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error(`Not a regular output file: ${entry.name}`);
    const path = join(entry.parentPath, entry.name);
    result[relative(dir, path).split(sep).join("/")] = hash("sha256", readFileSync(path));
  }
  if (!Object.keys(result).length) throw new Error("Build produced no files");
  return result;
}

export function reproduce(build) {
  const dir = mkdtempSync(join(tmpdir(), "orbit-reproduce-"));
  try {
    const outputs = ["first", "second"].map(name => {
      const out = join(dir, name);
      build(out);
      return fingerprints(out);
    });
    assert.deepEqual(outputs[0], outputs[1], "Build output changed between clean directories");
    console.log("Reproduced", Object.keys(outputs[0]).length, "files");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function discoverPackageTests(dir = "Obsidian/orbit") {
  return discoverTestFiles(dir);
}

export function discoverAffectedPackageTests(base, execPath = process.execPath) {
  const output = execFileSync(
    execPath,
    ["Obsidian/orbit/scripts/test.ts", "--changed", "--base", base, "--list"],
    { encoding: "utf8", timeout: 60000, maxBuffer: 16_000_000 }
  );
  return output.split(/\r?\n/).map(line => line.trim()).filter(Boolean).sort();
}

export function packageTestArgs(job, base) {
  return job.fullTests ? ["test"] : ["run", "test:changed", "--", "--base", base];
}

export function checkLineEndings(execGit = git, log = console.log) {
  const entries = names(execGit("ls-files", "--eol", "-z"));
  if (!entries.length) throw new Error("No tracked files returned by git ls-files --eol");
  const errors = [];
  let lf = 0;
  let crlf = 0;
  let none = 0;
  for (const entry of entries) {
    const match = entry.match(/^i\/(\S+)\s+w\/(\S+)\s+attr\/([^\t]*)\t(.+)$/);
    if (!match) {
      errors.push(`Unparsed git ls-files --eol entry: ${entry}`);
      continue;
    }
    const [, , worktreeEol, rawAttrs, file] = match;
    const attrs = rawAttrs.trim().split(/\s+/).filter(Boolean);
    const hasLf = attrs.includes("eol=lf");
    const hasCrlf = attrs.includes("eol=crlf");
    const isBinary = attrs.includes("-text") || attrs.includes("binary");
    if (worktreeEol === "lf") lf++;
    else if (worktreeEol === "crlf") crlf++;
    else if (worktreeEol === "none") none++;
    if (/\.(?:[cm]?ts|md|jsonl)$/.test(file) && !hasLf && !hasCrlf && !isBinary) {
      errors.push(`${file}: missing explicit .gitattributes eol rule`);
    }
    if (hasLf && worktreeEol !== "lf" && worktreeEol !== "none") {
      errors.push(`${file}: expected LF worktree line endings (eol=lf), got w/${worktreeEol}`);
    }
    if (hasCrlf && worktreeEol !== "crlf" && worktreeEol !== "none") {
      errors.push(`${file}: expected CRLF worktree line endings (eol=crlf), got w/${worktreeEol}`);
    }
  }
  if (errors.length) {
    const extra = errors.length > 20 ? `\n... and ${errors.length - 20} more` : "";
    throw new Error(`Line ending check failed:\n${errors.slice(0, 20).join("\n")}${extra}`);
  }
  log(`Line endings: ${lf} lf, ${crlf} crlf, ${none} empty (${entries.length} tracked files)`);
  return { total: entries.length, lf, crlf, none };
}

export function packageGroupArgs(group, packageTests) {
  if (!PACKAGE_TEST_GROUPS.includes(group)) {
    throw new Error(`Unknown package test group: ${group} (expected ${PACKAGE_TEST_GROUPS.join(", ")})`);
  }
  const files = partitionPackageTests(packageTests)[group];
  return files.length ? ["test", "--", ...files] : null;
}

export function parseCli(argv, env = process.env) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { phase: { type: "string" }, mode: { type: "string" }, ledger: { type: "string" } },
    allowPositionals: true
  });
  if (positionals.length > 1) {
    throw new Error("Usage: node scripts/ci.mjs [--phase fast|changed|windows|daily|coverage|group:<name>|group] [--mode full|changed] [--ledger FILE] [ref]");
  }
  const ref = positionals[0] ?? env.PR_BASE ?? "origin/next";
  let ledgerPath;
  if (values.ledger !== undefined) {
    if (!values.ledger.trim()) throw new Error("--ledger requires a non-empty file path");
    ledgerPath = values.ledger;
  } else if (env.ORBIT_PROVENANCE_LEDGER?.trim()) {
    ledgerPath = env.ORBIT_PROVENANCE_LEDGER;
  }
  const withLedger = result => ledgerPath !== undefined ? { ...result, ledgerPath } : result;
  const raw = values.phase ?? "all";
  if (raw === "all" || raw === "fast") {
    if (values.mode) throw new Error("--mode is only valid with --phase group");
    return withLedger({ ref, phase: raw, group: null, mode: null });
  }
  if (raw === "changed" || raw === "windows" || raw === "daily" || raw === "coverage") {
    if (values.mode) throw new Error("--mode is only valid with --phase group");
    if (ledgerPath !== undefined) throw new Error("--ledger is only valid with --phase all or fast");
    return { ref, phase: raw, group: null, mode: null };
  }
  if (raw === "group" || raw.startsWith("group:")) {
    if (ledgerPath !== undefined) throw new Error("--ledger is only valid with --phase all or fast");
    const group = raw === "group" ? (env.CI_TEST_GROUP ?? "") : raw.slice("group:".length);
    checkGroup(group, env.GITHUB_EVENT_NAME === "push");
    const mode = values.mode ?? (env.CI_TEST_MODE || "full");
    if (!GROUP_MODES.includes(mode)) {
      throw new Error(`Unknown package test mode: ${mode} (expected ${GROUP_MODES.join(", ")})`);
    }
    return { ref, phase: "group", group, mode };
  }
  throw new Error(`Unknown phase: ${raw} (expected all, fast, changed, windows, daily, coverage, or group:<name>)`);
}

function collectAffectedPackageTests(base, job, selectAffected, readPackageTests) {
  const selected = new Set(selectAffected(base));
  if (job.registryTests) {
    for (const file of readPackageTests()) {
      if (file.startsWith("test/registry/")) selected.add(file);
    }
  }
  return [...selected].sort();
}

export function verify(ref, io = {}) {
  const execGit = io.git ?? git;
  const read = io.read ?? (file => readFileSync(file, "utf8"));
  const readJson = file => JSON.parse(read(file));
  const execRun = io.run ?? run;
  const execRunWithEnv = io.runWithEnv ?? runWithEnv;
  const execNpm = io.npm ?? npm;
  const execReproduce = io.reproduce ?? reproduce;
  const verifyTitle = io.checkTitle ?? checkTitle;
  const verifyRange = io.checkRange ?? checkRange;
  const verifyLicenses = io.checkLicenses ?? checkLicenses;
  const verifyLineEndings = io.checkLineEndings ?? checkLineEndings;
  const readPackageTests = io.discoverPackageTests ?? (() => discoverPackageTests("Obsidian/orbit"));
  const env = io.env ?? process.env;
  const log = io.log ?? console.log;
  const execPath = io.execPath ?? process.execPath;
  const selectAffected = io.selectPackageTests ?? (base => discoverAffectedPackageTests(base, execPath));
  const push = env.GITHUB_EVENT_NAME === "push";
  const baseline = push && /^0{40}$/.test(ref);
  const changes = () => {
    const base = push ? (baseline ? "HEAD^1" : ref) : execGit("merge-base", ref, "HEAD").trim();
    const files = names(execGit("ls-files", "-z"));
    const changed = names(execGit("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"));
    return { base, files, changed };
  };
  const runShard = (shards, index) => {
    const files = shards[index];
    if (!files) throw new Error(`No legacy shard ${index + 1} of ${shards.length}`);
    const label = `Legacy shard ${index + 1}/${shards.length}`;
    log(`${label}: ${files.length} files (timeout ${commandTimeout / 1000}s)`);
    execRun(execPath, "--test", "--test-timeout=60000", "--test-concurrency=2", ...files);
    log(`${label} passed`);
  };
  const runShards = shards => shards.forEach((_, i) => runShard(shards, i));
  const phase = io.phase ?? "all";
  const group = io.group ?? null;
  const mode = io.mode ?? "full";
  const writeOutput = io.writeOutput ?? ((key, value) => {
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
  });

  if (!["all", "fast", "changed", "windows", "daily", "coverage", "group"].includes(phase)) {
    throw new Error(`Unknown phase: ${phase}`);
  }
  if (io.ledgerPath !== undefined && (typeof io.ledgerPath !== "string" || !io.ledgerPath.trim())) {
    throw new Error("--ledger requires a non-empty file path");
  }
  const provenanceLedger = io.ledgerPath !== undefined
    ? io.ledgerPath
    : (env.ORBIT_PROVENANCE_LEDGER?.trim() ? env.ORBIT_PROVENANCE_LEDGER : undefined);
  const provenancePhase = phase === "all" || phase === "fast";
  if (provenanceLedger !== undefined && !provenancePhase) {
    throw new Error("--ledger is only valid with --phase all or fast");
  }

  if (phase === "coverage") {
    const dir = env.CI_ROUND_DIR;
    if (!dir) throw new Error("Missing CI_ROUND_DIR");
    const sha = execGit("rev-parse", "HEAD").trim();
    const manifests = LINUX_PARTS.map(part => join(dir, `orbit-linux-${sha}-${part}`, "round.json"));
    for (const file of manifests) {
      let round;
      try {
        round = readJson(file);
      } catch (error) {
        throw new Error(`Incomplete coverage for ${sha}: cannot read ${file}`, { cause: error });
      }
      if (round.commit !== sha || round.clean !== true) throw new Error(`Incomplete coverage for ${sha}: wrong or dirty revision in ${file}`);
      const failures = round.files.flatMap(row => (row.red ?? []).map(error => `test at ${error.at}`));
      for (const annotation of testAnnotations(failures.join("\n"))) log(annotation);
    }
    if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    execNpm("test", "--", ...manifests.flatMap(file => ["--join", file]), "--out", join(dir, "joined"));
    return;
  }

  if (phase === "group") {
    checkGroup(group, push);
    if (!GROUP_MODES.includes(mode)) {
      throw new Error(`Unknown package test mode: ${mode} (expected ${GROUP_MODES.join(", ")})`);
    }
    if (push && mode !== "full") throw new Error("Linux parts only support full rounds");
    if (push && !env.CI_ROUND_OUT) throw new Error("Missing CI_ROUND_OUT");
    if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    if (push) {
      const { files, changed } = changes();
      const shards = partitionLegacyTests(plan(files, changed, read, { baseline }).tests);
      execNpm("test", "--", "--share", `${group}/${LINUX_PARTS.length}`, "--out", env.CI_ROUND_OUT);
      for (let i = LINUX_PARTS.indexOf(group); i < shards.length; i += LINUX_PARTS.length) runShard(shards, i);
      return;
    }
    let pool;
    const legacy = legacyGroup.exec(group);
    if (legacy || mode === "changed") {
      const { base, files, changed } = changes();
      const job = plan(files, changed, read, { baseline });
      if (legacy) {
        runShard(partitionLegacyTests(job.tests), Number(legacy[1]) - 1);
        return;
      }
      pool = job.scripts ? collectAffectedPackageTests(base, job, selectAffected, readPackageTests) : [];
    } else {
      pool = readPackageTests();
      if (!pool.length) throw new Error("No package tests discovered in Obsidian/orbit");
    }
    const args = packageGroupArgs(group, pool);
    if (args) {
      log(`Package test group ${group} (${mode}): ${args.length - 2} files`);
      execNpm(...args);
    } else {
      log(`Package test group ${group} (${mode}): 0 files`);
    }
    return;
  }

  if (phase === "daily") {
    verifyLineEndings(execGit, log);
    const files = names(execGit("ls-files", "-z"));
    const manifests = files.filter(file => /(?:^|\/)package\.json$/.test(file)).map(file => [file, readJson(file)]);
    verifyLicenses(manifests, files.includes("package-lock.json") ? readJson("package-lock.json") : null);
    if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    execNpm("run", "check:docs");
    execNpm("run", "check:registry");
    execNpm("run", "typecheck");
    execNpm("run", "check:boundaries");
    execNpm("run", "check:budgets");
    const scriptTests = files.filter(file => /^scripts\/.*\.test\.[cm]?[jt]s$/.test(file)).sort();
    runShards(partitionLegacyTests(scriptTests));
    execRunWithEnv({ ORBIT_RACE_COUNT: "2000" }, execPath, "--test", "Obsidian/orbit/test/kernel/races/histories.test.ts");
    return;
  }

  const { base, files, changed } = changes();

  if (phase === "changed") {
    const job = plan(files, changed, read);
    if (job.scripts) {
      if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
      const affected = collectAffectedPackageTests(base, job, selectAffected, readPackageTests);
      const split = hostedTestGroups(affected, false);
      if (split.length) {
        for (const name of split) {
          const args = packageGroupArgs(name, affected);
          if (args) execNpm(...args);
        }
      } else {
        execNpm("run", "test:changed", "--", "--base", base);
        if (job.registryTests) execNpm("test", "--", "test/registry/");
      }
    }
    return;
  }

  if (phase === "windows") {
    verifyLineEndings(execGit, log);
    const job = plan(files, changed, read);
    log("Base", base, "|", changed.length, "changed paths;", job.reasons.join("; "));
    for (const file of changed.filter(file => files.includes(file) && /\.[cm]?js$/.test(file))) {
      execRun(execPath, "--check", file);
    }
    if (job.scripts || job.docs || job.registry || job.windowsChecks) {
      if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
      if (job.registry) execNpm("run", "check:registry");
      if (job.scripts || job.windowsChecks) {
        execNpm("run", "typecheck");
        execNpm("run", "check:boundaries");
        execNpm("run", "check:budgets");
        if (job.windowsChecks || job.fullTests) {
          const platformTests = readPackageTests().filter(file => file.startsWith("test/platform/"));
          if (!platformTests.length) throw new Error("No platform tests discovered in Obsidian/orbit");
          log(`Windows targeted platform tests: ${platformTests.length} files`);
          execNpm("test", "--", ...platformTests);
        } else {
          execNpm("run", "test:changed", "--", "--base", base);
          if (job.registryTests) execNpm("test", "--", "test/registry/");
        }
      }
    }
    runShards(partitionLegacyTests(job.tests));
    return;
  }

  if (push) {
    verifyRange(base, "HEAD");
  } else {
    const headRef = env.PR_HEAD || "HEAD";
    const rangeBase = headRef === "HEAD" ? base : execGit("merge-base", ref, headRef).trim();
    verifyTitle(env.PR_TITLE ?? execGit("log", "-1", "--no-merges", "--format=%s").trim());
    verifyRange(rangeBase, headRef);
  }
  const manifests = files.filter(file => /(?:^|\/)package\.json$/.test(file)).map(file => [file, readJson(file)]);
  verifyLicenses(manifests, files.includes("package-lock.json") ? readJson("package-lock.json") : null);
  if (provenancePhase) {
    if (provenanceLedger !== undefined && (!existsSync(provenanceLedger) || !statSync(provenanceLedger).isFile())) {
      throw new Error(`Ledger file not found: ${provenanceLedger}`);
    }
    const result = (io.checkProvenance ?? checkProvenance)(provenanceLedger !== undefined ? { ledgerPath: provenanceLedger } : undefined);
    if (!result.ok) throw new Error(`Provenance check failed:\n${result.errors.join("\n")}`);
  }
  const hostedRound = phase === "fast" && push;
  const job = plan(files, changed, read, { baseline, hostedRound });
  log("Base", base, "|", changed.length, "changed paths;", job.reasons.join("; "));
  if (job.docs) log("Documentation: npm run check:docs");
  if (job.registry) log("Registry: npm run check:registry");
  if (job.scripts) {
    log(
      job.fullTests
        ? (phase === "fast"
          ? "Package scripts, manifests, lockfile or TypeScript config changed: type, boundary, build and budget checks (full tests run in parallel groups)"
          : "Package scripts, manifests, lockfile or TypeScript config changed: type, boundary, build, budget and full package test groups")
        : "Package source or CI changed: type, boundary, build, budget and affected-test scripts"
    );
  }
  for (const file of changed.filter(file => files.includes(file) && /\.[cm]?js$/.test(file))) {
    execRun(execPath, "--check", file);
  }
  if (job.oldBuild) {
    execRun(execPath, job.oldBuild, "--check");
    execReproduce(out => execRun(execPath, job.oldBuild, "--out", out));
  }
  let testGroups = hostedRound ? LINUX_PARTS : [];
  let testMode = hostedRound ? "full" : "inline";
  if (job.scripts || job.docs || job.registry) {
    if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    if (job.docs) execNpm("run", "check:docs");
    if (job.registry) execNpm("run", "check:registry");
    if (job.scripts) {
      execNpm("run", "typecheck");
      execNpm("run", "check:boundaries");
      execNpm("run", "check:craft");
      execReproduce(out => execNpm("run", "build", "--", "--out", out));
      execNpm("run", "check:budgets");
      if (hostedRound) {
        log(`Full Linux round in ${LINUX_PARTS.length} parts`);
      } else if (!job.fullTests) {
        const affected = collectAffectedPackageTests(base, job, selectAffected, readPackageTests);
        const split = hostedTestGroups(affected, false);
        if (phase === "fast" && split.length) {
          testGroups = split;
          testMode = "changed";
          log(`Affected package tests split across parallel groups: ${split.join(", ")}`);
        } else if (split.length) {
          for (const name of split) {
            const args = packageGroupArgs(name, affected);
            if (args) execNpm(...args);
          }
        } else {
          execNpm("run", "test:changed", "--", "--base", base);
          if (job.registryTests) execNpm("test", "--", "test/registry/");
        }
      } else if (phase === "fast") {
        testGroups = hostedTestGroups([], true);
        testMode = "full";
      } else if (phase === "all") {
        const allPackageTests = readPackageTests();
        if (!allPackageTests.length) throw new Error("No package tests discovered in Obsidian/orbit");
        for (const name of PACKAGE_TEST_GROUPS) {
          const args = packageGroupArgs(name, allPackageTests);
          if (args) execNpm(...args);
        }
      }
    }
  }
  const shards = hostedRound ? [] : partitionLegacyTests(job.tests);
  if (phase === "fast" && shards.length > 1) {
    testGroups.push(...shards.map((_, i) => `legacy-${i + 1}`));
    if (testMode === "inline") testMode = "changed";
    log(`Legacy tests: ${job.tests.length} files in ${shards.length} parallel shards`);
  } else {
    runShards(shards);
  }
  if (phase === "fast") {
    writeOutput("test_groups", JSON.stringify(testGroups));
    writeOutput("test_mode", testMode);
    writeOutput("windows_checks", !push && job.windowsChecks ? "true" : "false");
  }
}

if (import.meta.main) {
  try {
    const cli = parseCli(process.argv.slice(2), process.env);
    verify(cli.ref, { phase: cli.phase, group: cli.group, mode: cli.mode ?? "full", ...(cli.ledgerPath !== undefined ? { ledgerPath: cli.ledgerPath } : {}) });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
