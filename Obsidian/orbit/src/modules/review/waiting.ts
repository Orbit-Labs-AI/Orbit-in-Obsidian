import { act, type Step } from "../../contracts/detail.ts";
import { pagePrivacy } from "../../contracts/document.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import { approveReview, reviewStates, reviews, type ReviewKey } from "../../contracts/review.ts";
import type { Context, Eye } from "../../kernel/index.ts";
import type { Reviews } from "./read.ts";

const clip = (raw: string, most: number): string => {
  const chars = Array.from(raw.replace(/\s+/g, " ").trim());
  return chars.length > most ? chars.slice(0, most - 1).join("") + "…" : chars.join("");
};

export function waitingReviews(context: Context, reads: Reviews): WaitingSource {
  /** Which version each entry was listed with, so that a press in the list decides about that one. */
  const listed = new Map<ReviewKey, string>();
  return {
    async read(look: Eye) {
      const entries: Found[] = [], register = await reads.register();
      const rows = await reads.all(look), local = !look.by.agent && look.by.person === context.me;
      if (local) listed.clear();
      for (const one of rows) if (one.waiting && one.path) {
        const { review, state, round, version, latestRequest: request } = one;
        if (local && one.seen && version && state !== "changed" && one.can.includes("approve")) listed.set(review, version);
        const row = look.get(reviews, review), about = register?.about(one.file, look);
        const filePrivate = about && about.is !== "unknown" && about.private !== undefined ? about.private : pagePrivacy(context.workspace, one.path) !== "shared";
        entries.push({
          entry: `review/${review}`, round: state === "changed" ? `${round}:${version ?? ""}` : `${round}:${request?.id ?? state}`, kind: "review", item: review,
          title: clip(one.title, limits.title), line: state === "changed" ? context.say(reviewStates.changed) : one.note ? clip(one.note, limits.line) : null, where: clip(one.path, limits.title),
          since: one.since, due: one.due, from: one.askedBy, revision: one.revision,
          private: !row || Boolean(row.$.private) || filePrivate,
        });
      }
      return { entries };
    },
    steps({ item, title }, stay): readonly Step[] {
      const key = item as ReviewKey, row = stay.get(reviews, key), version = listed.get(key);
      return !row || !version || stay.by.agent || stay.by.person !== context.me || !stay.may(approveReview).yes ? [] : [{
        id: "approve", icon: "check", name: approveReview.name, after: { zh: "已通过当前版本", en: "Approved this version" },
        item: { key, title, revision: row.$.revision }, act: () => act(approveReview, { review: key, version }, []),
      }];
    },
  };
}
