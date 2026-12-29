import { asWritten, BarChart, h } from "../../../ui/index.ts";
import type { Widget } from "../widget.ts";

export function keywords(own: boolean): Widget {
  return {
    id: "keywords", wide: 2, title: ["关键词", "Keywords"],
    about: own
      ? ["只统计本机写作。同一个词在同一篇笔记里出现多次或跨天出现，都只算一篇。至少三篇笔记里有这个词，或标题里用到了它，才会列出。常用词不列出。", "Only writing on this device counts. A word counts once per note across all days. It must occur in at least three notes or in a title. Common words are left out."]
      : ["只统计本机写作。同一个词在同一篇笔记里只算一次，至少出现在三篇笔记里才会列出。人名、常用词、批量写入和 Agent 笔记不算。", "Only writing on this device counts. A word counts once per note and must occur in at least three notes. Names, common words, bulk changes and agent notes are left out."],
    needs: { metrics: [], also: ["keywords"] },
    draw: ({ shown }) => h(BarChart, {
      title: ["本机有多少篇笔记写到这个词", "Notes using each word on this device"], unit: ["篇", "notes"],
      bars: (shown.keywords ?? []).map(({ word, notes }) => ({ id: word, label: asWritten(word), value: notes })),
    }),
    rows: ({ shown }) => [[["词", "Word"], ["笔记", "Notes"]], ...(shown.keywords ?? []).map(({ word, notes }) => [word, notes])],
  };
}
