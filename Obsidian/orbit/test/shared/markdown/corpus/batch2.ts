import type { RealNoteCase } from "./types.ts"

export const batch2Notes: readonly RealNoteCase[] = [
  // 11: Page of quotations (English)
  {
    id: "11-quotations-en",
    title: "Commonplace Book: Engineering & Design Quotations",
    category: "quotations",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 initial",
        text: `# Commonplace Book

## Simplicity

> Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away.
> — Antoine de Saint-Exupery

> Make things as simple as possible, but not simpler.
> — Albert Einstein

> Simplicity is prerequisite for reliability.
> — Edsger Dijkstra

> Controlling complexity is the essence of computer programming.
> — Brian Kernighan

## Craft & Writing

> Clear thinking becomes clear writing; one can't exist without the other.
> — William Zinsser

> Easy reading is damn hard writing.
> — Nathaniel Hawthorne

> Good design is as little design as possible.
> — Dieter Rams

## Systems

> A complex system that works is invariably found to have evolved from a simple system that worked.
> — John Gall

> Fast, cheap, good: pick two.
> — Folk proverb
`,
      },
      {
        label: "v1 insert 2 quotes + fix typo",
        text: `# Commonplace Book

## Simplicity

> Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away.
> — Antoine de Saint-Exupéry

> Make things as simple as possible, but not simpler.
> — Albert Einstein

> Simplicity is prerequisite for reliability.
> — Edsger W. Dijkstra

> Fools ignore complexity. Pragmatists suffer it. Some can avoid it. Geniuses remove it.
> — Alan Perlis

> Controlling complexity is the essence of computer programming.
> — Brian Kernighan

## Craft & Writing

> Clear thinking becomes clear writing; one can't exist without the other.
> — William Zinsser

> Easy reading is damn hard writing.
> — Nathaniel Hawthorne

> Good design is as little design as possible.
> — Dieter Rams

## Systems

> A complex system that works is invariably found to have evolved from a simple system that worked.
> — John Gall

> The purpose of abstraction is not to be vague, but to create a new semantic level in which one can be absolutely precise.
> — Edsger W. Dijkstra

> Fast, cheap, good: pick two.
> — Folk proverb
`,
      },
      {
        label: "v2 add reader notes + delete proverb + move Rams",
        text: `# Commonplace Book

## Simplicity

> Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away.
> — Antoine de Saint-Exupéry

> Make things as simple as possible, but not simpler.
> — Albert Einstein

> Simplicity is prerequisite for reliability.
> — Edsger W. Dijkstra

Note: directly relevant to our docmodel simplification audit.

> Fools ignore complexity. Pragmatists suffer it. Some can avoid it. Geniuses remove it.
> — Alan Perlis

> Controlling complexity is the essence of computer programming.
> — Brian Kernighan

> Good design is as little design as possible.
> — Dieter Rams

## Craft & Writing

> Clear thinking becomes clear writing; one can't exist without the other.
> — William Zinsser

> Easy reading is damn hard writing.
> — Nathaniel Hawthorne

## Systems

> A complex system that works is invariably found to have evolved from a simple system that worked.
> — John Gall

> The purpose of abstraction is not to be vague, but to create a new semantic level in which one can be absolutely precise.
> — Edsger W. Dijkstra
`,
      },
      {
        label: "v3 promote Gall quote into callout + edit Hawthorne",
        text: `# Commonplace Book

## Simplicity

> Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away.
> — Antoine de Saint-Exupéry

> Make things as simple as possible, but not simpler.
> — Albert Einstein

> Simplicity is prerequisite for reliability.
> — Edsger W. Dijkstra

Note: directly relevant to our docmodel simplification audit.

> Fools ignore complexity. Pragmatists suffer it. Some can avoid it. Geniuses remove it.
> — Alan Perlis

> Controlling complexity is the essence of computer programming.
> — Brian Kernighan

> Good design is as little design as possible.
> — Dieter Rams

## Craft & Writing

> Clear thinking becomes clear writing; one can't exist without the other.
> — William Zinsser

> Easy reading is damn hard writing (and harder revising).
> — Nathaniel Hawthorne

## Systems

> [!quote] Gall's Law
> A complex system that works is invariably found to have evolved from a simple system that worked.
> — John Gall

> The purpose of abstraction is not to be vague, but to create a new semantic level in which one can be absolutely precise.
> — Edsger W. Dijkstra
`,
      },
      {
        label: "v4 merge Craft into Simplicity",
        text: `# Commonplace Book

## Simplicity & Craft

> Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away.
> — Antoine de Saint-Exupéry

> Make things as simple as possible, but not simpler.
> — Albert Einstein

> Simplicity is prerequisite for reliability.
> — Edsger W. Dijkstra

Note: directly relevant to our docmodel simplification audit.

> Fools ignore complexity. Pragmatists suffer it. Some can avoid it. Geniuses remove it.
> — Alan Perlis

> Controlling complexity is the essence of computer programming.
> — Brian Kernighan

> Good design is as little design as possible.
> — Dieter Rams

> Clear thinking becomes clear writing; one can't exist without the other.
> — William Zinsser

> Easy reading is damn hard writing (and harder revising).
> — Nathaniel Hawthorne

## Systems

> [!quote] Gall's Law
> A complex system that works is invariably found to have evolved from a simple system that worked.
> — John Gall

> The purpose of abstraction is not to be vague, but to create a new semantic level in which one can be absolutely precise.
> — Edsger W. Dijkstra
`,
      },
    ],
    anchors: [
      {
        id: "quo-en-dijkstra",
        role: "comment",
        needle: "Simplicity is prerequisite for reliability",
        expect: {
          1: { kind: "changed", needle: "Simplicity is prerequisite for reliability" },
          2: { kind: "changed", needle: "Simplicity is prerequisite for reliability" },
          4: { kind: "changed", needle: "Simplicity is prerequisite for reliability" },
        },
        description: "Short Dijkstra quote with middle initial 'W.' added in attribution",
      },
      {
        id: "quo-en-rams",
        role: "link",
        needle: "Good design is as little design as possible",
        expect: {
          1: { kind: "same", needle: "Good design is as little design as possible" },
          2: { kind: "same", needle: "Good design is as little design as possible" },
          4: { kind: "same", needle: "Good design is as little design as possible" },
        },
        description: "Dieter Rams quote moved from Craft section into Simplicity section",
      },
      {
        id: "quo-en-gall",
        role: "comment",
        needle: "A complex system that works",
        expect: {
          1: { kind: "same", needle: "A complex system that works" },
          3: { kind: "same", needle: "A complex system that works" },
          4: { kind: "same", needle: "A complex system that works" },
        },
        description: "Blockquote converted into a > [!quote] callout while paragraph inside stays identical",
      },
      {
        id: "quo-en-proverb",
        role: "comment",
        needle: "Fast, cheap, good",
        expect: {
          1: { kind: "same", needle: "Fast, cheap, good" },
          2: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Deleted short quote",
      },
    ],
  },

  // 12: Page of quotations (Chinese)
  {
    id: "12-quotations-zh",
    title: "读书摘抄集（中文引语与短评）",
    category: "quotations",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `# 读书摘抄集

## 写作与思考

> 凡是你想说的，都应该用最朴素的句子说出来。

读后感：写设计文档尤其如此。

> 好文章不是写出来的，是改出来的。

读后感：删掉多余概念比增加概念难得多。

> 观察先于解释，事实先于判断。

读后感：评审时先拿出运行结果。

## 工具与人

> 工具应当顺着人的手势走，而不是让人记住工具的脾气。

读后感：编辑器里不要暴露内部编号。

> 复杂性不会凭空消失，它只是从接口转移到了实现里。

读后感：深模块的核心原则。

> 慢就是稳，稳就是快。

读后感：先跑通确定性测试。
`,
      },
      {
        label: "v1 add quotes + edit reader notes",
        text: `# 读书摘抄集

## 写作与思考

> 凡是你想说的，都应该用最朴素的句子说出来。

读后感：写设计文档和评审意见尤其如此。

> 好文章不是写出来的，是改出来的。

读后感：删掉多余概念比增加概念难得多。

> 精确不是堆砌术语，而是每个词只指代一件事。

读后感：对照词汇表检查接口命名。

> 观察先于解释，事实先于判断。

读后感：评审时先拿出运行结果。

## 工具与人

> 工具应当顺着人的手势走，而不是让人记住工具的脾气。

读后感：编辑器里不要暴露内部编号，也不要自动往笔记正文写标记。

> 复杂性不会凭空消失，它只是从接口转移到了实现里。

读后感：深模块的核心原则。

> 慢就是稳，稳就是快。

读后感：先跑通确定性测试。
`,
      },
      {
        label: "v2 move quote across section + typo fix",
        text: `# 读书摘抄集

## 写作与思考

> 凡是你想说的，都应该用最朴素的句子说出来。

读后感：写设计文档和评审意见尤其如此。

> 好文章不是写出来的，是改出来的。

读后感：删掉多余概念比增加概念难得多。

> 精确不是堆砌术语，而是每个词只指代一件事。

读后感：对照词汇表检查接口命名。

> 观察先于解释，事实先于判断。

读后感：评审时先拿出运行结果。

> 慢就是稳，稳就是快。

读后感：先跑通确定性测试。

## 工具与人

> 工具应当顺着人的手势走，而不是让人记住工具的脾气。

读后感：编辑器里不要暴露内部编号，也不要自动往笔记正文写标记。

> 复杂性不会凭空消失，它只是从接口转移到了实现内部。

读后感：深模块的核心原则。
`,
      },
      {
        label: "v3 edit short quote + delete one",
        text: `# 读书摘抄集

## 写作与思考

> 凡是你想说的，都应该用最朴素的句子说出来。

读后感：写设计文档和评审意见尤其如此。

> 精确不是堆砌术语，而是每个词只指代一件事。

读后感：对照词汇表检查接口命名。

> 观察先于解释，事实先于判断。

读后感：评审时先拿出运行结果。

> 慢就是稳，稳就是快，切忌盲目求快。

读后感：先跑通确定性测试。

## 工具与人

> 工具应当顺着人的手势走，而不是让人记住工具的脾气。

读后感：编辑器里不要暴露内部编号，也不要自动往笔记正文写标记。

> 复杂性不会凭空消失，它只是从接口转移到了实现内部。

读后感：深模块的核心原则。
`,
      },
      {
        label: "v4 append new section",
        text: `# 读书摘抄集

## 写作与思考

> 凡是你想说的，都应该用最朴素的句子说出来。

读后感：写设计文档和评审意见尤其如此。

> 精确不是堆砌术语，而是每个词只指代一件事。

读后感：对照词汇表检查接口命名。

> 观察先于解释，事实先于判断。

读后感：评审时先拿出运行结果。

> 慢就是稳，稳就是快，切忌盲目求快。

读后感：先跑通确定性测试。

## 工具与人

> 工具应当顺着人的手势走，而不是让人记住工具的脾气。

读后感：编辑器里不要暴露内部编号，也不要自动往笔记正文写标记。

> 复杂性不会凭空消失，它只是从接口转移到了实现内部。

读后感：深模块的核心原则。

## 协作

> 好的协作工具在平静时不打扰人，在冲突时不替人瞎猜。
`,
      },
    ],
    anchors: [
      {
        id: "quo-zh-slow",
        role: "comment",
        needle: "慢就是稳，稳就是快",
        expect: {
          1: { kind: "same", needle: "慢就是稳，稳就是快" },
          2: { kind: "same", needle: "慢就是稳，稳就是快" },
          3: { kind: "changed", needle: "慢就是稳，稳就是快，切忌盲目求快" },
          4: { kind: "changed", needle: "慢就是稳，稳就是快，切忌盲目求快" },
        },
        description: "Very short 8-char Chinese quote moved to another section AND lengthened by 6 characters",
      },
      {
        id: "quo-zh-complexity",
        role: "comment",
        needle: "复杂性不会凭空消失",
        expect: {
          1: { kind: "same", needle: "复杂性不会凭空消失" },
          2: { kind: "changed", needle: "复杂性不会凭空消失，它只是从接口转移到了实现内部" },
          4: { kind: "changed", needle: "复杂性不会凭空消失，它只是从接口转移到了实现内部" },
        },
        description: "Chinese quote with 1 character changed (里 -> 内部)",
      },
      {
        id: "quo-zh-note-tool",
        role: "link",
        needle: "编辑器里不要暴露内部编号",
        expect: {
          1: { kind: "changed", needle: "编辑器里不要暴露内部编号" },
          4: { kind: "changed", needle: "编辑器里不要暴露内部编号" },
        },
        description: "Short Chinese reader note doubled in length",
      },
    ],
  },

  // 13: Task list that is sorted and ticked (English)
  {
    id: "13-task-list-sorted-ticked-en",
    title: "Release Task List (sorted, ticked, repeated subtasks)",
    category: "task-list",
    language: "en",
    sparseCheckpoints: [0, 2, 5],
    versions: [
      {
        label: "v0 unsorted",
        text: `# Release 0.1.0-dev.24 Checklist

- [ ] [P2] Export PDF margins on A4 paper
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P0] Fix parser formula block inside list item
  - [ ] Write tests
  - [ ] Verify against Obsidian 1.16.2
- [ ] [P1] Migrate legacy comment anchors onto docmodel.follow
  - [ ] Write tests
  - [ ] Check Git history replay
- [ ] [P0] Lock down NoteHost turn queue for two open panes
  - [ ] Write tests
  - [ ] Verify undo isolation
- [ ] [P2] Add Chinese glossary entries for docmodel
- [ ] [P1] Support table cell edit without duplicate-value collisions
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P0] Remove legacy plugin activation toggle
- [ ] [P1] Benchmark 1 MB note keystroke latency on main thread
`,
      },
      {
        label: "v1 some ticked",
        text: `# Release 0.1.0-dev.24 Checklist

- [ ] [P2] Export PDF margins on A4 paper
  - [ ] Write tests
  - [ ] Update docs
- [x] [P0] Fix parser formula block inside list item
  - [x] Write tests
  - [x] Verify against Obsidian 1.16.2
- [ ] [P1] Migrate legacy comment anchors onto docmodel.follow
  - [ ] Write tests
  - [ ] Check Git history replay
- [x] [P0] Lock down NoteHost turn queue for two open panes
  - [x] Write tests
  - [x] Verify undo isolation
- [ ] [P2] Add Chinese glossary entries for docmodel
- [ ] [P1] Support table cell edit without duplicate-value collisions
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P0] Remove legacy plugin activation toggle
- [x] [P1] Benchmark 1 MB note keystroke latency on main thread
`,
      },
      {
        label: "v2 sorted by open/priority (open P0->P1->P2, done at bottom)",
        text: `# Release 0.1.0-dev.24 Checklist

- [ ] [P0] Remove legacy plugin activation toggle
- [ ] [P1] Migrate legacy comment anchors onto docmodel.follow
  - [ ] Write tests
  - [ ] Check Git history replay
- [ ] [P1] Support table cell edit without duplicate-value collisions
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P2] Export PDF margins on A4 paper
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P2] Add Chinese glossary entries for docmodel
- [x] [P0] Fix parser formula block inside list item
  - [x] Write tests
  - [x] Verify against Obsidian 1.16.2
- [x] [P0] Lock down NoteHost turn queue for two open panes
  - [x] Write tests
  - [x] Verify undo isolation
- [x] [P1] Benchmark 1 MB note keystroke latency on main thread
`,
      },
      {
        label: "v3 more ticks + text edits",
        text: `# Release 0.1.0-dev.24 Checklist

- [x] [P0] Remove legacy plugin activation toggle
- [ ] [P1] Migrate legacy comment anchors onto docmodel.follow (include manual hint)
  - [x] Write tests
  - [ ] Check Git history replay
- [ ] [P1] Support table cell edit without duplicate-value collisions
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P2] Export PDF margins on A4 paper
  - [ ] Write tests
  - [ ] Update docs
- [x] [P2] Add Chinese glossary entries for docmodel
- [x] [P0] Fix parser formula block inside list item
  - [x] Write tests
  - [x] Verify against Obsidian 1.16.2
- [x] [P0] Lock down NoteHost turn queue for two open panes
  - [x] Write tests
  - [x] Verify undo isolation
- [x] [P1] Benchmark 1 MB note keystroke latency on main thread
`,
      },
      {
        label: "v4 re-sorted again + new task inserted",
        text: `# Release 0.1.0-dev.24 Checklist

- [ ] [P0] Verify two-device Obsidian Sync handoff
  - [ ] Write tests
- [ ] [P1] Migrate legacy comment anchors onto docmodel.follow (include manual hint)
  - [x] Write tests
  - [ ] Check Git history replay
- [ ] [P1] Support table cell edit without duplicate-value collisions
  - [ ] Write tests
  - [ ] Update docs
- [ ] [P2] Export PDF margins on A4 paper
  - [ ] Write tests
  - [ ] Update docs
- [x] [P0] Fix parser formula block inside list item
  - [x] Write tests
  - [x] Verify against Obsidian 1.16.2
- [x] [P0] Lock down NoteHost turn queue for two open panes
  - [x] Write tests
  - [x] Verify undo isolation
- [x] [P0] Remove legacy plugin activation toggle
- [x] [P1] Benchmark 1 MB note keystroke latency on main thread
- [x] [P2] Add Chinese glossary entries for docmodel
`,
      },
      {
        label: "v5 untick benchmark + tick table cell",
        text: `# Release 0.1.0-dev.24 Checklist

- [ ] [P0] Verify two-device Obsidian Sync handoff
  - [ ] Write tests
- [ ] [P1] Benchmark 1 MB note keystroke latency on main thread (re-check after parser fix)
- [ ] [P1] Migrate legacy comment anchors onto docmodel.follow (include manual hint)
  - [x] Write tests
  - [ ] Check Git history replay
- [ ] [P2] Export PDF margins on A4 paper
  - [ ] Write tests
  - [ ] Update docs
- [x] [P0] Fix parser formula block inside list item
  - [x] Write tests
  - [x] Verify against Obsidian 1.16.2
- [x] [P0] Lock down NoteHost turn queue for two open panes
  - [x] Write tests
  - [x] Verify undo isolation
- [x] [P0] Remove legacy plugin activation toggle
- [x] [P1] Support table cell edit without duplicate-value collisions
  - [x] Write tests
  - [x] Update docs
- [x] [P2] Add Chinese glossary entries for docmodel
`,
      },
    ],
    anchors: [
      {
        id: "task-en-migrate",
        role: "task-source",
        needle: "Migrate legacy comment anchors onto docmodel.follow",
        expect: {
          1: { kind: "same", needle: "Migrate legacy comment anchors onto docmodel.follow" },
          2: { kind: "same", needle: "Migrate legacy comment anchors onto docmodel.follow" },
          3: { kind: "changed", needle: "Migrate legacy comment anchors onto docmodel.follow (include manual hint)" },
          5: { kind: "changed", needle: "Migrate legacy comment anchors onto docmodel.follow (include manual hint)" },
        },
        description: "Parent task moved by sorting twice AND text appended with parenthetical note",
      },
      {
        id: "task-en-subtask-write-tests",
        role: "task-source",
        needle: "Write tests",
        occurrence: 2, // under "Migrate legacy comment anchors"
        expect: {
          1: { kind: "same", needle: "Write tests", occurrence: 2 },
          2: { kind: "same", needle: "Write tests", occurrence: 0 }, // now first subtask under Migrate!
          3: { kind: "changed", needle: "Write tests", occurrence: 0 }, // ticked!
          4: { kind: "changed", needle: "Write tests", occurrence: 1 }, // Verify two-device inserted above with Write tests
          5: { kind: "changed", needle: "Write tests", occurrence: 1 },
        },
        description: "Identical repeated subtask '- [ ] Write tests' (5 twins in the note!) under a parent that moves when list is sorted, then ticked",
      },
      {
        id: "task-en-benchmark",
        role: "task-source",
        needle: "Benchmark 1 MB note keystroke latency",
        expect: {
          1: { kind: "changed", needle: "Benchmark 1 MB note keystroke latency" },
          2: { kind: "changed", needle: "Benchmark 1 MB note keystroke latency" },
          5: { kind: "changed", needle: "Benchmark 1 MB note keystroke latency" },
        },
        description: "Task ticked, sorted to bottom, later unticked, sorted back near top, and text appended",
      },
    ],
  },

  // 14: Task list sorted and ticked (Chinese, mix of ^orbit-id and plain checkboxes)
  {
    id: "14-task-list-sorted-ticked-zh",
    title: "迭代任务清单（中文排序、勾选与显式 ID）",
    category: "task-list",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `# dev.24 迭代清单

- [ ] 核对单插件接管旧配置的迁移脚本 ^orbit-t101
- [ ] 编写三十篇真实中英文笔记测试集
- [ ] 清理历史遗留的轮询定时器 ^orbit-t102
- [ ] 补充双机离线冲突恢复用例
- [ ] 核查文档模型公共接口命名一致性
- [ ] 整理中文与英文发布说明
`,
      },
      {
        label: "v1 tick two + edit one",
        text: `# dev.24 迭代清单

- [x] 核对单插件接管旧配置的迁移脚本 ^orbit-t101
- [x] 编写三十篇真实中英文笔记测试集
- [ ] 清理历史遗留的轮询定时器 ^orbit-t102
- [ ] 补充双机离线冲突恢复用例（覆盖断网与休眠）
- [ ] 核查文档模型公共接口命名一致性
- [ ] 整理中文与英文发布说明
`,
      },
      {
        label: "v2 sort open first, done at bottom",
        text: `# dev.24 迭代清单

- [ ] 清理历史遗留的轮询定时器 ^orbit-t102
- [ ] 补充双机离线冲突恢复用例（覆盖断网与休眠）
- [ ] 核查文档模型公共接口命名一致性
- [ ] 整理中文与英文发布说明
- [x] 核对单插件接管旧配置的迁移脚本 ^orbit-t101
- [x] 编写三十篇真实中英文笔记测试集
`,
      },
      {
        label: "v3 rewrite ^orbit-t102 completely + tick more",
        text: `# dev.24 迭代清单

- [ ] 移除全部轮询逻辑，改为事件驱动调度 ^orbit-t102
- [x] 补充双机离线冲突恢复用例（覆盖断网与休眠）
- [x] 核查文档模型公共接口命名一致性
- [ ] 整理中文与英文发布说明
- [x] 核对单插件接管旧配置的迁移脚本 ^orbit-t101
- [x] 编写三十篇真实中英文笔记测试集
`,
      },
      {
        label: "v4 resort + add new task",
        text: `# dev.24 迭代清单

- [ ] 移除全部轮询逻辑，改为事件驱动调度 ^orbit-t102
- [ ] 整理中文与英文发布说明（确保中英对等）
- [ ] 在真机 Obsidian 上录制回归演示
- [x] 核对单插件接管旧配置的迁移脚本 ^orbit-t101
- [x] 编写三十篇真实中英文笔记测试集
- [x] 补充双机离线冲突恢复用例（覆盖断网与休眠）
- [x] 核查文档模型公共接口命名一致性
`,
      },
    ],
    anchors: [
      {
        id: "task-zh-id-rewrite",
        role: "task-source",
        needle: "清理历史遗留的轮询定时器",
        expect: {
          2: { kind: "same", needle: "清理历史遗留的轮询定时器" },
          3: { kind: "changed", needle: "移除全部轮询逻辑，改为事件驱动调度" },
          4: { kind: "changed", needle: "移除全部轮询逻辑，改为事件驱动调度" },
        },
        description: "Task with explicit ^orbit-t102 completely reworded AND moved to top of list",
      },
      {
        id: "task-zh-plain-moved",
        role: "task-source",
        needle: "补充双机离线冲突恢复用例",
        expect: {
          1: { kind: "changed", needle: "补充双机离线冲突恢复用例" },
          2: { kind: "changed", needle: "补充双机离线冲突恢复用例" },
          4: { kind: "changed", needle: "补充双机离线冲突恢复用例" },
        },
        description: "Plain Chinese checkbox without ^id: expanded, moved up, ticked, then sorted to bottom",
      },
      {
        id: "task-zh-release-notes",
        role: "comment",
        needle: "整理中文与英文发布说明",
        expect: {
          2: { kind: "same", needle: "整理中文与英文发布说明" },
          4: { kind: "changed", needle: "整理中文与英文发布说明（确保中英对等）" },
        },
        description: "Short Chinese checkbox moved twice and extended",
      },
    ],
  },

  // 15: Note translated paragraph by paragraph (English -> Chinese)
  {
    id: "15-translated-en-to-zh",
    title: "Architecture Guide (translated paragraph by paragraph EN -> ZH)",
    category: "translation",
    language: "mixed",
    sparseCheckpoints: [0, 2, 4, 5],
    versions: [
      {
        label: "v0 all English",
        text: `# Local-First Sync Architecture

## Overview

Orbit keeps every note as a plain Markdown file on disk so users always retain full ownership of their vault.

Metadata such as comments, tasks, and decisions lives in append-only event records rather than mutating the prose of a note.

## Conflict Handling

When two devices edit different paragraphs of the same note while offline, a block-level merge combines both edits automatically.

If both devices edit the exact same paragraph, the conflict is surfaced clearly with both versions side by side instead of silently discarding work.

## Performance Goals

Keystrokes on the main thread must never read the entire note or invoke a full re-parse.

Heavy indexing and vector search run inside a dedicated background worker so typing remains smooth even in ten-thousand-note vaults.
`,
      },
      {
        label: "v1 paragraphs 1-2 translated",
        text: `# Local-First Sync Architecture

## Overview

Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件，确保用户始终完全掌控自己的仓库。

评论、任务和决策等元数据保存在只追加的事件记录中，而不会随意改写笔记正文。

## Conflict Handling

When two devices edit different paragraphs of the same note while offline, a block-level merge combines both edits automatically.

If both devices edit the exact same paragraph, the conflict is surfaced clearly with both versions side by side instead of silently discarding work.

## Performance Goals

Keystrokes on the main thread must never read the entire note or invoke a full re-parse.

Heavy indexing and vector search run inside a dedicated background worker so typing remains smooth even in ten-thousand-note vaults.
`,
      },
      {
        label: "v2 paragraphs 3-4 translated",
        text: `# Local-First Sync Architecture

## Overview

Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件，确保用户始终完全掌控自己的仓库。

评论、任务和决策等元数据保存在只追加的事件记录中，而不会随意改写笔记正文。

## Conflict Handling

当两台设备在离线状态下编辑同一篇笔记的不同段落时，块级合并会自动整合双方修改。

如果两台设备同时修改了同一段落，系统会并排清晰呈现两个版本，而绝不悄悄丢弃任何人的文字。

## Performance Goals

Keystrokes on the main thread must never read the entire note or invoke a full re-parse.

Heavy indexing and vector search run inside a dedicated background worker so typing remains smooth even in ten-thousand-note vaults.
`,
      },
      {
        label: "v3 paragraphs 5-6 translated",
        text: `# Local-First Sync Architecture

## Overview

Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件，确保用户始终完全掌控自己的仓库。

评论、任务和决策等元数据保存在只追加的事件记录中，而不会随意改写笔记正文。

## Conflict Handling

当两台设备在离线状态下编辑同一篇笔记的不同段落时，块级合并会自动整合双方修改。

如果两台设备同时修改了同一段落，系统会并排清晰呈现两个版本，而绝不悄悄丢弃任何人的文字。

## Performance Goals

主线程上的每次按键都不得读取整篇笔记或触发全量重新解析。

耗时的索引构建与向量检索在独立的后台线程中运行，即使在万篇笔记的仓库里打字依然流畅。
`,
      },
      {
        label: "v4 headings translated too",
        text: `# 本地优先同步架构

## 概述

Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件，确保用户始终完全掌控自己的仓库。

评论、任务和决策等元数据保存在只追加的事件记录中，而不会随意改写笔记正文。

## 冲突处理

当两台设备在离线状态下编辑同一篇笔记的不同段落时，块级合并会自动整合双方修改。

如果两台设备同时修改了同一段落，系统会并排清晰呈现两个版本，而绝不悄悄丢弃任何人的文字。

## 性能目标

主线程上的每次按键都不得读取整篇笔记或触发全量重新解析。

耗时的索引构建与向量检索在独立的后台线程中运行，即使在万篇笔记的仓库里打字依然流畅。
`,
      },
      {
        label: "v5 Chinese polished + extra closing paragraph",
        text: `# 本地优先同步架构

## 概述

Orbit 将每篇笔记原样保存为磁盘上的纯 Markdown 文件，确保用户始终完全掌控自己的仓库。

评论、任务与决策等协作数据保存在只追加的事件日志中，绝不侵入笔记正文。

## 冲突处理

当两台设备离线修改同一篇笔记的不同段落时，块级合并会自动整合双方改动。

如果两台设备同时修改了同一段落，系统会并排呈现两个版本，绝不静默丢弃任何人的内容。

## 性能目标

主线程上的每次按键都不应读取整篇笔记，也不得触发全量重新解析。

繁重的索引与向量检索全部移至独立后台线程，即使面对万篇笔记的仓库也能保持顺滑输入。

本架构同样适用于单人离线使用，不依赖任何云端服务器。
`,
      },
    ],
    anchors: [
      {
        id: "tr-en2zh-p1",
        role: "comment",
        needle: "Orbit keeps every note as a plain Markdown file",
        expect: {
          1: { kind: "changed", needle: "Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件" },
          2: { kind: "changed", needle: "Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件" },
          4: { kind: "changed", needle: "Orbit 将每篇笔记保存为磁盘上的纯 Markdown 文件" },
          5: { kind: "changed", needle: "Orbit 将每篇笔记原样保存为磁盘上的纯 Markdown 文件" },
        },
        description: "Paragraph translated EN->ZH in place while neighbors are also gradually translated",
      },
      {
        id: "tr-en2zh-p3",
        role: "comment",
        needle: "When two devices edit different paragraphs",
        expect: {
          1: { kind: "same", needle: "When two devices edit different paragraphs" },
          2: { kind: "changed", needle: "当两台设备在离线状态下编辑同一篇笔记的不同段落时" },
          4: { kind: "changed", needle: "当两台设备在离线状态下编辑同一篇笔记的不同段落时" },
          5: { kind: "changed", needle: "当两台设备离线修改同一篇笔记的不同段落时" },
        },
        description: "Middle paragraph stays EN at v1, translated to ZH at v2, headings translated at v4, polished at v5",
      },
      {
        id: "tr-en2zh-p5",
        role: "link",
        needle: "Keystrokes on the main thread must never read",
        expect: {
          2: { kind: "same", needle: "Keystrokes on the main thread must never read" },
          3: { kind: "changed", needle: "主线程上的每次按键都不得读取整篇笔记" },
          4: { kind: "changed", needle: "主线程上的每次按键都不得读取整篇笔记" },
          5: { kind: "changed", needle: "主线程上的每次按键都不应读取整篇笔记" },
        },
        description: "Paragraph translated at v3 (0% lexical overlap with EN!), then headings translated at v4",
      },
    ],
  },

  // 16: Note translated paragraph by paragraph (Chinese -> English)
  {
    id: "16-translated-zh-to-en",
    title: "发布说明（逐段中译英）",
    category: "translation",
    language: "mixed",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 all Chinese",
        text: `# 0.1.0-dev.24 发布说明

## 核心变化

十个团队插件与八个个人插件正式合并为唯一的 Orbit in Obsidian 插件。

个人空间不再展示任何成员、分配或审核入口，界面更加安静专注。

## 升级指南

首次启用新插件时，迁移向导会自动停用旧插件并无损继承原有设置与快捷键。

如遇到异常，可一键回退到升级前状态，所有历史对话与记录均保持原样。
`,
      },
      {
        label: "v1 first section translated",
        text: `# 0.1.0-dev.24 发布说明

## 核心变化

Ten Team plugins and eight Personal plugins are now unified into a single Orbit in Obsidian plugin.

Personal workspaces no longer display colleagues, assignees, or review controls, keeping the interface calm and focused.

## 升级指南

首次启用新插件时，迁移向导会自动停用旧插件并无损继承原有设置与快捷键。

如遇到异常，可一键回退到升级前状态，所有历史对话与记录均保持原样。
`,
      },
      {
        label: "v2 second section translated",
        text: `# 0.1.0-dev.24 发布说明

## 核心变化

Ten Team plugins and eight Personal plugins are now unified into a single Orbit in Obsidian plugin.

Personal workspaces no longer display colleagues, assignees, or review controls, keeping the interface calm and focused.

## 升级指南

On first activation, the migration wizard disables old plugins automatically and carries over existing settings and hotkeys without loss.

If anything goes wrong, you can roll back in one click while keeping every historical thread and record untouched.
`,
      },
      {
        label: "v3 headings translated",
        text: `# 0.1.0-dev.24 Release Notes

## Core Changes

Ten Team plugins and eight Personal plugins are now unified into a single Orbit in Obsidian plugin.

Personal workspaces no longer display colleagues, assignees, or review controls, keeping the interface calm and focused.

## Upgrade Guide

On first activation, the migration wizard disables old plugins automatically and carries over existing settings and hotkeys without loss.

If anything goes wrong, you can roll back in one click while keeping every historical thread and record untouched.
`,
      },
      {
        label: "v4 English copyedited",
        text: `# 0.1.0-dev.24 Release Notes

## Core Changes

Ten Team plugins and eight Personal plugins now become one plugin: Orbit in Obsidian.

Personal workspaces hide all team rosters, assignees, and review controls so solo work stays quiet.

## Upgrade Guide

When you enable the new plugin for the first time, it switches off the legacy plugins and transfers settings and hotkeys safely.

If anything breaks, one click restores the previous setup with all threads and records intact.
`,
      },
    ],
    anchors: [
      {
        id: "tr-zh2en-p1",
        role: "comment",
        needle: "十个团队插件与八个个人插件正式合并",
        expect: {
          1: { kind: "changed", needle: "Ten Team plugins and eight Personal plugins" },
          3: { kind: "changed", needle: "Ten Team plugins and eight Personal plugins" },
          4: { kind: "changed", needle: "Ten Team plugins and eight Personal plugins now become one plugin" },
        },
        description: "ZH paragraph translated to EN (keeps 'Orbit in Obsidian'), then headings translated and copyedited",
      },
      {
        id: "tr-zh2en-p4",
        role: "comment",
        needle: "如遇到异常，可一键回退到升级前状态",
        expect: {
          1: { kind: "same", needle: "如遇到异常，可一键回退到升级前状态" },
          2: { kind: "changed", needle: "If anything goes wrong, you can roll back in one click" },
          4: { kind: "changed", needle: "If anything breaks, one click restores the previous setup" },
        },
        description: "Last paragraph translated ZH->EN with zero shared words, then rephrased again",
      },
    ],
  },

  // 17: Note completely rewritten by an agent (English)
  {
    id: "17-agent-full-rewrite-en",
    title: "Onboarding Idea Draft (completely rewritten by an agent)",
    category: "agent-rewrite",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 rough human brainstorm",
        text: `# Onboarding thoughts

need to make first run super fast. right now users see 5 popups and get confused about team vs personal.

maybe ask one question: working alone or with a team?

also telemetry needs one honest sentence on screen 1 with a toggle right there, dont hide it in settings.

todo: check what happens when someone upgrades from dev.23 with 10 plugins installed.
`,
      },
      {
        label: "v1 agent rewrites completely",
        text: `# First-Run Onboarding Specification

## Design Principles
Onboarding completes in under thirty seconds and asks only choices that shape the initial workspace.

## Step 1: Workspace Mode
Present a single binary choice between **Personal workspace** and **Team workspace**. Solo users never see sign-in prompts, rosters, or assignment controls.

## Step 2: Legacy Plugin Handover
When legacy dev.23 plugins are detected, offer a one-click migration that disables the ten older plugins, imports settings and hotkeys, and keeps a rollback snapshot.

## Step 3: Transparent Telemetry
Display one plain sentence explaining anonymous usage metrics alongside an immediate opt-out toggle before any packet is transmitted.
`,
      },
      {
        label: "v2 human adds constraint under Step 3",
        text: `# First-Run Onboarding Specification

## Design Principles
Onboarding completes in under thirty seconds and asks only choices that shape the initial workspace.

## Step 1: Workspace Mode
Present a single binary choice between **Personal workspace** and **Team workspace**. Solo users never see sign-in prompts, rosters, or assignment controls.

## Step 2: Legacy Plugin Handover
When legacy dev.23 plugins are detected, offer a one-click migration that disables the ten older plugins, imports settings and hotkeys, and keeps a rollback snapshot.

## Step 3: Transparent Telemetry
Display one plain sentence explaining anonymous usage metrics alongside an immediate opt-out toggle before any packet is transmitted.

Community builds omit telemetry entirely and skip this toggle.
`,
      },
      {
        label: "v3 agent rewrites entire doc into terse checklist",
        text: `# Onboarding Contract (Revised)

1. Choose solo or team workspace on the opening card; hide all team chrome in solo mode.
2. Detect older Orbit plugins automatically and transfer configuration atomically with instant undo.
3. State telemetry clearly on the first screen with a live switch; transmit nothing beforehand, and strip telemetry from community builds.
`,
      },
      {
        label: "v4 human adds sign-off note",
        text: `# Onboarding Contract (Revised)

1. Choose solo or team workspace on the opening card; hide all team chrome in solo mode.
2. Detect older Orbit plugins automatically and transfer configuration atomically with instant undo.
3. State telemetry clearly on the first screen with a live switch; transmit nothing beforehand, and strip telemetry from community builds.

Approved for dev.24 implementation.
`,
      },
    ],
    anchors: [
      {
        id: "rw-en-brainstorm-telemetry",
        role: "comment",
        needle: "also telemetry needs one honest sentence",
        expect: {
          // Complete agent rewrite from scratch into completely different structure & prose:
          // A human would NOT consider the rewritten spec section to be the same text block for automated patching,
          // and even for a comment, the whole note was replaced! Expected: gone (or ambiguous/unsure, definitely NOT blindly matched to wrong block like Step 1!).
          1: { kind: "gone", note: "Whole note rewritten from rough notes into formal spec with new sections" },
          3: { kind: "gone", note: "Rewritten a second time into numbered list" },
        },
        description: "Rough brainstorm paragraph after complete agent rewrite — must NOT attach to an unrelated section!",
      },
      {
        id: "rw-en-v1-step2",
        role: "comment",
        startVersion: 1,
        needle: "When legacy dev.23 plugins are detected",
        expect: {
          2: { kind: "same", needle: "When legacy dev.23 plugins are detected" },
          3: { kind: "gone", note: "Whole spec condensed into 3 numbered items" },
        },
        description: "Spec paragraph intact at v2, then gone when agent rewrites whole spec into 3-item numbered list at v3",
      },
    ],
  },

  // 18: Note completely rewritten by an agent (Chinese)
  {
    id: "18-agent-full-rewrite-zh",
    title: "同步体验草稿（Agent 整篇重写）",
    category: "agent-rewrite",
    language: "zh",
    sparseCheckpoints: [0, 1, 3],
    versions: [
      {
        label: "v0 human rough notes",
        text: `# 同步想法随记

现在用户不知道自己在用 Obsidian Sync 还是 Git，报错也看不懂。

要做到：日常写笔记走 Sync，Git 当成历史和备份，互不打架。

如果离线改了同一行，弹个简单对比，别直接覆盖。
`,
      },
      {
        label: "v1 agent rewrites completely",
        text: `# 双通道同步设计说明

## 目标定位
将实时同步与版本历史彻底解耦：用户可以单独启用 Obsidian Sync、单独启用 Git、两者并用或全部关闭。

## 协作边界
业务模块只读写本地笔记与统一事件存储，不感知底层传输方式，从而消除重复轮询与状态竞争。

## 冲突策略
不同段落的离线改动自动合并；同一段落的并发冲突保留双方版本并交由用户确认。
`,
      },
      {
        label: "v2 human adds warning callout",
        text: `# 双通道同步设计说明

## 目标定位
将实时同步与版本历史彻底解耦：用户可以单独启用 Obsidian Sync、单独启用 Git、两者并用或全部关闭。

## 协作边界
业务模块只读写本地笔记与统一事件存储，不感知底层传输方式，从而消除重复轮询与状态竞争。

> [!warning] 迁移注意
> 必须保证仍运行 dev.23 的旧设备不会因为新格式而损坏文件。

## 冲突策略
不同段落的离线改动自动合并；同一段落的并发冲突保留双方版本并交由用户确认。
`,
      },
      {
        label: "v3 agent polishes v2 lightly",
        text: `# 双通道同步设计说明

## 目标定位
将实时同步与版本历史彻底解耦：用户可以任选 Obsidian Sync、Git、两者并用或离线使用。

## 协作边界
业务模块只通过统一存储与事件流工作，完全不感知底层同步通道，从而彻底消除轮询与竞争。

> [!warning] 迁移注意
> 必须保证仍运行 dev.23 的旧设备不会因为新格式而损坏任何数据文件。

## 冲突策略
不同段落的离线改动自动合并；同一段落的并发冲突保留双方版本并交由用户确认。
`,
      },
    ],
    anchors: [
      {
        id: "rw-zh-v0-p2",
        role: "comment",
        needle: "日常写笔记走 Sync",
        expect: {
          1: { kind: "gone", note: "Complete agent rewrite of rough memo" },
          3: { kind: "gone" },
        },
        description: "Rough Chinese memo line after full agent rewrite — must not falsely match wrong section",
      },
      {
        id: "rw-zh-v1-conflict",
        role: "comment",
        startVersion: 1,
        needle: "不同段落的离线改动自动合并",
        expect: {
          2: { kind: "same", needle: "不同段落的离线改动自动合并" },
          3: { kind: "same", needle: "不同段落的离线改动自动合并" },
        },
        description: "Paragraph in agent-written spec stays untouched while callout is inserted above and sibling sections polished",
      },
      {
        id: "rw-zh-v2-warning",
        role: "comment",
        startVersion: 2,
        needle: "必须保证仍运行 dev.23 的旧设备",
        expect: {
          3: { kind: "changed", needle: "必须保证仍运行 dev.23 的旧设备不会因为新格式而损坏任何数据文件" },
        },
        description: "Warning callout paragraph polished by agent (2 chars added)",
      },
    ],
  },

  // 19: Technical API spec with similar code fences & JSON examples
  {
    id: "19-api-spec-code-fences",
    title: "HTTP & Operation API Spec (multiple similar code fences)",
    category: "api-spec",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `# Operation API Examples

## docmodel.get-outline

Returns headings for a note.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "entries": []
}
\`\`\`

## docmodel.get

Reads blocks within a character budget.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "blocks": [],
  "next": null
}
\`\`\`

## docmodel.patch

Applies block-level edits atomically.

\`\`\`json
{
  "ok": true,
  "version": "v2",
  "saved": true,
  "already": false
}
\`\`\`
`,
      },
      {
        label: "v1 edit field inside patch json + add refusal example",
        text: `# Operation API Examples

## docmodel.get-outline

Returns headings for a note.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "entries": []
}
\`\`\`

## docmodel.get

Reads blocks within a character budget.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "blocks": [],
  "next": null
}
\`\`\`

## docmodel.patch

Applies block-level edits atomically and returns inverse edits.

\`\`\`json
{
  "ok": true,
  "version": "v2",
  "back": [],
  "saved": true,
  "already": false
}
\`\`\`

Refusal shape:

\`\`\`json
{
  "ok": false,
  "version": "v2",
  "refused": [{ "edit": 0, "why": "changed" }]
}
\`\`\`
`,
      },
      {
        label: "v2 add new endpoint docmodel.draft above patch",
        text: `# Operation API Examples

## docmodel.get-outline

Returns headings for a note.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "entries": []
}
\`\`\`

## docmodel.get

Reads blocks within a character budget.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "blocks": [],
  "next": null
}
\`\`\`

## docmodel.draft

Streams an answer preview without mutating note text.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "state": "open"
}
\`\`\`

## docmodel.patch

Applies block-level edits atomically and returns inverse edits.

\`\`\`json
{
  "ok": true,
  "version": "v2",
  "back": [],
  "saved": true,
  "already": false
}
\`\`\`

Refusal shape:

\`\`\`json
{
  "ok": false,
  "version": "v2",
  "refused": [{ "edit": 0, "why": "changed" }]
}
\`\`\`
`,
      },
      {
        label: "v3 update get json to include left count",
        text: `# Operation API Examples

## docmodel.get-outline

Returns headings for a note.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "entries": []
}
\`\`\`

## docmodel.get

Reads blocks within a character budget.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "blocks": [],
  "left": { "blocks": 0, "characters": 0 },
  "next": null
}
\`\`\`

## docmodel.draft

Streams an answer preview without mutating note text.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "state": "open"
}
\`\`\`

## docmodel.patch

Applies block-level edits atomically and returns inverse edits.

\`\`\`json
{
  "ok": true,
  "version": "v2",
  "back": [],
  "saved": true,
  "already": false
}
\`\`\`

Refusal shape:

\`\`\`json
{
  "ok": false,
  "version": "v2",
  "refused": [{ "edit": 0, "why": "changed" }]
}
\`\`\`
`,
      },
      {
        label: "v4 update outline description",
        text: `# Operation API Examples

## docmodel.get-outline

Returns every heading with its level, place, block count, and character count.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "entries": []
}
\`\`\`

## docmodel.get

Reads blocks within a character budget.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "blocks": [],
  "left": { "blocks": 0, "characters": 0 },
  "next": null
}
\`\`\`

## docmodel.draft

Streams an answer preview without mutating note text.

\`\`\`json
{
  "ok": true,
  "version": "v1",
  "state": "open"
}
\`\`\`

## docmodel.patch

Applies block-level edits atomically and returns inverse edits.

\`\`\`json
{
  "ok": true,
  "version": "v2",
  "back": [],
  "saved": true,
  "already": false
}
\`\`\`

Refusal shape:

\`\`\`json
{
  "ok": false,
  "version": "v2",
  "refused": [{ "edit": 0, "why": "changed" }]
}
\`\`\`
`,
      },
    ],
    anchors: [
      {
        id: "api-patch-json",
        role: "comment",
        needle: "\"saved\": true",
        expect: {
          1: { kind: "changed", needle: "\"saved\": true" },
          2: { kind: "changed", needle: "\"saved\": true" },
          4: { kind: "changed", needle: "\"saved\": true" },
        },
        description: "JSON code block edited with one extra field while two more similar JSON code blocks are added",
      },
      {
        id: "api-get-json",
        role: "comment",
        needle: "\"blocks\": []",
        expect: {
          2: { kind: "same", needle: "\"blocks\": []" },
          3: { kind: "changed", needle: "\"blocks\": []" },
          4: { kind: "changed", needle: "\"blocks\": []" },
        },
        description: "Short JSON code fence expanded with 'left' field",
      },
    ],
  },


]
