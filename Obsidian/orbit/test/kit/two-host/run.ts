import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { judge, readReport, type Plan } from "./judge.ts";
import { machineTag } from "./machine.ts";
import type { Order } from "./peer.ts";
import { makeSeed } from "./seed.ts";

const checkout = resolve(import.meta.dirname, "../../../../..");
const gate = execFileSync("/usr/bin/which", ["gate"], { encoding: "utf8" }).trim();
const pairs = resolve(gate, "../../../state/pairs");
const marker = "ORBIT_REPORT ";

const number = () => randomBytes(6).toString("hex");
const command = (order: Order) =>
  JSON.stringify(["node", relative(checkout, join(import.meta.dirname, "peer.ts")), JSON.stringify(order)]);

async function play(plan: Plan, repository: string) {
  const { run, people } = plan;
  const here = command({ side: "here", run, login: people.here, words: plan.question, seed: { repository, host: "peer-host:" } });
  const mini = command({ side: "mini", run, login: people.mini, words: plan.answer });
  const args = ["pair", "-w", "4", "-m", "4608", "-t", "420", "-q", "900", "-l", "two-host", "--here", here, "--mini", mini];
  const child = spawn(gate, args, { cwd: checkout, stdio: ["ignore", "inherit", "pipe"] });
  const stop = (signal: NodeJS.Signals) => child.kill(signal);
  process.once("SIGINT", stop).once("SIGTERM", stop);
  const reports: unknown[] = [];
  let id = "";
  for await (const line of createInterface({ input: child.stderr })) {
    if (line.startsWith(marker)) reports.push(readReport(line.slice(marker.length)));
    else console.error(line);
    id ||= /^gate: pair ([0-9a-f]+)$/.exec(line)?.[1] ?? "";
  }
  const file = join(pairs, `${id}.json`);
  return { reports, pair: id && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null };
}

const folder = await mkdtemp(join(tmpdir(), "orbit-two-host-"));
try {
  const { repository, tree } = await makeSeed(folder);
  const run = randomUUID();
  const plan: Plan = {
    run,
    seed: tree,
    machine: machineTag(run),
    people: { here: "maint", mini: "bob" },
    question: `周五能完成第 ${number()} 步吗？`,
    answer: `能，第 ${number()} 步周四就好了。`
  };
  const { reports, pair } = await play(plan, repository);
  const verdict = judge(plan, reports, pair);
  console.log(JSON.stringify({ verdict, plan, reports, pair }, null, 2));
  console.error(`${verdict.word}: ${verdict.reason}`);
  process.exitCode = { passed: 0, failed: 1, unproven: 2 }[verdict.word];
} finally {
  await rm(folder, { recursive: true, force: true });
}
