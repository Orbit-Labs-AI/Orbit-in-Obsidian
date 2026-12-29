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
  const findMatches = (targets: readonly EraseRecordTarget[], matchedRequests = new Set<RequestKey>()) => {
    const { exact, derivedRequests } = collectKeys(targets);
    if (!exact.size) return { requestRows: [] as RequestRow[], answerRows: [] as KeptAnswer[] };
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
      const matched = new Set<RequestKey>();
      let scrubbed = 0;
      const purge = async <Row extends RequestRow | KeptAnswer>(
        rows: readonly Row[],
        remove: (batch: readonly Row[]) => Promise<number>,
      ) => {
        for (let start = 0; start < rows.length; start += 500) {
          signal.throwIfAborted();
          scrubbed += await remove(rows.slice(start, start + 500));
        }
      };
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const { requestRows, answerRows } = findMatches(targets, matched);
        try {
          await purge(answerRows, async rows => {
            const { out } = await context.work.run({ lane: "now", from: context.own }, caller =>
              caller.call(purgeAnswers, { answers: rows.map(row => row.request) }, { expect: rows.map(row => row.$.revision) }));
            return out.removed;
          });
          await purge(requestRows, async rows => {
            const { out } = await context.work.run({ lane: "now", from: context.own }, caller =>
              caller.call(purgeRequests, { requests: rows.map(row => row.request) }, { expect: rows.map(row => row.$.revision) }));
            return out.removed;
          });
          break;
        } catch (error) {
          if (!(error instanceof Refusal) || (error.code !== "changed" && error.code !== "stale") || tries === 2) throw error;
        }
      }
      return { scrubbed };
    },
  };
}
