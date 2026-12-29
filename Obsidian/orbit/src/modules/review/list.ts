import { reviewModule, type ReviewState } from "../../contracts/review.ts";
import type { Implementation } from "../../kernel/index.ts";
import { rowOf, type Reviews } from "./read.ts";

const rank: Record<ReviewState, number> = { waiting: 0, revised: 1, changed: 2, "sent-back": 3, approved: 4, withdrawn: 5 };

export function listing(reads: Reviews): Pick<Implementation<typeof reviewModule>["operations"], "listReviews"> {
  return {
    async listReviews({ states, waitingOnly, search, limit = 100, after }, eye) {
      const query = search?.trim().toLowerCase() ?? "";
      const rows = (await reads.all(eye)).filter(one => (!waitingOnly || one.waiting) && (states ? states.includes(one.state) : one.state !== "withdrawn")
        && (!query || [one.title, one.path ?? "", one.reason, one.note].some(words => words.toLowerCase().includes(query))))
        .toSorted((a, b) => rank[a.state] - rank[b.state] || (b.since ?? "").localeCompare(a.since ?? "") || a.title.localeCompare(b.title) || a.review.localeCompare(b.review));
      const start = after ? rows.findIndex(one => one.review === after) + 1 : 0, page = rows.slice(start, start + limit);
      return { reviews: page.map(rowOf), more: start + limit < rows.length ? page.at(-1)!.review : null };
    },
  };
}
