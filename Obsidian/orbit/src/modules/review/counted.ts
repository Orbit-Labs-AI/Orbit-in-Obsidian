import type { Counted, CountedSource } from "../../contracts/metrics.ts";
import { evaluateReview, reviews } from "../../contracts/review.ts";

export const countedReviews: CountedSource = {
  read(look) {
    const found: Counted[] = [];
    for (const { requests, decisions, $ } of look.all(reviews)) {
      const apart = $.private ? { private: true as const } : {};
      const over = new Set(decisions.flatMap(one => one.supersedes)), asks = requests.filter(one => one.kind !== "reopen");
      for (const { at, by, agent } of asks) found.push({ metric: "review.requested", at, by: { person: by, ...(agent && { agent: { id: agent } }) }, ...apart });
      for (const { id, kind, at, by, round } of decisions) {
        if (over.has(id)) continue;
        const asked = asks.findLast(one => one.round === round && one.by !== by);
        found.push({ metric: kind === "approve" ? "review.approved" : "review.sent-back", at, by: { person: by }, ...apart, ...(asked && { to: [asked.by], bond: "review" as const }) });
      }
    }
    return found;
  },
  now(look) {
    let waiting = 0;
    for (const row of look.all(reviews)) if (evaluateReview(row).waiting) waiting += 1;
    return [{ metric: "review.waiting", n: waiting }];
  },
};
