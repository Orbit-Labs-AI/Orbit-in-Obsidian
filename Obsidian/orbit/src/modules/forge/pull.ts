import { changed, type Problem } from "../../contracts/forge.ts";
import { getPull, type Check, type Commit, type PullFile, type PullThread } from "../../contracts/forge-act.ts";
import { repository } from "../../contracts/project.ts";
import type { Context, Of } from "../../kernel/index.ts";
import { object } from "./facts.ts";
import { Failure, nextPath } from "./line.ts";
import { lifetime } from "./limits.ts";
import type { Line, Reply } from "./once.ts";
import type { Session } from "./session.ts";

type Input = Of<typeof getPull.input>;
type Output = Of<typeof getPull.output>;
type Part = Input["part"];
type RecordOf = Record<string, unknown>;

const MAX_FILES = 1_000, MAX_COMMITS = 1_000, MAX_CHECKS = 2_000, MAX_THREADS = 500, MAX_PATCH = 200_000;
const BINARY_EXT = /\.(?:png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tar|7z|woff2?|ttf|otf|mp3|mp4|mov|webm|bin|wasm|exe|dll|so|dylib|a|o|pyc|class|jar)$/i;
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale", "error"]);
const PASSED_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

const emptyPull = (problem?: Problem, until?: number): Output => ({
  source: "none", checked: 0, partial: false, head: null, files: [], commits: [], checks: [], threads: [],
  ...(problem && { problem }), ...(until && { until }),
});

const toProblem = (reply: Reply): { readonly problem: Problem; readonly until?: number } => {
  if (reply.is === "unsure") return { problem: "failed" };
  if (reply.is === "done") return { problem: "failed" };
  const map: Record<string, Problem> = {
    account: "signed-out", offline: "offline", limited: "limited", denied: "denied", missing: "missing", gone: "gone",
  };
  return { problem: map[reply.why] ?? "failed", ...(reply.until ? { until: reply.until } : {}) };
};

export function checkState(status: unknown, conclusion: unknown): Check["state"] {
  if (typeof status === "string" && status !== "completed") return "pending";
  const value = typeof conclusion === "string" ? conclusion.toLowerCase() : "";
  if (PASSED_CONCLUSIONS.has(value)) return "success";
  if (FAILED_CONCLUSIONS.has(value)) return "failure";
  return "unknown";
}

export function statusState(value: unknown): Check["state"] {
  const s = typeof value === "string" ? value.toLowerCase() : "";
  if (s === "success") return "success";
  if (s === "pending") return "pending";
  if (s === "failure" || s === "error") return "failure";
  return "unknown";
}

function parseFile(raw: RecordOf): PullFile {
  const path = String(raw.filename ?? "").slice(0, 1_000);
  const before = typeof raw.previous_filename === "string" && raw.previous_filename ? raw.previous_filename.slice(0, 1_000) : undefined;
  const status = String(raw.status ?? "changed");
  const is: PullFile["is"] = status === "added" || status === "removed" || status === "renamed" ? status : "changed";
  const added = typeof raw.additions === "number" && raw.additions >= 0 ? Math.floor(raw.additions) : 0;
  const removed = typeof raw.deletions === "number" && raw.deletions >= 0 ? Math.floor(raw.deletions) : 0;
  const changes = typeof raw.changes === "number" && raw.changes >= 0 ? raw.changes : added + removed;
  if (typeof raw.patch === "string") {
    if (raw.patch.length > MAX_PATCH) return { path, ...(before && { before }), is, added, removed, without: "large" };
    return { path, ...(before && { before }), is, added, removed, patch: raw.patch };
  }
  if (raw.binary === true || (changes === 0 && is !== "renamed" && BINARY_EXT.test(path))) {
    return { path, ...(before && { before }), is, added, removed, without: "binary" };
  }
  if (changes > 0) return { path, ...(before && { before }), is, added, removed, without: "large" };
  return { path, ...(before && { before }), is, added, removed };
}

function parseCommit(raw: RecordOf): Commit {
  const sha = String(raw.sha ?? "").slice(0, 64);
  const commit = raw.commit && typeof raw.commit === "object" ? raw.commit as RecordOf : {};
  const msg = typeof commit.message === "string" ? commit.message.split(/\r?\n/, 1)[0] ?? "" : "";
  const user = raw.author && typeof raw.author === "object" ? String((raw.author as RecordOf).login ?? "") : "";
  const cAuthor = commit.author && typeof commit.author === "object" ? commit.author as RecordOf : {};
  const cCommitter = commit.committer && typeof commit.committer === "object" ? commit.committer as RecordOf : {};
  const author = (user || String(cAuthor.name ?? "") || "unknown").slice(0, 100);
  const at = String(cAuthor.date ?? cCommitter.date ?? "").slice(0, 40);
  return { sha, words: msg.slice(0, 300), author, at };
}

async function fetchArrayPages(line: Line, startPath: string, signal: AbortSignal, maxItems: number, maxPages: number) {
  const rows: RecordOf[] = [];
  let path = startPath, page = 1, partial = false;
  while (path) {
    const reply = await line.get(path, signal);
    if (reply.is !== "done") return { ok: false as const, ...toProblem(reply), rows, partial: true };
    if (!Array.isArray(reply.data)) return { ok: false as const, problem: "failed" as Problem, rows, partial: true };
    for (const item of reply.data) {
      if (rows.length >= maxItems) { partial = true; break; }
      if (typeof item === "object" && item !== null && !Array.isArray(item)) rows.push(item as RecordOf);
    }
    if (rows.length >= maxItems) {
      if (reply.link && /rel="next"/i.test(reply.link)) partial = true;
      break;
    }
    let next = "";
    if (reply.link) {
      try { next = nextPath(reply.link, path, page); }
      catch (error) {
        if (error instanceof Failure) return { ok: false as const, problem: "failed" as Problem, rows, partial: true };
        throw error;
      }
    }
    if (!next) break;
    if (page >= maxPages) { partial = true; break; }
    path = next;
    page++;
  }
  return { ok: true as const, rows, partial };
}

export async function loadChecksForCommit(line: Line, repo: string, sha: string, signal: AbortSignal) {
  const checks: Check[] = [];
  let partial = false, problem: Problem | undefined, until: number | undefined;

  let runPath = `/repos/${repo}/commits/${sha}/check-runs?per_page=100&page=1`, runPage = 1, runCount = 0;
  let runsOk = false;
  while (runPath) {
    const reply = await line.get(runPath, signal);
    if (reply.is !== "done") {
      const info = toProblem(reply);
      problem ??= info.problem;
      until ??= info.until;
      partial = true;
      break;
    }
    runsOk = true;
    const data = reply.data && typeof reply.data === "object" ? reply.data as RecordOf : {};
    const list = Array.isArray(data.check_runs) ? data.check_runs : [];
    const total = typeof data.total_count === "number" ? data.total_count : null;
    for (const entry of list) {
      if (checks.length >= MAX_CHECKS) { partial = true; break; }
      if (typeof entry !== "object" || entry === null) continue;
      const r = entry as RecordOf;
      const app = r.app && typeof r.app === "object" ? String((r.app as RecordOf).name ?? "") : "";
      const url = typeof r.html_url === "string" && /^https:\/\//.test(r.html_url) ? r.html_url.slice(0, 2_000) : undefined;
      checks.push({ name: String(r.name ?? "").slice(0, 300), app: app.slice(0, 200), state: checkState(r.status, r.conclusion), ...(url && { url }) });
      runCount++;
    }
    let next = "";
    if (reply.link) {
      try { next = nextPath(reply.link, runPath, runPage); }
      catch { partial = true; problem ??= "failed"; break; }
    }
    if (!next || checks.length >= MAX_CHECKS || runPage >= 10) {
      if (next || (total !== null && total > runCount)) partial = true;
      break;
    }
    runPath = next;
    runPage++;
  }

  let statusPath = `/repos/${repo}/commits/${sha}/status?per_page=100&page=1`, statusPage = 1;
  let statusesOk = false;
  while (statusPath) {
    const reply = await line.get(statusPath, signal);
    if (reply.is !== "done") {
      const info = toProblem(reply);
      problem ??= info.problem;
      until ??= info.until;
      partial = true;
      break;
    }
    statusesOk = true;
    const data = reply.data && typeof reply.data === "object" ? reply.data as RecordOf : {};
    const list = Array.isArray(data.statuses) ? data.statuses : [];
    for (const entry of list) {
      if (checks.length >= MAX_CHECKS) { partial = true; break; }
      if (typeof entry !== "object" || entry === null) continue;
      const s = entry as RecordOf;
      const url = typeof s.target_url === "string" && /^https:\/\//.test(s.target_url) ? s.target_url.slice(0, 2_000) : undefined;
      checks.push({ name: String(s.context ?? "").slice(0, 300), app: "", state: statusState(s.state), ...(url && { url }) });
    }
    let next = "";
    if (reply.link) {
      try { next = nextPath(reply.link, statusPath, statusPage); }
      catch { partial = true; problem ??= "failed"; break; }
    }
    if (!next || checks.length >= MAX_CHECKS || statusPage >= 10) {
      if (next) partial = true;
      break;
    }
    statusPath = next;
    statusPage++;
  }

  return { ok: runsOk || statusesOk, checks, partial, problem, until };
}

const threadsQuery = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id path line isOutdated isResolved
          comments(first: 100) {
            pageInfo { hasNextPage }
            nodes { databaseId author { login } body createdAt }
          }
        }
      }
    }
  }
}`;

async function loadThreads(line: Line, repo: string, number: number, signal: AbortSignal) {
  const [owner, name] = repo.split("/");
  const threads: PullThread[] = [];
  let cursor: string | null = null, page = 0, partial = false, head: string | null = null;
  while (page < 5) {
    const reply = await line.graph(threadsQuery, { owner: owner!, name: name!, number, after: cursor }, signal);
    if (reply.is !== "done") return { ok: false as const, ...toProblem(reply), head, threads, partial: true };
    const root = object(reply.data);
    const data = root.data && typeof root.data === "object" ? root.data as RecordOf : {};
    const repositoryNode = data.repository && typeof data.repository === "object" ? data.repository as RecordOf : null;
    const pr = repositoryNode?.pullRequest && typeof repositoryNode.pullRequest === "object" ? repositoryNode.pullRequest as RecordOf : null;
    if (!pr) return { ok: false as const, problem: "missing" as Problem, head, threads, partial: true };
    if (typeof pr.headRefOid === "string" && pr.headRefOid) head = pr.headRefOid.slice(0, 64);
    const block = pr.reviewThreads && typeof pr.reviewThreads === "object" ? pr.reviewThreads as RecordOf : {};
    const nodes = Array.isArray(block.nodes) ? block.nodes : [];
    for (const raw of nodes) {
      if (threads.length >= MAX_THREADS) { partial = true; break; }
      if (typeof raw !== "object" || raw === null) continue;
      const n = raw as RecordOf;
      const cBlock = n.comments && typeof n.comments === "object" ? n.comments as RecordOf : {};
      const cInfo = cBlock.pageInfo && typeof cBlock.pageInfo === "object" ? cBlock.pageInfo as RecordOf : {};
      if (cInfo.hasNextPage === true) partial = true;
      const cNodes = Array.isArray(cBlock.nodes) ? cBlock.nodes : [];
      const comments = cNodes.slice(0, 100).flatMap(c => {
        if (typeof c !== "object" || c === null) return [];
        const entry = c as RecordOf;
        const id = typeof entry.databaseId === "number" && Number.isSafeInteger(entry.databaseId) && entry.databaseId >= 1 ? entry.databaseId : 0;
        if (!id) return [];
        const author = entry.author && typeof entry.author === "object" ? String((entry.author as RecordOf).login ?? "") : "";
        return [{ id, author: author.slice(0, 100), body: String(entry.body ?? "").slice(0, 65_536), at: String(entry.createdAt ?? "").slice(0, 40) }];
      });
      threads.push({
        id: String(n.id ?? "").slice(0, 256),
        path: String(n.path ?? "").slice(0, 1_000),
        line: typeof n.line === "number" && Number.isSafeInteger(n.line) && n.line >= 0 ? n.line : null,
        outdated: n.isOutdated === true,
        resolved: n.isResolved === true,
        comments,
      });
    }
    const info = block.pageInfo && typeof block.pageInfo === "object" ? block.pageInfo as RecordOf : {};
    if (info.hasNextPage === true && typeof info.endCursor === "string") {
      page++;
      if (page >= 5 || threads.length >= MAX_THREADS) { partial = true; break; }
      cursor = info.endCursor;
    } else break;
  }
  return { ok: true as const, head, threads, partial };
}

export class PullReader {
  readonly #ctx: Context;
  readonly #session: Session;
  readonly #cache = new Map<string, Output>();

  constructor(ctx: Context, session: Session) {
    this.#ctx = ctx;
    this.#session = session;
    ctx.hear(changed, ({ reset, repository: repo, number }) => {
      if (reset) {
        if (!repo) { this.#cache.clear(); return; }
        const prefix = repo.toLowerCase() + "#";
        for (const key of this.#cache.keys()) {
          if (key.startsWith(prefix) && (!number || key.startsWith(prefix + number + ":"))) this.#cache.delete(key);
        }
      }
    });
  }

  clear() { this.#cache.clear(); }

  async read(input: Input, signal: AbortSignal): Promise<Output> {
    if (!repository(input.repository)) return emptyPull("failed");
    const repo = input.repository.toLowerCase(), part: Part = input.part, mode = input.mode ?? "open";
    const key = `${repo}#${input.number}:${part}`;
    const saved = this.#cache.get(key);
    const knownHead = this.#session.find(repo, input.number)?.facts?.pull?.head ?? null;
    const immutable = part === "files" || part === "commits";
    const age = this.#ctx.now() - (saved?.checked ?? 0);
    const freshCopy = saved && (immutable
      ? (!saved.partial && (!knownHead || saved.head === knownHead))
      : (age >= 0 && age < lifetime && (!knownHead || saved.head === knownHead)));

    if (mode === "copy") {
      if (!saved || (knownHead && saved.head && saved.head !== knownHead)) return emptyPull();
      return { ...saved, source: "copy" };
    }
    if (mode === "open" && freshCopy) return { ...saved, source: "copy" };

    const opened = await this.#session.openLine(mode === "refresh");
    if ("problem" in opened) return emptyPull(opened.problem);
    const { line } = opened;

    const headReply = await line.get(`/repos/${repo}/pulls/${input.number}`, signal);
    if (headReply.is !== "done") {
      const err = toProblem(headReply);
      if (["denied", "missing", "gone", "signed-out"].includes(err.problem)) {
        this.#cache.delete(key);
        return emptyPull(err.problem, err.until);
      }
      if (saved && (!knownHead || saved.head === knownHead)) return { ...saved, source: "copy", problem: err.problem, ...(err.until && { until: err.until }) };
      return emptyPull(err.problem, err.until);
    }
    const prObj = headReply.data && typeof headReply.data === "object" ? headReply.data as RecordOf : {};
    const head = prObj.head && typeof prObj.head === "object" && typeof (prObj.head as RecordOf).sha === "string"
      ? String((prObj.head as RecordOf).sha).slice(0, 64) : null;
    if (!head) return emptyPull("failed");

    if (saved && saved.head !== head) this.#cache.delete(key);
    const matchingSaved = saved?.head === head ? saved : undefined;
    if (mode === "open" && immutable && matchingSaved && !matchingSaved.partial) {
      return { ...matchingSaved, source: "copy" };
    }

    const checked = Math.floor(this.#ctx.now());
    let answer: Output | undefined;

    if (part === "files") {
      const res = await fetchArrayPages(line, `/repos/${repo}/pulls/${input.number}/files?per_page=100&page=1`, signal, MAX_FILES, 10);
      if (!res.ok) {
        if (matchingSaved) return { ...matchingSaved, source: "copy", problem: res.problem, ...(res.until && { until: res.until }) };
        return emptyPull(res.problem, res.until);
      }
      answer = { source: "live", checked, partial: res.partial, head, files: res.rows.map(parseFile), commits: [], checks: [], threads: [] };
    } else if (part === "commits") {
      const res = await fetchArrayPages(line, `/repos/${repo}/pulls/${input.number}/commits?per_page=100&page=1`, signal, MAX_COMMITS, 10);
      if (!res.ok) {
        if (matchingSaved) return { ...matchingSaved, source: "copy", problem: res.problem, ...(res.until && { until: res.until }) };
        return emptyPull(res.problem, res.until);
      }
      answer = { source: "live", checked, partial: res.partial, head, files: [], commits: res.rows.map(parseCommit), checks: [], threads: [] };
    } else if (part === "checks") {
      const res = await loadChecksForCommit(line, repo, head, signal);
      if (!res.ok) {
        if (matchingSaved) return { ...matchingSaved, source: "copy", problem: res.problem ?? "failed", ...(res.until && { until: res.until }) };
        return emptyPull(res.problem ?? "failed", res.until);
      }
      answer = {
        source: "live", checked, partial: res.partial, head, files: [], commits: [], checks: res.checks, threads: [],
        ...(res.problem && { problem: res.problem }), ...(res.until && { until: res.until }),
      };
    } else {
      const res = await loadThreads(line, repo, input.number, signal);
      if (!res.ok) {
        if (matchingSaved) return { ...matchingSaved, source: "copy", problem: res.problem, ...(res.until && { until: res.until }) };
        return emptyPull(res.problem, res.until);
      }
      answer = { source: "live", checked, partial: res.partial, head: res.head ?? head, files: [], commits: [], checks: [], threads: res.threads };
    }

    this.#cache.set(key, answer);
    return answer;
  }
}
