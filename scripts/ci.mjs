import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { checkRange, checkTitle } from "./repo-check.mjs";
import { checkLicenses, plan } from "./ci-plan.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 30000 });
const names = value => value.split("\0").filter(Boolean);

function run(program, ...args) {
  console.log(">", program, ...args);
  execFileSync(program, args, { stdio: "inherit", timeout: 300000 });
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
    result[relative(dir, path)] = hash("sha256", readFileSync(path));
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

export function packageTestArgs(job, base) {
  return job.fullTests ? ["test"] : ["run", "test:changed", "--", "--base", base];
}

export function verify(ref, io = {}) {
  const execGit = io.git ?? git;
  const read = io.read ?? (file => readFileSync(file, "utf8"));
  const readJson = file => JSON.parse(read(file));
  const execRun = io.run ?? run;
  const execNpm = io.npm ?? npm;
  const execReproduce = io.reproduce ?? reproduce;
  const verifyTitle = io.checkTitle ?? checkTitle;
  const verifyRange = io.checkRange ?? checkRange;
  const verifyLicenses = io.checkLicenses ?? checkLicenses;
  const env = io.env ?? process.env;
  const log = io.log ?? console.log;
  const execPath = io.execPath ?? process.execPath;

  const base = execGit("merge-base", ref, "HEAD").trim();
  const files = names(execGit("ls-files", "-z"));
  const changed = names(execGit("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"));
  verifyTitle(env.PR_TITLE ?? execGit("log", "-1", "--no-merges", "--format=%s").trim());
  verifyRange(base, "HEAD");
  const manifests = files.filter(file => /(?:^|\/)package\.json$/.test(file)).map(file => [file, readJson(file)]);
  verifyLicenses(manifests, files.includes("package-lock.json") ? readJson("package-lock.json") : null);
  const job = plan(files, changed, read);
  log("Base", base, "|", changed.length, "changed paths;", job.reasons.join("; "));
  if (job.docs) log("Documentation: npm run check:docs");
  if (job.scripts) {
    log(
      job.fullTests
        ? "Package scripts, manifests, lockfile or TypeScript config changed: type, boundary, build, budget and full package test scripts"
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
  if (job.scripts || job.docs) {
    if (env.GITHUB_ACTIONS === "true") execNpm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    if (job.docs) execNpm("run", "check:docs");
    if (job.scripts) {
      execNpm("run", "typecheck");
      execNpm("run", "check:boundaries");
      execReproduce(out => execNpm("run", "build", "--", "--out", out));
      execNpm("run", "check:budgets");
      execNpm(...packageTestArgs(job, base));
    }
  }
  for (let i = 0; i < job.tests.length; i += 64) {
    execRun(execPath, "--test", "--test-timeout=60000", "--test-concurrency=2", ...job.tests.slice(i, i + 64));
  }
}

if (import.meta.main) {
  try {
    verify(process.argv[2] ?? process.env.PR_BASE ?? "origin/next");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
