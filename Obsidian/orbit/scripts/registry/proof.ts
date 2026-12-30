import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { discoverTestFiles } from "../test-files.ts";
import { isGood, type Kept } from "../test-round.ts";
import type { CaseVerdict, Verdict } from "../test-run.ts";
import type { FeatureId } from "./types.ts";

export type ProofTree = {
  readonly commit: string;
  readonly clean: boolean;
  readonly tests: readonly string[];
  readonly changes?: readonly string[];
};

export type RoundProof = {
  readonly prove: (id: FeatureId, testFiles: readonly string[]) => boolean;
  readonly errors: readonly string[];
};

const RESULTS = new Set<CaseVerdict["result"]>(["passed", "failed", "skipped"]);
const STATUSES = new Set<Verdict["status"]>(["pass", "fail", "skip", "slow"]);

const sample = (items: readonly string[], limit = 5) =>
  items.slice(0, limit).join(", ") + (items.length > limit ? ` ... (+${items.length - limit})` : "");

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

const failed = (error: string): RoundProof => ({ prove: () => false, errors: [error] });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCaseVerdict(value: unknown): value is CaseVerdict {
  return isRecord(value) && typeof value["id"] === "string" && RESULTS.has(value["result"] as CaseVerdict["result"]);
}

function checkRound(value: unknown): { readonly ok: true; readonly round: Kept } | { readonly ok: false; readonly problem: string } {
  if (!isRecord(value)) return { ok: false, problem: "the JSON value is not an object" };
  if (typeof value["commit"] !== "string" || !value["commit"]) return { ok: false, problem: "commit must be a non-empty string" };
  if (typeof value["clean"] !== "boolean") return { ok: false, problem: "clean must be a boolean" };
  if (typeof value["at"] !== "string") return { ok: false, problem: "at must be a string" };
  if (typeof value["seconds"] !== "number") return { ok: false, problem: "seconds must be a number" };
  if (!Array.isArray(value["jobs"])) return { ok: false, problem: "jobs must be an array" };
  if (!Array.isArray(value["files"])) return { ok: false, problem: "files must be an array" };
  if (!Array.isArray(value["unjudged"]) || !value["unjudged"].every(file => typeof file === "string")) {
    return { ok: false, problem: "unjudged must be an array of test file paths" };
  }
  for (const verdict of value["files"]) {
    if (!isRecord(verdict) || typeof verdict["file"] !== "string" || !verdict["file"]) return { ok: false, problem: "every file verdict needs a path" };
    if (!STATUSES.has(verdict["status"] as Verdict["status"])) return { ok: false, problem: `${verdict["file"]}: unknown verdict status` };
    if (typeof verdict["durationMs"] !== "number" || typeof verdict["cases"] !== "number" || typeof verdict["skipped"] !== "number") {
      return { ok: false, problem: `${verdict["file"]}: durationMs, cases and skipped must be numbers` };
    }
    if (verdict["tagged"] !== undefined && (!Array.isArray(verdict["tagged"]) || !verdict["tagged"].every(isCaseVerdict))) {
      return { ok: false, problem: `${verdict["file"]}: tagged must list case ids and passed, failed or skipped results` };
    }
    if (verdict["red"] !== undefined && !Array.isArray(verdict["red"])) return { ok: false, problem: `${verdict["file"]}: red must be an array` };
    if (verdict["slow"] !== undefined && !Array.isArray(verdict["slow"])) return { ok: false, problem: `${verdict["file"]}: slow must be an array` };
  }
  return { ok: true, round: value as unknown as Kept };
}

export function proofOf(round: Kept, tree: ProofTree): RoundProof {
  const errors: string[] = [];
  if (round.commit !== tree.commit) errors.push(`proof: the round belongs to commit ${round.commit}, but the checked tree is at ${tree.commit}`);
  if (!round.clean) errors.push("proof: the round was made in a dirty tree");
  if (!tree.clean) errors.push(`proof: the checked tree is not clean${tree.changes?.length ? `: ${sample(tree.changes)}` : ""}`);
  const expected = new Set(tree.tests);
  const verdicts = new Map<string, Verdict>();
  const untagged: string[] = [];
  for (const verdict of round.files) {
    if (verdicts.has(verdict.file)) errors.push(`proof: ${verdict.file} appears more than once in the round`);
    verdicts.set(verdict.file, verdict);
    if (!expected.has(verdict.file)) errors.push(`proof: the round includes ${verdict.file}, which is not a test file of this commit`);
    if (!Array.isArray(verdict.tagged)) untagged.push(verdict.file);
  }
  if (untagged.length) errors.push(`proof: ${untagged.length} file verdict(s) carry no tagged case results (keep the round with the current test runner): ${sample(untagged)}`);
  const missing = tree.tests.filter(file => !verdicts.has(file));
  if (missing.length) errors.push(`proof: the round covers ${tree.tests.length - missing.length} of ${tree.tests.length} test files; every share must be joined, missing: ${sample(missing)}`);
  const unjudged = [...new Set(round.unjudged)];
  if (unjudged.length) errors.push(`proof: ${unjudged.length} test file(s) were not judged: ${sample(unjudged)}`);
  if (errors.length) return { prove: () => false, errors };
  if (!isGood(round)) {
    const red = round.files.filter(row => row.status === "fail").map(row => row.file);
    errors.push(red.length ? "proof: failed test files: " + sample(red) : "proof: no test ran");
  }

  const prove = (id: FeatureId, testFiles: readonly string[]): boolean => {
    let passed = false, broken = false;
    for (const file of new Set(testFiles)) {
      for (const one of verdicts.get(file)?.tagged ?? []) {
        if (one.id !== id) continue;
        if (one.result === "failed") broken = true;
        else if (one.result === "passed") passed = true;
      }
    }
    return passed && !broken;
  };
  return { prove, errors };
}

function roundFile(file: string): string {
  try {
    if (statSync(file).isDirectory()) return join(file, "round.json");
  } catch {
    return file;
  }
  return file;
}

function git(rootDir: string, args: readonly string[]): string {
  return execFileSync("git", args, { cwd: rootDir, encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] });
}

export function loadProof(rootDir: string, file: string): RoundProof {
  const path = roundFile(file);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    return failed(`proof: cannot read kept round ${path}: ${message(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return failed(`proof: ${path} is not a kept round: ${message(error)}`);
  }
  const checked = checkRound(parsed);
  if (!checked.ok) return failed(`proof: ${path} is not a kept round: ${checked.problem}`);
  let commit: string, status: string;
  try {
    commit = git(rootDir, ["rev-parse", "HEAD"]).trim();
    status = git(rootDir, ["status", "--porcelain", "--untracked-files=no"]);
  } catch (error) {
    return failed(`proof: cannot read the checked tree at ${rootDir}: ${message(error)}`);
  }
  const changes = status.split(/\r?\n/).map(line => line.slice(3).trim()).filter(Boolean);
  const tree: ProofTree = {
    commit, clean: changes.length === 0, tests: discoverTestFiles(join(rootDir, "Obsidian", "orbit")),
    ...(changes.length ? { changes } : {}),
  };
  return proofOf(checked.round, tree);
}
