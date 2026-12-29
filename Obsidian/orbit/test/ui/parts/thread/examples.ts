import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import type { Life } from "../../../../src/ui/life.ts";
import { inLanguage, type Words } from "../../../../src/ui/words.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { Thread, type ThreadBody, type ThreadComposer, type ThreadEntry } from "../../../../src/ui/parts/thread/thread.ts";
import { UnfoldingAction } from "../../../../src/ui/parts/unfolding-action/unfolding-action.ts";

const nothing = () => {};

function prose(text: string): ThreadBody {
  return {
    key: text,
    draw(element: HTMLElement, life: Life) {
      const doc = element.ownerDocument;
      for (const block of text.split(/\n\n+/).filter(Boolean)) {
        const p = doc.createElement("p");
        p.className = "orbit";
        p.textContent = block;
        element.append(p);
      }
      life.own(() => element.replaceChildren());
    },
  };
}

function sampleComposer(placeholder: Words, lang: "zh" | "en"): ThreadComposer {
  return {
    key: lang,
    mount(element: HTMLElement, life: Life) {
      const doc = element.ownerDocument;
      const box = doc.createElement("textarea");
      box.className = "orbit";
      box.rows = 2;
      box.placeholder = inLanguage(placeholder, lang);
      box.style.inlineSize = "100%";
      box.style.padding = "6px 0";
      box.style.resize = "none";
      element.append(box);
      life.own(() => element.replaceChildren());
      return () => box.focus();
    },
  };
}

const uses: NonNullable<ThreadEntry["actions"]> = [
  { id: "insert", icon: "file-text", label: ["放进笔记", "Put into the note"], onPress: nothing },
  { id: "copy", icon: "copy", label: ["复制", "Copy"], onPress: nothing },
  { id: "comment", icon: "message-square", label: ["发表为评论", "As a comment"], onPress: nothing },
  { id: "note", icon: "plus", label: ["新建笔记", "New note"], onPress: nothing },
];

const guideEntries: readonly ThreadEntry[] = [
  {
    id: "c1",
    author: { name: "周牧远", kind: "person" },
    at: "2026-12-28T16:20:00+08:00",
    anchor: { passage: "体重只取秋季环志的成鸟", onJump: nothing },
    body: prose("有 312 条缺环号，其中大约 40 条能从照片补回来。先别用大滨鹬的平均值。"),
    reactions: [{ id: "r1", mark: "👍", count: 2, mine: true, onToggle: nothing }],
    actions: [
      { id: "copy", icon: "copy", label: ["复制", "Copy"], onPress: nothing },
      { id: "edit", icon: "pencil", label: ["编辑", "Edit"], onPress: nothing },
      { id: "keep", icon: "pin", label: ["留作评论", "Keep as comment"], onPress: nothing },
    ],
  },
  {
    id: "c2",
    author: { name: "林澈", kind: "me" },
    at: "2026-12-28T16:34:00+08:00",
    body: prose("@AlphainO 把受影响的物种列出来，不要改正文。"),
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
    body: prose("受影响的有五种：大滨鹬 118 条，黑腹滨鹬 97 条，红颈滨鹬 52 条，翻石鹬 31 条，勺嘴鹬 14 条。勺嘴鹬只剩三个可用样本，平均值不可靠，建议改成逐只列出。"),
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
    body: prose("正在比较补回环号后的平均值，已算完大滨鹬：148.0 g 变为 146.7 g。"),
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
  body: prose(`第 ${index + 1} 条讨论：核对鸻鹬类物种页第 ${(index % 28) + 1} 页的翅长与体重标注。`),
}));

export const examples: readonly Example[] = [
  {
    name: ["人与 Agent 同场讨论：原文锚点与折叠步骤", "Human and agent exchange with passage anchor and folded steps"],
    shows: ["exchange"],
    draw: ground => createElement(Thread, {
      label: ["第三章讨论", "Chapter 3 thread"],
      passages: [{ key: "a1", text: "体重只取秋季环志的成鸟，幼鸟另列。", onJump: nothing }],
      entries: guideEntries,
      onResolve: nothing,
      composer: sampleComposer(["回复讨论…", "Reply to thread…"], ground.host.language.value),
    }),
  },
  {
    name: ["Agent 正在逐行生成回答", "Live streaming agent response"],
    shows: ["streaming"],
    draw: ground => createElement(Thread, {
      label: ["环志数据分析", "Banding analysis"],
      status: "working",
      entries: streamingEntries,
      onStop: nothing,
      composer: sampleComposer(["追问…", "Follow up…"], ground.host.language.value),
    }),
  },
  {
    name: ["四十条以上的长讨论，撰写框固定在底部", "Long 42-entry thread with pinned composer"],
    shows: ["long"],
    draw: ground => createElement("div", { class: "orbit", style: { blockSize: "440px", overflow: "auto" } },
      createElement(Thread, {
        label: ["长讨论", "Long thread"],
        entries: fortyEntries,
        composer: sampleComposer(["回复长讨论…", "Reply to long thread…"], ground.host.language.value),
      })),
  },
  {
    name: ["已解决讨论收起为一行，展开可直接阅读", "Resolved thread collapsed to one line, expandable to read"],
    shows: ["resolved"],
    draw: () => createElement(Thread, {
      label: ["已解决讨论", "Resolved thread"],
      status: "resolved",
      entries: guideEntries,
      onReopen: nothing,
    }),
  },
  {
    name: ["与 Agent 一问一答：最后一次问答在最前面看到，操作在回答下面一行", "Question and answer with an agent: the last answer is seen first, its acts in one line below"],
    shows: ["questions"],
    draw: ground => createElement(Thread, {
      label: ["停泊费的对话", "Chat about the harbour fee"], look: "exchange",
      entries: [
        { id: "q1", author: { name: "我", kind: "me" }, body: prose("停泊费是怎么算的？") },
        { id: "a1", author: { name: "AlphainO", kind: "agent" }, body: prose("按船长计算，每米每晚 4 克朗；超过 12 米的部分减半。"), actions: uses },
        { id: "q2", author: { name: "我", kind: "me" }, body: prose("涨潮的时候会贵多少？") },
        { id: "a2", author: { name: "AlphainO", kind: "agent" }, body: prose("笔记里没有写数字。\n\n2025 年的收费表列出低潮 40 克朗、高潮 55 克朗，大约贵三分之一。"), actions: uses },
      ],
      composer: sampleComposer(["继续问", "Ask on"], ground.host.language.value),
    }),
  },
  {
    name: ["一段讨论指向三处原文：没变、改过、找不到", "One thread on three passages: the same, changed, lost"],
    shows: ["passages"],
    draw: () => createElement(Thread, {
      label: ["关于三处原文的讨论", "Thread on three passages"],
      passages: [
        { key: "a1", text: "体重只取秋季环志的成鸟，幼鸟另列。", onJump: nothing },
        { key: "a2", text: "翅长量到最近的 0.5 毫米，由同一个人量两次，取平均值；两次相差超过 1 毫米时重新测量，并在备注里写明原因。同一只鸟当天再次捕获时不重复测量，只记录环号、时间和网号，翅长沿用第一次的数值。", says: ["原文已改", "Passage changed"], onJump: nothing, onChoose: nothing },
        { key: "a3", text: "旧段落已被删除", lost: true, onChoose: nothing, onRemove: nothing },
      ],
      entries: guideEntries.slice(0, 1),
    }),
  },
  {
    name: ["空白讨论与起步建议", "Empty thread with starter exits"],
    shows: ["empty"],
    draw: ground => createElement(Thread, {
      label: ["新建讨论", "New thread"],
      entries: [],
      empty: {
        reason: ["这条讨论还没有内容，可以直接提问或附上笔记。", "Nothing in this thread yet — ask a question or attach a note."],
        starters: [{ label: ["核对本章数据口径", "Check chapter measurement units"], onPick: nothing }],
      },
      composer: sampleComposer(["开始讨论…", "Start thread…"], ground.host.language.value),
    }),
  },
  {
    name: ["关于整篇笔记的讨论，同一行的末尾可以去看全部讨论", "About a whole note, with the way to all threads at the end of the same line"],
    shows: ["exchange"],
    draw: ground => createElement(Thread, {
      label: ["第三章讨论", "Chapter 3 thread"],
      says: sentence(["关于整篇笔记", "About the whole note"], {}, "side"),
      aside: createElement(UnfoldingAction, { icon: "messages-square", words: "shown", toward: "start", label: ["全部讨论", "All threads"], onPress: nothing }),
      entries: guideEntries.slice(1, 2),
      composer: sampleComposer(["回复讨论…", "Reply to thread…"], ground.host.language.value),
    }),
  },
];
