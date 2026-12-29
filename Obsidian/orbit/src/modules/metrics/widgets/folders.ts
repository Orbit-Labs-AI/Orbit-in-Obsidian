import { asWritten, BarChart, h, type Words } from "../../../ui/index.ts";
import type { Widget } from "../widget.ts";
import { stack, writerNames } from "./sources.ts";

const folderName = (folder: string): Words => folder ? asWritten(folder) : ["仓库的根目录", "Vault root"];

export function folders(own: boolean): Widget {
  const names = writerNames(own);
  return {
    id: "folders", wide: 2, title: ["活跃文件夹", "Active folders"],
    about: ["按改过的笔记篇数取前 12 个文件夹，最多细分到第二层。各段是不同来源写入的字数。点按可在文件列表中打开。", "The twelve folders with the most edited notes, grouped up to two levels deep. The bars show words added by source. Press a folder to show it in the file list."],
    needs: { metrics: [], also: ["folders"] },
    draw: ({ shown, openFolder }) => h(BarChart, {
      title: ["各文件夹写入的字数", "Words added by folder"], unit: ["字", "words"], limit: 12,
      bars: (shown.folders ?? []).map(({ folder, own, agent, outside, bulk }) => ({
        id: folder || "/", label: folderName(folder), ...stack(names, [own, agent, outside, bulk]),
      })),
      onPick: bar => openFolder(bar.id === "/" ? "" : bar.id),
    }),
    rows: ({ shown }) => [[["文件夹", "Folder"], ["笔记", "Notes"], ...names],
      ...(shown.folders ?? []).map(({ folder, notes, own, agent, outside, bulk }) => [folder || "/", notes, own, agent, outside, bulk])],
  };
}
