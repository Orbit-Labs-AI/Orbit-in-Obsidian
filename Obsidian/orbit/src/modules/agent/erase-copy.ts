import { purgeAnswers, purgeRequests, requests, type RequestRow } from "../../contracts/agent.ts";
import { answers, type KeptAnswer } from "../../contracts/answer.ts";
import type { EraseCopyScrubber, EraseRecordTarget } from "../../contracts/erase.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

function collectKeys(targets: readonly EraseRecordTarget[]): {
  readonly exact: ReadonlySet<string>;
  readonly derivedRequests: ReadonlySet<string>;
} {
  const exact = new Set<string>();
  const derivedRequests = new Set<string>();
  for (const target of targets) {
    if (!target.id) continue;
    exact.add(target.id);
    if (target.id.startsWith("request:")) derivedRequests.add(target.id);
    else if (target.id.startsWith("turn:")) derivedRequests.add("request:" + target.id.slice("turn:".length));
    else if (target.id.startsWith("reading:")) derivedRequests.add("request:" + target.id.slice("reading:".length));
  }
  return { exact, derivedRequests };
}

function requestMatches(row: RequestRow, exact: ReadonlySet<string>, derivedRequests: ReadonlySet<string>): boolean {
  if (exact.has(row.request) || derivedRequests.has(row.request)) return true;
  if (row.answer && exact.has(row.answer)) return true;
  if (row.run && exact.has(row.run)) return true;
  for (const item of row.on) {
    if (exact.has(item)) return true;
  }
  return false;
}

function answerMatches(
  row: KeptAnswer,
  matchedRequests: ReadonlySet<string>,
  exact: ReadonlySet<string>,
  derivedRequests: ReadonlySet<string>,
): boolean {
  if (matchedRequests.has(row.request) || exact.has(row.request) || derivedRequests.has(row.request)) return true;
  if (row.answer && exact.has(row.answer)) return true;
  for (const src of row.sources ?? []) {
    if (exact.has(src)) return true;
  }
  if (row.to?.how === "reply") {
    if (exact.has(row.to.thread)) return true;
    if (row.to.after && exact.has(row.to.after)) return true;
  } else if (row.to?.how === "comment" && "item" in row.to.on) {
    if (exact.has(row.to.on.item)) return true;
  }
  return false;
}

export function createAgentEraseCopy(context: Context): EraseCopyScrubber {
  const findMatches = (targets: readonly EraseRecordTarget[]) => {
    const { exact, derivedRequests } = collectKeys(targets);
    if (!exact.size) return { requestRows: [] as RequestRow[], answerRows: [] as KeptAnswer[] };
    const matchedRequests = new Set<RequestKey>();
    const requestRows: RequestRow[] = [];
    for (const row of context.all(requests)) {
      if (requestMatches(row, exact, derivedRequests)) {
        matchedRequests.add(row.request);
        requestRows.push(row);
      }
    }
    const answerRows: KeptAnswer[] = [];
    for (const row of context.all(answers)) {
      if (answerMatches(row, matchedRequests, exact, derivedRequests)) answerRows.push(row);
    }
    return { requestRows, answerRows };
  };

  return {
    count(targets) {
      const { requestRows, answerRows } = findMatches(targets);
      return requestRows.length + answerRows.length;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      let scrubbed = 0;
      const chunk = 500;
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const { requestRows } = findMatches(targets);
        if (!requestRows.length) break;
        let retry = false;
        for (let i = 0; i < requestRows.length; i += chunk) {
          signal.throwIfAborted();
          const slice = requestRows.slice(i, i + chunk);
          try {
            const { out } = await context.work.run({ lane: "now", from: context.own }, caller =>
              caller.call(purgeRequests, { requests: slice.map(r => r.request) }, { expect: slice.map(r => r.$.revision) }));
            scrubbed += out.removed;
          } catch (error) {
            if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && tries < 2) {
              retry = true;
              break;
            }
            throw error;
          }
        }
        if (!retry) break;
      }
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const { answerRows } = findMatches(targets);
        if (!answerRows.length) break;
        let retry = false;
        for (let i = 0; i < answerRows.length; i += chunk) {
          signal.throwIfAborted();
          const slice = answerRows.slice(i, i + chunk);
          try {
            const { out } = await context.work.run({ lane: "now", from: context.own }, caller =>
              caller.call(purgeAnswers, { answers: slice.map(r => r.request) }, { expect: slice.map(r => r.$.revision) }));
            scrubbed += out.removed;
          } catch (error) {
            if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && tries < 2) {
              retry = true;
              break;
            }
            throw error;
          }
        }
        if (!retry) break;
      }
      return { scrubbed };
    },
  };
}
