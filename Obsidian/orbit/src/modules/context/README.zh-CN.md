# 上下文（`context`）

[English](README.md) | 简体中文

有人询问表格里的数字时，Agent 先看到该行和列名，再看到附近几行。同一个上下文包还可以引用段落、评论讨论、任务或项目。

## 契约

[上下文契约](../../contracts/context.ts) 提供 `context.packer` 贡献点。加载其中的 `context.pack`，将本次预览或运行的只读调用者传给 `pack(as, ask, limit)`。打包器不会另开调用身份。请求格式错误或摘要不符时返回 `invalid`。如果连问题和说明缺失内容所需的上下文包都放不下，则返回 `too-long`。

- `ContextPacket` 包含 `request`、`words`、`limit`、`used`、`hasPrivate`、`sources` 和 `omitted`。字数限额覆盖序列化后的整个包。`used` 是 `JSON.stringify(packet)` 的长度，包含标题、地址、版本、转义字符和遗漏清单。
- 每个来源都有 `S1` 这样的引用编号、类型、地址、易读标题、正文和正文字数。收录原因是 `here`、`chosen`、`parent` 或 `around`。将 `revision` 与下次打包时同一地址的版本比对即可核对变化。发生变化的来源携带当前正文、原先的 `seen` 值和 `changed: true`。
- 遗漏原因有 `gone`、`changed`、`too-long`、`not-allowed`、`unsupported` 和 `unavailable`。看不到的记录与不存在的记录给出同样的结果。读取被拒绝时不透露标题或私密状态。逐项列出遗漏会挤掉问题时，包内按原因和类型汇总数量。

## 行为

问题和选中的段落优先。打包器先读取上级标题，再读取附近的块，从列表、表格、引用或标注块的内部开始。同一篇笔记里选中的多处文字共用附近的上下文。每个块、表格行和评论都保持完整。

- 打包器先通过 `document.get-key` 确认文件，再请求正文。只有 Markdown 笔记交给 `docmodel.get`。每一页都必须来自同一版本，包括还未写入磁盘的修改。读取被拒绝后不会改读磁盘。其他类型的文件列入遗漏清单。
- `task.get`、`task.get-description` 和 `project.get` 提供任务、完整说明、日期、状态、父任务、项目和直接关联。无法读取的说明和任务各部分的后续分页会列入遗漏清单。`context.discussion` 读取调用者可见的讨论和回复。没有锚点的讨论对应整篇笔记或整个任务。查不到锚点时，相应段落标为 `unavailable`。
- `context.record-privacy` 核对调用者可见的记录标记。可选的 `context.privacy` 判断器还可以把其他来源标为私密。在团队空间，未确定可见范围的笔记按私密处理。只有本设备的主人询问自己的 Agent 时才能收到私密来源。包内用 `private` 标记这些来源，并设置 `hasPrivate`。切勿把私密内容写入共享回答。
