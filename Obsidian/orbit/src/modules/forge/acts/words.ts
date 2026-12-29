import { attempts, createComment, createIssue, refusals, reviewPull, settleAttempt, type Account, type AttemptKey } from "../../../contracts/forge-act.ts";
import { repository } from "../../../contracts/project.ts";
import { Refusal, type Gesture, type Json, type Name, type Of, type Reach, type Speaker } from "../../../kernel/index.ts";
import { object } from "../facts.ts";
import { Failure, nextPath } from "../line.ts";
import { answered, keyOf, once, refuse, type Act, type Line } from "../once.ts";

export type LineOf = (account: Account) => Promise<Line>;
export type AfterAct = (repo: string, number?: number) => Promise<void>;
type RecordOf = Record<string, unknown>;
type Mark = { readonly after: number };

const MAX_SCAN_PAGES = 50;

export const norm = (value: string): string => value.replace(/\r\n?/g, "\n");
export const sameLogin = (a: unknown, b: string): boolean => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

export const positiveInt = (value: unknown): number => {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 1) return value;
  return 0;
};

export const userLogin = (raw: RecordOf): string => {
  if (raw.user && typeof raw.user === "object" && !Array.isArray(raw.user)) {
    const login = (raw.user as RecordOf).login;
    if (typeof login === "string") return login;
  }
  return "";
};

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
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw refuse(uncertain ? "unsure" : "refused");
      rows.push(entry as RecordOf);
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

const checkRepo = (repo: string): string => {
  if (!repository(repo)) throw refuse("refused");
  return repo;
};

const reviewEvent = { approve: "APPROVE", changes: "REQUEST_CHANGES", comment: "COMMENT" } as const;
const reviewState = { approve: "APPROVED", changes: "CHANGES_REQUESTED", comment: "COMMENTED" } as const;

export const commentAct: Act<Of<typeof createComment.input>, Of<typeof createComment.output>, Mark> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    const commentsPath = `/repos/${repo}/issues/${input.number}/comments?per_page=100&page=1`;
    if (before !== null) {
      const want = norm(input.text);
      const rows = await scanPages(line, commentsPath, turn.signal, true);
      const found = rows.find(row =>
        positiveInt(row.id) > before.after
        && sameLogin(userLogin(row), input.account.login)
        && typeof row.body === "string"
        && norm(row.body) === want
      );
      if (found) return { done: { comment: positiveInt(found.id) } };
    }
    const item = object(answered(await line.get(`/repos/${repo}/issues/${input.number}`, turn.signal)));
    if (item.locked === true) throw refuse("changed", { now: { locked: true } });
    if (before !== null) return { go: before };
    const existing = await scanPages(line, commentsPath, turn.signal, false);
    const after = existing.reduce((max, row) => Math.max(max, positiveInt(row.id)), 0);
    return { go: { after } };
  },
  async send(input, line, _mark, turn) {
    const repo = checkRepo(input.repository);
    const reply = await line.send("POST", `/repos/${repo}/issues/${input.number}/comments`, { body: input.text }, turn.signal);
    if (reply.is !== "done") return reply;
    const id = reply.data && typeof reply.data === "object" ? positiveInt((reply.data as RecordOf).id) : 0;
    return id ? { is: "done", data: { comment: id } } : { is: "unsure" };
  },
};

export const reviewAct: Act<Of<typeof reviewPull.input>, Of<typeof reviewPull.output>, Mark> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    if (input.verdict === "changes" && !input.text.trim()) throw new Refusal("no-words", reviewPull.refuses["no-words"]);
    const reviewsPath = `/repos/${repo}/pulls/${input.number}/reviews?per_page=100&page=1`;
    if (before !== null) {
      const want = norm(input.text), state = reviewState[input.verdict];
      const rows = await scanPages(line, reviewsPath, turn.signal, true);
      const found = rows.find(row =>
        positiveInt(row.id) > before.after
        && sameLogin(userLogin(row), input.account.login)
        && row.state === state
        && row.commit_id === input.seen.head
        && norm(typeof row.body === "string" ? row.body : "") === want
      );
      if (found) return { done: { review: positiveInt(found.id) } };
    }
    const pull = object(answered(await line.get(`/repos/${repo}/pulls/${input.number}`, turn.signal)));
    const merged = pull.merged === true || !!pull.merged_at;
    if (pull.state !== "open" || merged) throw refuse("changed", { now: { state: merged ? "merged" : String(pull.state ?? "closed") } });
    const head = pull.head && typeof pull.head === "object" ? String((pull.head as RecordOf).sha ?? "") : "";
    const base = pull.base && typeof pull.base === "object" ? String((pull.base as RecordOf).ref ?? "") : "";
    if (head !== input.seen.head || base !== input.seen.base) throw refuse("changed", { now: { head, base } });
    if (input.verdict !== "comment" && sameLogin(userLogin(pull), input.account.login)) throw new Refusal("own", reviewPull.refuses.own);
    if (before !== null) return { go: before };
    const existing = await scanPages(line, reviewsPath, turn.signal, false);
    const after = existing.reduce((max, row) => Math.max(max, positiveInt(row.id)), 0);
    return { go: { after } };
  },
  async send(input, line, _mark, turn) {
    const repo = checkRepo(input.repository);
    const reply = await line.send("POST", `/repos/${repo}/pulls/${input.number}/reviews`, {
      event: reviewEvent[input.verdict], body: input.text, commit_id: input.seen.head,
    }, turn.signal);
    if (reply.is !== "done") return reply;
    const id = reply.data && typeof reply.data === "object" ? positiveInt((reply.data as RecordOf).id) : 0;
    return id ? { is: "done", data: { review: id } } : { is: "unsure" };
  },
};

export const issueAct: Act<Of<typeof createIssue.input>, Of<typeof createIssue.output>, Mark> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    if (!input.title.trim()) throw refuse("refused");
    const issuesPath = `/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=100&page=1`;
    if (before !== null) {
      const want = norm(input.text);
      const rows = await scanPages(line, issuesPath, turn.signal, true);
      const found = rows.find(row =>
        row.pull_request === undefined
        && positiveInt(row.number) > before.after
        && sameLogin(userLogin(row), input.account.login)
        && row.title === input.title
        && norm(typeof row.body === "string" ? row.body : "") === want
      );
      if (found) return { done: { number: positiveInt(found.number) } };
      return { go: before };
    }
    const existing = await scanPages(line, issuesPath, turn.signal, false);
    const after = existing.reduce((max, row) => Math.max(max, positiveInt(row.number)), 0);
    return { go: { after } };
  },
  async send(input, line, _mark, turn) {
    const repo = checkRepo(input.repository);
    const reply = await line.send("POST", `/repos/${repo}/issues`, { title: input.title, body: input.text }, turn.signal);
    if (reply.is !== "done") return reply;
    const number = reply.data && typeof reply.data === "object" ? positiveInt((reply.data as RecordOf).number) : 0;
    return number ? { is: "done", data: { number } } : { is: "unsure" };
  },
};

export function withRefresh<I extends { readonly account: Account; readonly repository: string; readonly number?: number }, O, M extends Json>(
  lineOf: LineOf, act: Act<I, O, M>, afterAct?: AfterAct,
): Reach<I, O, never> {
  const runner = once(lineOf, act);
  return {
    async run(input, turn) {
      const out = await (runner.run(input, turn) as Promise<O>);
      if (afterAct) await afterAct(input.repository, input.number).catch(() => {});
      return out;
    },
  };
}

export function wordsActs(lineOf: LineOf, afterAct?: AfterAct) {
  return {
    createComment: withRefresh(lineOf, commentAct, afterAct),
    reviewPull: withRefresh(lineOf, reviewAct, afterAct),
    createIssue: withRefresh(lineOf, issueAct, afterAct),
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
          if ("done" in found) {
            pending.delete(sending.key);
            try { await options.speaker.call(settleAttempt, { attempt: prior.attemptKey }); } catch {}
            return { ok: false, code: "already", failed: alreadyPosted, already: found.done };
          }
          pending.delete(sending.key);
          try { await options.speaker.call(settleAttempt, { attempt: prior.attemptKey }); } catch {}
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
