import { evaluateReview, reviewModule, reviews, type ReviewRequest } from "../../contracts/review.ts";
import type { Context, Implementation, Tx } from "../../kernel/index.ts";
import type { Reviews } from "./read.ts";
import { createReview, entryId, filed, momentOf, prepare, refuse, type Seen } from "./state.ts";

type Ops = Implementation<typeof reviewModule>["operations"];

/** The steps that begin a round: whoever has to look again looks again, and what was said before stays in its round. */
export function asking(context: Context, reads: Reviews): Pick<Ops, "submitReview" | "reviseReview" | "reopenReview"> {
  const entry = (tx: Tx, { note: { version, versionAt } }: Seen, kind: ReviewRequest["kind"], round: number, note: string, seed: string): ReviewRequest => ({
    id: entryId(context.device, tx, kind, `${seed}:${round}:${version}`), round, kind, version, versionAt, note, by: tx.by.person, agent: kind === "reopen" ? null : tx.by.agent?.id ?? null, at: momentOf(tx),
  });
  const step = (tx: Tx, seen: Seen, kind: "revise" | "reopen", note: string) => {
    if (seen.private && !reads.solo) refuse("private");
    const { file, rows } = filed(tx, seen), first = rows[0];
    if (!first) refuse("no-review");
    const now = reads.of(tx, seen.register, rows, seen.note.version), round = now.round + 1;
    if (kind === "revise" && now.state !== "sent-back") refuse("not-sent-back");
    if (kind === "reopen" && now.state !== "approved" && now.state !== "changed") refuse("not-approved");
    tx.change(reviews, first.review, { requests: { add: [entry(tx, seen, kind, round, note, first.review)] } });
    return { review: first.review, file, round, state: kind === "revise" ? "revised" as const : "waiting" as const, version: seen.note.version };
  };

  return {
    submitReview: {
      look: async (input, eye) => prepare(input, eye, await reads.register(), reads.vault),
      do(tx, input, seen) {
        if (seen.private && !reads.solo) refuse("private");
        const { file, rows } = filed(tx, seen), { version } = seen.note, note = input.note?.trim() ?? "";
        const now = rows.length ? reads.of(tx, seen.register, rows, version) : null, running = now?.state === "waiting" || now?.state === "revised";
        if (now?.state === "approved") refuse("already-approved");
        if (now && running && now.latestRequest?.version === version && note === now.note) return { review: now.review, file, round: now.round, state: now.state, version };
        const one = entry(tx, seen, "submit", !now ? 1 : running ? now.round : now.round + 1, note, `${file}:${now?.held.requests.length ?? 0}`);
        const key = now?.review ?? createReview(tx, file, { requests: [one], decisions: [] }, seen.private);
        if (now) tx.change(reviews, key, { requests: { add: [one] } });
        const next = evaluateReview({ requests: [...now?.held.requests ?? [], one], decisions: now?.held.decisions ?? [] }, version);
        return { review: key, file, round: next.round, state: next.state, version };
      },
    },
    reviseReview: {
      look: async (input, eye) => prepare(input, eye, await reads.register(), reads.vault, true),
      do: (tx, { note }, seen) => step(tx, seen, "revise", note?.trim() ?? ""),
    },
    reopenReview: {
      look: async (input, eye) => prepare(input, eye, await reads.register(), reads.vault, true),
      do: (tx, _, seen) => step(tx, seen, "reopen", ""),
    },
  };
}
