import { appendFileSync } from "node:fs";

function runnerMultiplier(job) {
  const labels = (Array.isArray(job?.labels) ? job.labels : []).map(label => String(label).toLowerCase());
  const name = String(job?.name ?? "").toLowerCase();
  if (labels.some(label => label.includes("windows")) || name.includes("windows")) return 2;
  if (labels.some(label => label.includes("macos")) || name.includes("macos")) return 10;
  return 1;
}

export function jobBilledMinutes(job, nowMs) {
  if (!job?.started_at) return 0;
  const start = Date.parse(job.started_at);
  const end = job.completed_at ? Date.parse(job.completed_at) : nowMs;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  const seconds = Math.max(0, (end - start) / 1000);
  return Math.max(1, Math.ceil(seconds / 60)) * runnerMultiplier(job);
}

export function billedMinutesOfRun(jobs, nowMs) {
  let total = 0;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const minutes = jobBilledMinutes(job, nowMs);
    total += minutes > 0 ? minutes : !job?.started_at && !job?.completed_at ? 1 : 0;
  }
  return total;
}

export function selectWithinBudget(restJobs, spentMinutes, budgetMinutes) {
  const selected = [];
  const skipped = [];
  let projectedTotal = spentMinutes;
  for (const job of Array.isArray(restJobs) ? restJobs : []) {
    const reserve = Number(job?.reserve);
    const fits = Number.isFinite(reserve) && reserve >= 0 &&
      spentMinutes < budgetMinutes && projectedTotal + reserve <= budgetMinutes;
    if (fits) {
      selected.push(job);
      projectedTotal += reserve;
    } else skipped.push(job);
  }
  return { selected, skipped, spentMinutes, budgetMinutes, projectedTotal };
}

function shardLabel(job) {
  return `shard ${job.index}/${job.of} (${job.os}, reserve ${job.reserve} min)`;
}

function writeOutputs(selected, skipped) {
  const lines = [`rest_jobs=${JSON.stringify(selected)}`, `skipped_jobs=${JSON.stringify(skipped)}`];
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  else console.log(lines.join("\n"));
}

function publishSummary(lines) {
  const text = lines.join("\n") + "\n";
  console.log(text.trimEnd());
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

function failClosed(restJobs, reason, budgetMinutes) {
  console.error(`Orbit package budget gate failed closed: ${reason}`);
  writeOutputs([], restJobs);
  const cap = Number.isFinite(budgetMinutes) ? `cap ${budgetMinutes} billed minutes` : "cap unknown";
  publishSummary([
    "### Orbit package budget gate",
    "",
    `Failed closed: ${reason}.`,
    `Spent unknown of ${cap}.`,
    "Will run: none",
    restJobs.length ? `Skipped: ${restJobs.map(shardLabel).join(", ")}` : "Skipped: none",
  ]);
}

async function fetchRunJobs({ api, repo, runId, token }) {
  const jobs = [];
  for (let page = 1; ; page += 1) {
    const url = `${api}/repos/${repo}/actions/runs/${runId}/jobs?per_page=100${page > 1 ? `&page=${page}` : ""}`;
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) throw new Error(`GitHub API responded ${response.status} ${response.statusText ?? ""}`.trim());
    let body;
    try {
      body = await response.json();
    } catch (error) {
      throw new Error(`Invalid JSON from GitHub API: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!body || !Array.isArray(body.jobs)) throw new Error("Invalid jobs response from GitHub API: missing jobs array");
    jobs.push(...body.jobs);
    const total = Number.isFinite(body.total_count) ? body.total_count : jobs.length;
    if (body.jobs.length < 100 || jobs.length >= total || page >= 100) break;
  }
  return jobs;
}

async function main() {
  const rawRest = process.env.REST_JOBS ?? "[]";
  const rawBudget = process.env.BUDGET_MINUTES ?? "";
  const budgetMinutes = Number(rawBudget);
  const validBudget = rawBudget.trim() !== "" && Number.isFinite(budgetMinutes) && budgetMinutes >= 0;
  let restJobs;
  try {
    restJobs = JSON.parse(rawRest);
    if (!Array.isArray(restJobs)) throw new Error("not a JSON array");
  } catch (error) {
    return failClosed([], `Invalid REST_JOBS: ${error instanceof Error ? error.message : String(error)}`, validBudget ? budgetMinutes : NaN);
  }
  if (!validBudget) return failClosed(restJobs, `Invalid BUDGET_MINUTES: ${JSON.stringify(rawBudget)}`, NaN);
  const token = process.env.GITHUB_TOKEN ?? "";
  if (!token) return failClosed(restJobs, "GITHUB_TOKEN is missing", budgetMinutes);
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const runId = process.env.GITHUB_RUN_ID ?? "";
  if (!repo || !runId) return failClosed(restJobs, "GITHUB_REPOSITORY or GITHUB_RUN_ID is missing", budgetMinutes);
  const api = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  let jobs;
  try {
    jobs = await fetchRunJobs({ api, repo, runId, token });
  } catch (error) {
    return failClosed(restJobs, error instanceof Error ? error.message : String(error), budgetMinutes);
  }
  const spentMinutes = billedMinutesOfRun(jobs, Date.now());
  const result = selectWithinBudget(restJobs, spentMinutes, budgetMinutes);
  writeOutputs(result.selected, result.skipped);
  publishSummary([
    "### Orbit package budget gate",
    "",
    `Spent ${spentMinutes} of ${budgetMinutes} billed minutes (cap ${budgetMinutes}), projected total ${result.projectedTotal}.`,
    result.selected.length ? `Will run: ${result.selected.map(shardLabel).join(", ")}` : "Will run: none",
    result.skipped.length ? `Skipped: ${result.skipped.map(shardLabel).join(", ")}` : "Skipped: none",
  ]);
}

if (import.meta.main) await main();
