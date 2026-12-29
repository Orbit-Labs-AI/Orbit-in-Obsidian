import { attempts, createComment, createIssue, refusals, reviewPull, settleAttempt, type Account, type AttemptKey } from "../../../contracts/forge-act.ts";
import { repository } from "../../../contracts/project.ts";
import { Refusal, type Context, type Eye, type Gesture, type Json, type Name, type Of, type Reach, type Speaker } from "../../../kernel/index.ts";
import { outgo } from "../../../shared/outgoing.ts";
import { sharedSources } from "../sharing.ts";
import { fields, isObj, object, positiveInt, sameLogin, textOf } from "../facts.ts";
import { Failure, nextPath } from "../line.ts";
import { answered, keyOf, once, refuse, type Act, type Line, type Reply } from "../once.ts";

export type LineOf = (account: Account, verify?: () => void) => Promise<Line>;
export type AfterAct = (repo: string, number?: number) => Promise<void>;
type RecordOf = Record<string, unknown>;
type Mark = { readonly after: number };

const MAX_SCAN_PAGES = 50;

export const norm = (value: string): string => value.replace(/\r\n?/g, "\n");
export const userLogin = (raw: RecordOf): string => isObj(raw.user) ? textOf(raw.user.login) : "";

export async function scanPages(line: Line, startPath: string, signal: AbortSignal, uncertain: boolean, maxPages = MAX_SCAN_PAGES): Promise<RecordOf[]> {
  const rows: RecordOf[] = [];
  let path = startPath, page = 1;
  while (path) {
    const reply = await line.get(path, signal);
    if (reply.is !== "done") {
      if (reply.is === "refused" && reply.why === "account") throw refuse("account");
      if (uncertain) throw refuse("unsure");
      answered(reply);
      throw refuse("offline");
    }
    if (!Array.isArray(reply.data)) throw refuse(uncertain ? "unsure" : "refused");
    for (const entry of reply.data) {
      if (!isObj(entry)) throw refuse(uncertain ? "unsure" : "refused");
      rows.push(entry);
    }
    let next = "";
    if (reply.link) {
      try { next = nextPath(reply.link, path, page, line.base); }
      catch (error) {
        if (error instanceof Failure) throw refuse(uncertain ? "unsure" : "refused");
        throw error;
      }
    }
    if (!next) break;
    if (page >= maxPages) throw refuse(uncertain ? "unsure" : "refused");
    path = next;
    page++;
  }
  return rows;
}

export const checkRepo = (repo: string): string => {
  if (!repository(repo)) throw refuse("refused");
  return repo;
};

export function itemPath(input: { repository: string; number: number }, kind: "issues" | "pulls") {
  return `/repos/${checkRepo(input.repository)}/${kind}/${input.number}`;
}

export const issueHistory = (repo: string) => `/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=100&page=1`;

async function findPost(
  line: Line, path: string, signal: AbortSignal, before: Mark, input: { account: Account; text: string },
  key: "id" | "number", match: (row: RecordOf) => boolean,
) {
  const want = norm(input.text);
  const rows = await scanPages(line, path, signal, true);
  const found = rows.find(row => positiveInt(row[key]) > before.after && sameLogin(userLogin(row), input.account.login)
    && match(row) && norm(textOf(row.body)) === want);
  return found ? positiveInt(found[key]) : 0;
}

export function pullRefs(pull: RecordOf) {
  return { head: String(fields(pull.head).sha ?? ""), base: String(fields(pull.base).ref ?? "") };
}

async function markAfter(line: Line, path: string, signal: AbortSignal, key: "id" | "number") {
  const existing = await scanPages(line, path, signal, false);
  const after = existing.reduce((max, row) => Math.max(max, positiveInt(row[key])), 0);
  return { go: { after } };
}

function created<T>(reply: Reply, key: "id" | "number", data: (id: number) => T): Reply<T> {
  if (reply.is !== "done") return reply;
  const id = positiveInt(fields(reply.data)[key]);
  return id ? { is: "done", data: data(id) } : { is: "unsure" };
}

const reviewEvent = { approve: "APPROVE", changes: "REQUEST_CHANGES", comment: "COMMENT" } as const;
const reviewState = { approve: "APPROVED", changes: "CHANGES_REQUESTED", comment: "COMMENTED" } as const;

export const commentAct: Act<Of<typeof createComment.input>, Of<typeof createComment.output>, Mark> = {
  async look(input, line, before, turn) {
    const path = itemPath(input, "issues");
    const commentsPath = path + "/comments?per_page=100&page=1";
    if (before !== null) {
      const comment = await findPost(line, commentsPath, turn.signal, before, input, "id", row => typeof row.body === "string");
      if (comment) return { done: { comment } };
    }
    const item = object(answered(await line.get(path, turn.signal)));
    if (item.locked === true) throw refuse("changed", { now: { locked: true } });
    if (before !== null) return { go: before };
    return markAfter(line, commentsPath, turn.signal, "id");
  },
  async send(input, line, _mark, turn) {
    const reply = await line.send("POST", itemPath(input, "issues") + "/comments", { body: input.text }, turn.signal);
    return created(reply, "id", comment => ({ comment }));
  },
};

export const reviewAct: Act<Of<typeof reviewPull.input>, Of<typeof reviewPull.output>, Mark> = {
  async look(input, line, before, turn) {
    const path = itemPath(input, "pulls");
    if (input.verdict === "changes" && !input.text.trim()) throw new Refusal("no-words", reviewPull.refuses["no-words"]);
    const reviewsPath = path + "/reviews?per_page=100&page=1";
    if (before !== null) {
      const review = await findPost(line, reviewsPath, turn.signal, before, input, "id",
        row => row.state === reviewState[input.verdict] && row.commit_id === input.seen.head);
      if (review) return { done: { review } };
    }
    const pull = object(answered(await line.get(path, turn.signal)));
    const merged = pull.merged === true || !!pull.merged_at;
    if (pull.state !== "open" || merged) throw refuse("changed", { now: { state: merged ? "merged" : String(pull.state ?? "closed") } });
    const { head, base } = pullRefs(pull);
    if (head !== input.seen.head || base !== input.seen.base) throw refuse("changed", { now: { head, base } });
    if (input.verdict !== "comment" && sameLogin(userLogin(pull), input.account.login)) throw new Refusal("own", reviewPull.refuses.own);
    if (before !== null) return { go: before };
    return markAfter(line, reviewsPath, turn.signal, "id");
  },
  async send(input, line, _mark, turn) {
    const reply = await line.send("POST", itemPath(input, "pulls") + "/reviews", {
      event: reviewEvent[input.verdict], body: input.text, commit_id: input.seen.head,
    }, turn.signal);
    return created(reply, "id", review => ({ review }));
  },
};

export const issueAct: Act<Of<typeof createIssue.input>, Of<typeof createIssue.output>, Mark> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    if (!input.title.trim()) throw refuse("refused");
    const issuesPath = issueHistory(repo);
    if (before !== null) {
      const number = await findPost(line, issuesPath, turn.signal, before, input, "number",
        row => row.pull_request === undefined && row.title === input.title);
      if (number) return { done: { number } };
      return { go: before };
    }
    return markAfter(line, issuesPath, turn.signal, "number");
  },
  async send(input, line, _mark, turn) {
    const repo = checkRepo(input.repository);
    const reply = await line.send("POST", `/repos/${repo}/issues`, { title: input.title, body: input.text }, turn.signal);
    return created(reply, "number", number => ({ number }));
  },
};

export function withRefresh<I extends { readonly account: Account; readonly repository: string; readonly number?: number }, O, M extends Json>(
  lineOf: LineOf, act: Act<I, O, M>, afterAct?: AfterAct, check?: (input: I, eye: Eye) => () => void,
): Reach<I, O, never> {
  const runner = once(lineOf, act, check);
  return {
    async run(input, turn) {
      const out = await (runner.run(input, turn) as Promise<O>);
      if (afterAct) await afterAct(input.repository, input.number).catch(() => {});
      return out;
    },
  };
}

export function wordsActs(ctx: Context, lineOf: LineOf, afterAct?: AfterAct) {
  const check = (input: { text: string; title?: string }, eye: Eye) => {
    const sources = sharedSources(ctx, eye);
    sources.links(outgo(input.text), "");
    if (input.title) sources.links(outgo(input.title), "");
    sources.verify();
    return sources.verify;
  };
  return {
    createComment: withRefresh(lineOf, commentAct, afterAct, check),
    reviewPull: withRefresh(lineOf, reviewAct, afterAct, check),
    createIssue: withRefresh(lineOf, issueAct, afterAct, check),
  };
}

export interface ComposerSending {
  readonly key: string;
  readonly press?: Gesture;
}

export type ComposerOutcome<O> =
  | { readonly ok: true; readonly out: O }
  | { readonly ok: false; readonly code: string; readonly failed: Name; readonly already?: O };

const alreadyPosted: Name = {
  zh: "上一版内容已经发到 GitHub，所以这次没有重复发送。",
  en: "Your earlier draft was already posted on GitHub, so this wasn’t sent again.",
};

function errorName(error: unknown): { readonly code: string; readonly failed: Name } {
  if (error instanceof Refusal) return { code: error.code, failed: error.says };
  return { code: "failed", failed: { zh: "操作未能完成。", en: "Could not complete this action." } };
}

export function createComposerSender<I extends { readonly account: Account }, O>(options: {
  readonly operation: { readonly id: string };
  readonly act: Act<I, O, Mark>;
  readonly lineOf: LineOf;
  readonly speaker: Speaker & {
    get: (collection: typeof attempts, key: AttemptKey) => { readonly mark: unknown } | undefined;
    all: (collection: typeof attempts) => Iterable<{ readonly attempt: AttemptKey; readonly mark: unknown }>;
  };
  readonly build: (text: string) => I;
}) {
  const pending = new Map<string, { readonly text: string; readonly input: I; readonly key: string; readonly attemptKey: AttemptKey | undefined }>();
  return async (text: string, sending: ComposerSending): Promise<ComposerOutcome<O>> => {
    const prior = pending.get(sending.key);
    if (prior && prior.text !== text) {
      const row = prior.attemptKey ? options.speaker.get(attempts, prior.attemptKey) : undefined;
      if (prior.attemptKey && row && row.mark && typeof row.mark === "object" && "after" in row.mark) {
        try {
          const line = await options.lineOf(prior.input.account);
          const found = await options.act.look(prior.input, line, row.mark as Mark, { ...options.speaker, key: prior.key, signal: options.speaker.signal ?? new AbortController().signal } as never);
          pending.delete(sending.key);
          try { await options.speaker.call(settleAttempt, { attempt: prior.attemptKey }); } catch {}
          if ("done" in found) return { ok: false, code: "already", failed: alreadyPosted, already: found.done };
        } catch (error) {
          const { code, failed } = errorName(error);
          return { ok: false, code, failed };
        }
      } else {
        pending.delete(sending.key);
      }
    }
    const before = new Set(Array.from(options.speaker.all(attempts), row => row.attempt));
    const input = options.build(text);
    const key = keyOf(options.operation, input, sending.key);
    try {
      const result = await options.speaker.call(options.operation as never, input as never, { key, press: sending.press });
      pending.delete(sending.key);
      return { ok: true, out: result.out as O };
    } catch (error) {
      const { code, failed } = errorName(error);
      if (code === "unsure") {
        const created = Array.from(options.speaker.all(attempts)).find(row => !before.has(row.attempt))?.attempt;
        pending.set(sending.key, { text, input, key, attemptKey: created });
      } else pending.delete(sending.key);
      return { ok: false, code, failed };
    }
  };
}
