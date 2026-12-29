import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { dev23, packages } from "./measure/size.ts";
import { writePlugin } from "./build.ts";
import { combineIdle } from "./measure/summary.ts";

function extract(root: string) {
  const archive = join(root, "old.tar");
  const cwd = resolve(import.meta.dirname, "../../..");
  execFileSync("git", ["archive", "-o", archive, dev23, "Obsidian"], { cwd, timeout: 30_000 });
  execFileSync("tar", ["-xf", archive, "-C", root], { timeout: 30_000 });
  return join(root, "Obsidian");
}

function emit(output: object, check: boolean) {
  console.log(JSON.stringify(output, null, 2));
  if ("rejected" in output) process.exitCode = 1;
  if (!check) return;
  if ("summary" in output && output.summary && Object.values(output.summary).some(row => row.passed !== true)) process.exitCode = 1;
  if ("lineBudget" in output && (output.lineBudget as { passed: boolean }).passed === false) process.exitCode = 1;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    legacy: { type: "string" }, mode: { type: "string", default: "size" }, runs: { type: "string", default: "3" },
    variant: { type: "string" }, minutes: { type: "string", default: "10" }, check: { type: "boolean", default: false },
  } });
  if (values.mode === "combine") {
    emit(combineIdle(positionals.map(file => JSON.parse(readFileSync(file, "utf8")))), values.check);
  } else {
    if (positionals.length) throw new Error("Unexpected file; use --mode combine to read idle receipts");
    if (values.mode === "verify" && values.check) throw new Error("Verification is not a measurement");
    const time = Date.now();
    const base = process.env["ORBIT_E2E_TMP"] ?? tmpdir();
    mkdirSync(base, { recursive: true });
    const root = mkdtempSync(join(base, "cost-"));
    try {
      const build = await packages(values.legacy ?? extract(root));
      const runs = Number(values.runs);
      if (!Number.isInteger(runs) || runs < 3 || runs > 10) throw new Error("Choose 3–10 runs");
      let results;
      if (values.mode !== "size") {
        const installed = join(root, "plugins");
        for (const [id, files] of build.team) writePlugin(join(installed, id), files);
        process.env["ORBIT_E2E_BUILD"] = installed;
        const { measure, order } = await import("./measure/launch.ts");
        const { mode, variant } = values, minutes = Number(values.minutes);
        const selected = order.find(name => name === variant);
        if (variant !== undefined && !selected) throw new Error("Unknown variant: " + variant);
        if (mode === "board" || mode === "closed") {
          if (!selected || (mode === "board" && selected === "bare")) throw new Error("Specify one variant with the requested board state");
          if (minutes !== 10 && minutes !== 5) throw new Error("Measure five or ten quiet minutes");
          results = await measure(root, build, { mode, runs: 1, minutes, variants: [selected] });
        } else if (mode === "verify" || mode === "start" || mode === "exercise") {
          if (mode !== "verify" && selected) throw new Error("Interleaved measurements require all three variants");
          results = await measure(root, build, { mode, runs: mode === "verify" ? 1 : runs, minutes: 0, variants: selected ? [selected] : order });
        } else throw new Error("Use size, start, exercise, closed, board, combine or verify");
      }
      const limit = Math.floor(build.sizes.legacy.lines / 2);
      const lineBudget = { limit, passed: build.sizes.candidate.lines <= limit };
      emit({ time, dev23, sizes: build.sizes, lineBudget, ...results }, values.check);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
