---
name: work-on-task
description: 按要求建议下一步、拆分任务或做交给你的任务。单独处理笔记或回答与任务无关的问题时，选用相应的技能。
needs: [task]
---

# 做一项任务

[English](work-on-task.md) | 简体中文

<!-- note: task -->

1. 先分清请求。
   - 查建议接下来处理的事项用 `task.list` `{"filters":{"next":[true]}}`。查可以开始的任务用 `task.list` `{"filters":{"ready":[true]}}`。建议中可能有进行中或等待验收的任务。答完就停下。
   - 要拆分，读完任务后只做第 3 步。要执行，读完任务后从第 4 步继续。
2. 只有标题时，用 `task.list` `{"search":"…"}` 查找。标签和说明也可能匹配。把 `more` 传给 `after` 翻页。多项匹配就问清是哪一项。用 `task.get` `{"task":"task:1"}` 读取任务，保留首次完整结果，包括版本号 `revision`、当前能做的操作 `step` 和拒绝原因 `mayNot`。某一部分还有后续内容时，重读时把该部分的名称放进 `part`，游标放进 `after`。按 `files` 各行的编号读取笔记。
   `partial` 表示信息不全。说明超过 4,000 个字符时只显示 `descriptionPreview`。即使说明很短，也要读取 `task.get-description` `{"task":"task:1"}`，查看 `clashes`。有版本冲突或缺少必要背景时停下。不清楚怎样才算做完时，询问验收标准。
3. 只把可单独交付的工作拆成子任务，用 `task.split` `{"task":"task:1","into":[{"title":"A"},{"title":"B"}]}`。子任务的 `step` 会从上级任务中移除对应的清单行。遇到 `step-changed` 就重读。不要启动子任务。自己的工作步骤用复选框记录。
4. 只有 `step` 为 `start`，且 `waiting` 的 `rows` 为空、`more` 为 null 时才能开始。有阻碍就说明原因并停下，不得为开始任务而移除前置条件。开始时用 `task.update` `{"tasks":["task:1"],"status":"in-progress"}`，把版本号放入该步骤的 `expect` 数组。下一步若是 `submit`，不要重新开始，先核实还有哪些工作需要你做。
5. 修改清单用 `task.edit-description` `{"task":"task:1","edits":[{"do":"tick-step","step":"…","done":true}]}`，明确指定 `done`。新增一步用 `add-step` 和 `text`。经同意替换整篇说明时，保留本人原话，用 `task.update` `{"tasks":["task:1"],"set":{"description":"…"},"descriptionDigest":"…"}`，把最新的 `digest` 填入 `descriptionDigest`。原文或步骤不再匹配时，先重读并核对。
6. 逐项核实要求，重读任务，确认可以提交。用 `task.submit` `{"tasks":["task:1"],"report":"…"}` 提交，在 `report` 里写清结果、位置、核对方法和不足。顺带发现的问题写进报告，不另建任务。提出建议不算提交；`already-submitted` 也不代表报告已保存。提交后说明“等待验收”。由本人验收。
7. 做不下去时，说明已做什么、还缺什么、需要什么。保持状态不变，不撤回已提交的工作，也不修改别人的进度。

<!-- with: comment -->
在第 2 步，按 `threads` 中的编号和 `discuss` 的方法读完讨论中的所有回复。只有请求来自那里时才在那里答复。
<!-- end -->

<!-- with: team -->
拆分时保留 `status`、编辑权限和验收人。验收人须由本人指定。另有修改编辑权限的请求时，须有相应权限并在 Orbit 中取得批准，例如 `task.set-permission` `{"tasks":["task:1"],"editing":"participants"}`。
<!-- end -->
