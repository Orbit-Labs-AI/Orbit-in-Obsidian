import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { billedMinutesOfRun, jobBilledMinutes, selectWithinBudget } from "./package-budget.mjs";

const script = fileURLToPath(new URL("./package-budget.mjs", import.meta.url));
const run = promisify(execFile);
const restJobs = [
  { os: "windows-latest", index: 3, of: 8, reserve: 12 },
  { os: "windows-latest", index: 6, of: 8, reserve: 12 },
  { os: "windows-latest", index: 1, of: 8, reserve: 28 },
];
const t0 = Date.parse("2026-01-01T00:00:00Z");
const iso = ms => new Date(ms).toISOString();
const job = (name, labels, minutes, completed = true) => ({
  name, labels, started_at: iso(t0), completed_at: completed ? iso(t0 + minutes * 60_000) : null,
});

test("jobBilledMinutes rounds up, multiplies by runner family and costs nothing before it starts", () => {
  const now = t0 + 10 * 60_000;
  assert.equal(jobBilledMinutes({ name: "Build", labels: ["ubuntu-latest"], started_at: iso(t0), completed_at: iso(t0 + 60_000) }, now), 1);
  assert.equal(jobBilledMinutes({ name: "Build", labels: ["ubuntu-latest"], started_at: iso(t0), completed_at: iso(t0 + 61_000) }, now), 2);
  assert.equal(jobBilledMinutes({ name: "Obsidian on windows-latest (shard 4/8)", labels: ["windows-latest"], started_at: iso(t0), completed_at: iso(t0 + 61_000) }, now), 4);
  assert.equal(jobBilledMinutes({ name: "Installer on windows-latest", labels: [], started_at: iso(t0), completed_at: iso(t0 + 59_000) }, now), 2);
  assert.equal(jobBilledMinutes({ name: "Cross platform", labels: ["macos-latest"], started_at: iso(t0), completed_at: iso(t0 + 10_000) }, now), 10);
  assert.equal(jobBilledMinutes({ name: "Queued", labels: ["windows-latest"], started_at: null, completed_at: null }, now), 0);
  assert.equal(jobBilledMinutes({ name: "Running", labels: ["ubuntu-latest"], started_at: iso(t0), completed_at: null }, now), 10);
});

test("billedMinutesOfRun sums the run and charges a running gate at least one minute", () => {
  const now = t0 + 40 * 60_000;
  const jobs = [
    job("Build and stage next package", ["ubuntu-latest"], 2),
    job("Installer on windows-latest", ["windows-latest"], 8),
    job("Obsidian on windows-latest (shard 4/8)", ["windows-latest"], 6),
    { name: "Budget gate for wave 2 shards", labels: ["ubuntu-latest"], started_at: null, completed_at: null },
  ];
  assert.equal(billedMinutesOfRun(jobs, now), 31);
  assert.equal(billedMinutesOfRun([job("Build", ["ubuntu-latest"], 3)], now), 3);
});

test("clean wave 1 leaves room for 3/8 and 6/8 while skipping modeled 28m shard 1/8", () => {
  const result = selectWithinBudget(restJobs, 40, 68);
  assert.deepEqual(result.selected.map(one => one.index), [3, 6]);
  assert.deepEqual(result.skipped.map(one => one.index), [1]);
  assert.equal(result.spentMinutes, 40);
  assert.equal(result.budgetMinutes, 68);
  assert.equal(result.projectedTotal, 64);
});

test("slow wave 1 selects only the first shard that fits and skips the rest", () => {
  const result = selectWithinBudget(restJobs, 50, 68);
  assert.deepEqual(result.selected.map(one => one.index), [3]);
  assert.deepEqual(result.skipped.map(one => one.index), [6, 1]);
  assert.equal(result.projectedTotal, 62);
});

test("exhausted wave 1 skips every remaining shard", () => {
  for (const spent of [68, 57]) {
    const result = selectWithinBudget(restJobs, spent, 68);
    assert.deepEqual(result.selected, []);
    assert.deepEqual(result.skipped, restJobs);
    assert.equal(result.projectedTotal, spent);
  }
});

async function api(status, body) {
  const server = createServer((request, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  return { url: "http://127.0.0.1:" + port, close: () => new Promise(done => server.close(done)) };
}

async function gate(t, env) {
  const dir = mkdtempSync(join(tmpdir(), "orbit-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "output"), summary = join(dir, "summary.md");
  const full = {
    PATH: process.env.PATH ?? "", REST_JOBS: JSON.stringify(restJobs), BUDGET_MINUTES: "68",
    GITHUB_REPOSITORY: "Orbit-Labs-AI/Orbit-in-Obsidian", GITHUB_RUN_ID: "9001", GITHUB_TOKEN: "test-token",
    GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env,
  };
  for (const key of Object.keys(full)) if (full[key] === undefined) delete full[key];
  let result;
  try {
    result = await run(process.execPath, [script], { env: full, timeout: 15_000 });
  } catch (error) {
    result = { exit: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
  const read = file => { try { return readFileSync(file, "utf8"); } catch { return null; } };
  const outputs = Object.fromEntries((read(output) ?? "").trim().split("\n").filter(Boolean).map(line => {
    const at = line.indexOf("=");
    return [line.slice(0, at), line.slice(at + 1)];
  }));
  return { exit: result.code ?? 0, stdout: result.stdout, stderr: result.stderr, outputs, summary: read(summary) ?? "" };
}

test("a clean gate writes the selected and skipped shards and names them in the summary", async t => {
  const server = await api(200, { total_count: 2, jobs: [job("Build and stage next package", ["ubuntu-latest"], 6), job("Installer on windows-latest", ["windows-latest"], 15)] });
  t.after(() => server.close());
  const result = await gate(t, { GITHUB_API_URL: server.url });
  assert.equal(result.exit, 0);
  assert.equal(result.outputs.rest_jobs, JSON.stringify(restJobs.slice(0, 2)));
  assert.equal(result.outputs.skipped_jobs, JSON.stringify(restJobs.slice(2)));
  assert.match(result.summary, /Spent 36 of 68 billed minutes/);
  assert.match(result.summary, /cap 68/);
  assert.match(result.summary, /shard 3\/8/);
  assert.match(result.summary, /shard 6\/8/);
  assert.match(result.summary, /Skipped: shard 1\/8 \(windows-latest, reserve 28 min\)/);
});

test("an HTTP failure, bad JSON or missing token fails closed with every shard skipped", async t => {
  const broken = await api(500, { message: "server error" });
  const garbled = await api(200, "not json");
  t.after(() => broken.close());
  t.after(() => garbled.close());
  const cases = [
    [{ GITHUB_API_URL: broken.url }, /500/],
    [{ GITHUB_API_URL: garbled.url }, /Invalid JSON/],
    [{ GITHUB_TOKEN: undefined }, /GITHUB_TOKEN/],
  ];
  for (const [env, reason] of cases) {
    const result = await gate(t, env);
    assert.equal(result.exit, 0, result.stderr);
    assert.equal(result.outputs.rest_jobs, "[]");
    assert.equal(result.outputs.skipped_jobs, JSON.stringify(restJobs));
    assert.match(result.summary, /failed closed/i);
    assert.match(result.summary, reason);
    assert.match(result.summary, /shard 1\/8/);
    assert.match(result.summary, /shard 3\/8/);
    assert.match(result.summary, /shard 6\/8/);
  }
});
