import { findsDialog, listFinds, movesDialog } from "../../contracts/lifecycle.ts";
import type { Line, Lines, Stay } from "../../kernel/index.ts";

export const drawCare: Lines = (stay: Stay, show) => {
  stay.answer(listFinds, {}, answer => {
    const total = answer.counts.reduce((sum, item) => sum + item.count, 0);
    const lines: Line[] = [
      {
        kind: "says",
        id: "lifecycle.care.summary",
        says: total > 0
          ? { zh: `当前有 ${total} 项需要核对的条目或文件。`, en: total === 1 ? "1 item or file currently needs checking." : `${total} items or files currently need checking.` }
          : { zh: "目前没有需要核对的条目或文件。", en: "No items or files need checking right now." },
        places: {},
      },
      {
        kind: "act",
        id: "lifecycle.care.finds",
        act: { opens: findsDialog, input: {}, name: { zh: "打开需要处理的条目和文件", en: "Open items and files needing attention" }, icon: "unlink" },
      },
      {
        kind: "act",
        id: "lifecycle.care.moves",
        act: { opens: movesDialog, input: {}, name: { zh: "打开归档与删除记录", en: "Open archived and deleted files" }, icon: "archive-restore" },
      },
    ];
    show(lines);
  });
};
