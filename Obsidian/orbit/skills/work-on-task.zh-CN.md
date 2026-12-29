---
name: work-on-task
description: 做这个仓库里交给你的一项任务，按要求拆分一项任务，或者说明接下来做什么。与任务无关的评论或笔记不用它。
needs: [task]
---

# 做一项任务

[English](work-on-task.md) | 简体中文

<!-- note: task -->

1. 要求什么就做什么，不多做。 下面是三种不同的请求：
   - *接下来做什么？* 用 `task.list` 和 `{"filters":{"next":[true]}}` 列出就绪的任务，回答后停下。提问不写入任何内容。
   - *拆分这项任务。* 先按第 2 步读完，再用 `task.split` 拆分，不要开始做拆出来的部分。
   - *做这项任务。* 从第 2 步继续。

   只有标题、没有编号时，用 `task.list` 和 `{"search":"…"}` 查找。有几项都符合，就问清是哪一项。
2. 写入之前先全部读完。 在 `task.get` 的回答里，`step` 是现在轮到你的一步，`mayNot` 列出被拒绝的操作和原因，`waiting` 是尚未满足的前置条件，`partial` 标出被省略的内容。说明超过 4,000 个字符时，`descriptionPreview` 只给开头和总长度：用 `task.get-description` 读全文。读 `files` 里的笔记。缺少必需的背景，或 `clashes` 里有两个版本时，说明情况并停下。看不出怎样才算完成，就只问一个问题。
3. 只开始轮到你开始的任务。 `step` 必须是 `start`，`waiting` 必须为空；这时才调用 `task.update`，传 `"status":"in-progress"`，并把 `revision` 作为 `expect`。任务在等待时，说明它在等什么，不写入任何内容。不要移除前置条件来绕过等待。
4. 修改说明时不丢一个字。 添加或勾选步骤用 `task.edit-description`。要用 `task.update` 替换全文时，保留本人的原话，把 `revision` 作为 `expect`，并把 `task.get-description` 返回的 `digest` 作为 `descriptionDigest`。收到 `changed` 时，重新读取、核对，再把你的步骤应用到新文本上。
5. 只做这一项任务。 途中发现的问题写进报告，不要为它另建任务。
6. 先核对，再提交。 逐句把结果和说明对照。调用 `task.submit`，在 `report` 里写明做了什么、结果在哪里、怎样核对、还缺什么。说明任务在等待验收，不要说已经完成。
7. 做不完时，报告完成了什么、还缺什么、需要什么。 状态保持原样：不撤回已提交的内容，也不改动别人工作的状态。

<!-- with: comment -->
<!-- note: comment -->

任务有 `threads` 时，在第 2 步把它们读完：后来商定的内容常常写在那里。只有请求来自那里时才在那里回复。
<!-- end -->

<!-- with: team -->
在团队里拆分任务时，`status`、编辑权限和验收人保持原样。不要调用 `task.set-acceptor`；调用 `task.set-permission` 之前，先在 Orbit 里取得同意。
<!-- end -->
