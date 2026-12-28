import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { checkRange, checkTitle } from "./repo-check.mjs";
import { checkLicenses, plan } from "./ci-plan.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 30000 });
const json = file => JSON.parse(readFileSync(file));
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

function test(files) {
  for (let i = 0; i < files.length; i += 64) {
    run(process.execPath, "--test", "--test-timeout=60000", "--test-concurrency=2", ...files.slice(i, i + 64));
  }
}

function verify(ref) {
  const base = git("merge-base", ref, "HEAD").trim();
  const files = names(git("ls-files", "-z"));
  const changed = names(git("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"));
  checkTitle(process.env.PR_TITLE ?? git("log", "-1", "--no-merges", "--format=%s").trim());
  checkRange(base, "HEAD");
  const manifests = files.filter(file => /(?:^|\/)package\.json$/.test(file)).map(file => [file, json(file)]);
  checkLicenses(manifests, files.includes("package-lock.json") ? json("package-lock.json") : null);
  const job = plan(files, changed, file => readFileSync(file, "utf8"));
  console.log("Base", base, "|", changed.length, "changed paths;", job.reasons.join("; "));
  if (job.docs) console.log("Documentation: npm run check:docs");
  if (job.scripts) {
    console.log(
      job.fullTests
        ? "Package scripts, manifests, lockfile or TypeScript config changed: type, boundary, build, budget and full package test scripts"
        : "Package source or CI changed: type, boundary, build, budget and affected-test scripts"
    );
  }
  for (const file of changed.filter(file => files.includes(file) && /\.[cm]?js$/.test(file))) {
    run(process.execPath, "--check", file);
  }
  if (job.oldBuild) {
    run(process.execPath, job.oldBuild, "--check");
    reproduce(out => run(process.execPath, job.oldBuild, "--out", out));
  }
  if (job.scripts || job.docs) {
    if (process.env.GITHUB_ACTIONS === "true") npm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    if (job.docs) npm("run", "check:docs");
    if (job.scripts) {
      npm("run", "typecheck");
      npm("run", "check:boundaries");
      reproduce(out => npm("run", "build", "--", "--out", out));
      npm("run", "check:budgets");
      npm(...packageTestArgs(job, base));
    }
  }
  test(job.tests);
}

if (import.meta.main) verify(process.argv[2] ?? process.env.PR_BASE ?? "origin/next");
