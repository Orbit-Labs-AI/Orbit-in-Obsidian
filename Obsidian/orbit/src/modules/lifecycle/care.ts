import { findsDialog, listFinds, movesDialog } from "../../contracts/lifecycle.ts";
import type { Line, Lines, Stay } from "../../kernel/index.ts";

export const drawCare: Lines = (stay: Stay, show) => {
  stay.answer(listFinds, {}, answer => {
    const total = answer.counts.reduce((sum, item) => sum + item.count, 0);
    const lines: Line[] = [
      {
        kind: "state",
        id: "lifecycle.care.finds",
        tone: total > 0 ? "warn" : "good",
        name: total > 0
          ? { zh: `${total} 项条目或文件需要核对`, en: total === 1 ? "1 item or file needs checking" : `${total} items or files need checking` }
          : { zh: "没有需要核对的条目或文件", en: "No items or files need checking" },
        act: { opens: findsDialog, input: {}, name: { zh: "查看", en: "Review" } },
      },
      {
        kind: "row",
        id: "lifecycle.care.moves",
        name: movesDialog.name,
        what: { zh: "列出归档、移动和删除过的笔记与文件，可以从这里恢复。", en: "Lists notes and files that were archived, moved or deleted, and restores them from there." },
        control: { words: { zh: "查看", en: "Show" }, act: { opens: movesDialog, input: {}, name: { zh: "打开归档与删除记录", en: "Open archived and deleted files" } } },
      },
    ];
    show(lines);
  });
};
