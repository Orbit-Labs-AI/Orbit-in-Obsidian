import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { pairGateArgs } from "./budget.ts";
import { DEFAULT_ORDER_SEED, makeDayActions } from "./day-of-work.ts";
import { ALL_JOURNEYS, APART_JOURNEYS, journeys } from "./journeys.ts";
import { judge, judgeAll } from "./judge.ts";
import { machineTag, peerCommand } from "./machine.ts";
import { readReports } from "./reports.ts";
import { makeOrbitSeed, makeSeed, validateOrbitPackage } from "./seed.ts";
import { collectShots, parseGateOutLine } from "./shots.ts";
import type { AdapterName, JourneyId, Order, Plan, Side } from "./types.ts";

const checkout = resolve(import.meta.dirname, "../../../../..");
const relayPrefix = "ORBIT_PAIR ";

const number = () => randomBytes(6).toString("hex");
const peerArgv = (order: Order) => ["node", relative(checkout, join(import.meta.dirname, "peer.ts")), JSON.stringify(order)];

function resolveSelection(positionals: string[], set?: string, all?: boolean): JourneyId[] {
  const picked: string[] = [];
  if (all) picked.push(...ALL_JOURNEYS);
  else if (set === "apart") picked.push(...APART_JOURNEYS);
  else if (set === "all") picked.push(...ALL_JOURNEYS);
  else if (set === "full") picked.push(...ALL_JOURNEYS, "day-of-work");
  else if (set) throw new Error(`unknown journey set: ${set}`);
  if (positionals.length) picked.push(...positionals);
  const chosen = picked.length ? [...new Set(picked)] : ["comment-reply"];
  for (const id of chosen) {
    if (!Object.hasOwn(journeys, id)) throw new Error(`unknown journey: ${id} (known: ${Object.keys(journeys).join(", ")})`);
  }
  return chosen as JourneyId[];
}

function makeOrders(plans: readonly Plan[], repository: string, host: string, adapter: AdapterName, shots: boolean): Record<Side, Order> {
  const first = plans[0]!;
  return {
    here: {
      side: "here",
      run: first.run,
      login: first.people.here,
      otherLogin: first.people.mini,
      adapter,
      ...(shots ? { shots } : {}),
      journeys: plans.map(plan => ({
        journey: plan.journey,
        words: plan.words.here,
        allWords: { here: plan.words.here, mini: plan.words.mini },
        ...(plan.orderSeed ? { orderSeed: plan.orderSeed } : {}),
        ...(plan.dayActions ? { dayActions: plan.dayActions } : {}),
      })),
      seed: { repository, host },
    },
    mini: {
      side: "mini",
      run: first.run,
      login: first.people.mini,
      otherLogin: first.people.here,
      adapter,
      ...(shots ? { shots } : {}),
      journeys: plans.map(plan => ({
        journey: plan.journey,
        words: plan.words.mini,
        allWords: { here: plan.words.here, mini: plan.words.mini },
        ...(plan.orderSeed ? { orderSeed: plan.orderSeed } : {}),
        ...(plan.dayActions ? { dayActions: plan.dayActions } : {}),
      })),
    },
  };
}

async function playPair(plans: readonly Plan[], repository: string, adapter: AdapterName, shotsDir: string | null) {
  const lease = join(tmpdir(), "orbit-two-host-pair");
  await mkdir(lease);
  try {
    await writeFile(join(lease, "pid"), String(process.pid));
    return await runPair(plans, repository, adapter, shotsDir);
  } finally {
    await rm(lease, { recursive: true, force: true });
  }
}

async function runPair(plans: readonly Plan[], repository: string, adapter: AdapterName, shotsDir: string | null) {
  const gate = execFileSync("/usr/bin/which", ["gate"], { encoding: "utf8" }).trim();
  const pairs = resolve(gate, "../../../state/pairs");
  const orders = makeOrders(plans, repository, "peer-host:", adapter, Boolean(shotsDir));
  const here = JSON.stringify(peerArgv(orders.here));
  const mini = JSON.stringify(peerArgv(orders.mini));
  const args = pairGateArgs({ journeys: plans.map(plan => plan.journey), here, mini, packageRound: Boolean(process.env.ORBIT_PACKAGE_ROUND) });
  const child = spawn(gate, args, { cwd: checkout, stdio: ["ignore", "inherit", "pipe"] });
  const stop = (signal: NodeJS.Signals) => child.kill(signal);
  process.once("SIGINT", stop).once("SIGTERM", stop);
  const returned: Array<{ dir: string; pair: string; side: "here" | "mini" }> = [];
  let id = "";
  let admitted: number | undefined;
  for await (const line of createInterface({ input: child.stderr })) {
    if (/^gate: .* on pair, weight /.test(line)) admitted ??= Date.now();
    console.error(line);
    id ||= /^gate: pair ([0-9a-f]+)$/.exec(line)?.[1] ?? "";
    const out = parseGateOutLine(line);
    if (out) returned.push(out);
  }
  const file = join(pairs, `${id}.json`);
  const dirs: Partial<Record<Side, string>> = {};
  for (const out of returned) if (!id || out.pair === id) dirs[out.side] = out.dir;
  const reports = await readReports(dirs, plans.map(plan => plan.journey));
  let shots: string[] = [];
  if (shotsDir) {
    try {
      shots = await collectShots(dirs, reports, shotsDir);
    } catch (error) {
      console.error("two-host shots not collected: " + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { reports, activeMs: admitted ? Date.now() - admitted : 0, pair: id && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null, shots };
}

async function playPeers(plans: readonly Plan[], repository: string, adapter: AdapterName, host?: string) {
  if (host && !/^[\w][\w.-]*$/.test(host)) throw Error("Use an SSH host alias");
  const scratch = await mkdtemp(join(tmpdir(), "orbit-two-host-rehearsal-"));
  const id = host ? plans[0]!.run : `rehearsal-${number()}`;
  const startedAt = Date.now();
  const orders = makeOrders(plans, repository, host ? host + ":" : "", adapter, false);
  const dirs: Partial<Record<Side, string>> = {
    here: join(scratch, "gate-out", id, "here"),
    mini: join(scratch, "gate-out", id, "mini"),
  };
  const reports: unknown[] = [];
  const cleanups: Record<Side, unknown> = { here: null, mini: null };
  const exits: Record<Side, number | null> = { here: null, mini: null };

  try {
    const spawnPeer = (side: Side) => {
      if (host && side === "mini") {
        const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout, encoding: "utf8", timeout: 5000 }).trim();
        return spawn("ssh", ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "UpdateHostKeys=no",
          host, peerCommand(checkout, commit, JSON.stringify(orders.mini))], { stdio: ["pipe", "pipe", "pipe"] });
      }
      const [, ...args] = peerArgv(orders[side]);
      return spawn(process.execPath, args, {
        cwd: checkout,
        env: { ...process.env, ORBIT_GATE_SCRATCH: scratch, ORBIT_GATE_ID: id, ORBIT_GATE_MACHINE: side, ORBIT_GATE_OUT: dirs[side]! },
        stdio: ["pipe", "pipe", "pipe"],
      });
    };
    const here = spawnPeer("here");
    const mini = spawnPeer("mini");
    const stop = (signal: NodeJS.Signals) => {
      here.kill(signal);
      mini.kill(signal);
    };
    process.once("SIGINT", stop).once("SIGTERM", stop);

    const wireOut = async (from: Side, child: typeof here, other: typeof here) => {
      try {
        for await (const line of createInterface({ input: child.stdout })) {
          if (!line.startsWith(relayPrefix)) continue;
          const frame = JSON.parse(line.slice(relayPrefix.length));
          if (frame.kind === "report" && host && from === "mini") {
            reports.push(frame.report);
          } else if (frame.kind === "cleanup") {
            cleanups[from] = { ok: frame.ok === true, pidsGone: frame.pidsGone === true, portsClosed: frame.portsClosed === true };
          } else if (!other.stdin.destroyed && !other.stdin.writableEnded) {
            other.stdin.write(`${line}\n`);
          }
        }
      } finally {
        if (!other.stdin.destroyed && !other.stdin.writableEnded) other.stdin.end();
      }
    };
    const wireErr = async (child: typeof here) => {
      for await (const line of createInterface({ input: child.stderr })) {
        console.error(line);
      }
    };
    const waitExit = (side: Side, child: typeof here) =>
      new Promise<void>(resolve => child.once("close", code => { exits[side] = code ?? 1; resolve(); }));

    await Promise.all([
      wireOut("here", here, mini),
      wireOut("mini", mini, here),
      wireErr(here),
      wireErr(mini),
      waitExit("here", here),
      waitExit("mini", mini),
    ]);
    reports.push(...await readReports(dirs, plans.map(plan => plan.journey)));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  const scratchGone = !existsSync(scratch);
  const hostState = (side: Side) => ({
    exit: exits[side],
    cleanup: cleanups[side],
    gate: { pidsGone: (cleanups[side] as { pidsGone?: boolean } | null)?.pidsGone === true, scratchGone },
    released: true,
    status: "gone",
  });
  const ok = exits.here === 0 && exits.mini === 0 && scratchGone;
  const cleaned = (side: Side) => {
    const row = cleanups[side] as { ok?: boolean; pidsGone?: boolean; portsClosed?: boolean } | null;
    return row?.ok === true && row.pidsGone === true && row.portsClosed === true;
  };
  const clean = scratchGone && cleaned("here") && cleaned("mini");
  const pair = {
    id,
    at: new Date(startedAt).toISOString(),
    state: ok ? "passed" : clean ? "failed" : "broken",
    hosts: { here: hostState("here"), mini: hostState("mini") },
    first: ok ? null : { machine: exits.here ? "here" : "mini", code: exits.here || exits.mini || 1, reason: "peer exited" },
    seconds: (Date.now() - startedAt) / 1000,
  };
  return { reports, pair, activeMs: Date.now() - startedAt, shots: [] as string[] };
}

const { values, positionals } = parseArgs({
  options: {
    set: { type: "string" },
    all: { type: "boolean" },
    rehearse: { type: "boolean" },
    host: { type: "string" },
    "out-dir": { type: "string" },
    adapter: { type: "string", default: "dev23" },
    package: { type: "string" },
    "order-seed": { type: "string" },
    shots: { type: "string" },
  },
  allowPositionals: true,
});

const selected = resolveSelection(positionals, values.set, values.all);
const adapter = values.adapter as AdapterName;
if (adapter !== "dev23" && adapter !== "orbit") throw new Error(`unknown adapter: ${adapter}`);

const mixed = selected.includes("moves-later");
if (mixed && adapter === "orbit") throw new Error("moves-later starts on dev.23; use --adapter dev23");

let orbitPackageDir = "";
if (adapter === "orbit" || mixed) {
  const candidate = values.package ? resolve(values.package) : resolve(checkout, "Obsidian/orbit/dist");
  const checked = await validateOrbitPackage(candidate);
  if (!checked.ok) {
    const verdict = { word: "unproven" as const, reason: checked.reason };
    console.log(JSON.stringify({ verdict }, null, 2));
    console.error(`unproven: ${checked.reason}`);
    process.exit(2);
  }
  orbitPackageDir = checked.dir;
}

const folder = await mkdtemp(join(tmpdir(), "orbit-two-host-"));
try {
  const { repository, tree } = mixed
    ? await makeSeed(folder, orbitPackageDir)
    : adapter === "orbit"
      ? await makeOrbitSeed(folder, orbitPackageDir)
      : await makeSeed(folder);
  const run = randomUUID();
  const machine = machineTag(run);
  const people = { here: "maint", mini: "bob" } as const;
  const orderSeed = values["order-seed"]?.trim() || DEFAULT_ORDER_SEED;
  const plans: Plan[] = selected.map(id => ({
    run,
    journey: id,
    seed: tree,
    machine,
    people,
    words: journeys[id].makeWords(number),
    ...(id === "day-of-work" ? { orderSeed, dayActions: makeDayActions(orderSeed, number) } : {}),
  }));

  const shotsDir = values.shots ? resolve(values.shots) : null;
  if (values.host && (values.rehearse || shotsDir)) throw Error("Use --host without --rehearse or --shots");
  const { reports, pair, activeMs, shots } = values.rehearse || values.host
    ? await playPeers(plans, repository, adapter, values.host)
    : await playPair(plans, repository, adapter, shotsDir);

  if (plans.length === 1) {
    const plan = plans[0]!;
    const verdict = judge(plan, reports, pair);
    const rehearsal = values.rehearse ? judge(plan, reports, pair, { ignoreDistinctMachines: true }) : undefined;
    const output = rehearsal ? { verdict, rehearsal, plan, reports, pair, activeMs, shots } : { verdict, plan, reports, pair, activeMs, shots };
    if (values["out-dir"]) {
      await mkdir(values["out-dir"], { recursive: true });
      await writeFile(join(values["out-dir"], `${plan.journey}.json`), JSON.stringify(output, null, 2) + "\n");
    }
    console.log(JSON.stringify(output, null, 2));
    console.error(`${verdict.word}: ${verdict.reason}`);
    if (verdict.checks?.length) {
      console.error(`  checks: ${verdict.checks.map(c => `${c.name}=${c.word}`).join(", ")}`);
    }
    if (rehearsal) console.error(`rehearsal (same Mac ignored): ${rehearsal.word}: ${rehearsal.reason}`);
    process.exitCode = { passed: 0, failed: 1, unproven: 2 }[verdict.word];
  } else {
    const evaluated = judgeAll(plans, reports, pair);
    const rehearsal = values.rehearse ? judgeAll(plans, reports, pair, { ignoreDistinctMachines: true }) : undefined;
    const output = rehearsal ? { ...evaluated, rehearsal, pair, activeMs, shots } : { ...evaluated, pair, activeMs, shots };
    if (values["out-dir"]) {
      await mkdir(values["out-dir"], { recursive: true });
      for (const item of evaluated.results) {
        const record = { verdict: item.verdict, plan: item.plan, reports: item.reports, pair: item.pair, activeMs };
        await writeFile(join(values["out-dir"], `${item.journey}.json`), JSON.stringify(record, null, 2) + "\n");
      }
    }
    console.log(JSON.stringify(output, null, 2));
    for (const item of evaluated.results) {
      console.error(`[${item.journey}] ${item.verdict.word}: ${item.verdict.reason}`);
      if (item.verdict.checks?.length) {
        console.error(`  checks: ${item.verdict.checks.map(c => `${c.name}=${c.word}`).join(", ")}`);
      }
    }
    if (rehearsal) {
      for (const item of rehearsal.results) {
        console.error(`[rehearsal ${item.journey}] ${item.verdict.word}: ${item.verdict.reason}`);
      }
    }
    console.error(`${evaluated.verdict.word}: ${evaluated.verdict.reason}`);
    process.exitCode = { passed: 0, failed: 1, unproven: 2 }[evaluated.verdict.word];
  }
} finally {
  await rm(folder, { recursive: true, force: true });
}
