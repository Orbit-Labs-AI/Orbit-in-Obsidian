import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { makeOrbitSeed, stagePeerBuild, validateOrbitPackage, type PeerBuild } from "../../kit/two-host/seed.ts";

const checkout = resolve(import.meta.dirname, "../../../../..");
const gate = execFileSync("/usr/bin/which", ["gate"], { encoding: "utf8" }).trim();
const pairs = resolve(gate, "../../../state/pairs");

type Side = "here" | "mini";
type Role = "alice" | "bob";

export interface PeerOrder {
  readonly side: Side;
  readonly role: Role;
  readonly run: string;
  readonly stories: readonly string[];
  readonly shots: boolean;
  readonly seed?: string;
  readonly empty?: boolean;
  readonly candidate?: PeerBuild;
}

const peerArgv = (order: PeerOrder, peerFile: string) => [
  "node",
  relative(checkout, peerFile),
  JSON.stringify(order),
];

function makeOrders(
  run: string,
  stories: readonly string[],
  repository: string,
  shots: boolean,
  empty: boolean, candidate: PeerBuild | undefined,
): Record<Side, PeerOrder> {
  const common = { run, stories, shots, ...empty ? { empty } : {}, ...candidate ? { candidate } : {} };
  return {
    here: { ...common, side: "here", role: "alice", ...(!empty && { seed: repository }) },
    mini: { ...common, side: "mini", role: "bob" },
  };
}

async function collect(dir: string, order: PeerOrder, shots: string | null, saved: string[]) {
  const report = JSON.parse(await readFile(join(dir, "report.json"), "utf8"));
  if (report.run !== order.run || report.side !== order.side || report.role !== order.role) throw new Error("Wrong pair report");
  if (shots) {
    await mkdir(shots, { recursive: true });
    for (const file of report.shots) {
      if (!/^[a-z0-9-]+\.png$/.test(file)) throw new Error(`Invalid shot name: ${file}`);
      const bytes = await readFile(join(dir, file));
      if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) throw new Error(`Invalid shot: ${file}`);
      await writeFile(join(shots, file), bytes, { flag: "wx" });
      saved.push(join(shots, file));
    }
  }
  return report;
}

async function playPair(orders: Record<Side, PeerOrder>, shots: string | null, peerFile: string, label = "two-macs-agent") {
  const args = [
    "pair", "-w", "2", "-m", "3072", "-t", String(orders.here.stories.length > 2 ? 620 : 360), "-q", "3600", "-l", label,
    "--here", JSON.stringify(peerArgv(orders.here, peerFile)),
    "--mini", JSON.stringify(peerArgv(orders.mini, peerFile)),
  ];
  const child = spawn(gate, args, { cwd: checkout, stdio: ["ignore", "inherit", "pipe"] });
  const stop = (signal: NodeJS.Signals) => child.kill(signal);
  process.once("SIGINT", stop).once("SIGTERM", stop);
  const exit = new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => resolve(code ?? 1));
  });
  const dirs = new Map<Side, string>();
  let id = "";
  for await (const line of createInterface({ input: child.stderr })) {
    console.error(line);
    id ||= /^gate: pair ([0-9a-f]+)$/.exec(line)?.[1] ?? "";
    const match = /^gate: returned .* ORBIT_GATE_OUT: (.+\/gate-out\/([0-9a-f]+)\/(here|mini))$/.exec(line);
    if (match && id && match[2] === id) dirs.set(match[3] as Side, match[1]!);
  }
  const code = await exit;
  const file = join(pairs, `${id}.json`);
  const saved: string[] = [];
  const reports = [];
  for (const [side, dir] of dirs) reports.push(await collect(dir, orders[side], shots, saved));
  const ok = code === 0 && reports.length === 2 && reports.every(row => row.ok);
  return { code: ok ? 0 : code || 1, reports, shots: saved.sort(), pair: id && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null };
}

const { values } = parseArgs({
  options: {
    package: { type: "string" },
    "package-id": { type: "string" },
    shots: { type: "string" },
    stories: { type: "string", default: "s1" },
    out: { type: "string" },
    peer: { type: "string" },
    empty: { type: "boolean" },
  },
});

const peerFile = values.peer ? resolve(checkout, values.peer) : join(import.meta.dirname, "two-macs.peer.ts");
const packageDir = values.package ? resolve(values.package) : resolve(checkout, "Obsidian/orbit/dist");
const checked = values.peer && !values.package ? null : await validateOrbitPackage(packageDir);
if (checked && !checked.ok) {
  console.error(checked.reason);
  process.exit(2);
}

const stories = values.stories.split(",").map(s => s.trim()).filter(Boolean);
const emptySeed = values.empty ?? Boolean(values.peer);
const shotsDir = values.shots ? resolve(values.shots) : null;
const unseeded = emptySeed && checked;
const folder = await mkdtemp(join(unseeded ? checkout : tmpdir(), "orbit-two-macs-seed-"));

try {
  const candidate = unseeded ? await stagePeerBuild(unseeded.dir, folder) : undefined;
  if (values["package-id"] !== undefined && values["package-id"] !== candidate?.digest) {
    throw Error("Founding package differs from the tested input");
  }
  const seed = emptySeed ? null : await makeOrbitSeed(folder, checked?.dir ?? packageDir);
  const repository = seed?.repository ?? "", tree = seed?.tree ?? null, version = seed?.version ?? checked?.version ?? null;
  const run = randomUUID();
  const result = await playPair(makeOrders(run, stories, repository, Boolean(shotsDir), emptySeed, candidate), shotsDir, peerFile, values.peer ? "found-team-pair" : "two-macs-agent");
  const summary = {
    run,
    version,
    packageId: candidate?.digest,
    tree,
    stories,
    code: result.code,
    pair: result.pair,
    shots: result.shots,
    reports: result.reports,
  };
  if (values.out) {
    await mkdir(resolve(values.out, ".."), { recursive: true });
    await writeFile(resolve(values.out), JSON.stringify(summary, null, 2) + "\n");
  }
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = result.code;
} finally {
  await rm(folder, { recursive: true, force: true });
}
