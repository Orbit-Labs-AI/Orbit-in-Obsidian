import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Verdict } from "./test-run.ts";

export type Job = { readonly on: string; readonly files: number; readonly waited: number; readonly seconds: number; readonly ended: string };
export type Round = {
  readonly at: string; readonly seconds: number;
  readonly jobs: readonly Job[]; readonly files: readonly Verdict[]; readonly unjudged: readonly string[];
};
export type Kept = Round & { readonly commit: string; readonly clean: boolean };
export type Times = ReadonlyMap<string, number>;
type HandOut = { readonly on: readonly string[]; readonly times: Times; readonly args: readonly string[]; readonly signal: AbortSignal; readonly told: (verdict: Verdict) => void };

const MARK = "@@ ", UNKNOWN_MS = 1000;

/** The longest first, each to whoever has least: so all parts end at about the same time, and no long file begins last. */
export function shares(files: readonly string[], times: Times, count: number): string[][] {
  const known = [...times.values()].sort((a, b) => a - b), usual = known[known.length >> 1] ?? UNKNOWN_MS;
  const long = (file: string) => times.get(file) ?? usual;
  const parts = Array.from({ length: count }, () => ({ files: [] as string[], ms: 0 }));
  for (const file of [...files].sort((a, b) => long(b) - long(a) || (a < b ? -1 : 1))) {
    const least = parts.reduce((best, part) => part.ms < best.ms ? part : best);
    least.files.push(file);
    least.ms += long(file);
  }
  return parts.map(part => part.files);
}

export function timesOf(files: readonly Verdict[]): Times {
  return new Map(files.filter(({ durationMs }) => durationMs > 0).map(({ file, durationMs }) => [file, durationMs]));
}

export const begin = () => console.log(MARK + "{}");
export const tell = (verdict: Verdict) => console.log(MARK + JSON.stringify(verdict));

async function job(dir: string, on: string, files: readonly string[], { args, signal, told }: HandOut): Promise<Job> {
  const asked = performance.now(), after = (from: number) => Math.round((performance.now() - from) / 1000);
  let began: number | undefined, last = "";
  const child = spawn("/bin/sh", ["-c", `exec ${on} "$@"`, "sh", "node", "scripts/test.ts", "--lines", ...args, ...files], { cwd: dir, stdio: ["ignore", "pipe", "pipe"], signal });
  const heard = (line: string) => {
    if (!line.startsWith(MARK)) { last = line.trim() || last; return; }
    began ??= performance.now();
    const verdict = JSON.parse(line.slice(MARK.length)) as Partial<Verdict>;
    if (verdict.file) told(verdict as Verdict);
  };
  const read = [child.stdout, child.stderr].map(input => createInterface({ input }).on("line", heard));
  const ended = await new Promise<string>(done => {
    child.once("error", error => done(error.message));
    child.once("close", (code, by) => done(code === 0 || code === 1 ? "" : `${by ?? code}: ${last}`));
  });
  for (const one of read) one.close();
  return { on, files: files.length, waited: began ? Math.round((began - asked) / 1000) : after(asked), seconds: began ? after(began) : 0, ended };
}

/** Each of ON is the command that leads to one machine. What a machine has not judged, whatever ended it, is asked for once more elsewhere. */
export async function handOut(dir: string, files: readonly string[], hand: HandOut) {
  const open = new Set(files), jobs: Job[] = [];
  const told = (verdict: Verdict) => { if (open.delete(verdict.file)) hand.told(verdict); };
  for (const places of [hand.on, hand.on.toReversed()]) {
    if (!open.size || hand.signal.aborted) break;
    const parts = shares([...open], hand.times, places.length);
    jobs.push(...await Promise.all(places.flatMap((on, i) => parts[i]!.length ? [job(dir, on, parts[i]!, { ...hand, told })] : [])));
  }
  return { jobs, unjudged: [...open] };
}

/** The shares of one state of the code as one round, in which each of FILES stands once: what no share has judged is said by its name. */
export function joinShares(parts: readonly Kept[], files: readonly string[]): Kept {
  const [first] = parts, commits = [...new Set(parts.map(({ commit }) => commit))], judged = new Map<string, Verdict>(), known = new Set(files);
  if (!first || commits.length > 1) throw new Error(`Shares of one commit are needed, not of ${commits.join(", ") || "none"}`);
  for (const { files, unjudged } of parts) for (const verdict of files) {
    if (unjudged.includes(verdict.file)) continue;
    if (!known.has(verdict.file) || judged.has(verdict.file)) throw new Error(`${verdict.file} is ${known.has(verdict.file) ? "in two shares" : "no test of this commit"}`);
    judged.set(verdict.file, verdict);
  }
  return {
    commit: first.commit, clean: parts.every(({ clean }) => clean), at: parts.map(({ at }) => at).sort()[0]!, seconds: Math.max(...parts.map(({ seconds }) => seconds)),
    jobs: parts.flatMap(({ jobs }) => jobs), files: [...judged.values()], unjudged: files.filter(file => !judged.has(file)),
  };
}

const noneExecuted = ({ files }: Round) => files.length > 0 && !files.some(({ cases, skipped }) => cases > skipped);

export const isGood = (round: Round) => !round.unjudged.length && !noneExecuted(round) && round.files.every(({ status }) => status !== "fail");

export function report(round: Round): string {
  const red = round.files.flatMap(({ file, red = [] }) => red.map(one => ({ ...one, at: one.at.startsWith(`${file}:`) ? one.at : `${file}: ${one.at}` }))), slow = round.files.filter(({ status }) => status === "slow");
  const sum = (of: (verdict: Verdict) => number) => round.files.reduce((all, one) => all + of(one), 0);
  const [cases, skipped] = [sum(({ cases }) => cases), sum(({ skipped }) => skipped)];
  return [
    ...red.length ? ["✖ failing tests:", ...red.map(({ at, name, cause, text }) =>
      `\ntest at ${at}\n✖ ${name}${cause === "hung" ? " (hangs, also alone)" : ""}\n${text.replace(/^/gm, "  ")}`), ""] : [],
    ...noneExecuted(round) ? ["✖ Incomplete: no tests executed."] : [],
    `ℹ tests ${cases}`, `ℹ pass ${cases - skipped - red.length}`, `ℹ fail ${red.length}`, `ℹ skipped ${skipped}`,
    ...slow.map(({ file, slow = [] }) => `ℹ slow, good alone: ${file}: ${slow.join("; ")}`),
    ...round.unjudged.map(file => `ℹ not judged: ${file}`),
    ...round.jobs.filter(({ ended }) => ended).map(({ on, ended }) => `ℹ cut short: ${on}: ${ended}`),
    `ℹ ${round.files.length + round.unjudged.length} files in ${round.seconds} s: ${round.files.filter(({ status }) => status === "fail").length} red, ${slow.length} slow, ${round.unjudged.length} not judged`,
  ].join("\n");
}

export const kept = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Kept;

export function keep(round: Kept, folder: string) {
  mkdirSync(folder, { recursive: true });
  const unjudged = round.unjudged.map((file): Verdict => ({ file, status: "skip", durationMs: 0, cases: 0, skipped: 0, tagged: [] }));
  writeFileSync(join(folder, "round.json"), JSON.stringify({ ...round, files: [...round.files, ...unjudged].sort((a, b) => a.file < b.file ? -1 : 1) }, null, 1));
}
