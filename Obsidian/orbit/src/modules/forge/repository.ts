import { changed, type Problem } from "../../contracts/forge.ts";
import { copiesCleared, getRepository, type Check } from "../../contracts/forge-act.ts";
import { repository } from "../../contracts/project.ts";
import type { Context, Of } from "../../kernel/index.ts";
import { lifetime } from "./limits.ts";
import { loadChecksForCommit } from "./pull.ts";
import type { Reply } from "./once.ts";
import type { Session } from "./session.ts";

type Input = Of<typeof getRepository.input>;
type Output = Of<typeof getRepository.output>;
type RecordOf = Record<string, unknown>;

const emptyRepo = (problem?: Problem, until?: number): Output => ({
  source: "none", checked: 0, partial: false, branch: null, head: null, checks: "unknown", private: false, writes: false,
  ...(problem && { problem }), ...(until && { until }),
});

const toProblem = (reply: Reply): { readonly problem: Problem; readonly until?: number } => {
  if (reply.is !== "refused") return { problem: "failed" };
  const map: Record<string, Problem> = {
    account: "signed-out", offline: "offline", limited: "limited", denied: "denied", missing: "missing", gone: "gone",
  };
  return { problem: map[reply.why] ?? "failed", ...(reply.until ? { until: reply.until } : {}) };
};

function summarizeChecks(checks: readonly Check[], partial: boolean): Output["checks"] {
  if (checks.some(c => c.state === "failure")) return "failure";
  if (checks.some(c => c.state === "pending")) return "pending";
  if (partial) return "unknown";
  if (checks.some(c => c.state === "success")) return "success";
  return checks.length ? "unknown" : "none";
}

export class RepositoryReader {
  readonly #ctx: Context;
  readonly #session: Session;
  readonly #cache = new Map<string, Output>();

  constructor(ctx: Context, session: Session) {
    this.#ctx = ctx;
    this.#session = session;
    ctx.hear(changed, ({ reset, repository: repo }) => {
      if (reset) {
        if (!repo) this.#cache.clear();
        else this.#cache.delete(repo.toLowerCase());
      }
    });
    ctx.hear(copiesCleared, () => { this.#cache.clear(); });
  }

  clear() { this.#cache.clear(); }

  async read(input: Input, signal: AbortSignal): Promise<Output> {
    if (!repository(input.repository)) return emptyRepo("failed");
    const repo = input.repository.toLowerCase(), mode = input.mode ?? "open";
    const saved = this.#cache.get(repo);
    const age = this.#ctx.now() - (saved?.checked ?? 0);
    if (mode === "copy") return saved ? { ...saved, source: "copy" } : emptyRepo();
    if (mode === "open" && saved && age >= 0 && age < lifetime) return { ...saved, source: "copy" };

    const opened = await this.#session.openLine(mode === "refresh");
    if ("problem" in opened) return emptyRepo(opened.problem);
    const { line } = opened;

    const infoReply = await line.get(`/repos/${repo}`, signal);
    if (infoReply.is !== "done") {
      const err = toProblem(infoReply);
      if (["denied", "missing", "gone", "signed-out"].includes(err.problem)) {
        this.#cache.delete(repo);
        return emptyRepo(err.problem, err.until);
      }
      return saved ? { ...saved, source: "copy", problem: err.problem, ...(err.until && { until: err.until }) } : emptyRepo(err.problem, err.until);
    }

    const info = infoReply.data && typeof infoReply.data === "object" ? infoReply.data as RecordOf : {};
    const branch = typeof info.default_branch === "string" && info.default_branch ? info.default_branch.slice(0, 255) : null;
    const isPrivate = info.private === true;
    const perms = info.permissions && typeof info.permissions === "object" ? info.permissions as RecordOf : {};
    const writes = perms.push === true || perms.maintain === true || perms.admin === true;

    let head: string | null = null, checks: Output["checks"] = "unknown", partial = false, problem: Problem | undefined, until: number | undefined;
    if (branch) {
      const encoded = branch.split("/").map(encodeURIComponent).join("/");
      const branchReply = await line.get(`/repos/${repo}/branches/${encoded}`, signal);
      if (branchReply.is === "done") {
        const bObj = branchReply.data && typeof branchReply.data === "object" ? branchReply.data as RecordOf : {};
        const commit = bObj.commit && typeof bObj.commit === "object" ? bObj.commit as RecordOf : {};
        head = typeof commit.sha === "string" && commit.sha ? commit.sha.slice(0, 64) : null;
        if (head) {
          const checked = await loadChecksForCommit(line, repo, head, signal);
          checks = checked.ok ? summarizeChecks(checked.checks, checked.partial) : "unknown";
          if (!checked.ok || checked.partial) {
            partial = true;
            problem = checked.problem;
            until = checked.until;
          }
        }
      } else {
        const err = toProblem(branchReply);
        partial = true;
        problem = err.problem;
        until = err.until;
      }
    } else {
      checks = "none";
    }

    const answer: Output = {
      source: "live", checked: Math.floor(this.#ctx.now()), partial, branch, head, checks, private: isPrivate, writes,
      ...(problem && { problem }), ...(until && { until }),
    };
    this.#cache.set(repo, answer);
    return answer;
  }
}
