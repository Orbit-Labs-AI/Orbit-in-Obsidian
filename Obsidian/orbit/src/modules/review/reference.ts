import type { FileKey } from "../../contracts/document.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import { reviewStates, reviews } from "../../contracts/review.ts";
import { Refusal } from "../../kernel/index.ts";
import type { Reviews } from "./read.ts";
import { noteTitle } from "./state.ts";

const stay = {
  archiveWaiting: {
    en: "This note is waiting for review; its review record stays with the note.",
    zh: "这篇笔记正在等待审阅，审阅记录随笔记保留。",
  },
  archive: {
    en: "Review history stays with the note.",
    zh: "审阅记录随笔记保留。",
  },
  deleteWaiting: {
    en: "This note is waiting for review; its review record stays in Orbit.",
    zh: "这篇笔记正在等待审阅，审阅记录会保留在 Orbit 中。",
  },
  delete: {
    en: "Review history stays in Orbit as a record.",
    zh: "审阅记录会保留在 Orbit 中，不会随文件删除。",
  },
};

export function reviewReferences(reads: Reviews): References {
  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length || action === "restore") return found;
    const matches = new Set<string>(keys);

    for (const row of look.all(reviews)) {
      if (!row.file || !matches.has(row.file)) continue;
      const { evaluation: ev } = reads.standing(look, [row], null);
      const named = look.nameOf(row.file);
      const label = noteTitle(named !== row.file ? named : null, row.review);
      const state = reviewStates[ev.state];
      const reason = action === "archive"
        ? (ev.waiting ? stay.archiveWaiting : stay.archive)
        : (ev.waiting ? stay.deleteWaiting : stay.delete);
      found.push({
        id: row.review,
        title: { en: `${label} (${state.en})`, zh: `${label}（${state.zh}）` },
        files: [row.file as FileKey],
        revisions: [row.$.revision],
        stays: reason,
        take() {
          throw new Refusal("not-allowed", reason);
        },
      });
    }
    return found;
  };
}
