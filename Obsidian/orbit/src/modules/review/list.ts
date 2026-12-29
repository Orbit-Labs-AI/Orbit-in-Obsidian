import { pagePrivacy } from "../../contracts/document.ts";
import { reviewModule, type ReviewState } from "../../contracts/review.ts";
import type { Context, Implementation } from "../../kernel/index.ts";
import { screens, toast, type Words } from "../../ui/index.ts";
import { rowOf, type Reviews } from "./read.ts";
import { cleanPath, refuse } from "./state.ts";

const rank: Record<ReviewState, number> = { waiting: 0, revised: 1, changed: 2, "sent-back": 3, approved: 4, withdrawn: 5 };
const offered = {
  text: ["Agent 想让你查看这篇待审阅的笔记", "Your agent wants to show you this note for review"],
  show: ["打开笔记", "Open note"],
} as const satisfies Record<string, Words>;

export function listing(context: Context, reads: Reviews): Pick<Implementation<typeof reviewModule>["operations"], "listReviews" | "openReview"> {
  return {
    async listReviews({ states, waitingOnly, search, limit = 100, after }, eye) {
      const query = search?.trim().toLowerCase() ?? "";
      const rows = (await reads.all(eye)).filter(one => (!waitingOnly || one.waiting) && (states ? states.includes(one.state) : one.state !== "withdrawn")
        && (!query || [one.title, one.path ?? "", one.reason, one.note].some(words => words.toLowerCase().includes(query))))
        .toSorted((a, b) => rank[a.state] - rank[b.state] || (b.since ?? "").localeCompare(a.since ?? "") || a.title.localeCompare(b.title) || a.review.localeCompare(b.review));
      const start = after ? rows.findIndex(one => one.review === after) + 1 : 0, page = rows.slice(start, start + limit);
      return { reviews: page.map(rowOf), more: start + limit < rows.length ? page.at(-1)!.review : null };
    },
    async openReview(input, { by }) {
      const path = cleanPath(input.path);
      if (!input.path || input.path !== path || !path.toLowerCase().endsWith(".md") || pagePrivacy(context.workspace, path) !== "shared") refuse("no-note");
      const info = reads.vault.get(path);
      if (!info) refuse("no-note");
      if (info.folder) refuse("folder");
      const ui = context.use(screens), open = () => ui.notes.show(info.path);
      if (!by.agent) { await open(); return { shown: "here" }; }
      toast(ui.here, { key: "review.open", text: offered.text, action: { label: offered.show, onPress: open }, lasting: true });
      return { shown: "offered" };
    },
  };
}
