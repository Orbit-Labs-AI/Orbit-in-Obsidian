import { changed, type Problem } from "../../contracts/forge.ts";
import { copiesCleared, getRepository, type Check } from "../../contracts/forge-act.ts";
import { repository } from "../../contracts/project.ts";
import type { Context, Of } from "../../kernel/index.ts";
import { lifetime } from "./limits.ts";
import { loadChecksForCommit } from "./pull.ts";
import { encodeRef, fields, repositoryAccess, textOf, toProblem } from "./facts.ts";
import type { Session } from "./session.ts";

type Input = Of<typeof getRepository.input>;
type Output = Of<typeof getRepository.output>;

export const emptyRepo = (problem?: Problem, until?: number): Output => ({
  source: "none", checked: 0, partial: false, branch: null, head: null, checks: "unknown", private: false, writes: false,
  ...(problem && { problem }), ...(until && { until }),
});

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

    const info = fields(infoReply.data);
    const { branch, writes } = repositoryAccess(info);
    const isPrivate = info.private === true;

    let head: string | null = null, checks: Output["checks"] = "unknown", partial = false, problem: Problem | undefined, until: number | undefined;
    if (branch) {
      const encoded = encodeRef(branch);
      const branchReply = await line.get(`/repos/${repo}/branches/${encoded}`, signal);
      if (branchReply.is === "done") {
        const bObj = fields(branchReply.data);
        const commit = fields(bObj.commit);
        head = textOf(commit.sha).slice(0, 64) || null;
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
