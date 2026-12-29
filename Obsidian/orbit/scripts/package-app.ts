import { spawn, execFileSync } from "node:child_process";
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ALL_JOURNEYS } from "../test/kit/two-host/journeys.ts";
import { onInterrupt } from "../../orbit-collab-core/e2e/host.mjs";
import { ORBIT_PLUGIN_FILES, validateOrbitPackage } from "../test/kit/two-host/seed.ts";
import type { AppCase, Check } from "./apps.ts";
import { pair, planPackage, type Result } from "./package-plan.ts";
import { publish } from "./package-report.ts";

const dir = resolve(import.meta.dirname, "..");
const repo = resolve(dir, "../..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", timeout: 20_000 });
const revision = (ref: string) => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
const { values, positionals } = parseArgs({
  options: { previous: { type: "string" }, out: { type: "string" }, base: { type: "string" }, commit: { type: "string" } },
  allowPositionals: true,
});
const [current] = positionals;
if (!current || positionals.length !== 1 || !values.previous || !values.out || !values.base) {
  throw Error("node scripts/package-app.ts PACKAGE --previous BEFORE --base PREVIOUS_SHA [--commit SHA] --out NEW_FOLDER");
}
const commit = revision(values.commit ?? "HEAD"), base = revision(values.base);
const output = resolve(values.out);
const changed = git("diff", "--relative", "--no-renames", "--name-only", "-z", base, commit, "--", ".").split("\0").filter(Boolean);
const plan = planPackage(dir, changed);
const stop = new AbortController();
const off = onInterrupt(signal => stop.abort(new Error("Stopped by " + signal)));
const start = Date.now();
const times: { lane: string; start: number; end: number; activeMs: number }[] = [];

async function stagePackage(from: string, target: string) {
  const checked = await validateOrbitPackage(from);
  if (!checked.ok) throw Error(checked.reason);
  mkdirSync(target);
  for (const name of ORBIT_PLUGIN_FILES) cpSync(join(checked.dir, name), join(target, name));
}

async function run(command: string, args: string[], log: string) {
  stop.signal.throwIfAborted();
  const fd = openSync(log, "wx");
  try {
    const child = spawn(command, args, {
      cwd: repo, stdio: ["ignore", fd, fd], env: { ...process.env, ORBIT_PACKAGE_ROUND: "1" },
    });
    const cancel = () => child.kill("SIGTERM");
    stop.signal.addEventListener("abort", cancel, { once: true });
    try {
      return await new Promise<number | null>((done, fail) => {
        child.once("error", fail);
        child.once("close", done);
      });
    } finally {
      stop.signal.removeEventListener("abort", cancel);
    }
  } finally {
    closeSync(fd);
  }
}

const missing = (item: AppCase, why: string, host: string): Result =>
  ({ ...item, host, why, state: "missing", durationMs: 0 });

async function desktop(stage: string, lane: string, slots: number, selection: AppCase[]): Promise<Result[]> {
  const began = Date.now();
  const log = join(output, lane + ".log");
  const location = lane === "here" ? ["--only-here", "Parallel to the package lane on the mini"] : ["--on", "mini"];
  const worker = "Obsidian/orbit/scripts/package-lane.ts";
  writeFileSync(join(stage, lane + ".json"), JSON.stringify({ commit, selection, slots }));
  const code = await run("gate", [
    ...location, "-l", "package", "-w", String(slots), "-m", String(slots * 1600),
    "-q", "3600", "-t", "1190", "--", "node", worker, basename(stage), lane,
  ], log);
  const text = readFileSync(log, "utf8");
  const returned = [...text.matchAll(/ORBIT_GATE_OUT: (.+)$/gm)].at(-1)?.[1]?.trim();
  if (!returned || !existsSync(join(returned, "apps.json"))) {
    throw Error(text.trim().split("\n").slice(-3).join(" ").slice(0, 500) || "No result from gate");
  }
  const target = join(output, lane);
  cpSync(returned, target, { recursive: true });
  const runRecord: { seconds: number; commit: string; checks: Check[]; platform?: string; state: string } =
    JSON.parse(readFileSync(join(target, "apps.json"), "utf8"));
  times.push({ lane, start: began, end: Date.now(), activeMs: Math.round(runRecord.seconds * 1000) });
  if (runRecord.commit !== commit) throw Error("Wrong build or host");
  const checks = selection.map((item): Result => {
    const got = runRecord.checks.find(check => check.file === "Obsidian/orbit/" + item.file && check.part === item.part);
    if (!got) return missing(item, "No result for this part", lane);
    const tries = got.tries.map(attempt => ({
      ...attempt, log: lane + "/" + attempt.log, pictures: attempt.pictures.map(file => lane + "/" + file),
    }));
    return { ...item, host: lane, state: got.state, why: got.why, tries,
      durationMs: Math.round(tries.reduce((sum, one) => sum + one.seconds, 0) * 1000) };
  });
  if ((code !== 0 || runRecord.state !== "passed") && !checks.some(row => row.state === "failed" || row.state === "missing")) {
    throw Error("Incomplete lane or failed cleanup: see " + lane + ".log");
  }
  return checks;
}

async function twoHosts(stage: string): Promise<Result[]> {
  const begun = Date.now();
  const results: Result[] = [];
  const attempts: Check["tries"] = [];
  let activeMs = 0;
  let journeys: string[] = [...ALL_JOURNEYS, "day-of-work"];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const label = "pair-" + attempt;
    const folder = join(output, label);
    const log = label + ".log";
    const code = await run(process.execPath, [
      "Obsidian/orbit/" + pair.file, "--adapter", "orbit", ...journeys,
      "--package", join(stage, "current"), "--out-dir", folder,
    ], join(output, log));
    if (!existsSync(folder)) throw Error("No peer reports; see " + log);
    const reports = journeys.map(journey => {
      const file = join(folder, journey + ".json");
      const report: { verdict: { word: string; reason: string }; pair?: { seconds?: number } } =
        JSON.parse(readFileSync(file, "utf8"));
      return { ...report.verdict, seconds: report.pair?.seconds, journey };
    });
    const seconds = reports[0]?.seconds ?? 0;
    activeMs += Math.round(seconds * 1000);
    attempts.push({ seconds, exit: code, signal: null, timedOut: false, log, pictures: [] });
    for (const report of reports) {
      const prior = results.find(one => one.part === report.journey);
      const state = report.word === "failed" ? "failed" : report.word !== "passed" ? "missing" : prior ? "moody" : "passed";
      const item: Result = {
        file: pair.file, part: report.journey, host: "pair", state, tries: [...attempts],
        why: state === "moody" ? prior!.why : state === "passed" ? null : report.reason,
        durationMs: (prior?.durationMs ?? 0) + (report === reports[0] ? Math.round(seconds * 1000) : 0),
      };
      if (prior) Object.assign(prior, item);
      else results.push(item);
    }
    if (code === 0 && reports.every(one => one.word === "passed")) break;
    journeys = reports.filter(one => one.word === "failed").map(one => one.journey);
    if (!journeys.length) {
      if (!results.some(one => one.state === "missing")) throw Error("Pair cleanup failed; see " + log);
      break;
    }
  }
  times.push({ lane: "pair", start: begun, end: Date.now(), activeMs });
  return results;
}

mkdirSync(output);
const stage = mkdtempSync(join(repo, ".orbit-package-"));
try {
  await stagePackage(current, join(stage, "current"));
  await stagePackage(values.previous, join(stage, "previous"));
  const selected = [...plan.changed, ...plan.walks];
  const mini = selected.filter((_, index) => index % 5 < 3);
  const here = selected.filter((_, index) => index % 5 >= 3);
  const lanes = [
    { host: "mini", items: mini, work: () => desktop(stage, "mini", 3, mini) },
    { host: "here", items: here, work: () => desktop(stage, "here", 2, here) },
    { host: "pair", items: [...ALL_JOURNEYS, "day-of-work"].map(part => ({ ...pair, part })), work: () => twoHosts(stage) },
  ];
  const partial = lanes.map(lane => lane.items.map(item => missing(item, "Still running", lane.host)));
  let rejected = false;
  const snapshot = (pending: boolean) => publish({
    output, dir, checks: partial.flat(), commit, base, start, times, changed, unchanged: plan.unchanged, pending,
  });
  const settled = await Promise.allSettled(lanes.map(async (lane, index) => {
    try {
      partial[index] = await lane.work();
    } catch (error) {
      partial[index] = lane.items.map(item => missing(item, String(error), lane.host));
    }
    if (!rejected && partial[index]!.some(item => item.state === "failed")) {
      rejected = true;
      snapshot(true);
    }
  }));
  const error = settled.find(one => one.status === "rejected");
  if (error) throw error.reason;
  const ready = snapshot(false);
  process.exitCode = ready ? 0 : 1;
} finally {
  off();
  rmSync(stage, { recursive: true, force: true });
}
