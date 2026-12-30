import { reviewModule, type ReviewRow, type ReviewState } from "../../contracts/review.ts";
import type { Context, Implementation } from "../../kernel/index.ts";
import { screens, toast, type Words } from "../../ui/index.ts";
import { rowOf, type Reviews } from "./read.ts";
import { cleanPath, notePrivacy, refuse, shownHere } from "./state.ts";

const rank: Record<ReviewState, number> = { waiting: 0, revised: 1, changed: 2, "sent-back": 3, approved: 4, withdrawn: 5 };

type RankedReview = Pick<ReviewRow, "state" | "since" | "title" | "review">;

export function compareReviews(a: RankedReview, b: RankedReview): number {
  return rank[a.state] - rank[b.state] || (b.since ?? "").localeCompare(a.since ?? "")
    || a.title.localeCompare(b.title) || a.review.localeCompare(b.review);
}

const offered = {
  text: ["Agent 想让你查看这篇待审阅的笔记", "Your agent wants to show you this note for review"],
  show: ["打开笔记", "Open note"],
} as const satisfies Record<string, Words>;

/** Plain rows for the pane filter: this person's own turn first, then the others in their state order; withdrawn notes are not under review. */
export function inPaneOrder(rows: readonly ReviewRow[], me: string, solo = false): ReviewRow[] {
  const mine = (row: ReviewRow) => solo ? row.waiting : row.turn.includes(me);
  return rows.filter(row => row.fileState === "here" && row.state !== "withdrawn")
    .toSorted((a, b) => Number(!mine(a)) - Number(!mine(b)) || compareReviews(a, b));
}

export function listing(context: Context, reads: Reviews): Pick<Implementation<typeof reviewModule>["operations"], "listReviews" | "openReview"> {
  return {
    async listReviews({ states, waitingOnly, askedByMe, person, search, limit = 100, after }, eye) {
      const query = search?.trim().toLowerCase() ?? "", local = !eye.by.agent && eye.by.person === context.me;
      const rows = (await reads.all(eye)).filter(one => (!waitingOnly || one.waiting) && (!askedByMe || one.askedBy?.person === eye.by.person)
        && (person === undefined || one.turn.includes(person)) && (states ? states.includes(one.state) : one.state !== "withdrawn")
        && (!query || [one.title, one.path ?? "", one.reason, one.note].some(words => words.toLowerCase().includes(query))))
        .toSorted(compareReviews);
      const start = after ? rows.findIndex(one => one.review === after) + 1 : 0, page = rows.slice(start, start + limit);
      return {
        reviews: page.map(one => ({ ...rowOf(one), ...(local && one.version ? { seen: shownHere(eye, one.file, one.version) } : {}) })),
        more: start + limit < rows.length ? page.at(-1)!.review : null,
      };
    },
    async openReview(input, eye) {
      const path = cleanPath(input.path);
      if (!input.path || input.path !== path || !path.toLowerCase().endsWith(".md") || notePrivacy(path, eye, await reads.register()) !== "shared") refuse("no-note");
      const info = reads.vault.get(path);
      if (!info) refuse("no-note");
      if (info.folder) refuse("folder");
      const ui = context.use(screens), open = () => ui.notes.show(info.path);
      if (!eye.by.agent) { await open(); return { shown: "here" }; }
      toast(ui.here, { key: "review.open", text: offered.text, action: { label: offered.show, onPress: open }, lasting: true, arrives: true });
      return { shown: "offered" };
    },
  };
}
