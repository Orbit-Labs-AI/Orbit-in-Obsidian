import { createElement } from "preact";
import type { Example } from "../../component.ts";
import { Button } from "../button/button.ts";
import { Thread, type ThreadEntry } from "./thread.ts";

const nothing = () => {};

const guideEntries: readonly ThreadEntry[] = [
  {
    id: "c1",
    author: { name: "周牧远", kind: "person" },
    at: "2026-12-28T16:20:00+08:00",
    anchor: { passage: "体重只取秋季环志的成鸟", onJump: nothing },
    body: "有 312 条缺环号，其中大约 40 条能从照片补回来。先别用大滨鹬的平均值。",
    reactions: [{ id: "r1", mark: "👍", count: 2, mine: true, onToggle: nothing }],
  },
  {
    id: "c2",
    author: { name: "林澈", kind: "me" },
    at: "2026-12-28T16:34:00+08:00",
    body: "@AlphainO 把受影响的物种列出来，不要改正文。",
  },
  {
    id: "c3",
    author: { name: "AlphainO", kind: "agent", model: "Opus" },
    at: "2026-12-28T16:36:00+08:00",
    steps: {
      summary: ["读取了 2 篇笔记，核对 312 条记录 · 1.8 s", "Read 2 notes, checked 312 records · 1.8 s"],
      items: [
        { title: ["读取笔记", "Read note"], detail: "数据/环志记录规范 v2.md", duration: "0.4 s" },
        { title: ["统计缺环记录", "Count missing band IDs"], detail: "数据/2026 秋季环志.csv", duration: "1.4 s" },
      ],
    },
    body: "受影响的有五种：大滨鹬 118 条，黑腹滨鹬 97 条，红颈滨鹬 52 条，翻石鹬 31 条，勺嘴鹬 14 条。勺嘴鹬只剩三个可用样本，平均值不可靠，建议改成逐只列出。",
    actions: [{ id: "keep", icon: "pin", label: ["留作评论", "Keep as comment"], onPress: nothing }],
  },
];

const streamingEntries: readonly ThreadEntry[] = [
  ...guideEntries,
  {
    id: "c4",
    author: { name: "AlphainO", kind: "agent", model: "Opus" },
    at: "2026-12-29T00:21:00+08:00",
    streaming: true,
    body: "正在比较补回环号后的平均值，已算完大滨鹬：148.0 g 变为 146.7 g。",
  },
];

const fortyEntries: readonly ThreadEntry[] = Array.from({ length: 42 }, (_, index) => ({
  id: `m-${index + 1}`,
  author: index % 3 === 0
    ? { name: "AlphainO", kind: "agent" as const, model: "Opus" }
    : index % 2 === 0
      ? { name: "沈以宁", kind: "person" as const }
      : { name: "林澈", kind: "me" as const },
  at: "2026-12-28T16:20:00+08:00",
  summary: index === 12 ? { label: ["更早的 12 条讨论已摘要", "Earlier 12 entries summarized"], body: "已确认第三章统一使用秋季成鸟环志数据，勺嘴鹬改为逐只列出。" } : undefined,
  body: `第 ${index + 1} 条讨论：核对鸻鹬类物种页第 ${(index % 28) + 1} 页的翅长与体重标注。`,
}));

export const examples: readonly Example[] = [
  {
    name: ["人与 Agent 同场讨论：原文锚点与折叠步骤", "Human and agent exchange with passage anchor and folded steps"],
    shows: ["exchange"],
    draw: () => createElement(Thread, {
      label: ["第三章讨论", "Chapter 3 thread"],
      passage: { text: "体重只取秋季环志的成鸟，幼鸟另列。", onJump: nothing },
      entries: guideEntries,
      onResolve: nothing,
      footer: createElement(Button, { label: ["回复讨论", "Reply to thread"], tone: "quiet", onPress: nothing }),
    }),
  },
  {
    name: ["Agent 正在逐行生成回答", "Live streaming agent response"],
    shows: ["streaming"],
    draw: () => createElement(Thread, {
      label: ["环志数据分析", "Banding analysis"],
      status: "working",
      entries: streamingEntries,
      onStop: nothing,
      footer: createElement(Button, { label: ["追问", "Follow up"], tone: "quiet", onPress: nothing }),
    }),
  },
  {
    name: ["四十条以上的长讨论，撰写框固定在底部", "Long 42-entry thread with pinned composer"],
    shows: ["long"],
    draw: () => createElement("div", { class: "orbit", style: { display: "flex", height: "440px" } },
      createElement(Thread, {
        label: ["长讨论", "Long thread"],
        entries: fortyEntries,
        footer: createElement(Button, { label: ["回复长讨论", "Reply to long thread"], tone: "quiet", onPress: nothing }),
      })),
  },
  {
    name: ["已解决讨论收起为一行", "Resolved thread collapsed to one line"],
    shows: ["resolved"],
    draw: () => createElement(Thread, {
      label: ["已解决讨论", "Resolved thread"],
      status: "resolved",
      entries: guideEntries,
      onReopen: nothing,
    }),
  },
  {
    name: ["锚点脱离时的提示与重新锚定", "Detached passage anchor with Reattach"],
    shows: ["detached"],
    draw: () => createElement(Thread, {
      label: ["脱离锚点的讨论", "Detached thread"],
      passage: { text: "旧段落已被删除", state: "detached", onReattach: nothing },
      entries: guideEntries.slice(0, 1),
    }),
  },
  {
    name: ["空白讨论与起步建议", "Empty thread with starter exits"],
    shows: ["empty"],
    draw: () => createElement(Thread, {
      label: ["新建讨论", "New thread"],
      entries: [],
      empty: {
        reason: ["这条讨论还没有内容，可以直接提问或附上笔记。", "Nothing in this thread yet — ask a question or attach a note."],
        starters: [{ label: ["核对本章数据口径", "Check chapter measurement units"], onPick: nothing }],
      },
      footer: createElement(Button, { label: ["开始讨论", "Start thread"], tone: "quiet", onPress: nothing }),
    }),
  },
];
