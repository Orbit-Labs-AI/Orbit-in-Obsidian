import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { discoverApps, launch, runApps, type AppCase, type Check } from "./apps.ts";
import { isGood, kept } from "./test-round.ts";

const dir = resolve(import.meta.dirname, ".."), repo = resolve(dir, "../..");
const previous = "b845c33c185162d1bd3bb5d83eef8e7615cf1fd7";
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", timeout: 60_000 }).trim();

export const upgrades: AppCase[] = Array.from({ length: 10 }, () => ({ file: "test/e2e/package/upgrade.ts", part: null }));

export function appRow(checks: readonly Check[], planned: readonly AppCase[]) {
  const complete = planned.length > 0 && planned.length === checks.length && planned.every(({ file, part }, index) =>
    checks[index]?.file === "Obsidian/orbit/" + file && checks[index]?.part === part);
  const red = checks.flatMap(({ file, part, state }, index) => state === "passed" ? [] : [
    `${state} #${index + 1} ${file}${part ? " " + part : ""}`,
  ]);
  if (!complete) red.push("incomplete run");
  return { passed: !red.length, detail: [`${checks.length}/${planned.length}`, ...red].join("; ") };
}

export function buildRevision(commit: string, out: string) {
  const scratch = mkdtempSync(join(tmpdir(), "orbit-revision-"));
  try {
    const archive = join(scratch, "source.tar");
    git("archive", "--output=" + archive, commit);
    execFileSync("tar", ["-xf", archive, "-C", scratch], { timeout: 60_000 });
    symlinkSync(join(repo, "node_modules"), join(scratch, "node_modules"), "junction");
    execFileSync(process.execPath, ["Obsidian/orbit/scripts/build.ts", "--out", out], { cwd: scratch, timeout: 120_000 });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

type Distribution = { distribution?: string; usage?: boolean; receiver?: string };

export function releaseBuildArgs({ distribution, usage, receiver }: Distribution) {
  if (distribution === undefined && !usage && receiver === undefined) return [];
  if (distribution !== "direct" || !usage || !receiver) {
    throw Error("Supply --distribution=direct --usage --receiver=<URL> together or omit all three");
  }
  return ["--distribution=direct", "--usage", "--receiver=" + receiver];
}

type Options = Distribution & { on: string[]; out?: string; times?: string; "at-once"?: string; limit: string };
type Result = { passed: boolean; detail: string };

export async function everything(revision: string | undefined, options: Options) {
  const flags = releaseBuildArgs(options);
  if (flags.length) (await import("./build.ts")).buildOptions(flags);
  const commit = git("rev-parse", "--verify", "--end-of-options", (revision ?? "HEAD") + "^{commit}");
  const allowed = (revision ? 90 : 45) * 60_000;
  const atOnce = Number(options["at-once"] ?? 2);
  if (!Number.isSafeInteger(atOnce) || atOnce < 1) throw Error("Invalid --at-once");
  if (options.on.length) {
    if (options.on.length !== 1) throw Error("Use one --on prefix for the whole run");
    const args = ["node", "Obsidian/orbit/scripts/test.ts", ...revision ? ["--release", commit] : ["--all"],
      "--at-once", String(atOnce), "--limit", options.limit, ...options.out ? ["--out", options.out] : [],
      ...options.times ? ["--times", options.times] : [], ...flags];
    const child = spawnSync("/bin/sh", ["-c", `exec ${options.on[0]} "$@"`, "sh", ...args], { cwd: repo, timeout: allowed, stdio: "inherit" });
    if (child.error) throw child.error;
    return child.status ?? 1;
  }
  const current = () => git("rev-parse", "HEAD") === commit && !git("status", "--porcelain");
  if (revision && !current()) throw Error("Check out " + commit + " in a clean working tree before proving a release.");
  const cache = join(repo, ".cache/orbit-checks");
  const latest = existsSync(cache) && readdirSync(cache).filter(name => /^\d+-/.test(name)).sort().at(-1);
  const times = options.times ? resolve(options.times) : latest ? join(cache, latest, "round.json") : undefined;
  mkdirSync(cache, { recursive: true });
  const out = options.out ? resolve(options.out) : mkdtempSync(join(cache, Date.now() + "-"));
  mkdirSync(out, { recursive: true });
  if (readdirSync(out).length) throw Error("Use an empty --out directory: " + out);
  console.log("Evidence: " + out);
  const signal = AbortSignal.timeout(allowed);
  const rows: string[] = [];
  let passed = true;
  async function row(name: string, work: () => Promise<Result>) {
    const start = performance.now();
    let result: Result;
    try {
      signal.throwIfAborted();
      result = await work();
    } catch (error) {
      result = { passed: false, detail: String(error).split("\n")[0]!.slice(0, 240) };
      console.error(error);
    }
    const seconds = Math.round((performance.now() - start) / 1000);
    rows.push(`| ${name} | ${result.passed ? "pass" : "FAIL"} | ${seconds} | ${result.detail.replaceAll("|", "\\|")} |`);
    passed &&= result.passed;
    return result.passed;
  }
  const run = async (name: string, args: string[]) => {
    const log = join(out, name + ".log");
    const answer = await launch(dir, args, { ...process.env, ORBIT_COMMIT: commit }, allowed, signal, log);
    return { passed: answer.exit === 0 && !answer.timedOut, detail: name + ".log" };
  };
  const round = join(out, "round.json");
  await row("Tests", async () => {
    const result = await run("tests", ["scripts/test.ts", "--share", "1/1", "--out", out, "--at-once", String(atOnce), "--limit", options.limit,
      ...times && (options.times || existsSync(times)) ? ["--times", times] : []]);
    const record = kept(round);
    const moody = record.files.flatMap(f => f.slow?.map(name => "moody " + f.file + ": " + name) ?? []);
    return { passed: result.passed && record.commit === commit && isGood(record),
      detail: [record.files.length + " files", result.detail, ...moody].join("; ") };
  });
  await row("Registry", () => run("registry", ["scripts/registry.ts", "--release", "--proof", round]));
  const packageDir = join(out, "orbit");
  const built = await row("Package", () => run("build", ["scripts/build.ts", "--out", packageDir, ...flags]));
  async function apps(name: string, planned: AppCase[], previousDir?: string) {
    if (!built) throw Error("Missing package");
    const last = times && join(dirname(times), name + ".json");
    const history: Check[] = last && existsSync(last) ? JSON.parse(readFileSync(last, "utf8")).checks : [];
    const json = join(out, name + ".json");
    const status = await runApps(dir, { json, signal, packageDir, atOnce, history, ...previousDir ? { previousDir, selection: planned } : {} });
    const record = JSON.parse(readFileSync(json, "utf8"));
    const result = appRow(record.checks, planned);
    return { ...result, passed: result.passed && status === 0 && record.commit === commit };
  }
  await row("Obsidian", () => apps("apps", discoverApps(dir)));
  if (revision) {
    await row("Update from " + previous.slice(0, 9), async () => {
      const before = join(out, "previous");
      buildRevision(previous, before);
      return apps("upgrades", upgrades, before);
    });
    await row("Two Macs", () => run("pair", ["test/kit/two-host/run.ts", "--adapter", "orbit", "--package", packageDir,
      "--out-dir", join(out, "pair"), ...process.env.ORBIT_PAIR_HOST ? ["--host", process.env.ORBIT_PAIR_HOST] : [],
      "paragraphs", "same-sentence", "while-asleep"]));
    if (!current()) { rows.push("| Checkout | FAIL | 0 | Commit or files changed |"); passed = false; }
  }
  const table = [commit, "", "| Check | Result | Seconds | Evidence |", "| --- | --- | ---: | --- |", ...rows, ""].join("\n");
  writeFileSync(join(out, "proof.md"), table);
  console.log(table);
  return passed ? 0 : 1;
}
