// Rich-field lab suites in real Obsidian: node test/ui/rich-field/field.app.check.ts [files|can|ime|internals|shapes|strangers|clicks|inplace|cost|drafts|sending|asking|session|verdict|composer-verdict] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { machine, SCRATCH, startLab, type LabHost, type Reporter, type StartOptions } from "./lab/harness.ts";

interface SuiteModule {
  readonly setup?: Partial<StartOptions> & { readonly alone?: boolean };
  run(lab: LabHost, reporter: Reporter): Promise<void>;
}

const SUITES: Record<string, () => Promise<SuiteModule>> = {
  files: () => import("./lab/files.ts"),
  can: () => import("./lab/can.ts"),
  ime: () => import("./lab/ime.ts"),
  internals: () => import("./lab/internals.ts"),
  shapes: () => import("./lab/shapes.ts"),
  strangers: () => import("./lab/strangers.ts"),
  clicks: () => import("./lab/clicks.ts"),
  inplace: () => import("./lab/inplace.ts"),
  cost: () => import("./lab/cost.ts"),
  drafts: () => import("./lab/drafts.ts"),
  sending: () => import("./lab/sending.ts"),
  asking: () => import("./lab/asking.ts"),
  session: () => import("./lab/session.ts"),
  verdict: () => import("./lab/verdict.ts"),
  "composer-verdict": () => import("./lab/composer-verdict.ts"),
};

export const appParts = [
  "files",
  "can",
  "ime",
  "internals",
  "shapes",
  "strangers",
  "clicks",
  "inplace",
  "cost",
  "drafts",
  "sending",
  "asking",
  "session",
  "verdict",
  "composer-verdict",
] as const;
const PORT = Number(process.env["FIELD_PORT"] || 9880);
const RESULTS_DIR = process.env["FIELD_RESULTS"] || path.join(SCRATCH, "results");

async function runPart(name: string, part: SuiteModule, lab: LabHost): Promise<boolean> {
  const startedAt = Date.now();
  const checks: Array<{ label: string; ok: boolean; seen?: unknown }> = [];
  const notes: Record<string, unknown> = {};
  let error: string | null = null;
  try {
    await lab.size(1280, 860);
    await part.run(lab, {
      check(label, ok, seen) {
        const entry = ok || seen === undefined ? { label, ok: Boolean(ok) } : { label, ok: Boolean(ok), seen };
        checks.push(entry);
        const suffix = "seen" in entry ? ` ${JSON.stringify(entry.seen).slice(0, 600)}` : "";
        console.log(`${entry.ok ? "ok  " : "FAIL"} ${name}: ${label}${suffix}`);
      },
      note(key, value) {
        notes[key] = value;
      },
    });
  } catch (caught) {
    error = String((caught as Error)?.stack || caught).slice(0, 2000);
    console.log(`FAIL ${name}: ${error}`);
  }
  const result = {
    part: name,
    obsidian: lab.version,
    machine: machine(),
    at: new Date().toISOString(),
    seconds: Math.round((Date.now() - startedAt) / 1000),
    checks,
    error,
    notes,
  };
  await mkdir(RESULTS_DIR, { recursive: true });
  await writeFile(path.join(RESULTS_DIR, `${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
  const held = checks.filter(entry => entry.ok).length;
  console.log(`${name}: ${held} of ${checks.length} hold, ${result.seconds} s`);
  return held === checks.length && !error;
}

async function main(): Promise<void> {
  const { part: asked } = appCheckArgs(appParts);
  const selected: readonly string[] = [asked];

  const rounds = new Map<string, { setup: Partial<StartOptions>; names: string[]; modules: Map<string, SuiteModule> }>();
  const pick = appParts.filter(part => selected.includes(part));
  for (const name of pick) {
    const mod = await SUITES[name]!();
    const { alone, ...rest } = mod.setup ?? {};
    const key = alone ? name : JSON.stringify(rest);
    const existing = rounds.get(key) ?? { setup: rest, names: [] as string[], modules: new Map<string, SuiteModule>() };
    existing.names.push(name);
    existing.modules.set(name, mod);
    rounds.set(key, existing);
  }

  let good = true;
  for (const round of rounds.values()) {
    const lab = await startLab({
      port: PORT,
      ...(process.env["ORBIT_E2E_OBSIDIAN_ASAR"] ? { asar: process.env["ORBIT_E2E_OBSIDIAN_ASAR"] } : {}),
      ...round.setup,
    });
    try {
      for (const name of round.names) {
        good = (await runPart(name, round.modules.get(name)!, lab)) && good;
      }
    } finally {
      const report = await lab.stop();
      if (!report.gone) {
        good = false;
        console.log(`FAIL Obsidian did not end (${report.how ?? report.error ?? "unknown"})`);
      }
    }
  }
  process.exit(good ? 0 : 1);
}

await main();
