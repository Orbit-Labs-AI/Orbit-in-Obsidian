import { askBacks, proposals, purgeAnswers, purgeAskBack, purgeProposal, purgeRequests, requestCopies, requests, type AskBackRow, type ProposalRow, type RequestRow } from "../../contracts/agent.ts";
import { answers, type KeptAnswer } from "../../contracts/answer.ts";
import { eraseRequestKeys, eraseRows, type EraseCopyScrubber, type EraseRecordTarget } from "../../contracts/erase.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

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
  const matches = (targets: readonly EraseRecordTarget[]) => {
    const keys = new Set(targets.map(target => target.id));
    return (row: AskBackRow | ProposalRow) => keys.has(row.request);
  };
  const questions = eraseRows<AskBackRow>(context, {
    all: () => context.all(askBacks), current: row => context.get(askBacks, row.askBack), matches,
    remove: (caller, row) => caller.call(purgeAskBack, { askBack: row.askBack }, { expect: row.$.revision }),
  });
  const changes = eraseRows<ProposalRow>(context, {
    all: () => context.all(proposals), current: row => context.get(proposals, row.proposal), matches,
    remove: (caller, row) => caller.call(purgeProposal, { proposal: row.proposal }, { expect: row.$.revision }),
  });
  const copies = async function* (matched: ReadonlySet<string>) {
    if (!matched.size) return;
    const targets = [...matched].map(id => ({ in: requests.id, id }));
    const items: Promise<EraseCopyScrubber>[] = [];
    context.items(requestCopies, all => {
      for (const item of all) items.push(item.load());
    })();
    for (const scrubber of [...await Promise.all(items), questions, changes]) yield { scrubber, targets };
  };
  const findMatches = (targets: readonly EraseRecordTarget[], matchedRequests: Set<string>) => {
    const { exact, derivedRequests } = eraseRequestKeys(targets);
    if (!exact.size) return { requestRows: [] as RequestRow[], answerRows: [] as KeptAnswer[] };
    for (const request of derivedRequests) matchedRequests.add(request);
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
    async count(targets) {
      const matched = new Set<string>();
      const { requestRows, answerRows } = findMatches(targets, matched);
      let total = requestRows.length + answerRows.length;
      for await (const copy of copies(matched)) total += await copy.scrubber.count?.(copy.targets) ?? 0;
      return total;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const matched = new Set<string>();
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
          for await (const copy of copies(matched)) {
            signal.throwIfAborted();
            scrubbed += (await copy.scrubber.scrub(copy.targets, signal)).scrubbed;
          }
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
