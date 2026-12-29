import { mergePull, react, resolveThread, updateItem, type Account } from "../../../contracts/forge-act.ts";
import { repository } from "../../../contracts/project.ts";
import { Refusal, type Json, type Of, type Reach } from "../../../kernel/index.ts";
import { object } from "../facts.ts";
import { answered, once, refuse, type Act, type Line } from "../once.ts";
import { positiveInt, sameLogin, scanPages, type AfterAct, type LineOf } from "./words.ts";

type RecordOf = Record<string, unknown>;

const checkRepo = (repo: string): string => {
  if (!repository(repo)) throw refuse("refused");
  return repo;
};

const loginValid = (value: string): boolean => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(value);

const asReplyData = <T>(reply: Awaited<ReturnType<Line["get"]>>, uncertain: boolean): T => {
  if (reply.is === "done") return reply.data as T;
  if (reply.is === "refused" && reply.why === "account") throw refuse("account");
  if (uncertain) throw refuse("unsure");
  return answered(reply);
};

const arrayOf = (value: unknown): RecordOf[] =>
  Array.isArray(value) ? value.filter((item): item is RecordOf => typeof item === "object" && item !== null && !Array.isArray(item)) : [];

const loginsOf = (value: unknown): string[] =>
  arrayOf(value).map(row => typeof row.login === "string" ? row.login : "").filter(Boolean);

const labelsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(item => typeof item === "string" ? item : item && typeof item === "object" && typeof (item as RecordOf).name === "string" ? String((item as RecordOf).name) : "").filter(Boolean)
    : [];

export const mergeAct: Act<Of<typeof mergePull.input>, Of<typeof mergePull.output>, { readonly head: string; readonly base: string }> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    const pull = object(asReplyData(await line.get(`/repos/${repo}/pulls/${input.number}`, turn.signal), before !== null));
    const head = pull.head && typeof pull.head === "object" ? String((pull.head as RecordOf).sha ?? "") : "";
    const base = pull.base && typeof pull.base === "object" ? String((pull.base as RecordOf).ref ?? "") : "";
    const merged = pull.merged === true || !!pull.merged_at;
    if (merged) {
      const mergedBy = pull.merged_by && typeof pull.merged_by === "object" ? String((pull.merged_by as RecordOf).login ?? "") : "";
      if (before !== null && head === input.seen.head && (!mergedBy || sameLogin(mergedBy, input.account.login))) {
        const commit = typeof pull.merge_commit_sha === "string" && pull.merge_commit_sha ? pull.merge_commit_sha : head;
        return { done: { commit } };
      }
      throw refuse("changed", {
        ...(mergedBy ? { says: `Merged by @${mergedBy}.` } : {}),
        now: { state: "merged", ...(mergedBy ? { by: mergedBy } : {}), head },
      });
    }
    if (pull.state !== "open") throw refuse("changed", { now: { state: String(pull.state ?? "closed") } });
    if (pull.draft === true) throw refuse("changed", { now: { draft: true } });
    if (head !== input.seen.head || base !== input.seen.base) throw refuse("changed", { now: { head, base } });
    return { go: { head: input.seen.head, base: input.seen.base } };
  },
  async send(input, line, _mark, turn) {
    const repo = checkRepo(input.repository);
    const reply = await line.send("PUT", `/repos/${repo}/pulls/${input.number}/merge`, {
      sha: input.seen.head, merge_method: input.method,
    }, turn.signal);
    if (reply.is !== "done") return reply;
    const data = reply.data && typeof reply.data === "object" ? reply.data as RecordOf : {};
    if (data.merged === true && typeof data.sha === "string" && data.sha) return { is: "done", data: { commit: data.sha } };
    return { is: "unsure" };
  },
};

type UpdateMark =
  | { readonly kind: "state" }
  | { readonly kind: "ready"; readonly node: string }
  | { readonly kind: "label"; readonly label: string }
  | { readonly kind: "mine" }
  | { readonly kind: "reviewers"; readonly missing: string[] };

export const updateAct: Act<Of<typeof updateItem.input>, Of<typeof updateItem.output>, UpdateMark> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    const item = object(asReplyData(await line.get(`/repos/${repo}/issues/${input.number}`, turn.signal), before !== null));
    const currentTitle = typeof item.title === "string" ? item.title : "";
    if (currentTitle !== input.title) throw refuse("changed", { now: { title: currentTitle } });
    const isPull = item.pull_request !== undefined;
    const pullInfo = isPull && item.pull_request && typeof item.pull_request === "object" ? item.pull_request as RecordOf : null;
    const merged = !!pullInfo?.merged_at;
    const change = input.change;
    const already = before === null;

    if ("state" in change) {
      if (merged) throw refuse("changed", { now: { state: "merged" } });
      if (item.state === change.state) return { done: { already } };
      return { go: { kind: "state" } };
    }
    if ("ready" in change) {
      if (!change.ready) throw refuse("refused");
      if (!isPull) throw new Refusal("only-pull", updateItem.refuses["only-pull"]);
      const pull = object(asReplyData(await line.get(`/repos/${repo}/pulls/${input.number}`, turn.signal), before !== null));
      if (pull.merged === true || pull.merged_at || pull.state !== "open") {
        throw refuse("changed", { now: { state: pull.merged || pull.merged_at ? "merged" : String(pull.state ?? "closed") } });
      }
      if (!pull.draft) return { done: { already } };
      const node = typeof item.node_id === "string" ? item.node_id : typeof pull.node_id === "string" ? pull.node_id : "";
      if (!node) throw refuse("refused");
      return { go: { kind: "ready", node } };
    }
    if ("label" in change) {
      const target = change.label.trim();
      if (!target) throw refuse("refused");
      const current = labelsOf(item.labels);
      const matched = current.find(name => name.toLowerCase() === target.toLowerCase());
      if (Boolean(matched) === change.on) return { done: { already } };
      if (!change.on) return { go: { kind: "label", label: matched! } };
      const labelReply = await line.get(`/repos/${repo}/labels/${encodeURIComponent(target)}`, turn.signal);
      if (labelReply.is === "refused" && labelReply.why === "missing") throw new Refusal("no-label", updateItem.refuses["no-label"]);
      const found = object(asReplyData(labelReply, before !== null));
      return { go: { kind: "label", label: typeof found.name === "string" ? found.name : target } };
    }
    if ("mine" in change) {
      const assigned = loginsOf(item.assignees).some(login => sameLogin(login, input.account.login));
      if (assigned === change.mine) return { done: { already } };
      return { go: { kind: "mine" } };
    }
    if (!isPull) throw new Refusal("only-pull", updateItem.refuses["only-pull"]);
    const pull = object(asReplyData(await line.get(`/repos/${repo}/pulls/${input.number}`, turn.signal), before !== null));
    if (pull.merged === true || pull.merged_at || pull.state !== "open") {
      throw refuse("changed", { now: { state: pull.merged || pull.merged_at ? "merged" : String(pull.state ?? "closed") } });
    }
    const wanted: string[] = [], seen = new Set<string>();
    for (const raw of change.reviewers) {
      const clean = raw.trim().replace(/^@/, "");
      if (!clean || !loginValid(clean)) throw new Refusal("no-user", updateItem.refuses["no-user"]);
      const low = clean.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      wanted.push(clean);
    }
    if (!wanted.length || wanted.length > 15) throw refuse("refused");
    const existing = new Set(loginsOf(pull.requested_reviewers).map(login => login.toLowerCase()));
    const missing = wanted.filter(login => !existing.has(login.toLowerCase()));
    if (!missing.length) return { done: { already } };
    for (const login of missing) {
      const userReply = await line.get(`/users/${encodeURIComponent(login)}`, turn.signal);
      if (userReply.is === "refused" && userReply.why === "missing") throw new Refusal("no-user", updateItem.refuses["no-user"]);
      asReplyData(userReply, before !== null);
    }
    return { go: { kind: "reviewers", missing } };
  },
  async send(input, line, mark, turn) {
    const repo = checkRepo(input.repository);
    let reply;
    if (mark.kind === "state" && "state" in input.change) {
      reply = await line.send("PATCH", `/repos/${repo}/issues/${input.number}`, { state: input.change.state }, turn.signal);
    } else if (mark.kind === "ready") {
      reply = await line.graph(
        "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
        { id: mark.node }, turn.signal,
      );
    } else if (mark.kind === "label" && "label" in input.change) {
      reply = input.change.on
        ? await line.send("POST", `/repos/${repo}/issues/${input.number}/labels`, { labels: [mark.label] }, turn.signal)
        : await line.send("DELETE", `/repos/${repo}/issues/${input.number}/labels/${encodeURIComponent(mark.label)}`, null, turn.signal);
    } else if (mark.kind === "mine" && "mine" in input.change) {
      reply = await line.send(input.change.mine ? "POST" : "DELETE", `/repos/${repo}/issues/${input.number}/assignees`, { assignees: [input.account.login] }, turn.signal);
    } else if (mark.kind === "reviewers") {
      reply = await line.send("POST", `/repos/${repo}/pulls/${input.number}/requested_reviewers`, { reviewers: mark.missing }, turn.signal);
    } else {
      return { is: "refused", why: "refused" };
    }
    if (reply.is !== "done") return reply;
    return { is: "done", data: { already: false } };
  },
};

export const reactAct: Act<Of<typeof react.input>, void, { readonly id: number | null }> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    const rows = await scanPages(line, `/repos/${repo}/issues/${input.number}/reactions?per_page=100&page=1`, turn.signal, before !== null);
    const found = rows.find(row =>
      row.content === input.reaction
      && row.user && typeof row.user === "object" && sameLogin((row.user as RecordOf).login, input.account.login)
    );
    if (input.on && found) return { done: undefined };
    if (!input.on && !found) return { done: undefined };
    return { go: { id: found ? positiveInt(found.id) : null } };
  },
  async send(input, line, mark, turn) {
    const repo = checkRepo(input.repository);
    const reply = input.on
      ? await line.send("POST", `/repos/${repo}/issues/${input.number}/reactions`, { content: input.reaction }, turn.signal)
      : mark.id
        ? await line.send("DELETE", `/repos/${repo}/issues/${input.number}/reactions/${mark.id}`, null, turn.signal)
        : { is: "done" as const, data: null };
    if (reply.is !== "done") return reply;
    return { is: "done", data: undefined };
  },
};

const threadQuery = `query($id: ID!) {
  node(id: $id) {
    ... on PullRequestReviewThread {
      id isResolved path line
      pullRequest { number title repository { nameWithOwner } }
    }
  }
}`;

export const resolveThreadAct: Act<Of<typeof resolveThread.input>, void, { readonly thread: string; readonly resolved: boolean }> = {
  async look(input, line, before, turn) {
    const repo = checkRepo(input.repository);
    const graphReply = await line.graph(threadQuery, { id: input.thread }, turn.signal);
    const payload = object(asReplyData(graphReply, before !== null));
    const data = object(payload.data);
    if (data.node === null || data.node === undefined) throw refuse("missing");
    const node = object(data.node);
    const pr = node.pullRequest && typeof node.pullRequest === "object" ? node.pullRequest as RecordOf : null;
    if (pr) {
      const prRepo = pr.repository && typeof pr.repository === "object" ? String((pr.repository as RecordOf).nameWithOwner ?? "") : "";
      if (prRepo && prRepo.toLowerCase() !== repo.toLowerCase()) throw refuse("changed", { now: { repository: prRepo } });
      if (typeof pr.number === "number" && pr.number !== input.number) throw refuse("changed", { now: { number: pr.number } });
      if (typeof pr.title === "string" && pr.title !== input.title) throw refuse("changed", { now: { title: pr.title } });
    } else {
      const item = object(asReplyData(await line.get(`/repos/${repo}/issues/${input.number}`, turn.signal), before !== null));
      if (typeof item.title === "string" && item.title !== input.title) throw refuse("changed", { now: { title: item.title } });
    }
    if (typeof node.path === "string" && node.path !== input.path) {
      throw refuse("changed", { now: { path: node.path, line: typeof node.line === "number" ? node.line : null } });
    }
    if ("line" in node) {
      const actualLine = typeof node.line === "number" ? node.line : null;
      if (actualLine !== input.line) throw refuse("changed", { now: { path: typeof node.path === "string" ? node.path : input.path, line: actualLine } });
    }
    if (node.isResolved === input.resolved) return { done: undefined };
    return { go: { thread: input.thread, resolved: input.resolved } };
  },
  async send(input, line, _mark, turn) {
    const op = input.resolved ? "resolveReviewThread" : "unresolveReviewThread";
    const reply = await line.graph(
      `mutation($id: ID!) { ${op}(input: { threadId: $id }) { thread { id isResolved } } }`,
      { id: input.thread }, turn.signal,
    );
    if (reply.is !== "done") return reply;
    return { is: "done", data: undefined };
  },
};

function withRefresh<I extends { readonly account: Account; readonly repository: string; readonly number: number }, O, M extends Json>(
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

export function stateActs(lineOf: LineOf, afterAct?: AfterAct) {
  return {
    mergePull: withRefresh(lineOf, mergeAct, afterAct),
    updateItem: withRefresh(lineOf, updateAct, afterAct),
    react: withRefresh(lineOf, reactAct, afterAct),
    resolveThread: withRefresh(lineOf, resolveThreadAct, afterAct),
  };
}
