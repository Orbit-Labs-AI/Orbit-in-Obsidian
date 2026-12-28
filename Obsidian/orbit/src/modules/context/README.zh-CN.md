# 上下文（`context`）

[English](README.md) | 简体中文

`context` 模块为来自笔记、段落、表格、评论讨论、任务或项目的一次本地 Agent 请求（`Ask`），组装有字数上限、可引用、可核对版本的上下文包。

## 契约

声明位于 `Obsidian/orbit/src/contracts/context.ts`：

- `packContext`（`context.pack`，读操作，`agent: "may"`）：接收 `{ ask: Ask, limit: number }`（从 `./mention.ts` 导入 `Ask` 与 `asked`），返回 `ContextPacket`。
- `ContextPacket`：`{ request, words, limit, used, hasPrivate, sources, omitted }`，保证 `used === words.length + sum(source.chars) <= limit`。
- `ContextSource`：`{ id, kind, address, revision, seen, changed, private, why, title, text, chars }`，其中 `id`（`S1`、`S2`……）供模型引用，`revision` 供程序后续核对来源是否变化。
- `ContextOmitted`：`{ kind, address, title, why, seen, private, detail }`，`why` 为 `gone | changed | too-long | not-allowed` 之一。
- `privacy`（`context.privacy`）：可选贡献点（`PrivacyClassifier`），用于判断笔记的可见范围。

## 行为

- 只通过已声明操作（`document.get-key`、`task.get`、`task.get-description`、`project.get`）、`files` 服务、Orbit 共享 Markdown 解析器（`src/shared/markdown/`）以及经内核过滤的集合读取（`eye.get`、`eye.all`）读取 `comment` 评论与讨论。
- 严格按优先级装入：请求文字最先，其次为 `here` 句柄、`chosen` 句柄、结构性 `parent` 来源（段落上方的标题、父任务、项目、评论所挂的笔记或任务），最后为最近的 `around` 来源（邻近整块正文、任务评论、直接关联）。
- 永不在句子、表格行或评论中间静默截断；放不下的内容以 `why: "too-long"` 记入 `omitted`。
- 自 `seen` 以来发生变化的来源按最新状态给出，并标记 `changed: true` 与新的 `revision`；无法唯一确定的段落以 `why: "changed"` 省略，已删除目标以 `why: "gone"` 省略。
- 私密笔记和记录可交给本机本人自己的 Agent，但每条来源标记 `private: true`（且 `hasPrivate: true`），防止后续写入者将其复制到共享位置。无权查看的来源以 `why: "not-allowed"`、`title: null`、`private: false` 和通用说明省略，不泄露标题或内容。
