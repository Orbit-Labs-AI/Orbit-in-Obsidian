# 笔记中的任务

[English](README.md) | 简体中文

普通复选框留在笔记里，直到有人为它安排具体工作。[任务契约](../../contracts/task.ts)规定了记录内容和修改权限。[笔记操作](../../contracts/task-notes.ts)通过[文件登记表](../document/README.zh-CN.md)识别文件，每次修改笔记都经过[文档模型](../docmodel/README.zh-CN.md)。

## 一行或整篇笔记

添加笔记标记或把复选框变成任务前，Orbit 会确认笔记可以共享。私密笔记以及尚未确认共享范围的团队文件夹中的笔记保持原样。

- `task.checkboxes` 读取一篇已登记的笔记，包括尚未保存的文字。`task.list-checkboxes` 每次最多读取 20 篇笔记或 100 个复选框。即使这一页为空，也要把 `more` 作为 `after` 传回，直到它为 null。`marked` 只保留写有姓名、日期或优先级的复选框。
- 把 `file` 和 `at` 传回 `task.update-checkbox`，即可勾选或修改对应行的文字。如果这一行已有变化或出现多次，需要重新读取。带 🔁 的复选框只由 Tasks 插件处理。
- `task.promote-checkbox` 为复选框安排日期、优先级、负责人或子任务。能唯一识别的行会写入任务编号。如果从创建任务到写入编号之间笔记发生了变化，结果会显示 `changed`。任务保留原来的文字，不改动新的内容。
- 在笔记中勾选会提交验收。改标题或取消勾选，需经本人确认才会改变任务。先读取 `task.open-source` 和 `task.get`，再用原文的 `at`、任务的 `revision` 和当次点击确认 `task.take-line`。编号缺失或重复时，`task.write-line` 不修改笔记。
- `task.make-note` 给整篇笔记加上 `orbit_kind: document-task` 标记。正文留在笔记中。在团队里，如果正文第一个非空行只写了姓名，就由这些人负责。把清单中的一步转成任务后，它会成为子任务。
- `task.get` 按选定的顺序列出关联文件。使用 `task.list` 的 `file` 筛选条件可以找到关联到一篇笔记或写在其中的任务。移动笔记不会改变编号。登记表记录笔记删除后，其中的任务会从列表和看板消失，笔记恢复后重新出现。

## 不用 Orbit 也能阅读

连续一分钟没有修改后，`task.write-page` 会更新 `Orbit/Tasks.md` 标记以内的部分，列出未完成的共享任务、每项说明的前 2,000 个字符、可读的评论和最近 30 天完成的任务标题。页面不含私密任务和已归档的任务。无法确认评论的可见范围或讨论功能不可用时，更新会停止。

副本中的姓名和清单符号仍可阅读，使用 dev.23 的设备不会把它们识别成另一项任务。原文保留原有的 Markdown。

请把自己的文字写在两个标记以外。如果有人改过生成的内容，操作会拒绝写入并返回 `edited`。请先核对这些文字。只有人可以用返回的 `review` 值和当次点击确认 `task.replace-page`。内容再次变化后，这次确认就会失效。

## 验证

在 `Obsidian/orbit` 下运行 `node --test test/modules/task/{checkbox,lines,documents,notes-scale,readable,comments-copy}.test.ts`。隔离的应用检查命令为 `node test/modules/task/notes.app.check.ts`，使用合成仓库、尚未保存的编辑器内容和一次重启。
