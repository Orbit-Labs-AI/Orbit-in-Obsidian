import type { Counted, CountedSource } from "../../contracts/metrics.ts";
import { reviews } from "../../contracts/review.ts";
import type { Reviews } from "./read.ts";

export const countedReviews = (reads: Reviews): CountedSource => ({
  read(look) {
    const found: Counted[] = [];
    for (const row of look.all(reviews)) {
      const { held: { requests, decisions } } = reads.standing(look, [row], null), apart = row.$.private ? { private: true as const } : {};
      const asks = requests.filter(one => one.kind === "submit" || one.kind === "revise");
      for (const { at, by, agent } of asks) if (at && by) found.push({ metric: "review.requested", at, by: { person: by, ...(agent && { agent: { id: agent } }) }, ...apart });
      const over = new Set(decisions.flatMap(one => one.supersedes.filter(id => decisions.some(old => old.id === id && old.by === one.by))));
      for (const { id, kind, at, by, round } of decisions) {
        if (!at || !by || over.has(id)) continue;
        const asked = asks.findLast(one => one.round === round && one.by && one.by !== by);
        found.push({ metric: kind === "approve" ? "review.approved" : "review.sent-back", at, by: { person: by }, ...apart, ...(asked && { to: [asked.by], bond: "review" as const }) });
      }
    }
    return found;
  },
  now(look) {
    let waiting = 0;
    for (const row of look.all(reviews)) if (reads.standing(look, [row], null).evaluation.waiting) waiting += 1;
    return [{ metric: "review.waiting", n: waiting }];
  },
});
