import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppCase } from "./apps.ts";
import { summarize, type Evidence, type Result } from "./package-plan.ts";

type Run = {
  output: string; dir: string; checks: Result[]; commit: string; base: string; start: number;
  changed: string[]; unchanged: AppCase[]; pending?: boolean;
  times: { lane: string; start: number; end: number; activeMs: number }[];
};

const label = (item: AppCase) => item.file + (item.part ? " " + item.part : "");
const inline = (words: string) => words.replace(/[\r\n\t]+/g, " ").replaceAll("`", "'").replaceAll("<", "&lt;");

type Observation = { expected: string; actual?: { view?: string | null }; message?: string; at?: string; name?: string };

export function evidenceFromLog(log: string): Observation | undefined {
  const red = log.match(/^ORBIT_RED (\{.*\})$/m)?.[1];
  if (red) return JSON.parse(red);
  const failure = log.match(/^(?:✖|FAIL)\s+([^\n]+)\n\s+([^\n]+)/m);
  if (failure) return { expected: failure[1]!, message: failure[2]!, at: log.match(/test\/[\w./-]+\.ts:\d+/)?.[0] ?? "" };
  return undefined;
}

function explain(run: Run, row: Result): Evidence {
  const attempt = row.tries?.find(one => one.exit !== 0);
  const log = attempt && row.host !== "pair" ? readFileSync(join(run.output, attempt.log), "utf8") : "";
  const detail = log ? evidenceFromLog(log) : undefined;
  const line = (detail?.at ?? log).match(/test\/[\w./-]+\.ts:\d+/)?.[0];
  const expected = row.host === "pair" ? (row.part ? "two Macs: " + row.part : label(row)) : detail?.expected ?? row.why ?? label(row);
  const actual = row.host === "pair" ? (row.why ?? "No observation recorded") :
    detail ? [detail.message, detail.actual && JSON.stringify(detail.actual)].filter(Boolean).join(" ") :
      log.match(/^IMPROVED .+$/m)?.[0] ?? log.split(/\n/).find(one => /^\s+(?:Error: |AssertionError|[A-Za-z_][\w.]*: )/.test(one))?.trim() ??
      row.why ?? "No observation recorded";
  const module = (line ?? row.file).match(/^test\/(modules\/[^/]+|platform\/[^/]+|ui)\//)?.[1] ??
    row.file.match(/^test\/(modules\/[^/]+|platform\/[^/]+|ui)\//)?.[1];
  const view = detail?.actual?.view?.match(/^orbit-([\w-]+)\./)?.[1];
  const scope = module ? "src/" + module : view ? "src/modules/" + view : row.host === "pair" ? "src/platform" : row.file;
  const lastChange = execFileSync("git", ["log", "-1", "--format=%h %s", run.commit, "--", scope],
    { cwd: run.dir, encoding: "utf8", timeout: 5000 }).trim();
  const picture = attempt?.pictures.find(one => detail?.name && one.endsWith(detail.name + ".png")) ??
    attempt?.pictures.find(one => one.includes("wrong-")) ?? attempt?.pictures.at(-1);
  const check = /^IMPROVED /m.test(log) && !/^REGRESSION/m.test(log) ||
    /^\s*(?:SyntaxError|Error \[ERR_MODULE_NOT_FOUND\])/m.test(log);
  const kind = check ? "check" : row.host === "pair" && row.state === "failed" ||
    /lost|is now undefined|clipped|lies over it|overlap|beyond the window|unreachable|\+\s+selection:\s+['"][^'"]+/i.test(expected + " " + actual)
    ? "person" : "unclassified";
  return { expected, actual, at: line ?? row.file, page: scope, lastChange, kind, ...(picture ? { picture } : {}) };
}

export function publish(run: Run) {
  const { output, checks, dir, ...meta } = run;
  const summary = summarize(checks);
  const durationMs = Date.now() - run.start;
  const intervals = run.times.map(lane => [Math.max(lane.start, lane.end - lane.activeMs), lane.end] as const)
    .sort(([left], [right]) => left - right);
  let activeMs = 0, end = 0;
  for (const [from, to] of intervals) {
    activeMs += Math.max(0, to - Math.max(from, end));
    end = Math.max(to, end);
  }
  const details: string[] = [], skipped: string[] = [];
  const deferred = ["Android emulation", "Two-host stress: day-of-work (run separately with --set full)"];
  for (const row of checks) {
    const attempt = row.tries?.at(-1);
    if (!attempt || row.host === "pair") continue;
    const log = readFileSync(join(output, attempt.log), "utf8");
    for (const match of log.matchAll(/^(?:SKIP |– )(.+)$/gm)) {
      skipped.push(label(row) + ": " + match[1]);
    }
  }
  for (const row of checks) {
    if (row.state === "passed") continue;
    row.evidence = explain(run, row);
    const { expected, actual, at, page, lastChange, kind, picture } = row.evidence;
    const links = row.tries?.map((attempt, index) => "[attempt " + (index + 1) + "](" + attempt.log + ")") ?? [];
    if (picture) links.push("[picture](" + picture + ")");
    details.push("### " + (row.state === "missing" ? "Not judged" : row.state) + " · " + row.host + " · " + inline(label(row)),
      "", "Expected: `" + inline(expected) + "`", "", "Observed: `" + inline(actual) + "`",
      "", "At `" + at + "` · " + kind + " · last change under `" + page + "`: " + inline(lastChange || "not found at this revision"),
      "", links.join(" · "), "");
  }
  const count = (kind: Evidence["kind"]) => checks.filter(row => row.state === "failed" && row.evidence?.kind === kind).length;
  const line = [
    summary.ready ? "YES" : "NO", run.commit.slice(0, 9), Math.round(durationMs / 1000) + "s wall",
    Math.round(activeMs / 1000) + "s active", count("person") + " person", count("check") + " check",
    count("unclassified") + " unresolved", summary.moody + " moody", summary.missing + " not judged",
  ].join(" · ");
  writeFileSync(join(output, "round.json"), JSON.stringify({ ...meta, durationMs, activeMs, ...summary, checks, skipped, deferred }, null, 2) + "\n");
  writeFileSync(join(output, "round.md"), [
    "# " + line, "", ...(run.pending ? ["The package is blocked. Checks marked as still running will update this page.", ""] : []), "Compared with `" + run.base + "`. [Machine-readable result](round.json)", "", ...details,
    "## Deferred", "", ...deferred.map(item => "- " + item), "",
    "## Skipped steps", "", ...skipped.map(step => "- " + inline(step)), "",
    "## Not selected: unchanged", "", ...run.unchanged.map(item => "- `" + inline(label(item)) + "`"), "",
  ].join("\n"));
  if (!run.pending) console.log(line + " · " + join(output, "round.md"));
  return summary.ready;
}
