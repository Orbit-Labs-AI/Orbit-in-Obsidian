# 错误码

[English](errors.md) | 简体中文 | [参考索引](README.zh-CN.md)

内核与各模块操作声明的错误码与拒绝码。

## 内核错误码

| 错误码 | 说明 | 同时声明的操作数 |
| --- | --- | ---: |
| `ask-first` | 请先在 Orbit 中确认要执行的操作。 | 0 |
| `busy` | 有多项任务正在运行，请在其中一项结束后重试。 | 18 |
| `cancelled` | 请求在开始前或执行中被取消。 | 0 |
| `changed` | 记录或所选版本在你查看后发生了变化。 | 42 |
| `conflict` | 请先处理相互冲突的内容，再确认这条记录。 | 3 |
| `erased` | 这条记录已彻底抹除，无法恢复。 | 1 |
| `failed` | Orbit 无法保存这个私密文件。 | 4 |
| `forbidden` | 无法检查权限 | 0 |
| `full` | 这台设备的存储空间不足，无法保存这个文件。请腾出空间后重试。 | 2 |
| `incomplete` | 这条记录尚不完整，请等缺失的内容到达后再决定。 | 0 |
| `invalid` | 只有团队设置可以锁定或解除锁定。 | 6 |
| `loop` | 这项设置因反复冲突写入已暂留在这台设备。 | 0 |
| `missing` | 找不到这条记录。 | 43 |
| `mixed-scope` | 批量彻底抹除时只能选择私密记录。 | 4 |
| `not-allowed` | 这项设置已由团队锁定。 | 26 |
| `off` | Orbit 暂时无法核实哪些内容可以共享。 | 5 |
| `on-its-way` | 这条记录或其中的部分内容尚未同步到这台设备。 | 5 |
| `over` | 本次操作已结束。 | 25 |
| `person-only` | 只有本人在窗口中亲自确认，才能出借私密记录。 | 8 |
| `plan-changed` | 方案已修改或过期，请重新确认。 | 0 |
| `private` | Orbit 无法重新核实访问权限。请直接修改记录，不要撤销此操作。 | 48 |
| `reused` | 另一个请求已使用此键。 | 5 |
| `stale` | 操作依据的状态已过期。请核对最新版本后重试。 | 16 |
| `too-large` | 这个文件超过 20 MB，无法附加。 | 3 |
| `too-long` | 操作超时。 | 5 |
| `too-many` | 本次运行已达到私密提议的数量上限。 | 18 |
| `uncertain` | 操作可能已经完成，请在重试前检查。 | 3 |
| `unknown` | Orbit 找不到请求的操作、视图、组件或集合。 | 8 |
| `unreadable` | 这个字段由更新版本的 Orbit 写入，请更新后先阅读内容再决定。 | 2 |
| `unseen` | 请先查看记录或有冲突的版本，再做决定。 | 2 |

## 操作拒绝码

| 错误码 | 操作 | 说明 |
| --- | --- | --- |
| `account` | [`forge.create-comment`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.create-issue`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.merge-pull`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.publish-note`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.react`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.resolve-thread`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.review-pull`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `account` | [`forge.update-item`](forge.zh-CN.md) | GitHub 账号已更换或断开。没有发出任何内容。 |
| `address` | [`model.create-server`](model.zh-CN.md) | 这不是一个能用的地址。请写成 http://localhost:11434 或 https://models.example.org/v1。 |
| `address` | [`model.update-server`](model.zh-CN.md) | 这不是一个能用的地址。请写成 http://localhost:11434 或 https://models.example.org/v1。 |
| `agent-unredacted` | [`logs.export-report`](logs.zh-CN.md) | Agent 只能读取脱敏后的报告，不能导出名称或正文内容。 |
| `all` | [`project.connect`](project.zh-CN.md) | 团队空间里，项目不能占用整个仓库 |
| `all` | [`project.create`](project.zh-CN.md) | 团队空间里，项目不能占用整个仓库 |
| `all` | [`project.get-destination`](project.zh-CN.md) | 团队空间里，项目不能占用整个仓库 |
| `all` | [`project.open-new`](project.zh-CN.md) | 团队空间里，项目不能占用整个仓库 |
| `alone` | [`memory.create`](memory.zh-CN.md) | 这个工作空间里只有你一个人，没有人可以共享 |
| `alone` | [`memory.share`](memory.zh-CN.md) | 这个工作空间里只有你一个人，没有人可以共享 |
| `already-applied` | [`agent.apply-proposal`](agent.zh-CN.md) | 这条修改建议已经处理过 |
| `already-applied` | [`agent.dismiss-proposal`](agent.zh-CN.md) | 这条修改建议已经处理过 |
| `already-approved` | [`flow.approve`](flow.zh-CN.md) | 这一步已经满足 |
| `already-approved` | [`review.approve`](review.zh-CN.md) | 当前版本已经通过，无需重复发起；如需再次审阅请由本人重新打开。 |
| `already-approved` | [`review.submit`](review.zh-CN.md) | 当前版本已经通过，无需重复发起；如需再次审阅请由本人重新打开。 |
| `already-asked` | [`review.submit`](review.zh-CN.md) | 这篇笔记正在审阅中；要换人、改日期，请找发起审阅的人。 |
| `already-asking` | [`agent.ask-back`](agent.zh-CN.md) | 这个请求已经有一个问题在等待回答 |
| `already-bound` | [`flow.bind-template`](flow.zh-CN.md) | 项目已绑定另一个版本；要更新请明确选择升级 |
| `already-submitted` | [`task.submit`](task.zh-CN.md) | 任务已在等待验收，这份说明没有保存。请先退回，再重新提交。 |
| `already-team` | [`guard.found-team`](guard.zh-CN.md) | 这个 Git 仓库已经是团队空间。请克隆它，并在打开时选择“新使用者”加入。 |
| `always-asks` | [`tool.create-approval`](tool.zh-CN.md) | 这类修改每次都要你同意 |
| `anchors-off` | [`task.add-passages`](task.zh-CN.md) | 现在不能读取或记下原文，尚未写入。 |
| `anchors-off` | [`task.create`](task.zh-CN.md) | 现在不能读取或记下原文，尚未写入。 |
| `anchors-off` | [`task.from-selection`](task.zh-CN.md) | 现在不能读取或记下原文，尚未写入。 |
| `another-waits` | [`split.continue-move`](split.zh-CN.md) | 正在检查上次中断的移动，请稍候再试。 |
| `another-waits` | [`split.copy`](split.zh-CN.md) | 正在检查上次中断的移动，请稍候再试。 |
| `another-waits` | [`split.move`](split.zh-CN.md) | 正在检查上次中断的移动，请稍候再试。 |
| `another-waits` | [`split.undo-last`](split.zh-CN.md) | 正在检查上次中断的移动，请稍候再试。 |
| `another-waits` | [`split.undo-move`](split.zh-CN.md) | 正在检查上次中断的移动，请稍候再试。 |
| `answer-full` | [`model.reserve-request`](model.zh-CN.md) | 这个回答已经用完了一次回答的 Token 上限。 |
| `answered` | [`review.give-back`](review.zh-CN.md) | 已经答复的人不能移除，他的意见保留到下一轮。 |
| `answered` | [`review.update`](review.zh-CN.md) | 已经答复的人不能移除，他的意见保留到下一轮。 |
| `archived` | [`board.move-card`](board.zh-CN.md) | 它已归档，请先取回 |
| `archived` | [`component.to-text`](component.zh-CN.md) | 这篇笔记已归档，不能修改。 |
| `archived` | [`decision.conclude`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `archived` | [`decision.propose`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `archived` | [`decision.reopen`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `archived` | [`decision.update`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `at-once-limit` | [`agent.start-part`](agent.zh-CN.md) | 同时运行的子任务已达上限，请等待其中一个结束。 |
| `at-work` | [`alphaino.delete-chat`](alphaino.zh-CN.md) | AlphainO 还在这段对话里工作，请先停止 |
| `audience` | [`alphaino.create-question`](alphaino.zh-CN.md) | 团队对话只能由发起人发送纯文字。私密内容、附件和密钥不能共享。 |
| `backwards` | [`memory.create`](memory.zh-CN.md) | 结束的日子不能早于开始的日子 |
| `backwards` | [`memory.replace`](memory.zh-CN.md) | 结束的日子不能早于开始的日子 |
| `backwards` | [`memory.update`](memory.zh-CN.md) | 结束的日子不能早于开始的日子 |
| `bad-id` | [`docmodel.patch`](docmodel.zh-CN.md) | 块 ID 请用 1 到 128 个英文字母、数字或连字符，不带 ^。 |
| `bad-words` | [`search.copy`](search.zh-CN.md) | 这条搜索写得不完整，或者其中的写法无法识别 |
| `bad-words` | [`search.find`](search.zh-CN.md) | 这条搜索写得不完整，或者其中的写法无法识别 |
| `ballots-cast` | [`decision.correct`](decision.zh-CN.md) | 已经有人投票。请说明只是更正，还是换了问题重新投。 |
| `being-undone` | [`agent.confirm-answer`](agent.zh-CN.md) | 这个回答正在撤销 |
| `being-undone` | [`agent.drop-answer`](agent.zh-CN.md) | 这个回答正在撤销 |
| `being-undone` | [`agent.place-answer`](agent.zh-CN.md) | 这个回答正在撤销 |
| `being-written` | [`agent.confirm-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `being-written` | [`agent.drop-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `being-written` | [`agent.place-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `being-written` | [`agent.view-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `blanks` | [`template.create-note`](template.zh-CN.md) | 还有必须填写的空。 |
| `blanks` | [`template.insert`](template.zh-CN.md) | 还有必须填写的空。 |
| `broken` | [`compose.join`](compose.zh-CN.md) | 有一篇笔记的格式无法原样恢复。请修正后再合并，或保留原笔记。 |
| `broken` | [`docmodel.patch`](docmodel.zh-CN.md) | 这段文字会破坏笔记的结构。 |
| `busy` | [`cite.add-citation`](cite.zh-CN.md) | 暂时无法修改这篇笔记。 |
| `busy` | [`cite.update-bibliography`](cite.zh-CN.md) | 暂时无法修改这篇笔记。 |
| `busy` | [`cite.update-citation`](cite.zh-CN.md) | 暂时无法修改这篇笔记。 |
| `busy` | [`compose.edit-through`](compose.zh-CN.md) | 请等这次移动结束。 |
| `busy` | [`compose.join`](compose.zh-CN.md) | 请等这次移动结束。 |
| `busy` | [`compose.move`](compose.zh-CN.md) | 请等这次移动结束。 |
| `busy` | [`compose.show`](compose.zh-CN.md) | 请等这次移动结束。 |
| `busy` | [`compose.split`](compose.zh-CN.md) | 请等这次移动结束。 |
| `busy` | [`compose.take-out`](compose.zh-CN.md) | 请等这次移动结束。 |
| `busy` | [`docmodel.get`](docmodel.zh-CN.md) | 暂时无法读取这篇笔记。 |
| `busy` | [`docmodel.patch`](docmodel.zh-CN.md) | 暂时无法修改这篇笔记。 |
| `busy` | [`sync.resolve-conflict`](sync.zh-CN.md) | 请先完成当前文件的编辑，再重试。 |
| `busy` | [`system.clean-shared`](system.zh-CN.md) | 请先完成迁移和同步，并检查设备版本。 |
| `busy` | [`system.inspect-shared`](system.zh-CN.md) | 请先完成迁移和同步，并检查设备版本。 |
| `busy` | [`template.create`](template.zh-CN.md) | 暂时无法写入这篇笔记。 |
| `busy` | [`template.create-note`](template.zh-CN.md) | 暂时无法写入这篇笔记。 |
| `busy` | [`template.insert`](template.zh-CN.md) | 暂时无法写入这篇笔记。 |
| `busy` | [`template.undo`](template.zh-CN.md) | 暂时无法写入这篇笔记。 |
| `changed` | [`access.confirm-people`](access.zh-CN.md) | 规则已更改，请重新查看。 |
| `changed` | [`agent.resume-request`](agent.zh-CN.md) | 原文或讨论已有变化，没有发给 Agent |
| `changed` | [`cite.add-citation`](cite.zh-CN.md) | 笔记在读取之后有修改，什么也没有写。 |
| `changed` | [`cite.update-bibliography`](cite.zh-CN.md) | 笔记在读取之后有修改，什么也没有写。 |
| `changed` | [`cite.update-citation`](cite.zh-CN.md) | 笔记在读取之后有修改，什么也没有写。 |
| `changed` | [`component.add-row`](component.zh-CN.md) | 这张表改过了，什么也没有写。 |
| `changed` | [`component.to-text`](component.zh-CN.md) | 这篇笔记刚刚改过，什么也没有写。 |
| `changed` | [`compose.edit-through`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`compose.join`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`compose.move`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`compose.open`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`compose.show`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`compose.split`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`compose.take-out`](compose.zh-CN.md) | 这些块刚被改过，什么也没有动。 |
| `changed` | [`decision.apply`](decision.zh-CN.md) | 记录已变，请核对后再确认。 |
| `changed` | [`decision.object`](decision.zh-CN.md) | 记录已变，请核对后再确认。 |
| `changed` | [`decision.propose`](decision.zh-CN.md) | 记录已变，请核对后再确认。 |
| `changed` | [`docmodel.patch`](docmodel.zh-CN.md) | 读取之后这个块已有修改。 |
| `changed` | [`forge.create-comment`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.create-issue`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.merge-pull`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.publish-note`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.react`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.resolve-thread`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.review-pull`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`forge.update-item`](forge.zh-CN.md) | 你查看之后，GitHub 上的内容有变化。没有发出任何内容。 |
| `changed` | [`history.restore`](history.zh-CN.md) | 笔记刚有修改，没有恢复。请核对新的对比后重试。 |
| `changed` | [`inbox.update`](inbox.zh-CN.md) | 收件箱已变化，请刷新后再试。 |
| `changed` | [`mention.ask`](mention.zh-CN.md) | 原文或讨论已有变化，没有发给 Agent |
| `changed` | [`mention.convert`](mention.zh-CN.md) | 任务内容已有变化，请核对后再关联 |
| `changed` | [`mention.resend`](mention.zh-CN.md) | 笔记刚刚有变化，请再看一次后发送 |
| `changed` | [`model.create-consent`](model.zh-CN.md) | 去向、账号、密钥或价格刚刚变了，请再看一遍。 |
| `changed` | [`property.credit`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.hand-over`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.tidy`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.update`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.update-people`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`review.approve`](review.zh-CN.md) | 你查看之后这篇笔记又改过了，请先看修改内容再决定。 |
| `changed` | [`review.send-back`](review.zh-CN.md) | 你查看之后这篇笔记又改过了，请先看修改内容再决定。 |
| `changed` | [`task.make-note`](task.zh-CN.md) | 笔记已更改，请重新核对。 |
| `changed` | [`template.insert`](template.zh-CN.md) | 笔记在读取之后有修改，什么也没有写。 |
| `changed` | [`tool.allow-steps`](tool.zh-CN.md) | 你查看后内容已有修改，请重新确认 |
| `changed-by-person` | [`comment.update`](comment.zh-CN.md) | 有人改过这条评论的文字，Agent 不能再改 |
| `changed-since-seen` | [`layout.delete-team-layout`](layout.zh-CN.md) | 该团队布局方案已变化，与预期删除的内容不一致。 |
| `character` | [`document.create`](document.zh-CN.md) | 标题里不能有 \ / : * ? " < > \|，它们在部分设备上无法用于文件名。 |
| `checkbox-line` | [`task.from-selection`](task.zh-CN.md) | 这是普通复选框。请在看板的列表中展开“笔记中的复选框”，给这一行安排日期。 |
| `circle` | [`decision.update`](decision.zh-CN.md) | 决策不能取代自己 |
| `circle` | [`task.create`](task.zh-CN.md) | 这样任务会等待自己 |
| `circle` | [`task.move`](task.zh-CN.md) | 这样任务会等待自己 |
| `circle` | [`task.split`](task.zh-CN.md) | 这样任务会等待自己 |
| `circle` | [`task.update`](task.zh-CN.md) | 这样任务会等待自己 |
| `cited` | [`cite.delete-reference`](cite.zh-CN.md) | 还有笔记引用它。 |
| `closed` | [`comment.add-passage`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.create`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.delete`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.delete-thread`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.reopen`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.reply`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.resolve`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`comment.restore`](comment.zh-CN.md) | 这个条目的讨论只能查看。 |
| `closed` | [`search.list-excerpts`](search.zh-CN.md) | 这个文件在不搜索的文件夹里 |
| `closed` | [`task.add-passages`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.cancel`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.create`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.finish`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.move`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.set-repeat`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.skip`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.split`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.submit`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `closed` | [`task.update`](task.zh-CN.md) | 任务已结束，先重新打开 |
| `competing` | [`decision.conclude`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `competing` | [`decision.correct`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `competing` | [`decision.propose`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `competing` | [`decision.reopen`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `competing` | [`decision.reword`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `competing` | [`decision.update`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `competing` | [`decision.vote`](decision.zh-CN.md) | 问题或选项有两个版本，请先选定一个。 |
| `conflict` | [`component.add-row`](component.zh-CN.md) | 这一行可能已经加过，请先看一下表格。 |
| `conflict` | [`docmodel.patch`](docmodel.zh-CN.md) | 无法确定之前那次是否已经写入。 |
| `conflict` | [`flow.grant-exception`](flow.zh-CN.md) | 有未解决的冲突，不能签发豁免 |
| `cross-person` | [`agent.start-part`](agent.zh-CN.md) | 来自他人的请求不能拆成多个 Swarm 子任务。 |
| `cut` | [`docmodel.patch`](docmodel.zh-CN.md) | 只显示了这个块或章节的一部分。请用 docmodel.get 单独读取并调大 budget，或用 words 只修改已读到的文字。 |
| `damaged` | [`search.list-excerpts`](search.zh-CN.md) | 这个文件已损坏，无法读取 |
| `day-limit` | [`agent.create-request`](agent.zh-CN.md) | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `day-limit` | [`agent.receive-request`](agent.zh-CN.md) | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `day-limit` | [`agent.resume-request`](agent.zh-CN.md) | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `day-limit` | [`agent.start-request`](agent.zh-CN.md) | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `deadline` | [`decision.reopen`](decision.zh-CN.md) | 请给出新的截止时间，或写明不设截止时间。 |
| `decided` | [`decision.apply`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `decided` | [`decision.conclude`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `decided` | [`decision.correct`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `decided` | [`decision.create`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `decided` | [`decision.propose`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `decided` | [`decision.reword`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `decided` | [`decision.update`](decision.zh-CN.md) | 已经决定了。请先重新打开，再修改。 |
| `deleted` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 这段对话已删除，没有写入；你的文字还在 |
| `deleted` | [`alphaino.create-question`](alphaino.zh-CN.md) | 这段对话已删除，没有写入；你的文字还在 |
| `deleted` | [`comment.add-passage`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.create`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.delete`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.delete-thread`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.get`](comment.zh-CN.md) | 已删除 |
| `deleted` | [`comment.list-wordings`](comment.zh-CN.md) | 已删除 |
| `deleted` | [`comment.reopen`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.reply`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.resolve`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`comment.restore`](comment.zh-CN.md) | 这个条目已删除，只能查看已有讨论。 |
| `deleted` | [`review.approve`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.reopen`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.revise`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.send-back`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.submit`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `denied` | [`forge.create-comment`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.create-issue`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.merge-pull`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.publish-note`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.react`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.resolve-thread`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.review-pull`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`forge.update-item`](forge.zh-CN.md) | GitHub 不允许这个账号在此执行这项操作。 |
| `denied` | [`guard.hand-over-maintainers`](guard.zh-CN.md) | 只有已验证的超级管理员可以任免维护者。 |
| `denied` | [`guard.keep-erases`](guard.zh-CN.md) | 只有已验证的维护者可以续签已接受的抹除清单。 |
| `denied` | [`metrics.page-get`](metrics.zh-CN.md) | 个人的指标页面只有本人可以查看。 |
| `denied` | [`metrics.page-set`](metrics.zh-CN.md) | 个人的指标页面只有本人可以查看。 |
| `denied` | [`sync.resolve-conflict`](sync.zh-CN.md) | 你没有修改这个文件的权限。两个版本都已保留。 |
| `depth-limit` | [`agent.start-part`](agent.zh-CN.md) | Swarm 最多嵌套两层，不能继续向下拆分。 |
| `details-changed` | [`memory.merge`](memory.zh-CN.md) | 说明在读过之后又改了，请重新读一遍 |
| `details-changed` | [`memory.update`](memory.zh-CN.md) | 说明在读过之后又改了，请重新读一遍 |
| `drag-in-progress` | [`layout.apply-team-layout`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `drag-in-progress` | [`layout.open-device-tabs`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `drag-in-progress` | [`layout.reset-sidebar-defaults`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `drag-in-progress` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `duplicate` | [`mention.convert`](mention.zh-CN.md) | 此处提及已关联其他任务 |
| `duplicate-id` | [`docmodel.patch`](docmodel.zh-CN.md) | 这个 ID 重复、已属于另一个块，或该块已有其他 ID。请先核对现有 ID 再选择。 |
| `empty` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 还没有写内容 |
| `empty` | [`alphaino.create-question`](alphaino.zh-CN.md) | 还没有写内容 |
| `empty` | [`alphaino.update-chat`](alphaino.zh-CN.md) | 标题不能为空 |
| `empty` | [`comment.create`](comment.zh-CN.md) | 还没有写内容 |
| `empty` | [`comment.reply`](comment.zh-CN.md) | 还没有写内容 |
| `empty` | [`comment.update`](comment.zh-CN.md) | 还没有写内容 |
| `empty` | [`component.add-row`](component.zh-CN.md) | 先填一格再添加。 |
| `empty` | [`component.to-text`](component.zh-CN.md) | 这一块现在没有可转成文字的内容。 |
| `empty` | [`compose.edit-through`](compose.zh-CN.md) | 请选择要移动的块。 |
| `empty` | [`compose.join`](compose.zh-CN.md) | 请选择要移动的块。 |
| `empty` | [`compose.move`](compose.zh-CN.md) | 请选择要移动的块。 |
| `empty` | [`compose.open`](compose.zh-CN.md) | 请先选中内容，或把光标放进那一段。 |
| `empty` | [`compose.show`](compose.zh-CN.md) | 请选择要移动的块。 |
| `empty` | [`compose.split`](compose.zh-CN.md) | 请选择要移动的块。 |
| `empty` | [`compose.take-out`](compose.zh-CN.md) | 请选择要移动的块。 |
| `empty` | [`document.create`](document.zh-CN.md) | 请输入标题。 |
| `empty` | [`flow.create`](flow.zh-CN.md) | 请写明要请 Agent 做什么 |
| `empty` | [`flow.turn-on`](flow.zh-CN.md) | 请写明要请 Agent 做什么 |
| `empty` | [`guard.hand-over-maintainers`](guard.zh-CN.md) | 维护者名单不能为空，至少保留一位维护者。 |
| `empty` | [`inbox.report`](inbox.zh-CN.md) | 请写明汇总内容 |
| `empty` | [`memory.create`](memory.zh-CN.md) | 请写下要记住的事 |
| `empty` | [`memory.merge`](memory.zh-CN.md) | 请写下要记住的事 |
| `empty` | [`memory.replace`](memory.zh-CN.md) | 请写下要记住的事 |
| `empty` | [`memory.share`](memory.zh-CN.md) | 请写下要记住的事 |
| `empty` | [`memory.update`](memory.zh-CN.md) | 请写下要记住的事 |
| `empty` | [`message.create`](message.zh-CN.md) | 还没有写内容 |
| `empty` | [`message.create-from-orbit`](message.zh-CN.md) | 还没有写内容 |
| `empty` | [`review.hand-in`](review.zh-CN.md) | 请写一句总结，并列出要看的内容。 |
| `empty` | [`store.erase`](store.zh-CN.md) | 请至少选择一项要彻底抹除的内容。 |
| `empty` | [`store.erase-preview`](store.zh-CN.md) | 请至少选择一项要彻底抹除的内容。 |
| `empty` | [`store.open-erase`](store.zh-CN.md) | 请至少选择一项要彻底抹除的内容。 |
| `empty` | [`store.schedule-erase`](store.zh-CN.md) | 请至少选择一项要彻底抹除的内容。 |
| `empty` | [`tool.allow-steps`](tool.zh-CN.md) | 没有选中任何一项 |
| `empty` | [`tool.run-steps`](tool.zh-CN.md) | 没有选中任何一项 |
| `ending` | [`cite.export-references`](cite.zh-CN.md) | 文件名须以 .bib 或 .json 结尾。 |
| `ending` | [`document.create`](document.zh-CN.md) | 标题不能以句点或空格结尾，Windows 不支持。 |
| `enough` | [`memory.create`](memory.zh-CN.md) | 这次回答或者今天已经记下够多了 |
| `enough` | [`memory.replace`](memory.zh-CN.md) | 这次回答或者今天已经记下够多了 |
| `erased` | [`store.erase`](store.zh-CN.md) | 这项内容已彻底抹除，无法恢复。 |
| `everyone` | [`identity.create-group`](identity.zh-CN.md) | 这个名字用来提及所有人，请换一个。 |
| `everyone` | [`identity.create-member`](identity.zh-CN.md) | 这个名字用来提及所有人，请换一个。 |
| `everyone` | [`identity.join`](identity.zh-CN.md) | 这个名字用来提及所有人，请换一个。 |
| `everyone` | [`identity.update-group`](identity.zh-CN.md) | 这个名字用来提及所有人，请换一个。 |
| `everyone` | [`identity.update-member`](identity.zh-CN.md) | 这个名字用来提及所有人，请换一个。 |
| `existing` | [`guard.begin-team`](guard.zh-CN.md) | 已有维护者名单或无法确认名单为空。请联系团队的超级管理员或原维护者核对名单和 Git 历史。 |
| `exists` | [`cite.export-references`](cite.zh-CN.md) | 已有同名文件。 |
| `exists` | [`template.create`](template.zh-CN.md) | 已有同名模板。 |
| `exists` | [`template.create-note`](template.zh-CN.md) | 已有同名笔记。 |
| `expired` | [`decision.restore-draft`](decision.zh-CN.md) | 这份草稿的 10 秒撤销时间已过，无法恢复。 |
| `failed` | [`system.clean-device`](system.zh-CN.md) | 无法重建索引，请检查本机记录和可用空间。 |
| `failed` | [`system.clean-shared`](system.zh-CN.md) | 无法核实清理结果。请检查同步状态，再重新预览。 |
| `failed` | [`system.inspect-shared`](system.zh-CN.md) | 无法核实清理结果。请检查同步状态，再重新预览。 |
| `failed` | [`ui.set-look`](ui.zh-CN.md) | 文件写不进去，或 Obsidian 没有换上主题。什么都没有改变。 |
| `few` | [`compose.join`](compose.zh-CN.md) | 至少要两篇笔记。 |
| `folder` | [`review.approve`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.open`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.reopen`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.revise`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.send-back`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.submit`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder-taken` | [`project.connect`](project.zh-CN.md) | 这个文件夹已属于另一个项目 |
| `folder-taken` | [`project.create`](project.zh-CN.md) | 这个文件夹已属于另一个项目 |
| `folder-taken` | [`project.open-new`](project.zh-CN.md) | 这个文件夹已属于另一个项目 |
| `folder-unset` | [`guard.sort-private`](guard.zh-CN.md) | 尚未确定团队的私有文件夹，请先在设置中确认。 |
| `forgotten` | [`memory.confirm`](memory.zh-CN.md) | 本人撤销过它，或让它被忘掉了 |
| `forgotten` | [`memory.create`](memory.zh-CN.md) | 本人撤销过它，或让它被忘掉了 |
| `forgotten` | [`memory.merge`](memory.zh-CN.md) | 本人撤销过它，或让它被忘掉了 |
| `forgotten` | [`memory.replace`](memory.zh-CN.md) | 本人撤销过它，或让它被忘掉了 |
| `forgotten` | [`memory.update`](memory.zh-CN.md) | 本人撤销过它，或让它被忘掉了 |
| `former-name` | [`project.create`](project.zh-CN.md) | 有项目以前叫这个名称 |
| `full` | [`editor.set-draft`](editor.zh-CN.md) | 这台设备上的草稿已经存满。 |
| `full` | [`sync.resolve-conflict`](sync.zh-CN.md) | 没有足够空间保留原版。请腾出空间后重试。 |
| `ghost-leaf` | [`layout.publish-team-layout`](layout.zh-CN.md) | 侧边栏包含未加载完成的占位标签页，请稍后再发布。 |
| `gone` | [`agent.start-request`](agent.zh-CN.md) | 请求所涉及的内容已不在 |
| `gone` | [`auth.check-account`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`auth.delete-account`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`auth.finish-removal`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`auth.update-account`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`component.add-row`](component.zh-CN.md) | 那张表已经不在了，什么也没有写。 |
| `gone` | [`component.get`](component.zh-CN.md) | 笔记中已没有这个块。 |
| `gone` | [`component.to-text`](component.zh-CN.md) | 笔记中已没有这个块。 |
| `gone` | [`compose.edit-through`](compose.zh-CN.md) | 这些块已经不在笔记里，什么也没有动。 |
| `gone` | [`compose.join`](compose.zh-CN.md) | 这些块已经不在笔记里，什么也没有动。 |
| `gone` | [`compose.move`](compose.zh-CN.md) | 这些块已经不在笔记里，什么也没有动。 |
| `gone` | [`compose.show`](compose.zh-CN.md) | 这些块已经不在笔记里，什么也没有动。 |
| `gone` | [`compose.split`](compose.zh-CN.md) | 这些块已经不在笔记里，什么也没有动。 |
| `gone` | [`compose.take-out`](compose.zh-CN.md) | 这些块已经不在笔记里，什么也没有动。 |
| `gone` | [`docmodel.get`](docmodel.zh-CN.md) | 笔记中已没有这个位置。 |
| `gone` | [`docmodel.patch`](docmodel.zh-CN.md) | 笔记中已没有这个块。 |
| `gone` | [`export.copy-markdown`](export.zh-CN.md) | 笔记中已没有这个位置。 |
| `gone` | [`export.get-markdown`](export.zh-CN.md) | 笔记中已没有这个位置。 |
| `gone` | [`forge.create-comment`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.create-issue`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.merge-pull`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.publish-note`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.react`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.resolve-thread`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.review-pull`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`forge.update-item`](forge.zh-CN.md) | 它已在 GitHub 上删除。 |
| `gone` | [`history.get-version`](history.zh-CN.md) | 这个版本已不在来源中，请刷新列表。 |
| `gone` | [`history.restore`](history.zh-CN.md) | 这个版本已不在来源中，请刷新列表。 |
| `gone` | [`identity.link-records`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`identity.remove-device`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`identity.trust-device`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`identity.unlink-records`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`model.check-server`](model.zh-CN.md) | 这台设备上没有这个模型服务了。 |
| `gone` | [`model.choose`](model.zh-CN.md) | 这个模型不在目录里。 |
| `gone` | [`model.choose-account`](model.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`model.delete-server`](model.zh-CN.md) | 这台设备上没有这个模型服务了。 |
| `gone` | [`model.record-server-check`](model.zh-CN.md) | 这台设备上没有这个模型服务了。 |
| `gone` | [`model.update-server`](model.zh-CN.md) | 这台设备上没有这个模型服务了。 |
| `has-key` | [`model.delete-server`](model.zh-CN.md) | 请先移除它的密钥，再移除这个服务。 |
| `here` | [`cite.add-citation`](cite.zh-CN.md) | 代码、公式和属性里不能插入引用。 |
| `hidden` | [`project.connect`](project.zh-CN.md) | 隐藏文件夹不能归入项目 |
| `hidden` | [`project.create`](project.zh-CN.md) | 隐藏文件夹不能归入项目 |
| `hidden` | [`project.get-destination`](project.zh-CN.md) | 隐藏文件夹不能归入项目 |
| `hidden` | [`project.open-new`](project.zh-CN.md) | 隐藏文件夹不能归入项目 |
| `hidden` | [`task.create`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `hidden` | [`task.move`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `hidden` | [`task.split`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `hidden` | [`task.update`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `his-own` | [`identity.update-member`](identity.zh-CN.md) | 他已经自己加入，名字由他自己修改。 |
| `http` | [`model.create-server`](model.zh-CN.md) | 互联网上的地址必须以 https 开头；http 只能用于这台电脑或自己的网络。 |
| `http` | [`model.update-server`](model.zh-CN.md) | 互联网上的地址必须以 https 开头；http 只能用于这台电脑或自己的网络。 |
| `in-conflict` | [`docmodel.patch`](docmodel.zh-CN.md) | 这篇笔记有合并冲突。请先选择要保留的版本，再做其他修改。 |
| `in-review` | [`forge.publish-note`](forge.zh-CN.md) | 它还在等待审阅，通过后才能发布。 |
| `invalid` | [`docmodel.patch`](docmodel.zh-CN.md) | 有一处修改缺少内容或写错。 |
| `invalid` | [`flow.save-template`](flow.zh-CN.md) | 模板至少要有一步，步骤编号不能重复，需要的批准人数不能超过有资格的人数 |
| `invalid` | [`flow.set-rule`](flow.zh-CN.md) | 模板至少要有一步，步骤编号不能重复，需要的批准人数不能超过有资格的人数 |
| `invalid` | [`mention.ask`](mention.zh-CN.md) | 请求与它的摘要不符 |
| `invalid` | [`mention.store-sending`](mention.zh-CN.md) | 请求与它的摘要不符 |
| `invalid` | [`task.add-passages`](task.zh-CN.md) | 请至少选择一处原文 |
| `invalid-digest` | [`guard.approve-build`](guard.zh-CN.md) | 构建校验值必须是 64 位小写十六进制摘要。 |
| `invalid-entry` | [`layout.set-startup-views`](layout.zh-CN.md) | 启动列表包含无效的视图名或路径。 |
| `invalid-fingerprint` | [`guard.pin-signers`](guard.zh-CN.md) | 密钥指纹格式无效，必须以 SHA256: 开头。 |
| `invalid-path` | [`guard.update-protection`](guard.zh-CN.md) | 路径格式无效：请使用仓库内相对路径，不能包含反斜杠、控制字符或 ..。 |
| `joined` | [`identity.delete-member`](identity.zh-CN.md) | 已经有人以这个名字加入，不能从名单中删除。 |
| `joined-elsewhere` | [`identity.join`](identity.zh-CN.md) | 已经有人在另一台设备上以这个名字加入。如果那也是你，请先说明那台设备是你的。 |
| `kept` | [`project.connect`](project.zh-CN.md) | 归档和 Orbit 自己的文件夹不能归入项目 |
| `kept` | [`project.create`](project.zh-CN.md) | 归档和 Orbit 自己的文件夹不能归入项目 |
| `kept` | [`project.get-destination`](project.zh-CN.md) | 归档和 Orbit 自己的文件夹不能归入项目 |
| `kept` | [`project.open-new`](project.zh-CN.md) | 归档和 Orbit 自己的文件夹不能归入项目 |
| `label` | [`cite.create-reference`](cite.zh-CN.md) | 这个写法已属于另一条文献。 |
| `label` | [`cite.update-reference`](cite.zh-CN.md) | 这个写法已属于另一条文献。 |
| `last-catch-all` | [`split.update-pane`](split.zh-CN.md) | 至少保留一个可见人工栏接收未分配的文件夹与文件。 |
| `late` | [`agent.stop-request`](agent.zh-CN.md) | 回答已经在写入，不能再停止 |
| `left` | [`property.credit`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.hand-over`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.tidy`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.update`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.update-people`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left-alone` | [`document.create`](document.zh-CN.md) | Orbit 不在这个文件夹里创建笔记。可以在设置中更改排除的文件夹。 |
| `level` | [`model.choose`](model.zh-CN.md) | 请选择这个模型提供的思考档位。 |
| `limit` | [`agent.create-request`](agent.zh-CN.md) | 等候的请求已满，或额度已用完 |
| `limit` | [`agent.receive-request`](agent.zh-CN.md) | 等候的请求已满，或额度已用完 |
| `limit` | [`agent.resume-request`](agent.zh-CN.md) | 等候的请求已满，或额度已用完 |
| `limit` | [`agent.start-request`](agent.zh-CN.md) | 等候的请求已满，或额度已用完 |
| `limited` | [`forge.create-comment`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.create-issue`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.merge-pull`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.publish-note`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.react`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.resolve-thread`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.review-pull`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `limited` | [`forge.update-item`](forge.zh-CN.md) | GitHub 暂时限制了请求。没有发出任何内容。 |
| `locked` | [`search.list-excerpts`](search.zh-CN.md) | 这个文件有密码，无法读取 |
| `long` | [`document.create`](document.zh-CN.md) | 标题太长，请缩短。 |
| `look-again` | [`identity.confirm-device`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.link-records`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.remove-device`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.trust-device`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.unlink-records`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`property.list-changes`](property.zh-CN.md) | 这次查看已失效，或传入的选择与它不同，请重新查看 |
| `look-again` | [`property.tidy-all`](property.zh-CN.md) | 这次查看已失效，或传入的选择与它不同，请重新查看 |
| `look-up` | [`cite.create-reference`](cite.zh-CN.md) | 先用 cite.list-candidates 查询这个编号；查到的信息只保留到 Obsidian 关闭。 |
| `maintainer` | [`identity.update-member`](identity.zh-CN.md) | 只有本人或维护者可以这样做。 |
| `maintainer-first` | [`transfer.start`](transfer.zh-CN.md) | 团队的旧记录由一位维护者接管一次，其他人不需要再做。 |
| `maintainer-only` | [`layout.set-startup-views`](layout.zh-CN.md) | 只有团队维护者可以修改团队推荐启动列表。 |
| `maintainers-only` | [`board.update-view`](board.zh-CN.md) | 团队先看到哪个视图由维护者决定，现在还没有维护者 |
| `managed` | [`compose.edit-through`](compose.zh-CN.md) | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `managed` | [`compose.join`](compose.zh-CN.md) | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `managed` | [`compose.move`](compose.zh-CN.md) | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `managed` | [`compose.show`](compose.zh-CN.md) | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `managed` | [`compose.split`](compose.zh-CN.md) | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `managed` | [`compose.take-out`](compose.zh-CN.md) | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `managed` | [`docmodel.patch`](docmodel.zh-CN.md) | 这一部分由 Orbit 自行维护。 |
| `may-already` | [`access.ask`](access.zh-CN.md) | 你可以直接修改。 |
| `members-unavailable` | [`review.hand-in`](review.zh-CN.md) | 暂时无法读取成员名单，请稍后再试。 |
| `members-unavailable` | [`review.reopen`](review.zh-CN.md) | 暂时无法读取成员名单，请稍后再试。 |
| `members-unavailable` | [`review.submit`](review.zh-CN.md) | 暂时无法读取成员名单，请稍后再试。 |
| `members-unavailable` | [`review.update`](review.zh-CN.md) | 暂时无法读取成员名单，请稍后再试。 |
| `mention-missing` | [`task.create`](task.zh-CN.md) | 指定的提及必须包含在原文列表中。 |
| `missing` | [`access.delete-rule`](access.zh-CN.md) | 这里没有设置规则。 |
| `missing` | [`board.create-member-note`](board.zh-CN.md) | 请指定一位成员 |
| `missing` | [`board.delete-own-view`](board.zh-CN.md) | 找不到这个视图 |
| `missing` | [`board.delete-view`](board.zh-CN.md) | 找不到这个视图 |
| `missing` | [`board.update-view`](board.zh-CN.md) | 找不到这个视图 |
| `missing` | [`comment.add-passage`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.create`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.delete`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.delete-thread`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.get`](comment.zh-CN.md) | 找不到这段讨论 |
| `missing` | [`comment.list-wordings`](comment.zh-CN.md) | 找不到这条评论 |
| `missing` | [`comment.reopen`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.reply`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.resolve`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`comment.restore`](comment.zh-CN.md) | 找不到这个条目。 |
| `missing` | [`decision.discard-draft`](decision.zh-CN.md) | 找不到这份草稿。 |
| `missing` | [`decision.get`](decision.zh-CN.md) | 找不到这个决策 |
| `missing` | [`decision.history`](decision.zh-CN.md) | 找不到这条决策。 |
| `missing` | [`decision.restore-draft`](decision.zh-CN.md) | 找不到这份草稿。 |
| `missing` | [`detail.list-changes`](detail.zh-CN.md) | 找不到这一条 |
| `missing` | [`detail.open-note`](detail.zh-CN.md) | 这篇笔记不在这台设备上 |
| `missing` | [`editor.delete-draft`](editor.zh-CN.md) | 这条草稿已不存在。 |
| `missing` | [`forge.create-comment`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.create-issue`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.merge-pull`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.publish-note`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.react`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.resolve-thread`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.review-pull`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`forge.update-item`](forge.zh-CN.md) | GitHub 上找不到它，或这个账号没有权限查看。 |
| `missing` | [`graph.explain`](graph.zh-CN.md) | 这项任务已不在这里 |
| `missing` | [`memory.get`](memory.zh-CN.md) | 找不到这条记忆 |
| `missing` | [`mention.open`](mention.zh-CN.md) | 请先打开一篇笔记 |
| `missing` | [`mention.open-name`](mention.zh-CN.md) | 这里找不到这个名字。 |
| `missing` | [`mention.show-place`](mention.zh-CN.md) | 找不到这段原文。 |
| `missing` | [`message.ask-people`](message.zh-CN.md) | 找不到这条消息 |
| `missing` | [`message.confirm-co-sender`](message.zh-CN.md) | 找不到这条消息 |
| `missing` | [`message.end-waiting`](message.zh-CN.md) | 找不到这条消息 |
| `missing` | [`message.get`](message.zh-CN.md) | 找不到这条消息 |
| `missing` | [`message.got-it`](message.zh-CN.md) | 找不到这条消息 |
| `missing` | [`notify.subscribe`](notify.zh-CN.md) | 现在无法读取这个条目。 |
| `missing` | [`sync.compare-held`](sync.zh-CN.md) | 找不到这项等待核对的到达修改。 |
| `missing` | [`sync.status`](sync.zh-CN.md) | 找不到这个文件 |
| `missing-snapshot` | [`layout.open-device-tabs`](layout.zh-CN.md) | 找不到该设备的标签页记录。 |
| `missing-target` | [`guard.pin-signers`](guard.zh-CN.md) | 请指定要信任的候选密钥版本或团队记录中的密钥指纹。 |
| `missing-template` | [`layout.delete-team-layout`](layout.zh-CN.md) | 找不到要删除的团队布局方案。 |
| `mixed-scope` | [`store.erase`](store.zh-CN.md) | 私密内容和共享内容需要分两次彻底抹除。 |
| `mixed-scope` | [`store.erase-preview`](store.zh-CN.md) | 私密内容和共享内容需要分两次彻底抹除。 |
| `mixed-scope` | [`store.open-erase`](store.zh-CN.md) | 私密内容和共享内容需要分两次彻底抹除。 |
| `mixed-scope` | [`store.schedule-erase`](store.zh-CN.md) | 私密内容和共享内容需要分两次彻底抹除。 |
| `model` | [`agent.start-part`](agent.zh-CN.md) | 这个程序现在没有这个模型或思考档位，请换一个。 |
| `month-limit` | [`model.reserve-request`](model.zh-CN.md) | 这次请求可能超出每月费用上限，所以没有发送。 |
| `more` | [`memory.forget`](memory.zh-CN.md) | 又有记忆是由它总结出来的，请重新看过再忘掉 |
| `moved` | [`agent.confirm-answer`](agent.zh-CN.md) | 你查看后原文或回答已有修改，请查看当前内容后重新决定 |
| `moved` | [`agent.drop-answer`](agent.zh-CN.md) | 你查看后原文或回答已有修改，请查看当前内容后重新决定 |
| `moved` | [`agent.place-answer`](agent.zh-CN.md) | 你查看后原文或回答已有修改，请查看当前内容后重新决定 |
| `moved` | [`card.update`](card.zh-CN.md) | 笔记已有改动，找不到唯一对应的链接，所以没有修改。 |
| `moved` | [`embed.update`](embed.zh-CN.md) | 这个条目已不在原处，未作任何修改。 |
| `name-is-key` | [`auth.create-account`](auth.zh-CN.md) | 名字里像是有一个密钥，名字会显示出来，请换一个。 |
| `name-is-key` | [`auth.update-account`](auth.zh-CN.md) | 名字里像是有一个密钥，名字会显示出来，请换一个。 |
| `name-taken` | [`auth.create-account`](auth.zh-CN.md) | 这家服务商已经有一个同名的账号，请换一个名字。 |
| `name-taken` | [`auth.update-account`](auth.zh-CN.md) | 这家服务商已经有一个同名的账号，请换一个名字。 |
| `name-taken` | [`project.create`](project.zh-CN.md) | 已有这个名称的项目 |
| `name-taken` | [`project.update`](project.zh-CN.md) | 已有这个名称的项目 |
| `names-inside` | [`memory.rename-subject`](memory.zh-CN.md) | 这个维度里还有名字，只能整个换成另一个维度 |
| `need-question` | [`agent.resume-request`](agent.zh-CN.md) | 重启后未保存原问题，请重新输入问题以继续 |
| `needs-key` | [`comment.open-new`](comment.zh-CN.md) | 请先以 Agent 自己的身份登记笔记，再打开评论。 |
| `no` | [`mention.ask`](mention.zh-CN.md) | 已取消请求 |
| `no-agent-pane` | [`split.mark-kind`](split.zh-CN.md) | 当前没有可见的 Agent 栏，无法标记为 Agent 日志或笔记。 |
| `no-agent-pane` | [`split.switch-section`](split.zh-CN.md) | 当前没有可见的 Agent 栏，不能将文件切入不可见分区。 |
| `no-answer` | [`agent.confirm-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.drop-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.keep-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.place-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.view-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-backup` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 没有可恢复的旧侧边栏备份。 |
| `no-block` | [`component.get`](component.zh-CN.md) | 这个位置不是交互块。 |
| `no-block` | [`component.to-text`](component.zh-CN.md) | 这个位置不是交互块。 |
| `no-block` | [`embed.get`](embed.zh-CN.md) | 这种条目没有实时块。 |
| `no-block` | [`embed.update`](embed.zh-CN.md) | 这种条目没有实时块。 |
| `no-card` | [`card.open-menu`](card.zh-CN.md) | 这一行没有显示链接卡片。 |
| `no-card` | [`card.update`](card.zh-CN.md) | 这一行显示为普通链接，没有宽度。 |
| `no-change` | [`board.move-card`](board.zh-CN.md) | 它已经在这里了 |
| `no-column` | [`component.add-row`](component.zh-CN.md) | 表格里没有这一列。 |
| `no-cursor` | [`embed.open-picker`](embed.zh-CN.md) | 请先在可编辑的笔记里点出光标位置。 |
| `no-destination` | [`calendar.export`](calendar.zh-CN.md) | 这台设备无法保存日程文件。 |
| `no-destination` | [`forge.publish-note`](forge.zh-CN.md) | 它所属的项目还没有 GitHub 仓库。 |
| `no-destination` | [`project.get-destination`](project.zh-CN.md) | 它不属于任何项目，或者项目还没有仓库 |
| `no-file` | [`access.protect`](access.zh-CN.md) | 找不到这个文件夹或这篇笔记。 |
| `no-file` | [`access.set-priority`](access.zh-CN.md) | 找不到这个文件夹或这篇笔记。 |
| `no-file` | [`access.update`](access.zh-CN.md) | 找不到这个文件夹或这篇笔记。 |
| `no-file` | [`search.list-excerpts`](search.zh-CN.md) | 没有这个文件 |
| `no-file` | [`search.open-place`](search.zh-CN.md) | 没有这个文件 |
| `no-folder` | [`document.create`](document.zh-CN.md) | 没有这个文件夹。 |
| `no-folder` | [`lint.check`](lint.zh-CN.md) | 没有这个文件夹。 |
| `no-folder` | [`project.connect`](project.zh-CN.md) | 没有这个文件夹 |
| `no-folder` | [`project.create`](project.zh-CN.md) | 没有这个文件夹 |
| `no-folder` | [`project.open-new`](project.zh-CN.md) | 没有这个文件夹 |
| `no-footnote` | [`cite.update-citation`](cite.zh-CN.md) | 笔记里没有这个脚注。 |
| `no-git` | [`guard.found-team`](guard.zh-CN.md) | 团队空间需要 Git 远程仓库，这个仓库还没有。请先用 Git 建立仓库并连接远程仓库。 |
| `no-group` | [`identity.delete-group`](identity.zh-CN.md) | 没有这个小组，或者记录还没有到。 |
| `no-group` | [`identity.update-group`](identity.zh-CN.md) | 没有这个小组，或者记录还没有到。 |
| `no-headings` | [`compose.open`](compose.zh-CN.md) | 这篇笔记没有小标题，无法拆分。 |
| `no-headings` | [`compose.split`](compose.zh-CN.md) | 这篇笔记没有可以拆分的小标题。 |
| `no-home` | [`agent.create-request`](agent.zh-CN.md) | 这台设备上没有这个 Agent |
| `no-home` | [`agent.receive-request`](agent.zh-CN.md) | 这台设备上没有这个 Agent |
| `no-home` | [`agent.resume-request`](agent.zh-CN.md) | 这台设备上没有这个 Agent |
| `no-home` | [`agent.start-request`](agent.zh-CN.md) | 这台设备上没有这个 Agent |
| `no-id-place` | [`docmodel.patch`](docmodel.zh-CN.md) | 在这里增删 ID 会改变 Markdown 结构。请读取单个完整块并核对已有的 ID。 |
| `no-item` | [`embed.open-here`](embed.zh-CN.md) | 光标处没有条目。 |
| `no-item` | [`embed.open-picker`](embed.zh-CN.md) | 这个条目现在不能插入这篇笔记。 |
| `no-item` | [`message.create`](message.zh-CN.md) | 找不到消息提到的笔记或条目 |
| `no-item` | [`message.create-from-orbit`](message.zh-CN.md) | 找不到消息提到的笔记或条目 |
| `no-key` | [`model.check-server`](model.zh-CN.md) | 请先为这个服务填写密钥。 |
| `no-kind` | [`board.create-view`](board.zh-CN.md) | 没有启用能显示它的模块 |
| `no-kind` | [`board.list`](board.zh-CN.md) | 没有启用能显示它的模块 |
| `no-kind` | [`board.open`](board.zh-CN.md) | 没有启用能显示它的模块 |
| `no-label` | [`forge.update-item`](forge.zh-CN.md) | 这个 GitHub 仓库里没有这个标签。 |
| `no-link` | [`card.update`](card.zh-CN.md) | 这一行不是单独成行的链接。 |
| `no-metric` | [`metrics.explain`](metrics.zh-CN.md) | 指标字典里没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-metric` | [`metrics.forecast`](metrics.zh-CN.md) | 指标字典里没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-metric` | [`metrics.list`](metrics.zh-CN.md) | 没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-metric` | [`metrics.query`](metrics.zh-CN.md) | 指标字典里没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-name` | [`auth.create-account`](auth.zh-CN.md) | 请给账号起一个名字。 |
| `no-name` | [`auth.update-account`](auth.zh-CN.md) | 请给账号起一个名字。 |
| `no-name` | [`memory.create`](memory.zh-CN.md) | 请写下归在哪里 |
| `no-name` | [`memory.rename-subject`](memory.zh-CN.md) | 请写下归在哪里 |
| `no-name` | [`memory.replace`](memory.zh-CN.md) | 请写下归在哪里 |
| `no-name` | [`memory.update`](memory.zh-CN.md) | 请写下归在哪里 |
| `no-name` | [`search.save`](search.zh-CN.md) | 请填写搜索名称。 |
| `no-note` | [`board.open`](board.zh-CN.md) | 这里没有这篇笔记或这个文件夹 |
| `no-note` | [`card.check`](card.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`card.refresh`](card.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`card.update`](card.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.add-citation`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.create-reference`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.export-references`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.list-citations`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.open-cite`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.update-bibliography`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`cite.update-citation`](cite.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`comment.open-new`](comment.zh-CN.md) | 先打开一篇笔记 |
| `no-note` | [`comment.open-on-block`](comment.zh-CN.md) | 先打开一篇笔记 |
| `no-note` | [`comment.toggle-margin`](comment.zh-CN.md) | 先打开一篇笔记 |
| `no-note` | [`component.add-row`](component.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`component.check`](component.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`component.get`](component.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`component.to-text`](component.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.edit-through`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.join`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.move`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.open`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.show`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.split`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`compose.take-out`](compose.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`docmodel.excerpt`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`docmodel.get`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`docmodel.get-outline`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`docmodel.patch`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`embed.list`](embed.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`embed.update`](embed.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`embed.update-titles`](embed.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`export.copy-markdown`](export.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`export.get-markdown`](export.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`forge.publish-note`](forge.zh-CN.md) | 只能发布 Markdown 笔记。 |
| `no-note` | [`history.get-version`](history.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`history.list-versions`](history.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`history.open`](history.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`history.restore`](history.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`lint.check`](lint.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`lint.open`](lint.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`property.credit`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.get`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.hand-over`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.tidy`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.update`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.update-people`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`review.approve`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.give-back`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.list-steps`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.open`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.open-new`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.reopen`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.revise`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.send-back`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.submit`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.update`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.withdraw`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`task.from-selection`](task.zh-CN.md) | 先打开一篇笔记 |
| `no-note` | [`template.create`](template.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`template.insert`](template.zh-CN.md) | 没有这篇笔记。 |
| `no-notes` | [`export.open`](export.zh-CN.md) | 没有可导出的笔记。 |
| `no-option` | [`decision.conclude`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.correct`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.propose`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.reword`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.update`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.vote`](decision.zh-CN.md) | 找不到这个选项 |
| `no-own-words` | [`decision.vote`](decision.zh-CN.md) | 这次投票不能写别的答案 |
| `no-page` | [`detail.open-new`](detail.zh-CN.md) | 这个操作没有对应的详情页 |
| `no-page` | [`metrics.page-get`](metrics.zh-CN.md) | 找不到这个指标页面。 |
| `no-page` | [`metrics.page-set`](metrics.zh-CN.md) | 找不到这个指标页面。 |
| `no-passage` | [`comment.add-passage`](comment.zh-CN.md) | 所选的原文已不在这台设备上，请重新选择 |
| `no-passage` | [`comment.create`](comment.zh-CN.md) | 所选的原文已不在这台设备上，请重新选择 |
| `no-person` | [`memory.create`](memory.zh-CN.md) | 找不到这个人。没有账号的人写成 people/名字 |
| `no-person` | [`memory.rename-subject`](memory.zh-CN.md) | 找不到这个人。没有账号的人写成 people/名字 |
| `no-person` | [`memory.replace`](memory.zh-CN.md) | 找不到这个人。没有账号的人写成 people/名字 |
| `no-person` | [`memory.update`](memory.zh-CN.md) | 找不到这个人。没有账号的人写成 people/名字 |
| `no-person` | [`metrics.list`](metrics.zh-CN.md) | 团队里没有这个人。 |
| `no-person` | [`property.hand-over`](property.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `no-person` | [`property.update-people`](property.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `no-picture` | [`card.load`](card.zh-CN.md) | 这张链接卡片里没有这张图片。 |
| `no-place` | [`access.protect`](access.zh-CN.md) | 整个仓库、隐藏文件夹和 Orbit 自己的文件夹不能设置规则，请选择一个文件夹或一篇笔记。 |
| `no-place` | [`access.set-priority`](access.zh-CN.md) | 只有笔记有优先级。 |
| `no-place` | [`access.update`](access.zh-CN.md) | 整个仓库、隐藏文件夹和 Orbit 自己的文件夹不能设置规则，请选择一个文件夹或一篇笔记。 |
| `no-place` | [`agent.confirm-answer`](agent.zh-CN.md) | 找不到可以写入的位置；你可以复制这段回答 |
| `no-place` | [`agent.drop-answer`](agent.zh-CN.md) | 找不到可以写入的位置；你可以复制这段回答 |
| `no-place` | [`agent.place-answer`](agent.zh-CN.md) | 找不到可以写入的位置；你可以复制这段回答 |
| `no-place` | [`board.list`](board.zh-CN.md) | 上一页最后的条目已不在这里，请从头再读 |
| `no-place` | [`detail.open-new`](detail.zh-CN.md) | 空白页上没有地方显示这些内容 |
| `no-plan` | [`alphaino.undo-run`](alphaino.zh-CN.md) | 这台设备上没有这组修改 |
| `no-plan` | [`tool.get-steps`](tool.zh-CN.md) | 这台设备上没有这组修改 |
| `no-plan` | [`tool.open-plan`](tool.zh-CN.md) | 这台设备上没有这组修改 |
| `no-plan` | [`tool.undo-steps`](tool.zh-CN.md) | 这台设备上没有这组修改 |
| `no-project` | [`calendar.export`](calendar.zh-CN.md) | 请选择一个项目。 |
| `no-project` | [`flow.bind-template`](flow.zh-CN.md) | 找不到项目 |
| `no-project` | [`flow.set-rule`](flow.zh-CN.md) | 找不到项目 |
| `no-project` | [`memory.create`](memory.zh-CN.md) | 找不到这个项目 |
| `no-project` | [`memory.rename-subject`](memory.zh-CN.md) | 找不到这个项目 |
| `no-project` | [`memory.replace`](memory.zh-CN.md) | 找不到这个项目 |
| `no-project` | [`memory.update`](memory.zh-CN.md) | 找不到这个项目 |
| `no-project` | [`project.open`](project.zh-CN.md) | 它不属于任何项目 |
| `no-properties` | [`property.continue-tidy`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.credit`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.hand-over`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.tidy`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.tidy-all`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.undo-tidy`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.update`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.update-people`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-reader` | [`search.list-excerpts`](search.zh-CN.md) | Orbit 还不能读取这种文件 |
| `no-reason` | [`flow.grant-exception`](flow.zh-CN.md) | 签發豁免必须写明原因 |
| `no-reason` | [`review.send-back`](review.zh-CN.md) | 要求修改时请写明理由。 |
| `no-reference` | [`cite.add-citation`](cite.zh-CN.md) | 没有这条文献。 |
| `no-reference` | [`cite.delete-reference`](cite.zh-CN.md) | 没有这条文献。 |
| `no-reference` | [`cite.get-reference`](cite.zh-CN.md) | 没有这条文献。 |
| `no-reference` | [`cite.merge-references`](cite.zh-CN.md) | 没有这条文献。 |
| `no-reference` | [`cite.open`](cite.zh-CN.md) | 没有这条文献。 |
| `no-reference` | [`cite.update-citation`](cite.zh-CN.md) | 没有这条文献。 |
| `no-reference` | [`cite.update-reference`](cite.zh-CN.md) | 没有这条文献。 |
| `no-review` | [`review.give-back`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-review` | [`review.reopen`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-review` | [`review.revise`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-review` | [`review.update`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-review` | [`review.withdraw`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-run` | [`property.continue-tidy`](property.zh-CN.md) | 这台设备上没有这次整理的记录 |
| `no-run` | [`property.get-run`](property.zh-CN.md) | 这台设备上没有这次整理的记录 |
| `no-run` | [`property.undo-tidy`](property.zh-CN.md) | 这台设备上没有这次整理的记录 |
| `no-run` | [`template.undo`](template.zh-CN.md) | 这台设备上没有这次套用的记录。 |
| `no-samples` | [`metrics.forecast`](metrics.zh-CN.md) | 没有可供预测的完工记录。 |
| `no-selection` | [`task.from-selection`](task.zh-CN.md) | 先在笔记里选中一段文字 |
| `no-source` | [`memory.create`](memory.zh-CN.md) | 请写明来源，并照抄那里的原话 |
| `no-source` | [`memory.replace`](memory.zh-CN.md) | 请写明来源，并照抄那里的原话 |
| `no-step` | [`flow.approve`](flow.zh-CN.md) | 这个模板里没有这一步 |
| `no-step` | [`flow.send-back`](flow.zh-CN.md) | 这个模板里没有这一步 |
| `no-target` | [`review.approve`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.check`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.give-back`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.list-steps`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.open-new`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.reopen`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.revise`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.send-back`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.submit`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.update`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.withdraw`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-template` | [`flow.approve`](flow.zh-CN.md) | 没有这个流程模板 |
| `no-template` | [`flow.bind-template`](flow.zh-CN.md) | 没有这个流程模板 |
| `no-template` | [`flow.grant-exception`](flow.zh-CN.md) | 没有这个流程模板 |
| `no-template` | [`flow.send-back`](flow.zh-CN.md) | 没有这个流程模板 |
| `no-template` | [`layout.apply-team-layout`](layout.zh-CN.md) | 团队尚未发布推荐侧边栏布局。 |
| `no-template` | [`template.create-note`](template.zh-CN.md) | 没有这个模板。 |
| `no-template` | [`template.get`](template.zh-CN.md) | 没有这个模板。 |
| `no-template` | [`template.insert`](template.zh-CN.md) | 没有这个模板。 |
| `no-text` | [`search.list-excerpts`](search.zh-CN.md) | 这个文件中没有找到可搜索的文字。 |
| `no-time` | [`memory.create`](memory.zh-CN.md) | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `no-time` | [`memory.rename-subject`](memory.zh-CN.md) | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `no-time` | [`memory.replace`](memory.zh-CN.md) | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `no-time` | [`memory.update`](memory.zh-CN.md) | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `no-user` | [`forge.update-item`](forge.zh-CN.md) | GitHub 上没有这个用户。没有发出任何请求。 |
| `no-version` | [`metrics.explain`](metrics.zh-CN.md) | 这个指标没有这个口径版本。 |
| `no-version` | [`metrics.query`](metrics.zh-CN.md) | 这个指标没有这个口径版本。 |
| `no-view` | [`board.list`](board.zh-CN.md) | 找不到这个视图 |
| `no-view` | [`board.open`](board.zh-CN.md) | 找不到这个视图 |
| `no-view` | [`detail.open`](detail.zh-CN.md) | 没有启用能打开它的模块 |
| `no-way-back` | [`property.continue-tidy`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `no-way-back` | [`property.tidy`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `no-way-back` | [`property.tidy-all`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `no-way-back` | [`property.undo-tidy`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `no-window` | [`metrics.forecast`](metrics.zh-CN.md) | 采样窗只能是 28 天或 56 天。 |
| `no-words` | [`forge.review-pull`](forge.zh-CN.md) | 请写明要修改什么。 |
| `no-work` | [`compose.undo`](compose.zh-CN.md) | 这台设备上没有这一次的记录。 |
| `nobody` | [`access.ask`](access.zh-CN.md) | 这里没有负责人，也不知道维护者是谁。 |
| `nobody` | [`mention.resend`](mention.zh-CN.md) | 这篇笔记里没有可通知的其他人 |
| `nobody` | [`message.ask-people`](message.zh-CN.md) | 还没有选择收件人 |
| `nobody` | [`message.create`](message.zh-CN.md) | 还没有选择收件人 |
| `nobody-asked` | [`review.reopen`](review.zh-CN.md) | 请选择由谁审阅。 |
| `nobody-asked` | [`review.submit`](review.zh-CN.md) | 请选择由谁审阅。 |
| `nobody-asked` | [`review.update`](review.zh-CN.md) | 请选择由谁审阅。 |
| `none` | [`cite.export-references`](cite.zh-CN.md) | 没有可导出的文献。 |
| `none` | [`cite.update-bibliography`](cite.zh-CN.md) | 这篇笔记没有引用。 |
| `not-a-change` | [`tool.run-steps`](tool.zh-CN.md) | 这个操作只能读取，或不能由 Agent 调用 |
| `not-a-voter` | [`decision.vote`](decision.zh-CN.md) | 这次投票没有请你参加 |
| `not-agreed` | [`agent.start-request`](agent.zh-CN.md) | 本人没有同意过这样的请求 |
| `not-allowed` | [`agent.confirm-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`agent.drop-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`agent.keep-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`agent.place-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`alphaino.keep-reading`](alphaino.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`anchor.scrub-seen`](anchor.zh-CN.md) | 只有 Orbit 程序本身可以清理本地原文位置。 |
| `not-allowed` | [`comment.resolve`](comment.zh-CN.md) | 你不能一起解决这些讨论。 |
| `not-allowed` | [`inbox.scrub-reports`](inbox.zh-CN.md) | 只有 Orbit 程序本身可以清理完成报告。 |
| `not-allowed` | [`inbox.scrub-snapshots`](inbox.zh-CN.md) | 只有 Orbit 程序本身可以清理收件箱缓存。 |
| `not-allowed` | [`logs.record-incident`](logs.zh-CN.md) | 只有 Orbit 程序本身可以写入日志记录。 |
| `not-allowed` | [`logs.record-run`](logs.zh-CN.md) | 只有 Orbit 程序本身可以写入日志记录。 |
| `not-allowed` | [`logs.scrub-incidents`](logs.zh-CN.md) | 只有 Orbit 程序本身可以写入日志记录。 |
| `not-allowed` | [`logs.scrub-runs`](logs.zh-CN.md) | 只有 Orbit 程序本身可以写入日志记录。 |
| `not-allowed` | [`memory.set-look`](memory.zh-CN.md) | 只能由本机核对来源 |
| `not-allowed` | [`mention.resend`](mention.zh-CN.md) | 你没有权限重新发送本页提及 |
| `not-allowed` | [`model.record-server-check`](model.zh-CN.md) | 只有 Orbit 能保存检查结果。 |
| `not-allowed` | [`model.reserve-request`](model.zh-CN.md) | 只有 Orbit 自己在发送请求时记录用量。 |
| `not-allowed` | [`model.settle-request`](model.zh-CN.md) | 只有 Orbit 自己在发送请求时记录用量。 |
| `not-allowed` | [`store.erase`](store.zh-CN.md) | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `not-allowed` | [`store.erase-preview`](store.zh-CN.md) | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `not-allowed` | [`store.open-erase`](store.zh-CN.md) | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `not-allowed` | [`store.schedule-erase`](store.zh-CN.md) | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `not-allowed` | [`tool.allow-steps`](tool.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`tool.forget-plan`](tool.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`tool.keep-plan`](tool.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`tool.mark-access`](tool.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed-here` | [`split.continue-move`](split.zh-CN.md) | 其中有你无权移动的文件，所以全部留在原处。 |
| `not-allowed-here` | [`split.copy`](split.zh-CN.md) | 其中有你无权移动的文件，所以全部留在原处。 |
| `not-allowed-here` | [`split.move`](split.zh-CN.md) | 其中有你无权移动的文件，所以全部留在原处。 |
| `not-allowed-here` | [`split.undo-last`](split.zh-CN.md) | 其中有你无权移动的文件，所以全部留在原处。 |
| `not-allowed-here` | [`split.undo-move`](split.zh-CN.md) | 其中有你无权移动的文件，所以全部留在原处。 |
| `not-alone` | [`embed.update`](embed.zh-CN.md) | 它在句子、标题或表格里，只能是链接。 |
| `not-approval-step` | [`flow.approve`](flow.zh-CN.md) | 这一步由审阅或决策决定，不能直接批准 |
| `not-approval-step` | [`flow.send-back`](flow.zh-CN.md) | 这一步由审阅或决策决定，不能直接批准 |
| `not-approved` | [`review.reopen`](review.zh-CN.md) | 只有已通过的笔记才能重新打开。 |
| `not-approver` | [`flow.approve`](flow.zh-CN.md) | 你不在这一步的批准人名单中 |
| `not-approver` | [`flow.send-back`](flow.zh-CN.md) | 你不在这一步的批准人名单中 |
| `not-asked` | [`memory.create`](memory.zh-CN.md) | 这是别人提的问题，不往本人的记忆里写 |
| `not-asked` | [`memory.replace`](memory.zh-CN.md) | 这是别人提的问题，不往本人的记忆里写 |
| `not-asked` | [`review.approve`](review.zh-CN.md) | 这次审阅没有请你参加。 |
| `not-asked` | [`review.give-back`](review.zh-CN.md) | 这次审阅没有请你参加。 |
| `not-asked` | [`review.send-back`](review.zh-CN.md) | 这次审阅没有请你参加。 |
| `not-author` | [`memory.forget`](memory.zh-CN.md) | 只有作者本人可以忘掉、合并或收回共享记忆。 |
| `not-author` | [`memory.merge`](memory.zh-CN.md) | 只有作者本人可以忘掉、合并或收回共享记忆。 |
| `not-author` | [`memory.unshare`](memory.zh-CN.md) | 只有作者本人可以忘掉、合并或收回共享记忆。 |
| `not-before` | [`memory.replace`](memory.zh-CN.md) | 原来的一条在这一天或之后才开始，没有更早的情况可留。请用更正 |
| `not-by-member` | [`metrics.list`](metrics.zh-CN.md) | 这个团队只统计合计。维护者可以在设置里允许按成员查看。 |
| `not-connected` | [`agent.connect-program`](agent.zh-CN.md) | 请先检查这个程序，再连接它。 |
| `not-connected` | [`agent.start-part`](agent.zh-CN.md) | 请先检查这个程序，再连接它。 |
| `not-deleted` | [`alphaino.restore-chat`](alphaino.zh-CN.md) | 这段对话没有被删除 |
| `not-emergency` | [`flow.grant-exception`](flow.zh-CN.md) | 只有模板指定的紧急负责人可以签发豁免 |
| `not-found` | [`agent.apply-proposal`](agent.zh-CN.md) | 找不到这条修改建议 |
| `not-found` | [`agent.undo-proposal`](agent.zh-CN.md) | 找不到这条修改建议 |
| `not-found` | [`logs.get-run`](logs.zh-CN.md) | 在这台设备上找不到这条运行记录。 |
| `not-found` | [`mention.convert`](mention.zh-CN.md) | 找不到该任务或已被删除 |
| `not-found` | [`store.cancel-erase`](store.zh-CN.md) | 这项待执行的彻底抹除已完成或已取消。 |
| `not-here` | [`message.ask-people`](message.zh-CN.md) | 这个空间里没有这个收件人 |
| `not-here` | [`message.create`](message.zh-CN.md) | 这个空间里没有这个收件人 |
| `not-in-note` | [`card.fetch`](card.zh-CN.md) | Agent 只能加载所指笔记里已有的链接。 |
| `not-in-note` | [`card.get`](card.zh-CN.md) | Agent 只能加载所指笔记里已有的链接。 |
| `not-invited` | [`message.confirm-co-sender`](message.zh-CN.md) | 你没有被列为这条消息的共同发送者 |
| `not-lead` | [`flow.bind-template`](flow.zh-CN.md) | 只有项目负责人或维护者可以设置原则与绑定模板 |
| `not-lead` | [`flow.set-rule`](flow.zh-CN.md) | 只有项目负责人或维护者可以设置原则与绑定模板 |
| `not-looked` | [`activity.mark-seen`](activity.zh-CN.md) | 只有本人看过的才算已看 |
| `not-maintainer` | [`flow.save-template`](flow.zh-CN.md) | 只有维护者可以编写流程模板 |
| `not-maintainer` | [`metrics.page-set`](metrics.zh-CN.md) | 共享页面由维护者发布。 |
| `not-moved` | [`memory.end-copy`](memory.zh-CN.md) | 另一份还没有写好，这一份先留着 |
| `not-moved` | [`memory.share`](memory.zh-CN.md) | 另一份还没有写好，这一份先留着 |
| `not-moved` | [`memory.unshare`](memory.zh-CN.md) | 另一份还没有写好，这一份先留着 |
| `not-on-phone` | [`model.create-server`](model.zh-CN.md) | 请在电脑上添加自己的模型服务。 |
| `not-open` | [`flow.approve`](flow.zh-CN.md) | 前面的步骤还没有完成，请先完成它们 |
| `not-open` | [`flow.send-back`](flow.zh-CN.md) | 前面的步骤还没有完成，请先完成它们 |
| `not-owner` | [`decision.apply`](decision.zh-CN.md) | 请由发起人操作。 |
| `not-prepared` | [`anchor.follow-move`](anchor.zh-CN.md) | 没有可核实的移动记录。 |
| `not-prepared` | [`comment.follow-move`](comment.zh-CN.md) | 没有可核实的移动记录。 |
| `not-prepared` | [`compose.set-work`](compose.zh-CN.md) | 只能记录正在进行的重组。 |
| `not-prepared` | [`compose.tell-moved`](compose.zh-CN.md) | 只有两篇笔记中的改动都已核实才能记录移动。 |
| `not-prepared` | [`property.save-handover`](property.zh-CN.md) | 只能由 Orbit 自己调用 |
| `not-prepared` | [`task.follow-move`](task.zh-CN.md) | 没有可核实的移动记录。 |
| `not-ready` | [`transfer.check-format`](transfer.zh-CN.md) | 设备尚未就绪。请在迁移详情中检查版本和无法读取的文件。 |
| `not-repeating` | [`task.skip`](task.zh-CN.md) | 只有重复任务可以跳过一次。 |
| `not-running` | [`agent.start-part`](agent.zh-CN.md) | 只有正在运行中的请求才能拆分或停止子任务。 |
| `not-running` | [`agent.stop-part`](agent.zh-CN.md) | 只有正在运行中的请求才能拆分或停止子任务。 |
| `not-running` | [`agent.update-part`](agent.zh-CN.md) | 只有正在运行中的请求才能拆分或停止子任务。 |
| `not-seen` | [`anchor.set-seen`](anchor.zh-CN.md) | 这台设备没有看到这处修改 |
| `not-seen` | [`anchor.set-step`](anchor.zh-CN.md) | 这台设备没有看到这处修改 |
| `not-sent-back` | [`review.revise`](review.zh-CN.md) | 没有人要求修改这篇笔记，不能标为已修改。 |
| `not-several` | [`memory.forget`](memory.zh-CN.md) | 请选两条以上，并且都是只给自己的，或都是共享的 |
| `not-several` | [`memory.merge`](memory.zh-CN.md) | 请选两条以上，并且都是只给自己的，或都是共享的 |
| `not-shared` | [`board.create-view`](board.zh-CN.md) | 个人空间没有团队共享视图 |
| `not-shared` | [`layout.set-startup-views`](layout.zh-CN.md) | Orbit 还无法确认团队能看到这些笔记，所以没有保存团队的启动列表。 |
| `not-shared` | [`metrics.page-set`](metrics.zh-CN.md) | 个人空间没有共享指标页面。 |
| `not-there` | [`identity.delete-member`](identity.zh-CN.md) | 名单里没有这个人，或者记录还没有到。 |
| `not-there` | [`identity.join`](identity.zh-CN.md) | 名单里没有这个人，或者记录还没有到。 |
| `not-there` | [`identity.take-folder`](identity.zh-CN.md) | 请先加入团队。 |
| `not-there` | [`identity.update-member`](identity.zh-CN.md) | 名单里没有这个人，或者记录还没有到。 |
| `not-there` | [`memory.create`](memory.zh-CN.md) | 来源那里没有这些原话 |
| `not-there` | [`memory.replace`](memory.zh-CN.md) | 来源那里没有这些原话 |
| `not-trusted` | [`agent.answer-ask-back`](agent.zh-CN.md) | 只有这台设备的本人可以回答 |
| `not-trusted` | [`agent.apply-proposal`](agent.zh-CN.md) | 只有本人可以采纳修改建议 |
| `not-trusted` | [`agent.create-request`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.dismiss-proposal`](agent.zh-CN.md) | 只有本人可以忽略修改建议 |
| `not-trusted` | [`agent.purge-answers`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.purge-ask-back`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.purge-proposal`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.purge-requests`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.receive-request`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.resume-request`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.start-part`](agent.zh-CN.md) | 只有这台设备的本人可以管理其他 Agent 程序或停止 Swarm 子任务。 |
| `not-trusted` | [`agent.start-request`](agent.zh-CN.md) | 这台设备没有确认这个请求 |
| `not-trusted` | [`agent.stop-part`](agent.zh-CN.md) | 只有这台设备的本人可以管理其他 Agent 程序或停止 Swarm 子任务。 |
| `not-trusted` | [`agent.stop-request`](agent.zh-CN.md) | 只有这台设备的本人可以停止请求 |
| `not-trusted` | [`agent.undo-proposal`](agent.zh-CN.md) | 只有本人可以撤销修改建议 |
| `not-trusted` | [`flow.disable-rule`](flow.zh-CN.md) | 只有规则本身才能记录发出的消息和停用原因 |
| `not-trusted` | [`flow.record-notice`](flow.zh-CN.md) | 只有规则本身才能记录发出的消息和停用原因 |
| `not-voting` | [`decision.apply`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.create`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.object`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.reopen`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.reword`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.update`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.vote`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.withdraw-vote`](decision.zh-CN.md) | 现在不能投票 |
| `not-waiting` | [`message.end-waiting`](message.zh-CN.md) | 这条消息没有在等待这位成员回复 |
| `not-waivable` | [`flow.grant-exception`](flow.zh-CN.md) | 基础权利或只能由人批准的步骤不能豁免 |
| `not-wanted` | [`memory.create`](memory.zh-CN.md) | 本人关闭了 Agent 自动记忆。可以把这句话告诉他，由他自己记下 |
| `not-wanted` | [`memory.replace`](memory.zh-CN.md) | 本人关闭了 Agent 自动记忆。可以把这句话告诉他，由他自己记下 |
| `not-written` | [`board.create-member-note`](board.zh-CN.md) | 无法写入成员任务笔记，请检查目标路径后重试 |
| `not-written` | [`calendar.export`](calendar.zh-CN.md) | 无法写入日程文件，请再试一次。 |
| `not-written` | [`graph.create-canvas`](graph.zh-CN.md) | 没有写成，请再试一次 |
| `not-yours` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 只有处理这个请求的运行可以写它的回答 |
| `not-yours` | [`board.delete-own-view`](board.zh-CN.md) | 不能删除这个视图 |
| `not-yours` | [`board.delete-view`](board.zh-CN.md) | 不能删除这个视图 |
| `not-yours` | [`board.update-view`](board.zh-CN.md) | 不能修改这个视图，请另存为自己的副本 |
| `not-yours` | [`comment.delete`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `not-yours` | [`comment.delete-thread`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `not-yours` | [`comment.restore`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `not-yours` | [`comment.update`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以修改它 |
| `not-yours` | [`forge.publish-note`](forge.zh-CN.md) | 你不能修改这篇笔记，所以也不能发布。 |
| `not-yours` | [`message.ask-people`](message.zh-CN.md) | 只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读 |
| `not-yours` | [`message.end-waiting`](message.zh-CN.md) | 只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读 |
| `not-yours` | [`message.withdraw`](message.zh-CN.md) | 只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读 |
| `not-yours` | [`metrics.page-set`](metrics.zh-CN.md) | 这个个人页面属于别人。 |
| `not-yours` | [`property.continue-tidy`](property.zh-CN.md) | 只有维护者可以整理所有笔记 |
| `not-yours` | [`property.hand-over`](property.zh-CN.md) | 只有所有者或维护者可以转交这篇笔记 |
| `not-yours` | [`property.tidy`](property.zh-CN.md) | 整理会改变笔记的转交权限，请让维护者亲自整理。 |
| `not-yours` | [`property.tidy-all`](property.zh-CN.md) | 只有维护者可以整理所有笔记 |
| `not-yours` | [`property.undo-tidy`](property.zh-CN.md) | 只有维护者可以整理所有笔记 |
| `not-yours` | [`property.update-people`](property.zh-CN.md) | 这篇笔记没有所有者，不能把自己加为作者并获得转交权限 |
| `not-yours` | [`review.update`](review.zh-CN.md) | 只有发起审阅的人或维护者可以这样做。 |
| `not-yours` | [`review.withdraw`](review.zh-CN.md) | 只有发起审阅的人或维护者可以这样做。 |
| `nothing` | [`cite.list-candidates`](cite.zh-CN.md) | 没有查到。请核对编号，或手工填写。 |
| `nothing` | [`graph.create-canvas`](graph.zh-CN.md) | 请至少选一项 |
| `nothing` | [`memory.open-new`](memory.zh-CN.md) | 这里没有可以记住的文字 |
| `nothing` | [`property.credit`](property.zh-CN.md) | 没有说明要改什么 |
| `nothing` | [`property.hand-over`](property.zh-CN.md) | 没有说明要改什么 |
| `nothing` | [`property.tidy`](property.zh-CN.md) | 没有说明要改什么 |
| `nothing` | [`property.update`](property.zh-CN.md) | 没有说明要改什么 |
| `nothing` | [`property.update-people`](property.zh-CN.md) | 没有说明要改什么 |
| `nothing-chosen` | [`decision.conclude`](decision.zh-CN.md) | 请选一个选项，或写下你的决定 |
| `nothing-chosen` | [`decision.propose`](decision.zh-CN.md) | 请选一个选项，或写下你的决定 |
| `nothing-chosen` | [`decision.vote`](decision.zh-CN.md) | 请选一个选项，或写下你的决定 |
| `nothing-old` | [`transfer.start`](transfer.zh-CN.md) | 这个仓库里没有旧版 Orbit 的记录。 |
| `nothing-to-move` | [`split.continue-move`](split.zh-CN.md) | 没有可以移动的文件。 |
| `nothing-to-move` | [`split.copy`](split.zh-CN.md) | 没有可以移动的文件。 |
| `nothing-to-move` | [`split.move`](split.zh-CN.md) | 没有可以移动的文件。 |
| `nothing-to-move` | [`split.undo-last`](split.zh-CN.md) | 没有可以移动的文件。 |
| `nothing-to-move` | [`split.undo-move`](split.zh-CN.md) | 没有可以移动的文件。 |
| `nothing-to-undo` | [`agent.undo-proposal`](agent.zh-CN.md) | 这条修改建议没有可撤销的修改 |
| `nothing-to-undo` | [`split.undo-last`](split.zh-CN.md) | 这台设备上没有可以撤销的步骤。 |
| `notice-changed` | [`agent.connect-program`](agent.zh-CN.md) | 说明刚刚已更改，请重新阅读。 |
| `off` | [`cite.check-references`](cite.zh-CN.md) | 设置里关闭了联网查询。 |
| `off` | [`cite.list-candidates`](cite.zh-CN.md) | 设置里关闭了联网查询。 |
| `off` | [`mention.open`](mention.zh-CN.md) | 当前没有可用的界面 |
| `off` | [`task.create`](task.zh-CN.md) | 暂时不能保存私人任务，尚未写入。 |
| `off` | [`ui.set-look`](ui.zh-CN.md) | 这个版本的 Obsidian 不让 Orbit 更换主题；要在它的设置里选。 |
| `offline` | [`forge.create-comment`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.create-issue`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.merge-pull`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.publish-note`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.react`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.resolve-thread`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.review-pull`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `offline` | [`forge.update-item`](forge.zh-CN.md) | 当前离线。没有发出任何内容。 |
| `old-record` | [`comment.delete`](comment.zh-CN.md) | 旧版本的评论记录目前还不能删除或恢复 |
| `old-record` | [`comment.delete-thread`](comment.zh-CN.md) | 旧版本的评论记录目前还不能删除或恢复 |
| `old-record` | [`comment.restore`](comment.zh-CN.md) | 旧版本的评论记录目前还不能删除或恢复 |
| `old-record` | [`comment.update`](comment.zh-CN.md) | 旧版本的评论不能修改，可以回复它 |
| `on-its-way` | [`review.approve`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.reopen`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.revise`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.send-back`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.submit`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `one-answer` | [`decision.vote`](decision.zh-CN.md) | 只能选一个 |
| `one-block` | [`compose.open`](compose.zh-CN.md) | 一次只能显示一段，请只选一段。 |
| `only-pull` | [`forge.update-item`](forge.zh-CN.md) | 只有拉取请求可以这样做。 |
| `only-self` | [`metrics.explain`](metrics.zh-CN.md) | 个人的指标只有本人可以查看；团队合计请用“全体”。 |
| `only-self` | [`metrics.forecast`](metrics.zh-CN.md) | 个人的指标只有本人可以查看；团队合计请用“全体”。 |
| `only-self` | [`metrics.query`](metrics.zh-CN.md) | 个人的指标只有本人可以查看；团队合计请用“全体”。 |
| `open` | [`mention.ask`](mention.zh-CN.md) | 还有请求没有结果，不能清除 |
| `open` | [`mention.delete-sending`](mention.zh-CN.md) | 还有请求没有结果，不能清除 |
| `open` | [`mention.settle-sending`](mention.zh-CN.md) | 还有请求没有结果，不能清除 |
| `open-below` | [`task.finish`](task.zh-CN.md) | 请先查看还有哪些子任务未完成。 |
| `open-failed` | [`layout.open-device-tabs`](layout.zh-CN.md) | 未能打开所选笔记，请稍后重试。 |
| `orbit-only` | [`message.create-from-orbit`](message.zh-CN.md) | 只有 Orbit 自己可以这样发布 |
| `other-item` | [`comment.resolve`](comment.zh-CN.md) | 只能一起解决同一条目的讨论。 |
| `other-note` | [`anchor.create`](anchor.zh-CN.md) | 原文证据与目标笔记不一致 |
| `other-note` | [`anchor.move`](anchor.zh-CN.md) | 只能选择同一篇笔记里的原文 |
| `other-note` | [`comment.add-passage`](comment.zh-CN.md) | 一段讨论里的原文都要在同一篇笔记里 |
| `other-note` | [`comment.create`](comment.zh-CN.md) | 一段讨论里的原文都要在同一篇笔记里 |
| `other-passage` | [`comment.reply`](comment.zh-CN.md) | 这段讨论没有指向这处原文 |
| `other-person` | [`mention.ask`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-person` | [`mention.convert`](mention.zh-CN.md) | 只能处理自己的提及。 |
| `other-person` | [`mention.delete-sending`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-person` | [`mention.resend`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-person` | [`mention.settle-sending`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-person` | [`mention.store-sending`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-person` | [`mention.unlink`](mention.zh-CN.md) | 只能处理自己的提及。 |
| `other-thread` | [`comment.open`](comment.zh-CN.md) | 这条评论不在这段讨论里 |
| `other-thread` | [`comment.reply`](comment.zh-CN.md) | 这条评论不在这段讨论里 |
| `outdated` | [`lifecycle.archive`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `outdated` | [`lifecycle.delete`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `outdated` | [`lifecycle.impact`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `outdated` | [`lifecycle.restore`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `outdated` | [`lifecycle.settle`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `over` | [`agent.answer-ask-back`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.ask-back`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.ask-program`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.cancel-ask-back`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.create-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.move-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.note-models`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.receive-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.record-proposal`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.resume-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.settle-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.start-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`alphaino.send-question`](alphaino.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`identity.confirm-device`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.link-records`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.remove-device`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.renew-device`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.trust-device`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.unlink-records`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.update`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`identity.update-agent`](identity.zh-CN.md) | Orbit 正要在这台设备上重新开始，请稍后再试 |
| `over` | [`tool.allow-steps`](tool.zh-CN.md) | 这组修改已经结束，不能再决定 |
| `over` | [`tool.choose-steps`](tool.zh-CN.md) | 这组修改已经结束，不能再决定 |
| `over` | [`tool.decline-steps`](tool.zh-CN.md) | 这组修改已经结束，不能再决定 |
| `overlap` | [`compose.edit-through`](compose.zh-CN.md) | 所选内容有重叠。 |
| `overlap` | [`compose.join`](compose.zh-CN.md) | 所选内容有重叠。 |
| `overlap` | [`compose.move`](compose.zh-CN.md) | 所选内容有重叠。 |
| `overlap` | [`compose.show`](compose.zh-CN.md) | 所选内容有重叠。 |
| `overlap` | [`compose.split`](compose.zh-CN.md) | 所选内容有重叠。 |
| `overlap` | [`compose.take-out`](compose.zh-CN.md) | 所选内容有重叠。 |
| `overlap` | [`docmodel.patch`](docmodel.zh-CN.md) | 两处修改有重叠。 |
| `own` | [`forge.review-pull`](forge.zh-CN.md) | 这是你自己的拉取请求。 |
| `own-act` | [`memory.create`](memory.zh-CN.md) | 共享由本人来做 |
| `own-act` | [`memory.share`](memory.zh-CN.md) | 共享由本人来做 |
| `own-act` | [`memory.unshare`](memory.zh-CN.md) | 共享由本人来做 |
| `own-name` | [`memory.rename-subject`](memory.zh-CN.md) | 人员、项目和时间这三个维度不能改名 |
| `own-page` | [`memory.rename-subject`](memory.zh-CN.md) | 成员和项目请在各自的页面改名 |
| `parent-archived` | [`task.restore`](task.zh-CN.md) | 上级任务“{parent}”已归档。请先取消归档，或请有权限的人恢复这项子任务。 |
| `parent-closed` | [`task.restore`](task.zh-CN.md) | 请先重新打开上级任务“{parent}”，或请有权限的人恢复这项子任务。 |
| `parts-limit` | [`agent.start-part`](agent.zh-CN.md) | 同一次请求最多拆分为 12 个子任务。 |
| `passage-not-found` | [`task.edit-description`](task.zh-CN.md) | 说明中没有恰好出现一次的对应文字 |
| `past` | [`decision.create`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.reopen`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.reword`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.start`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.update`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`flow.grant-exception`](flow.zh-CN.md) | 豁免到期时间必须在将来 |
| `past-due` | [`review.reopen`](review.zh-CN.md) | 请选择今天或之后的日期。 |
| `past-due` | [`review.submit`](review.zh-CN.md) | 请选择今天或之后的日期。 |
| `past-due` | [`review.update`](review.zh-CN.md) | 请选择今天或之后的日期。 |
| `pending` | [`component.add-row`](component.zh-CN.md) | 这一行已经在打开的笔记里，还没有存进文件。它会随笔记一起保存，不要再加一次。 |
| `person-only` | [`board.move-card`](board.zh-CN.md) | 移到已完成列属于完成或验收，只能由本人操作。 |
| `person-only` | [`identity.link-records`](identity.zh-CN.md) | 只有你本人可以停止信任这台设备。 |
| `person-only` | [`identity.remove-device`](identity.zh-CN.md) | 只有你本人可以停止信任这台设备。 |
| `person-only` | [`identity.trust-device`](identity.zh-CN.md) | 只有你本人可以停止信任这台设备。 |
| `person-only` | [`identity.unlink-records`](identity.zh-CN.md) | 只有你本人可以停止信任这台设备。 |
| `person-only` | [`logs.clear-incidents`](logs.zh-CN.md) | 只有本人可以在窗口中清空这台设备的错误日志。 |
| `person-only` | [`logs.clear-runs`](logs.zh-CN.md) | 只有本人可以在窗口中清空这台设备的运行记录。 |
| `person-only` | [`mention.ask`](mention.zh-CN.md) | 只有本人可以确认请求 |
| `phone-unsupported` | [`layout.apply-team-layout`](layout.zh-CN.md) | 桌面侧边栏模板不应用于手机端。 |
| `private` | [`anchor.create`](anchor.zh-CN.md) | 无法确认笔记的共享范围，未保存原文位置 |
| `private` | [`anchor.move`](anchor.zh-CN.md) | 无法确认笔记的共享范围，未保存原文位置 |
| `private` | [`anchor.remove`](anchor.zh-CN.md) | 无法确认笔记的共享范围，未保存原文位置 |
| `private` | [`anchor.set-step`](anchor.zh-CN.md) | 无法确认笔记的共享范围，未保存原文位置 |
| `private` | [`board.create-view`](board.zh-CN.md) | 这个视图提到了只有你能看到的内容，所以不能共享；请去掉相关筛选，或只保存给自己 |
| `private` | [`board.update-view`](board.zh-CN.md) | 这个视图提到了只有你能看到的内容，所以不能共享；请去掉相关筛选，或只保存给自己 |
| `private` | [`comment.add-passage`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.create`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.delete`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.delete-thread`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.list-wordings`](comment.zh-CN.md) | 私密评论以前的文字只有你能查看。 |
| `private` | [`comment.open`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.open-new`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.react`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.reopen`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.reply`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.resolve`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.restore`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.restore-thread`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`comment.update`](comment.zh-CN.md) | Orbit 无法确认这篇笔记的讨论对谁可见。私密文件夹中的笔记和 Git 忽略的笔记不会共享。未发送任何内容，草稿仍在本机。 |
| `private` | [`compose.edit-through`](compose.zh-CN.md) | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `private` | [`compose.join`](compose.zh-CN.md) | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `private` | [`compose.move`](compose.zh-CN.md) | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `private` | [`compose.show`](compose.zh-CN.md) | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `private` | [`compose.split`](compose.zh-CN.md) | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `private` | [`compose.take-out`](compose.zh-CN.md) | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `private` | [`docmodel.patch`](docmodel.zh-CN.md) | 本次运行读取过私密内容，只能写入仅本人可见的笔记。 |
| `private` | [`document.ensure-key`](document.zh-CN.md) | 无法安全登记此文件，请检查文件位置和共享范围。 |
| `private` | [`graph.create-canvas`](graph.zh-CN.md) | 这些内容仅自己可见，不能写进别人能读到的文件 |
| `private` | [`inbox.update`](inbox.zh-CN.md) | 请分开整理私密条目和共享条目。 |
| `private` | [`message.create`](message.zh-CN.md) | 消息提到了私密内容，不能放到消息板上 |
| `private` | [`message.create-from-orbit`](message.zh-CN.md) | 消息提到了私密内容，不能放到消息板上 |
| `private` | [`project.connect`](project.zh-CN.md) | 只能将已确认共享的文件夹归入项目 |
| `private` | [`project.create`](project.zh-CN.md) | 只能将已确认共享的文件夹归入项目 |
| `private` | [`project.get-destination`](project.zh-CN.md) | 只能将已确认共享的文件夹归入项目 |
| `private` | [`project.open-new`](project.zh-CN.md) | 只能将已确认共享的文件夹归入项目 |
| `private` | [`review.approve`](review.zh-CN.md) | 私密笔记只留在你这里，不能请别人审阅。 |
| `private` | [`review.open-new`](review.zh-CN.md) | 私密笔记只留在你这里，不能请别人审阅。 |
| `private` | [`review.reopen`](review.zh-CN.md) | 私密笔记只留在你这里，不能请别人审阅。 |
| `private` | [`review.send-back`](review.zh-CN.md) | 私密笔记只留在你这里，不能请别人审阅。 |
| `private` | [`review.submit`](review.zh-CN.md) | 私密笔记只留在你这里，不能请别人审阅。 |
| `private` | [`review.update`](review.zh-CN.md) | 私密笔记只留在你这里，不能请别人审阅。 |
| `private` | [`task.add-passages`](task.zh-CN.md) | 私密笔记的原文不能放入共享任务。 |
| `private` | [`task.create`](task.zh-CN.md) | 私密笔记的原文不能放入共享任务。 |
| `private` | [`task.from-selection`](task.zh-CN.md) | 私密笔记的原文不能放入共享任务。 |
| `private` | [`template.create`](template.zh-CN.md) | 无法确认这篇笔记可共享。请选择私密模板文件夹。 |
| `private` | [`template.create-note`](template.zh-CN.md) | 模板或引用的笔记不是共享内容。请选择私密笔记，并取消勾选要创建的团队任务。 |
| `private` | [`template.insert`](template.zh-CN.md) | 模板或引用的笔记不是共享内容。请选择私密笔记，并取消勾选要创建的团队任务。 |
| `private-in-git` | [`guard.found-team`](guard.zh-CN.md) | Git 中已有私密文件，加入的人都会得到它们。请先将它们从 Git 及其历史中移除，或换用一个新的空仓库。 |
| `private-source` | [`memory.confirm`](memory.zh-CN.md) | 共享的记忆只能引用大家都能看到的来源。 |
| `private-source` | [`memory.create`](memory.zh-CN.md) | 共享的记忆只能引用大家都能看到的来源。 |
| `private-source` | [`memory.replace`](memory.zh-CN.md) | 共享的记忆只能引用大家都能看到的来源。 |
| `private-source` | [`memory.update`](memory.zh-CN.md) | 共享的记忆只能引用大家都能看到的来源。 |
| `program-missing` | [`agent.start-part`](agent.zh-CN.md) | 这台电脑上没有找到对应的 Agent 程序。 |
| `provider` | [`auth.create-account`](auth.zh-CN.md) | Orbit 还不能用 API 密钥连接这家服务商。 |
| `read-only` | [`forge.publish-note`](forge.zh-CN.md) | 这个 GitHub 账号不能写入该 GitHub 仓库。 |
| `refused` | [`forge.create-comment`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.create-issue`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.merge-pull`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.publish-note`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.react`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.resolve-thread`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.review-pull`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `refused` | [`forge.update-item`](forge.zh-CN.md) | GitHub 拒绝了这项操作。 |
| `regex-unsupported` | [`split.update-rules`](split.zh-CN.md) | 分区规则仅支持通配符，不支持正则表达式。 |
| `replaced` | [`decision.conclude`](decision.zh-CN.md) | 这条决策已被取代，请打开后续决策。 |
| `replaced` | [`decision.propose`](decision.zh-CN.md) | 这条决策已被取代，请打开后续决策。 |
| `replaced` | [`decision.reopen`](decision.zh-CN.md) | 这条决策已被取代，请打开后续决策。 |
| `reserved` | [`document.create`](document.zh-CN.md) | Windows 保留了这个名称，请换一个标题。 |
| `reused` | [`agent.create-request`](agent.zh-CN.md) | 这个请求已经交给 Agent，内容不能再改 |
| `reused` | [`agent.receive-request`](agent.zh-CN.md) | 这个请求已经交给 Agent，内容不能再改 |
| `reused` | [`agent.resume-request`](agent.zh-CN.md) | 这个请求已经交给 Agent，内容不能再改 |
| `reused` | [`agent.start-request`](agent.zh-CN.md) | 这个请求已经交给 Agent，内容不能再改 |
| `reused` | [`docmodel.patch`](docmodel.zh-CN.md) | 这个请求编号已用于另一次调用。 |
| `reworded` | [`decision.conclude`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.correct`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.object`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.propose`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.reword`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.vote`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `rights-unknown` | [`split.continue-move`](split.zh-CN.md) | 还不知道你能修改哪些文件夹，请稍候再试。 |
| `rights-unknown` | [`split.copy`](split.zh-CN.md) | 还不知道你能修改哪些文件夹，请稍候再试。 |
| `rights-unknown` | [`split.move`](split.zh-CN.md) | 还不知道你能修改哪些文件夹，请稍候再试。 |
| `rights-unknown` | [`split.undo-last`](split.zh-CN.md) | 还不知道你能修改哪些文件夹，请稍候再试。 |
| `rights-unknown` | [`split.undo-move`](split.zh-CN.md) | 还不知道你能修改哪些文件夹，请稍候再试。 |
| `rule` | [`agent.create-request`](agent.zh-CN.md) | 你的设置不允许这样请求 |
| `rule` | [`agent.receive-request`](agent.zh-CN.md) | 你的设置不允许这样请求 |
| `rule` | [`agent.resume-request`](agent.zh-CN.md) | 你的设置不允许这样请求 |
| `rule` | [`agent.start-request`](agent.zh-CN.md) | 你的设置不允许这样请求 |
| `running` | [`property.continue-tidy`](property.zh-CN.md) | 正在整理，请稍候 |
| `running` | [`property.tidy`](property.zh-CN.md) | 正在整理，请稍候 |
| `running` | [`property.tidy-all`](property.zh-CN.md) | 正在整理，请稍候 |
| `running` | [`property.undo-tidy`](property.zh-CN.md) | 正在整理，请稍候 |
| `running` | [`transfer.start`](transfer.zh-CN.md) | 接管正在进行。 |
| `same` | [`cite.merge-references`](cite.zh-CN.md) | 请选两条不同的文献。 |
| `same` | [`compose.edit-through`](compose.zh-CN.md) | 它们已经在那里了。 |
| `same` | [`compose.join`](compose.zh-CN.md) | 它们已经在那里了。 |
| `same` | [`compose.move`](compose.zh-CN.md) | 它们已经在那里了。 |
| `same` | [`compose.show`](compose.zh-CN.md) | 它们已经在那里了。 |
| `same` | [`compose.split`](compose.zh-CN.md) | 它们已经在那里了。 |
| `same` | [`compose.take-out`](compose.zh-CN.md) | 它们已经在那里了。 |
| `same-option` | [`decision.correct`](decision.zh-CN.md) | 已经有这个选项 |
| `same-option` | [`decision.create`](decision.zh-CN.md) | 已经有这个选项 |
| `same-option` | [`decision.reword`](decision.zh-CN.md) | 已经有这个选项 |
| `same-option` | [`decision.update`](decision.zh-CN.md) | 已经有这个选项 |
| `save-failed` | [`layout.apply-team-layout`](layout.zh-CN.md) | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `save-failed` | [`layout.open-device-tabs`](layout.zh-CN.md) | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `save-failed` | [`layout.reset-sidebar-defaults`](layout.zh-CN.md) | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `save-failed` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `seat-empty` | [`review.reopen`](review.zh-CN.md) | 每个席位都要指定成员、小组或维护者来担任。 |
| `seat-empty` | [`review.submit`](review.zh-CN.md) | 每个席位都要指定成员、小组或维护者来担任。 |
| `seat-empty` | [`review.update`](review.zh-CN.md) | 每个席位都要指定成员、小组或维护者来担任。 |
| `seat-role` | [`review.reopen`](review.zh-CN.md) | 每个席位都要写名称。 |
| `seat-role` | [`review.submit`](review.zh-CN.md) | 每个席位都要写名称。 |
| `seat-role` | [`review.update`](review.zh-CN.md) | 每个席位都要写名称。 |
| `seats-solo` | [`review.reopen`](review.zh-CN.md) | 个人工作区不用席位。 |
| `seats-solo` | [`review.submit`](review.zh-CN.md) | 个人工作区不用席位。 |
| `seats-solo` | [`review.update`](review.zh-CN.md) | 个人工作区不用席位。 |
| `secret` | [`agent.start-part`](agent.zh-CN.md) | 这段文字里可能有密钥或登录凭据，不能交给 Swarm 子任务。 |
| `secret` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 回答中可能包含密钥或登录凭据，未写入团队对话。 |
| `secret` | [`memory.confirm`](memory.zh-CN.md) | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `secret` | [`memory.create`](memory.zh-CN.md) | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `secret` | [`memory.merge`](memory.zh-CN.md) | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `secret` | [`memory.rename-subject`](memory.zh-CN.md) | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `secret` | [`memory.replace`](memory.zh-CN.md) | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `secret` | [`memory.update`](memory.zh-CN.md) | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `self` | [`identity.link-records`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self` | [`identity.remove-device`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self` | [`identity.trust-device`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self` | [`identity.unlink-records`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self-review` | [`review.approve`](review.zh-CN.md) | 团队审阅不能由发起人自己审阅或通过；请选择其他审阅人。 |
| `self-review` | [`review.reopen`](review.zh-CN.md) | 团队审阅不能由发起人自己审阅或通过；请选择其他审阅人。 |
| `self-review` | [`review.send-back`](review.zh-CN.md) | 团队审阅不能由发起人自己审阅或通过；请选择其他审阅人。 |
| `self-review` | [`review.submit`](review.zh-CN.md) | 团队审阅不能由发起人自己审阅或通过；请选择其他审阅人。 |
| `self-review` | [`review.update`](review.zh-CN.md) | 团队审阅不能由发起人自己审阅或通过；请选择其他审阅人。 |
| `sent` | [`mention.ask`](mention.zh-CN.md) | 这段内容已经发出，没有再次请求 Agent |
| `sent` | [`mention.store-sending`](mention.zh-CN.md) | 这段内容已经发出，没有再次请求 Agent |
| `separation` | [`flow.approve`](flow.zh-CN.md) | 做这件事的人不能批准这一步 |
| `separation` | [`flow.send-back`](flow.zh-CN.md) | 做这件事的人不能批准这一步 |
| `several` | [`template.create-note`](template.zh-CN.md) | 有几个同名模板，请写路径。 |
| `several` | [`template.insert`](template.zh-CN.md) | 有几个同名模板，请写路径。 |
| `shallow` | [`guard.found-team`](guard.zh-CN.md) | 这台电脑只有部分 Git 历史，无法核对。请先拉取完整历史。 |
| `shape` | [`identity.create-group`](identity.zh-CN.md) | 名字用 1 到 60 个字，以字母、汉字或数字开头；中间可以有空格、点、下划线和连字符，不以空格或点结尾。 |
| `shape` | [`identity.create-member`](identity.zh-CN.md) | 名字用 1 到 60 个字，以字母、汉字或数字开头；中间可以有空格、点、下划线和连字符，不以空格或点结尾。 |
| `shape` | [`identity.join`](identity.zh-CN.md) | 名字用 1 到 60 个字，以字母、汉字或数字开头；中间可以有空格、点、下划线和连字符，不以空格或点结尾。 |
| `shape` | [`identity.update-group`](identity.zh-CN.md) | 名字用 1 到 60 个字，以字母、汉字或数字开头；中间可以有空格、点、下划线和连字符，不以空格或点结尾。 |
| `shape` | [`identity.update-member`](identity.zh-CN.md) | 名字用 1 到 60 个字，以字母、汉字或数字开头；中间可以有空格、点、下划线和连字符，不以空格或点结尾。 |
| `signed-out` | [`forge.publish-note`](forge.zh-CN.md) | 请先连接 GitHub。 |
| `solo` | [`transfer.check-format`](transfer.zh-CN.md) | 个人仓库没有团队决策格式。 |
| `span` | [`calendar.list`](calendar.zh-CN.md) | 结束日期不能早于开始日期，一次最多查看 400 天。 |
| `spills` | [`docmodel.patch`](docmodel.zh-CN.md) | 这样修改会影响没有指定的块。 |
| `stale` | [`anchor.move`](anchor.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`anchor.remove`](anchor.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`comment.add-passage`](comment.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`comment.create`](comment.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`comment.get`](comment.zh-CN.md) | 翻页位置已失效，请不带 after 从头重新获取。 |
| `stale` | [`comment.list`](comment.zh-CN.md) | 翻页位置已失效，请不带 after 从头重新获取。 |
| `stale` | [`docmodel.get`](docmodel.zh-CN.md) | 读第一页之后笔记已有修改。 |
| `stale` | [`guard.deletions`](guard.zh-CN.md) | 待确认的删除已变化，请重新核对。 |
| `stale` | [`message.list`](message.zh-CN.md) | 分页位置已失效，请重新从头列出消息 |
| `stale` | [`metrics.page-set`](metrics.zh-CN.md) | 这个页面刚被别人改过，请重新打开后再保存。 |
| `stale` | [`store.erase`](store.zh-CN.md) | 预览之后内容已有修改，请重新核对后再彻底抹除。 |
| `stale` | [`store.schedule-erase`](store.zh-CN.md) | 预览之后内容已有修改，请重新核对后再彻底抹除。 |
| `stale` | [`sync.resolve-conflict`](sync.zh-CN.md) | 这段内容已变，请重新核对后再选择。 |
| `stale` | [`system.clean-device`](system.zh-CN.md) | 记录有变或不完整，已停止重建。 |
| `stale` | [`system.clean-shared`](system.zh-CN.md) | 预览已失效。请重新查看文件。 |
| `stale` | [`system.inspect-shared`](system.zh-CN.md) | 预览已失效。请重新查看文件。 |
| `stays-here` | [`forge.create-comment`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.create-issue`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.merge-pull`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.publish-note`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.react`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.resolve-thread`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.review-pull`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `stays-here` | [`forge.update-item`](forge.zh-CN.md) | 只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。 |
| `step-changed` | [`task.edit-description`](task.zh-CN.md) | 找不到唯一对应的清单行 |
| `step-changed` | [`task.split`](task.zh-CN.md) | 找不到唯一对应的清单行 |
| `stopped` | [`model.reserve-request`](model.zh-CN.md) | 这次请求已经发送过，不会再发一次。 |
| `stored` | [`mention.ask`](mention.zh-CN.md) | 这次发送已经存下，内容不能再改 |
| `stored` | [`mention.store-sending`](mention.zh-CN.md) | 这次发送已经存下，内容不能再改 |
| `successor` | [`guard.hand-over-maintainers`](guard.zh-CN.md) | 请从保留的维护者中指定一位超级管理员。 |
| `sync-pending` | [`transfer.start`](transfer.zh-CN.md) | 旧版的文件还没有同步完，完成后再试。 |
| `taken` | [`alphaino.create-question`](alphaino.zh-CN.md) | 这个编号下已有另一条内容，这次没有写入；你的文字还在 |
| `taken` | [`anchor.create`](anchor.zh-CN.md) | 这个编号下已有另一处原文 |
| `taken` | [`board.create-view`](board.zh-CN.md) | 已有这个名称的视图 |
| `taken` | [`board.update-view`](board.zh-CN.md) | 已有这个名称的视图 |
| `taken` | [`comment.create`](comment.zh-CN.md) | 这个编号下已有另一条评论，这次没有写入；你的文字还在 |
| `taken` | [`comment.reply`](comment.zh-CN.md) | 这个编号下已有另一条评论，这次没有写入；你的文字还在 |
| `taken` | [`document.create`](document.zh-CN.md) | 这个文件夹里已有同名笔记。 |
| `taken` | [`identity.create-group`](identity.zh-CN.md) | 另一位成员现在或以前用这个名字，请换一个。 |
| `taken` | [`identity.create-member`](identity.zh-CN.md) | 另一位成员现在或以前用这个名字，请换一个。 |
| `taken` | [`identity.join`](identity.zh-CN.md) | 另一位成员现在或以前用这个名字，请换一个。 |
| `taken` | [`identity.link-records`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.remove-device`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.trust-device`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.unlink-records`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.update-group`](identity.zh-CN.md) | 另一位成员现在或以前用这个名字，请换一个。 |
| `taken` | [`identity.update-member`](identity.zh-CN.md) | 另一位成员现在或以前用这个名字，请换一个。 |
| `taken` | [`message.create`](message.zh-CN.md) | 这次发送已经有一条内容不同的消息，这次没有写入 |
| `taken` | [`task.create`](task.zh-CN.md) | 这处提及已对应另一个你无法查看的任务。 |
| `taken` | [`tool.create-access`](tool.zh-CN.md) | 已有同名的程序 |
| `task-changed` | [`decision.apply`](decision.zh-CN.md) | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `task-changed` | [`decision.conclude`](decision.zh-CN.md) | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `task-changed` | [`decision.propose`](decision.zh-CN.md) | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `tasks` | [`template.create-note`](template.zh-CN.md) | 笔记已写好，任务没有创建。再试一次只补上任务。 |
| `tasks` | [`template.insert`](template.zh-CN.md) | 笔记已写好，任务没有创建。再试一次只补上任务。 |
| `team-only` | [`board.create-member-note`](board.zh-CN.md) | 成员任务笔记仅在团队空间中可用 |
| `team-only` | [`message.ask-people`](message.zh-CN.md) | 这项功能仅在团队空间可用 |
| `team-only` | [`message.confirm-co-sender`](message.zh-CN.md) | 这项功能仅在团队空间可用 |
| `team-only` | [`message.create`](message.zh-CN.md) | 这项功能仅在团队空间可用 |
| `team-only` | [`message.end-waiting`](message.zh-CN.md) | 这项功能仅在团队空间可用 |
| `team-only` | [`message.got-it`](message.zh-CN.md) | 这项功能仅在团队空间可用 |
| `terms` | [`mention.ask`](mention.zh-CN.md) | 按下时还没有显示当前的模型、账号和去向，所以没有发送。请看过后再发送 |
| `theirs` | [`identity.take-folder`](identity.zh-CN.md) | 这是另一位成员的文件夹。 |
| `title` | [`template.create-note`](template.zh-CN.md) | 请给新笔记写标题。 |
| `titled` | [`card.update`](card.zh-CN.md) | 这个链接已有自己的标题，所以没有修改。 |
| `today` | [`board.create-view`](board.zh-CN.md) | “今天”是单独的一页，不能存成视图；请用列表、表格或分列 |
| `today` | [`board.update-view`](board.zh-CN.md) | “今天”是单独的一页，不能存成视图；请用列表、表格或分列 |
| `too-deep` | [`task.create`](task.zh-CN.md) | 最多八层 |
| `too-deep` | [`task.move`](task.zh-CN.md) | 最多八层 |
| `too-deep` | [`task.split`](task.zh-CN.md) | 最多八层 |
| `too-large` | [`history.get-version`](history.zh-CN.md) | 这篇笔记超过 1 MB，无法显示或恢复这个版本。 |
| `too-large` | [`history.restore`](history.zh-CN.md) | 这篇笔记超过 1 MB，无法显示或恢复这个版本。 |
| `too-large` | [`search.list-excerpts`](search.zh-CN.md) | 这个文件太大，无法读取 |
| `too-long` | [`agent.create-request`](agent.zh-CN.md) | 内容太长，Agent 无法处理 |
| `too-long` | [`agent.receive-request`](agent.zh-CN.md) | 内容太长，Agent 无法处理 |
| `too-long` | [`agent.resume-request`](agent.zh-CN.md) | 内容太长，Agent 无法处理 |
| `too-long` | [`agent.start-request`](agent.zh-CN.md) | 内容太长，Agent 无法处理 |
| `too-long` | [`forge.publish-note`](forge.zh-CN.md) | 议题最多容纳 65536 个字符，请改为拉取请求。 |
| `too-loose` | [`review.reopen`](review.zh-CN.md) | 团队要求每个人都通过。 |
| `too-loose` | [`review.submit`](review.zh-CN.md) | 团队要求每个人都通过。 |
| `too-loose` | [`review.update`](review.zh-CN.md) | 团队要求每个人都通过。 |
| `too-many` | [`auth.create-account`](auth.zh-CN.md) | 账号太多了，请先移除不用的。 |
| `too-many` | [`comment.add-passage`](comment.zh-CN.md) | 一段讨论最多指向 20 处原文 |
| `too-many` | [`comment.create`](comment.zh-CN.md) | 一段讨论最多指向 20 处原文 |
| `too-many` | [`memory.check-forget`](memory.zh-CN.md) | 派生的记忆太多。请先选中其中一部分总结，分次忘掉。 |
| `too-many` | [`memory.forget`](memory.zh-CN.md) | 派生的记忆太多。请先选中其中一部分总结，分次忘掉。 |
| `too-many` | [`mention.resend`](mention.zh-CN.md) | 一条评论里放不下这些名字，尚未发送。 |
| `too-many` | [`message.create`](message.zh-CN.md) | 一条消息最多写给 50 个收件人 |
| `too-many` | [`model.create-server`](model.zh-CN.md) | 模型服务太多了，请先移除不用的。 |
| `too-many` | [`project.connect`](project.zh-CN.md) | 一个项目最多 50 个文件夹 |
| `too-many` | [`project.create`](project.zh-CN.md) | 一个项目最多 50 个文件夹 |
| `too-many` | [`project.open-new`](project.zh-CN.md) | 一个项目最多 50 个文件夹 |
| `too-many` | [`review.reopen`](review.zh-CN.md) | 请减少审阅人数。 |
| `too-many` | [`review.submit`](review.zh-CN.md) | 请减少审阅人数。 |
| `too-many` | [`review.update`](review.zh-CN.md) | 请减少审阅人数。 |
| `too-many` | [`store.erase`](store.zh-CN.md) | 一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。 |
| `too-many` | [`store.erase-preview`](store.zh-CN.md) | 一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。 |
| `too-many` | [`store.open-erase`](store.zh-CN.md) | 一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。 |
| `too-many` | [`tool.create-access`](tool.zh-CN.md) | 最多连接 20 个程序，请先断开不用的 |
| `too-many-senders` | [`message.create`](message.zh-CN.md) | 一条消息最多添加 9 位共同发送者（含发件人共 10 位） |
| `too-much` | [`memory.merge`](memory.zh-CN.md) | 合起来超过了一条记忆能放下的归类、来源或说明，请少合几条，或先用 memory.get 读完再把说明写短 |
| `too-slow` | [`search.find`](search.zh-CN.md) | 这个正则表达式算得太久，已经停止 |
| `trusted` | [`identity.link-records`](identity.zh-CN.md) | 这台设备仍受信任，不能标为不是我写的；请移除它。 |
| `trusted` | [`identity.remove-device`](identity.zh-CN.md) | 这台设备仍受信任，不能标为不是我写的；请移除它。 |
| `trusted` | [`identity.trust-device`](identity.zh-CN.md) | 这台设备仍受信任，不能标为不是我写的；请移除它。 |
| `trusted` | [`identity.unlink-records`](identity.zh-CN.md) | 这台设备仍受信任，不能标为不是我写的；请移除它。 |
| `two-options` | [`decision.create`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `two-options` | [`decision.reopen`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `two-options` | [`decision.reword`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `two-options` | [`decision.start`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `two-versions` | [`memory.confirm`](memory.zh-CN.md) | 这条记忆有两个版本，请先选定一个 |
| `two-versions` | [`memory.merge`](memory.zh-CN.md) | 这条记忆有两个版本，请先选定一个 |
| `two-versions` | [`memory.replace`](memory.zh-CN.md) | 这条记忆有两个版本，请先选定一个 |
| `two-versions` | [`memory.share`](memory.zh-CN.md) | 这条记忆有两个版本，请先选定一个 |
| `two-versions` | [`memory.unshare`](memory.zh-CN.md) | 这条记忆有两个版本，请先选定一个 |
| `two-versions` | [`memory.update`](memory.zh-CN.md) | 这条记忆有两个版本，请先选定一个 |
| `unavailable` | [`access.protect`](access.zh-CN.md) | 已经是这样了。 |
| `unavailable` | [`agent.create-request`](agent.zh-CN.md) | Agent 现在无法在这里工作，没有向它发出任何内容 |
| `unavailable` | [`agent.receive-request`](agent.zh-CN.md) | Agent 现在无法在这里工作，没有向它发出任何内容 |
| `unavailable` | [`agent.resume-request`](agent.zh-CN.md) | Agent 现在无法在这里工作，没有向它发出任何内容 |
| `unavailable` | [`agent.start-request`](agent.zh-CN.md) | Agent 现在无法在这里工作，没有向它发出任何内容 |
| `unavailable` | [`mention.ask`](mention.zh-CN.md) | 无法请求该 Agent |
| `unbounded` | [`agent.start-part`](agent.zh-CN.md) | 这个程序的权限无法限制在 Orbit 操作内，因此只为本人只读回答，不能替他人执行。 |
| `uncertain` | [`agent.confirm-answer`](agent.zh-CN.md) | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `uncertain` | [`agent.drop-answer`](agent.zh-CN.md) | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `uncertain` | [`agent.place-answer`](agent.zh-CN.md) | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `unchecked` | [`guard.found-team`](guard.zh-CN.md) | 无法核对 Git 历史，因此没有建立团队空间。请稍后重试。 |
| `unclear` | [`access.confirm-people`](access.zh-CN.md) | 有人尚未识别或重名。请先核对身份，再确认权限。 |
| `unclear` | [`property.credit`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.hand-over`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.tidy`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.update`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.update-people`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unconfirmed` | [`forge.publish-note`](forge.zh-CN.md) | 发布位置由非维护者改过，先由维护者确认。 |
| `unconfirmed` | [`project.get-destination`](project.zh-CN.md) | 项目文件夹、仓库、分支或发布路径尚未核实。请维护者确认发布位置。 |
| `undo-uncertain` | [`agent.confirm-answer`](agent.zh-CN.md) | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `undo-uncertain` | [`agent.drop-answer`](agent.zh-CN.md) | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `undo-uncertain` | [`agent.place-answer`](agent.zh-CN.md) | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `unknown` | [`flow.create`](flow.zh-CN.md) | 这件事不能触发自动化 |
| `unknown` | [`flow.turn-on`](flow.zh-CN.md) | 这件事不能触发自动化 |
| `unknown` | [`identity.link-records`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.remove-device`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.renew-device`](identity.zh-CN.md) | 这台设备上找不到这位作者。 |
| `unknown` | [`identity.trust-device`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.unlink-records`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.update-agent`](identity.zh-CN.md) | 请先给它一个名字 |
| `unknown-author` | [`comment.delete`](comment.zh-CN.md) | 作者不明的评论目前还不能删除或恢复 |
| `unknown-author` | [`comment.delete-thread`](comment.zh-CN.md) | 作者不明的评论目前还不能删除或恢复 |
| `unknown-author` | [`comment.restore`](comment.zh-CN.md) | 作者不明的评论目前还不能删除或恢复 |
| `unknown-author` | [`comment.update`](comment.zh-CN.md) | 作者不明的评论不能修改，可以回复它 |
| `unknown-candidate` | [`guard.pin-signers`](guard.zh-CN.md) | 找不到对应的密钥候选版本，请刷新后重试。 |
| `unknown-group` | [`review.reopen`](review.zh-CN.md) | 找不到这个小组。 |
| `unknown-group` | [`review.submit`](review.zh-CN.md) | 找不到这个小组。 |
| `unknown-group` | [`review.update`](review.zh-CN.md) | 找不到这个小组。 |
| `unknown-kind` | [`search.find`](search.zh-CN.md) | 没有这种类型，或者它的模块没有启用 |
| `unknown-person` | [`guard.hand-over-maintainers`](guard.zh-CN.md) | 名单中包含未识别的成员，请先确认其身份。 |
| `unknown-person` | [`project.set-people`](project.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`review.hand-in`](review.zh-CN.md) | 找不到这位成员，或他已离开团队。 |
| `unknown-person` | [`review.reopen`](review.zh-CN.md) | 找不到这位成员，或他已离开团队。 |
| `unknown-person` | [`review.submit`](review.zh-CN.md) | 找不到这位成员，或他已离开团队。 |
| `unknown-person` | [`review.update`](review.zh-CN.md) | 找不到这位成员，或他已离开团队。 |
| `unknown-person` | [`task.assign`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.create`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.set-acceptor`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.set-permission`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.split`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unnamed` | [`board.create-view`](board.zh-CN.md) | 请写名称 |
| `unnamed` | [`board.update-view`](board.zh-CN.md) | 请写名称 |
| `unnamed` | [`graph.create-canvas`](graph.zh-CN.md) | 请写名称 |
| `unnamed` | [`metrics.page-set`](metrics.zh-CN.md) | 请写页面名称。 |
| `unplaced` | [`agent.confirm-answer`](agent.zh-CN.md) | 没有写入，回答仍为你保留 |
| `unplaced` | [`agent.drop-answer`](agent.zh-CN.md) | 没有写入，回答仍为你保留 |
| `unplaced` | [`agent.place-answer`](agent.zh-CN.md) | 没有写入，回答仍为你保留 |
| `unproven` | [`anchor.move`](anchor.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unproven` | [`anchor.remove`](anchor.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unproven` | [`comment.add-passage`](comment.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unproven` | [`comment.create`](comment.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unreachable` | [`guard.found-team`](guard.zh-CN.md) | 无法连接 Git 远程仓库。请检查网络和登录状态，然后重试。 |
| `unread` | [`memory.merge`](memory.zh-CN.md) | 这里有还没读过的说明。请先用 memory.get 读完，再交回它的 detailsDigest |
| `unread` | [`memory.update`](memory.zh-CN.md) | 这里有还没读过的说明。请先用 memory.get 读完，再交回它的 detailsDigest |
| `unread` | [`metrics.run-count`](metrics.zh-CN.md) | 暂时读不了 Git 历史，已有的数字保持不变。请稍后重试。 |
| `unread` | [`task.update`](task.zh-CN.md) | 说明超过了预览长度。替换全文前请先用 task.get-description 读取全文并传回 digest；添加或勾选步骤、修改一处文字请用 task.edit-description。 |
| `unreadable` | [`history.get-version`](history.zh-CN.md) | 暂时无法读取这个版本，请重试。 |
| `unreadable` | [`history.restore`](history.zh-CN.md) | 暂时无法读取这个版本，请重试。 |
| `unready` | [`model.choose`](model.zh-CN.md) | 模型目录现在读不到。 |
| `unready` | [`model.create-consent`](model.zh-CN.md) | 模型目录现在读不到。 |
| `unrelated` | [`decision.apply`](decision.zh-CN.md) | 请选择关联或等待这项决策的任务。 |
| `unrelated` | [`decision.conclude`](decision.zh-CN.md) | 请选择关联或等待这项决策的任务。 |
| `unrelated` | [`decision.propose`](decision.zh-CN.md) | 请选择关联或等待这项决策的任务。 |
| `unsafe` | [`export.copy-markdown`](export.zh-CN.md) | 无法确认导出内容可以分享，已停止导出。 |
| `unsafe` | [`export.get-markdown`](export.zh-CN.md) | 无法确认导出内容可以分享，已停止导出。 |
| `unsaved` | [`review.approve`](review.zh-CN.md) | 这篇笔记还有没保存的修改，请稍等再决定。 |
| `unsaved` | [`review.send-back`](review.zh-CN.md) | 这篇笔记还有没保存的修改，请稍等再决定。 |
| `unsaved-draft` | [`layout.apply-team-layout`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unsaved-draft` | [`layout.open-device-tabs`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unsaved-draft` | [`layout.reset-sidebar-defaults`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unsaved-draft` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unseen` | [`review.approve`](review.zh-CN.md) | 你还没有看过这一版，请先打开笔记。 |
| `unseen` | [`review.send-back`](review.zh-CN.md) | 你还没有看过这一版，请先打开笔记。 |
| `unsure` | [`component.add-row`](component.zh-CN.md) | 分不清是哪一张表了，什么也没有写。 |
| `unsure` | [`component.to-text`](component.zh-CN.md) | 分不清是哪一块了，什么也没有写。 |
| `unsure` | [`compose.edit-through`](compose.zh-CN.md) | 分不清是哪个块，什么也没有动。 |
| `unsure` | [`compose.join`](compose.zh-CN.md) | 分不清是哪个块，什么也没有动。 |
| `unsure` | [`compose.move`](compose.zh-CN.md) | 分不清是哪个块，什么也没有动。 |
| `unsure` | [`compose.show`](compose.zh-CN.md) | 分不清是哪个块，什么也没有动。 |
| `unsure` | [`compose.split`](compose.zh-CN.md) | 分不清是哪个块，什么也没有动。 |
| `unsure` | [`compose.take-out`](compose.zh-CN.md) | 分不清是哪个块，什么也没有动。 |
| `unsure` | [`docmodel.get`](docmodel.zh-CN.md) | 无法确定是哪个位置。 |
| `unsure` | [`docmodel.patch`](docmodel.zh-CN.md) | 无法确定是哪个块。 |
| `unsure` | [`forge.create-comment`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.create-issue`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.merge-pull`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.publish-note`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.react`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.resolve-thread`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.review-pull`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`forge.update-item`](forge.zh-CN.md) | GitHub 没有答复，无法确定是否已经完成。再试时会先核对。 |
| `unsure` | [`mention.ask`](mention.zh-CN.md) | 还在确认之前的发送结果，请稍后再试 |
| `unsure` | [`mention.delete-sending`](mention.zh-CN.md) | 还在确认之前的发送结果，请稍后再试 |
| `unsure` | [`mention.store-sending`](mention.zh-CN.md) | 还在确认之前的发送结果，请稍后再试 |
| `untitled` | [`cite.create-reference`](cite.zh-CN.md) | 请写标题。 |
| `untitled` | [`cite.update-reference`](cite.zh-CN.md) | 请写标题。 |
| `untitled` | [`decision.correct`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`decision.create`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`decision.reword`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`decision.update`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`task.create`](task.zh-CN.md) | 请写标题 |
| `untitled` | [`task.split`](task.zh-CN.md) | 请写标题 |
| `untitled` | [`task.update`](task.zh-CN.md) | 请写标题 |
| `unverified` | [`guard.approve-build`](guard.zh-CN.md) | 这台设备尚未验证维护者身份，无法批准插件构建。 |
| `unverified` | [`guard.hand-over-maintainers`](guard.zh-CN.md) | 这台设备尚未验证当前维护者名单，请先完成验证。 |
| `unverified` | [`guard.update-protection`](guard.zh-CN.md) | 这台设备尚未验证维护者身份，无法修改保护规则。 |
| `username` | [`identity.create-member`](identity.zh-CN.md) | GitHub 用户名只有字母、数字和单个连字符。 |
| `voting-rules` | [`decision.create`](decision.zh-CN.md) | 请检查投票人和投票规则。 |
| `voting-rules` | [`decision.set-tie-breaker`](decision.zh-CN.md) | 请检查投票人和投票规则。 |
| `wait` | [`cite.list-candidates`](cite.zh-CN.md) | 对方要求稍后再查。 |
| `waiting` | [`sync.resolve-conflict`](sync.zh-CN.md) | 另一版尚未到达。在此之前请保留两个文件。 |
| `waiting` | [`task.create`](task.zh-CN.md) | 任务还在等待 |
| `waiting` | [`task.split`](task.zh-CN.md) | 任务还在等待 |
| `waiting` | [`task.update`](task.zh-CN.md) | 任务还在等待 |
| `words` | [`cite.add-citation`](cite.zh-CN.md) | 这段文字在块中没有恰好出现一次。 |
| `words` | [`docmodel.patch`](docmodel.zh-CN.md) | 要改的文字在块中没有恰好出现一次。 |
| `wrong` | [`component.to-text`](component.zh-CN.md) | 这一块有错误，先改好再转成文字。 |
| `wrong-account` | [`decision.restore-draft`](decision.zh-CN.md) | 请切回写下这份草稿的账号再恢复。 |
| `wrong-time` | [`inbox.update`](inbox.zh-CN.md) | 稍后提醒时间不能超过 30 天后 |
