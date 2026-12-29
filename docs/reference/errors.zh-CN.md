# 错误码

[English](errors.md) | 简体中文 | [参考索引](README.zh-CN.md)

内核与各模块操作声明的错误码与拒绝码。内核中尚未声明双语说明的错误码留空，不作猜测。

## 内核错误码

| 错误码 | 说明 | 同时声明的操作数 |
| --- | --- | ---: |
| `ask-first` | — | 0 |
| `cancelled` | — | 0 |
| `changed` | — | 14 |
| `conflict` | 请先处理相互冲突的内容，再确认这条记录。 | 1 |
| `deleted` | — | 8 |
| `failed` | Orbit 无法保存此私密文件。 | 1 |
| `forbidden` | 无法检查权限 | 1 |
| `full` | 这台设备的存储空间不足，无法保存此文件。请腾出空间后重试。 | 1 |
| `incomplete` | 这条记录尚不完整，请等缺失的内容到达后再决定。 | 0 |
| `invalid` | 需要文件字节数据。 | 2 |
| `loop` | — | 0 |
| `missing` | 找不到这条记录。 | 10 |
| `not-allowed` | 有多项任务正在运行，请在其中一项结束后重试。 | 9 |
| `not-saved` | — | 0 |
| `off` | Orbit 暂时无法核实哪些内容可以共享。 | 3 |
| `on-its-way` | — | 5 |
| `over` | 本次操作已结束。 | 13 |
| `person` | — | 0 |
| `person-only` | — | 5 |
| `plan-changed` | 方案已变更或过期，请重新确认。 | 0 |
| `private` | Orbit 无法重新核实访问权限。请直接修改记录，不要撤销此操作。 | 16 |
| `read-only` | — | 0 |
| `reused` | — | 2 |
| `stale` | — | 7 |
| `stopped` | — | 1 |
| `too-large` | 此文件超过 20 MB，无法附加。 | 0 |
| `too-long` | — | 1 |
| `too-many` | — | 3 |
| `uncertain` | 操作可能已经完成，请在重试前检查。 | 3 |
| `unknown` | — | 5 |
| `unreadable` | 此字段由新版 Orbit 写入，请更新后先阅读内容再决定。 | 0 |
| `unseen` | — | 0 |

## 操作拒绝码

| 错误码 | 操作 | 说明 |
| --- | --- | --- |
| `already-approved` | [`review.submit`](review.zh-CN.md) | 当前版本已经通过，无需重复发起；如需再次审阅请由本人重新打开。 |
| `already-submitted` | [`task.submit`](task.zh-CN.md) | 任务已在等待验收，这份说明没有保存。请先退回，再重新提交。 |
| `answer-full` | [`model.reserve-request`](model.zh-CN.md) | 这个回答已经用完了一次回答的 Token 上限。 |
| `archived` | [`board.move-card`](board.zh-CN.md) | 它已归档，请先取回 |
| `archived` | [`decision.conclude`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `archived` | [`decision.propose`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `archived` | [`decision.reopen`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `archived` | [`decision.update`](decision.zh-CN.md) | 请先从归档恢复这条决策。 |
| `at-work` | [`alphaino.delete-chat`](alphaino.zh-CN.md) | AlphainO 还在这段对话里工作，请先停止 |
| `ballots-cast` | [`decision.correct`](decision.zh-CN.md) | 已经有人投票。请说明只是更正，还是换了问题重新投。 |
| `being-undone` | [`agent.confirm-answer`](agent.zh-CN.md) | 这个回答正在撤销 |
| `being-undone` | [`agent.drop-answer`](agent.zh-CN.md) | 这个回答正在撤销 |
| `being-undone` | [`agent.place-answer`](agent.zh-CN.md) | 这个回答正在撤销 |
| `being-written` | [`agent.confirm-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `being-written` | [`agent.drop-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `being-written` | [`agent.place-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `being-written` | [`agent.view-answer`](agent.zh-CN.md) | 这个回答正在写入 |
| `broken` | [`docmodel.patch`](docmodel.zh-CN.md) | 这段文字会破坏笔记的结构。 |
| `busy` | [`docmodel.get`](docmodel.zh-CN.md) | 暂时无法读取这篇笔记。 |
| `busy` | [`docmodel.patch`](docmodel.zh-CN.md) | 暂时无法修改这篇笔记。 |
| `changed` | [`decision.apply`](decision.zh-CN.md) | 记录已变，请核对后再确认。 |
| `changed` | [`decision.object`](decision.zh-CN.md) | 记录已变，请核对后再确认。 |
| `changed` | [`decision.propose`](decision.zh-CN.md) | 记录已变，请核对后再确认。 |
| `changed` | [`docmodel.patch`](docmodel.zh-CN.md) | 读取之后这个块已有修改。 |
| `changed` | [`model.create-consent`](model.zh-CN.md) | 去向、账号、密钥或价格刚刚变了，请再看一遍。 |
| `changed` | [`property.continue-tidy`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.hand-over`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.tidy`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.tidy-all`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.undo-tidy`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.update`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`property.update-people`](property.zh-CN.md) | 这篇笔记刚有修改，请再试一次 |
| `changed` | [`review.approve`](review.zh-CN.md) | 你查看之后这篇笔记又改过了，请先看修改内容再决定。 |
| `changed` | [`review.send-back`](review.zh-CN.md) | 你查看之后这篇笔记又改过了，请先看修改内容再决定。 |
| `changed-since-seen` | [`layout.delete-team-layout`](layout.zh-CN.md) | 该团队布局方案已变化，与预期删除的内容不一致。 |
| `character` | [`document.create`](document.zh-CN.md) | 标题里不能有 \ / : * ? " < > \|，它们在部分设备上无法用于文件名。 |
| `circle` | [`decision.update`](decision.zh-CN.md) | 决策不能取代自己 |
| `circle` | [`task.create`](task.zh-CN.md) | 这样任务会等待自己 |
| `circle` | [`task.move`](task.zh-CN.md) | 这样任务会等待自己 |
| `circle` | [`task.split`](task.zh-CN.md) | 这样任务会等待自己 |
| `circle` | [`task.update`](task.zh-CN.md) | 这样任务会等待自己 |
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
| `conflict` | [`docmodel.patch`](docmodel.zh-CN.md) | 无法确定之前那次是否已经写入。 |
| `cut` | [`docmodel.patch`](docmodel.zh-CN.md) | 只显示了这个块或章节的一部分。请用 docmodel.get 单独读取并调大 budget，或用 words 只修改已读到的文字。 |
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
| `deleted` | [`comment.get`](comment.zh-CN.md) | 已删除 |
| `deleted` | [`review.approve`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.reopen`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.revise`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.send-back`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `deleted` | [`review.submit`](review.zh-CN.md) | 这篇笔记已删除，无法继续审阅。 |
| `drag-in-progress` | [`layout.apply-team-layout`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `drag-in-progress` | [`layout.open-device-tabs`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `drag-in-progress` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 正在拖放中，请松手后再切换布局。 |
| `empty` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 还没有写内容 |
| `empty` | [`alphaino.create-question`](alphaino.zh-CN.md) | 还没有写内容 |
| `empty` | [`alphaino.update-chat`](alphaino.zh-CN.md) | 标题不能为空 |
| `empty` | [`comment.create`](comment.zh-CN.md) | 还没有写内容 |
| `empty` | [`comment.reply`](comment.zh-CN.md) | 还没有写内容 |
| `empty` | [`document.create`](document.zh-CN.md) | 请输入标题。 |
| `ending` | [`document.create`](document.zh-CN.md) | 标题不能以句点或空格结尾，Windows 不支持。 |
| `failed` | [`ui.set-look`](ui.zh-CN.md) | 文件写不进去，或 Obsidian 没有换上主题。什么都没有改变。 |
| `folder` | [`review.approve`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.open`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.reopen`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.revise`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.send-back`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `folder` | [`review.submit`](review.zh-CN.md) | 只能审阅笔记文件，不能审阅文件夹。 |
| `forbidden` | [`identity.renew-device`](identity.zh-CN.md) | 这台设备暂时不能换人使用。 |
| `former-name` | [`project.create`](project.zh-CN.md) | 有项目以前叫这个名称 |
| `full` | [`editor.set-draft`](editor.zh-CN.md) | 这台设备上的草稿已经存满。 |
| `ghost-leaf` | [`layout.publish-team-layout`](layout.zh-CN.md) | 侧边栏包含未加载完成的占位标签页，请稍后再发布。 |
| `gone` | [`auth.check-account`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`auth.delete-account`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`auth.finish-removal`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`auth.update-account`](auth.zh-CN.md) | 这台设备上没有这个账号了。 |
| `gone` | [`docmodel.get`](docmodel.zh-CN.md) | 笔记中已没有这个位置。 |
| `gone` | [`docmodel.patch`](docmodel.zh-CN.md) | 笔记中已没有这个块。 |
| `gone` | [`identity.link-records`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`identity.remove-device`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`identity.trust-device`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`identity.unlink-records`](identity.zh-CN.md) | 这台设备已经移除，不能恢复；请在那台设备上重新开始，它会得到新的核对码 |
| `gone` | [`model.choose`](model.zh-CN.md) | 这个模型不在目录里。 |
| `gone` | [`model.choose-account`](model.zh-CN.md) | 这台设备上没有这个账号了。 |
| `hidden` | [`task.create`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `hidden` | [`task.move`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `hidden` | [`task.split`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `hidden` | [`task.update`](task.zh-CN.md) | 仅自己可见的任务不能成为团队任务的一部分或前置 |
| `invalid` | [`docmodel.patch`](docmodel.zh-CN.md) | 有一处修改缺少内容或写错。 |
| `invalid` | [`mention.store-sending`](mention.zh-CN.md) | 请求与它的摘要不符 |
| `invalid-entry` | [`layout.set-startup-views`](layout.zh-CN.md) | 启动列表包含无效的视图名或路径。 |
| `late` | [`agent.stop-request`](agent.zh-CN.md) | 回答已经在写入，不能再停止 |
| `left` | [`property.continue-tidy`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.hand-over`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.tidy`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.tidy-all`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.undo-tidy`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.update`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left` | [`property.update-people`](property.zh-CN.md) | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `left-alone` | [`document.create`](document.zh-CN.md) | Orbit 不在这个文件夹里创建笔记。可以在设置中更改排除的文件夹。 |
| `level` | [`model.choose`](model.zh-CN.md) | 请选择这个模型提供的思考档位。 |
| `limit` | [`agent.create-request`](agent.zh-CN.md) | 已有一个请求在处理，或额度已用完 |
| `long` | [`document.create`](document.zh-CN.md) | 标题太长，请缩短。 |
| `look-again` | [`identity.confirm-device`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.link-records`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.remove-device`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.trust-device`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`identity.unlink-records`](identity.zh-CN.md) | 你的另一台设备说它已经不是你的了，请先看一看 |
| `look-again` | [`property.continue-tidy`](property.zh-CN.md) | 这次查看已失效，请重新查看 |
| `look-again` | [`property.list-changes`](property.zh-CN.md) | 这次查看已失效，请重新查看 |
| `look-again` | [`property.tidy-all`](property.zh-CN.md) | 这次查看已失效，请重新查看 |
| `look-again` | [`property.undo-tidy`](property.zh-CN.md) | 这次查看已失效，请重新查看 |
| `maintainer-only` | [`layout.set-startup-views`](layout.zh-CN.md) | 只有团队维护者可以修改团队推荐启动列表。 |
| `maintainers-only` | [`board.update-view`](board.zh-CN.md) | 团队先看到哪个视图由维护者决定，现在还没有维护者 |
| `managed` | [`docmodel.patch`](docmodel.zh-CN.md) | 这一部分由 Orbit 自行维护。 |
| `missing` | [`board.delete-own-view`](board.zh-CN.md) | 找不到这个视图 |
| `missing` | [`board.delete-view`](board.zh-CN.md) | 找不到这个视图 |
| `missing` | [`board.update-view`](board.zh-CN.md) | 找不到这个视图 |
| `missing` | [`comment.get`](comment.zh-CN.md) | 找不到这段讨论 |
| `missing` | [`decision.get`](decision.zh-CN.md) | 找不到这个决策 |
| `missing` | [`editor.delete-draft`](editor.zh-CN.md) | 这条草稿已不存在。 |
| `missing` | [`graph.explain`](graph.zh-CN.md) | 这项任务已不在这里 |
| `missing` | [`mention.open-name`](mention.zh-CN.md) | 这里找不到这个名字。 |
| `missing` | [`mention.show-place`](mention.zh-CN.md) | 找不到这段原文。 |
| `missing` | [`sync.status`](sync.zh-CN.md) | 找不到这个文件 |
| `missing-snapshot` | [`layout.open-device-tabs`](layout.zh-CN.md) | 找不到该设备的标签页记录。 |
| `missing-template` | [`layout.delete-team-layout`](layout.zh-CN.md) | 找不到要删除的团队布局方案。 |
| `month-limit` | [`model.reserve-request`](model.zh-CN.md) | 这次请求可能超出每月费用上限，所以没有发送。 |
| `moved` | [`agent.confirm-answer`](agent.zh-CN.md) | 你看过之后原文或回答又有变化，请看过现在的内容再决定 |
| `moved` | [`agent.drop-answer`](agent.zh-CN.md) | 你看过之后原文或回答又有变化，请看过现在的内容再决定 |
| `moved` | [`agent.place-answer`](agent.zh-CN.md) | 你看过之后原文或回答又有变化，请看过现在的内容再决定 |
| `multiple-offers` | [`layout.apply-team-layout`](layout.zh-CN.md) | 有多个并列的团队布局方案，请指定要应用哪一个。 |
| `name-is-key` | [`auth.create-account`](auth.zh-CN.md) | 名字里像是有一个密钥，名字会显示出来，请换一个。 |
| `name-is-key` | [`auth.update-account`](auth.zh-CN.md) | 名字里像是有一个密钥，名字会显示出来，请换一个。 |
| `name-taken` | [`auth.create-account`](auth.zh-CN.md) | 这家服务商已经有一个同名的账号，请换一个名字。 |
| `name-taken` | [`auth.update-account`](auth.zh-CN.md) | 这家服务商已经有一个同名的账号，请换一个名字。 |
| `name-taken` | [`project.create`](project.zh-CN.md) | 已有这个名称的项目 |
| `name-taken` | [`project.update`](project.zh-CN.md) | 已有这个名称的项目 |
| `needs-key` | [`comment.open-new`](comment.zh-CN.md) | 请先以 Agent 自己的身份登记笔记，再打开评论。 |
| `no-answer` | [`agent.confirm-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.drop-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.keep-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.place-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-answer` | [`agent.view-answer`](agent.zh-CN.md) | 这个回答已经写入，或已不在这台设备上 |
| `no-backup` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 没有可恢复的旧侧边栏备份。 |
| `no-block` | [`embed.get`](embed.zh-CN.md) | 这种条目没有实时块。 |
| `no-change` | [`board.move-card`](board.zh-CN.md) | 它已经在这里了 |
| `no-folder` | [`document.create`](document.zh-CN.md) | 没有这个文件夹。 |
| `no-home` | [`agent.create-request`](agent.zh-CN.md) | 这台设备上没有这个 Agent |
| `no-kind` | [`board.create-view`](board.zh-CN.md) | 没有启用能显示它的模块 |
| `no-kind` | [`board.list`](board.zh-CN.md) | 没有启用能显示它的模块 |
| `no-kind` | [`board.open`](board.zh-CN.md) | 没有启用能显示它的模块 |
| `no-name` | [`auth.create-account`](auth.zh-CN.md) | 请给账号起一个名字。 |
| `no-name` | [`auth.update-account`](auth.zh-CN.md) | 请给账号起一个名字。 |
| `no-note` | [`comment.open-new`](comment.zh-CN.md) | 先打开一篇笔记 |
| `no-note` | [`docmodel.get`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`docmodel.get-outline`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`docmodel.patch`](docmodel.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`embed.list`](embed.zh-CN.md) | 没有这篇笔记。 |
| `no-note` | [`property.continue-tidy`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.get`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.hand-over`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.tidy`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.tidy-all`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.undo-tidy`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.update`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`property.update-people`](property.zh-CN.md) | 没有这篇笔记 |
| `no-note` | [`review.approve`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.open`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.reopen`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.revise`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.send-back`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-note` | [`review.submit`](review.zh-CN.md) | 找不到这篇笔记。 |
| `no-notes` | [`export.open`](export.zh-CN.md) | 没有可导出的笔记。 |
| `no-option` | [`decision.conclude`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.correct`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.propose`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.reword`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.update`](decision.zh-CN.md) | 找不到这个选项 |
| `no-option` | [`decision.vote`](decision.zh-CN.md) | 找不到这个选项 |
| `no-own-words` | [`decision.vote`](decision.zh-CN.md) | 这次投票不能写别的答案 |
| `no-page` | [`detail.open-new`](detail.zh-CN.md) | 这个操作没有对应的详情页 |
| `no-passage` | [`comment.add-passage`](comment.zh-CN.md) | 所选的原文已不在这台设备上，请重新选择 |
| `no-passage` | [`comment.create`](comment.zh-CN.md) | 所选的原文已不在这台设备上，请重新选择 |
| `no-passage` | [`comment.set-selection`](comment.zh-CN.md) | 所选的原文已不在这台设备上，请重新选择 |
| `no-person` | [`property.hand-over`](property.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `no-person` | [`property.update-people`](property.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `no-place` | [`agent.confirm-answer`](agent.zh-CN.md) | 找不到可以写入的位置；你可以复制这段回答 |
| `no-place` | [`agent.drop-answer`](agent.zh-CN.md) | 找不到可以写入的位置；你可以复制这段回答 |
| `no-place` | [`agent.place-answer`](agent.zh-CN.md) | 找不到可以写入的位置；你可以复制这段回答 |
| `no-place` | [`board.list`](board.zh-CN.md) | 上一页最后的条目已不在这里，请从头再读 |
| `no-place` | [`detail.open-new`](detail.zh-CN.md) | 空白页上没有地方显示这些内容 |
| `no-properties` | [`property.continue-tidy`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.hand-over`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.tidy`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.tidy-all`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.undo-tidy`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.update`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-properties` | [`property.update-people`](property.zh-CN.md) | 这个工作空间设为不写笔记属性 |
| `no-reason` | [`review.send-back`](review.zh-CN.md) | 要求修改时请写明理由。 |
| `no-review` | [`review.reopen`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-review` | [`review.revise`](review.zh-CN.md) | 这篇笔记还没有审阅记录。 |
| `no-target` | [`review.approve`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.check`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.reopen`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.revise`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.send-back`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-target` | [`review.submit`](review.zh-CN.md) | 请指明哪篇笔记或哪条审阅。 |
| `no-template` | [`layout.apply-team-layout`](layout.zh-CN.md) | 团队尚未发布推荐侧边栏布局。 |
| `no-view` | [`board.list`](board.zh-CN.md) | 找不到这个视图 |
| `no-view` | [`board.open`](board.zh-CN.md) | 找不到这个视图 |
| `no-view` | [`detail.open`](detail.zh-CN.md) | 没有启用能打开它的模块 |
| `no-way-back` | [`property.continue-tidy`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `no-way-back` | [`property.tidy-all`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `no-way-back` | [`property.undo-tidy`](property.zh-CN.md) | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `not-a-voter` | [`decision.vote`](decision.zh-CN.md) | 这次投票没有请你参加 |
| `not-allowed` | [`agent.confirm-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`agent.drop-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`agent.keep-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`agent.place-answer`](agent.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`alphaino.keep-reading`](alphaino.zh-CN.md) | 只有 Orbit 自己可以这样记录 |
| `not-allowed` | [`logs.record-incident`](logs.zh-CN.md) | 只有 Orbit 程序本身可以写入日志记录。 |
| `not-allowed` | [`logs.record-run`](logs.zh-CN.md) | 只有 Orbit 程序本身可以写入日志记录。 |
| `not-allowed` | [`model.reserve-request`](model.zh-CN.md) | 只有 Orbit 自己在发送请求时记录用量。 |
| `not-allowed` | [`model.settle-request`](model.zh-CN.md) | 只有 Orbit 自己在发送请求时记录用量。 |
| `not-approved` | [`review.reopen`](review.zh-CN.md) | 只有已通过的笔记才能重新打开。 |
| `not-deleted` | [`alphaino.restore-chat`](alphaino.zh-CN.md) | 这段对话没有被删除 |
| `not-owner` | [`decision.apply`](decision.zh-CN.md) | 请由发起人操作。 |
| `not-repeating` | [`task.skip`](task.zh-CN.md) | 只有重复任务可以跳过一次。 |
| `not-seen` | [`anchor.set-seen`](anchor.zh-CN.md) | 这台设备没有看到这处修改 |
| `not-seen` | [`anchor.set-step`](anchor.zh-CN.md) | 这台设备没有看到这处修改 |
| `not-sent-back` | [`review.revise`](review.zh-CN.md) | 没有人要求修改这篇笔记，不能标为已修改。 |
| `not-shared` | [`board.create-view`](board.zh-CN.md) | 个人空间没有团队共享视图 |
| `not-shared` | [`layout.set-startup-views`](layout.zh-CN.md) | Orbit 还无法确认团队能看到这些笔记，所以没有保存团队的启动列表。 |
| `not-trusted` | [`agent.create-request`](agent.zh-CN.md) | 目前只能请求自己的 Agent |
| `not-trusted` | [`agent.stop-request`](agent.zh-CN.md) | 只有这台设备的本人可以停止请求 |
| `not-voting` | [`decision.apply`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.object`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.reopen`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.reword`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.update`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.vote`](decision.zh-CN.md) | 现在不能投票 |
| `not-voting` | [`decision.withdraw-vote`](decision.zh-CN.md) | 现在不能投票 |
| `not-yours` | [`alphaino.add-answer`](alphaino.zh-CN.md) | 只有处理这个请求的运行可以写它的回答 |
| `not-yours` | [`board.delete-own-view`](board.zh-CN.md) | 不能删除这个视图 |
| `not-yours` | [`board.delete-view`](board.zh-CN.md) | 不能删除这个视图 |
| `not-yours` | [`board.update-view`](board.zh-CN.md) | 不能修改这个视图，请另存为自己的副本 |
| `not-yours` | [`comment.delete`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `not-yours` | [`comment.delete-thread`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `not-yours` | [`comment.restore`](comment.zh-CN.md) | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `not-yours` | [`property.hand-over`](property.zh-CN.md) | 只有所有者或维护者可以转交这篇笔记 |
| `nothing-chosen` | [`decision.conclude`](decision.zh-CN.md) | 请选一个选项，或写下你的决定 |
| `nothing-chosen` | [`decision.propose`](decision.zh-CN.md) | 请选一个选项，或写下你的决定 |
| `nothing-chosen` | [`decision.vote`](decision.zh-CN.md) | 请选一个选项，或写下你的决定 |
| `nothing-to-undo` | [`property.undo-tidy`](property.zh-CN.md) | 没有可以撤销的整理 |
| `off` | [`task.create`](task.zh-CN.md) | 暂时不能保存私人任务，尚未写入。 |
| `off` | [`task.split`](task.zh-CN.md) | 暂时不能保存私人任务，尚未写入。 |
| `off` | [`ui.set-look`](ui.zh-CN.md) | 这个版本的 Obsidian 不让 Orbit 更换主题；要在它的设置里选。 |
| `old-record` | [`comment.delete`](comment.zh-CN.md) | 旧版本的评论记录目前还不能删除或恢复 |
| `old-record` | [`comment.delete-thread`](comment.zh-CN.md) | 旧版本的评论记录目前还不能删除或恢复 |
| `old-record` | [`comment.restore`](comment.zh-CN.md) | 旧版本的评论记录目前还不能删除或恢复 |
| `on-its-way` | [`review.approve`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.reopen`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.revise`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.send-back`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `on-its-way` | [`review.submit`](review.zh-CN.md) | 这篇笔记还在同步中，请稍后再试。 |
| `one-answer` | [`decision.vote`](decision.zh-CN.md) | 只能选一个 |
| `open` | [`mention.settle-sending`](mention.zh-CN.md) | 还有请求没有结果，不能清除 |
| `open-below` | [`task.finish`](task.zh-CN.md) | 请先查看还有哪些子任务未完成。 |
| `other-note` | [`anchor.create`](anchor.zh-CN.md) | 原文证据与目标笔记不一致 |
| `other-note` | [`anchor.move`](anchor.zh-CN.md) | 只能选择同一篇笔记里的原文 |
| `other-note` | [`comment.add-passage`](comment.zh-CN.md) | 一段讨论里的原文都要在同一篇笔记里 |
| `other-note` | [`comment.create`](comment.zh-CN.md) | 一段讨论里的原文都要在同一篇笔记里 |
| `other-note` | [`comment.set-selection`](comment.zh-CN.md) | 一段讨论里的原文都要在同一篇笔记里 |
| `other-passage` | [`comment.reply`](comment.zh-CN.md) | 这段讨论没有指向这处原文 |
| `other-person` | [`mention.settle-sending`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-person` | [`mention.store-sending`](mention.zh-CN.md) | 这属于另一个人，没有发给 Agent |
| `other-thread` | [`comment.open`](comment.zh-CN.md) | 这条评论不在这段讨论里 |
| `other-thread` | [`comment.reply`](comment.zh-CN.md) | 这条评论不在这段讨论里 |
| `outdated` | [`lifecycle.archive`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `outdated` | [`lifecycle.delete`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `outdated` | [`lifecycle.impact`](lifecycle.zh-CN.md) | 预览之后内容有变化，请重新查看。 |
| `over` | [`agent.create-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.move-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
| `over` | [`agent.settle-request`](agent.zh-CN.md) | 请求已撤回或已过期 |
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
| `overlap` | [`docmodel.patch`](docmodel.zh-CN.md) | 两处修改有重叠。 |
| `parent-archived` | [`task.restore`](task.zh-CN.md) | 上级任务“{parent}”已归档。请先取消归档，或请有权限的人恢复这项子任务。 |
| `parent-closed` | [`task.restore`](task.zh-CN.md) | 请先重新打开上级任务“{parent}”，或请有权限的人恢复这项子任务。 |
| `passage-not-found` | [`task.edit-description`](task.zh-CN.md) | 说明中没有恰好出现一次的对应文字 |
| `past` | [`decision.reopen`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.reword`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.start`](decision.zh-CN.md) | 截止时间已过 |
| `past` | [`decision.update`](decision.zh-CN.md) | 截止时间已过 |
| `person-only` | [`board.move-card`](board.zh-CN.md) | 移到已完成列属于完成或验收，只能由本人操作。 |
| `person-only` | [`comment.forget-selection`](comment.zh-CN.md) | 窗口中的选择只由人来定 |
| `person-only` | [`comment.set-selection`](comment.zh-CN.md) | 窗口中的选择只由人来定 |
| `person-only` | [`logs.clear-incidents`](logs.zh-CN.md) | 只有本人可以在窗口中清空本机错误日志。 |
| `person-only` | [`logs.clear-runs`](logs.zh-CN.md) | 只有本人可以在窗口中清空本机运行记录。 |
| `phone-unsupported` | [`layout.apply-team-layout`](layout.zh-CN.md) | 桌面侧边栏模板不应用于手机端。 |
| `private` | [`anchor.create`](anchor.zh-CN.md) | 私密笔记暂时不能记下原文，以免内容离开这台设备 |
| `private` | [`anchor.move`](anchor.zh-CN.md) | 私密笔记暂时不能记下原文，以免内容离开这台设备 |
| `private` | [`anchor.set-step`](anchor.zh-CN.md) | 私密笔记暂时不能记下原文，以免内容离开这台设备 |
| `private` | [`comment.add-passage`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.create`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.delete`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.delete-thread`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.open-new`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.reopen`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.reply`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.resolve`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.restore`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.restore-thread`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`comment.set-selection`](comment.zh-CN.md) | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `private` | [`docmodel.patch`](docmodel.zh-CN.md) | 本次运行读取过私密内容，只能写入仅本人可见的笔记。 |
| `private` | [`document.ensure-key`](document.zh-CN.md) | 无法安全登记此文件，请检查文件位置和共享范围。 |
| `provider` | [`auth.create-account`](auth.zh-CN.md) | Orbit 还不能用 API 密钥连接这家服务商。 |
| `replaced` | [`decision.conclude`](decision.zh-CN.md) | 这条决策已被取代，请打开后续决策。 |
| `replaced` | [`decision.propose`](decision.zh-CN.md) | 这条决策已被取代，请打开后续决策。 |
| `replaced` | [`decision.reopen`](decision.zh-CN.md) | 这条决策已被取代，请打开后续决策。 |
| `reserved` | [`document.create`](document.zh-CN.md) | Windows 保留了这个名称，请换一个标题。 |
| `reused` | [`agent.create-request`](agent.zh-CN.md) | 这个请求已经交给 Agent，内容不能再改 |
| `reused` | [`docmodel.patch`](docmodel.zh-CN.md) | 这个 key 已用于另一次调用。 |
| `reworded` | [`decision.conclude`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.correct`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.object`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.propose`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.reword`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `reworded` | [`decision.vote`](decision.zh-CN.md) | 问题或选项刚刚变了，请看过再选。 |
| `rule` | [`agent.create-request`](agent.zh-CN.md) | 你的设置不允许这样请求 |
| `running` | [`property.continue-tidy`](property.zh-CN.md) | 正在整理，请稍候 |
| `running` | [`property.tidy-all`](property.zh-CN.md) | 正在整理，请稍候 |
| `running` | [`property.undo-tidy`](property.zh-CN.md) | 正在整理，请稍候 |
| `same-option` | [`decision.correct`](decision.zh-CN.md) | 已经有这个选项 |
| `same-option` | [`decision.create`](decision.zh-CN.md) | 已经有这个选项 |
| `same-option` | [`decision.reword`](decision.zh-CN.md) | 已经有这个选项 |
| `same-option` | [`decision.update`](decision.zh-CN.md) | 已经有这个选项 |
| `self` | [`identity.link-records`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self` | [`identity.remove-device`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self` | [`identity.trust-device`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `self` | [`identity.unlink-records`](identity.zh-CN.md) | 这就是你正在使用的设备 |
| `sent` | [`mention.store-sending`](mention.zh-CN.md) | 这段内容已经发出，没有再次请求 Agent |
| `span` | [`calendar.list`](calendar.zh-CN.md) | 结束日期不能早于开始日期，一次最多查看 400 天。 |
| `spills` | [`docmodel.patch`](docmodel.zh-CN.md) | 这样修改会影响没有指定的块。 |
| `stale` | [`anchor.move`](anchor.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`comment.add-passage`](comment.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`comment.create`](comment.zh-CN.md) | 笔记已变，请重新读取 |
| `stale` | [`comment.get`](comment.zh-CN.md) | 翻页位置已失效，请不带 after 从头重新获取。 |
| `stale` | [`comment.list`](comment.zh-CN.md) | 翻页位置已失效，请不带 after 从头重新获取。 |
| `stale` | [`docmodel.get`](docmodel.zh-CN.md) | 读第一页之后笔记已有修改。 |
| `stale` | [`guard.deletions`](guard.zh-CN.md) | 待确认的删除已变化，请重新核对。 |
| `step-changed` | [`task.edit-description`](task.zh-CN.md) | 找不到唯一对应的清单行 |
| `step-changed` | [`task.split`](task.zh-CN.md) | 找不到唯一对应的清单行 |
| `stopped` | [`model.reserve-request`](model.zh-CN.md) | 这次请求已经发送过，不会再发一次。 |
| `stored` | [`mention.store-sending`](mention.zh-CN.md) | 这次发送已经存下，内容不能再改 |
| `taken` | [`alphaino.create-question`](alphaino.zh-CN.md) | 这个编号下已有另一条内容，这次没有写入；你的文字还在 |
| `taken` | [`anchor.create`](anchor.zh-CN.md) | 这个编号下已有另一处原文 |
| `taken` | [`board.create-view`](board.zh-CN.md) | 已有这个名称的视图 |
| `taken` | [`board.update-view`](board.zh-CN.md) | 已有这个名称的视图 |
| `taken` | [`comment.create`](comment.zh-CN.md) | 这个编号下已有另一条评论，这次没有写入；你的文字还在 |
| `taken` | [`comment.reply`](comment.zh-CN.md) | 这个编号下已有另一条评论，这次没有写入；你的文字还在 |
| `taken` | [`document.create`](document.zh-CN.md) | 这个文件夹里已有同名笔记。 |
| `taken` | [`identity.link-records`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.remove-device`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.trust-device`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `taken` | [`identity.unlink-records`](identity.zh-CN.md) | 另一台设备已经使用这个编号，请不要确认 |
| `task-changed` | [`decision.apply`](decision.zh-CN.md) | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `task-changed` | [`decision.conclude`](decision.zh-CN.md) | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `task-changed` | [`decision.propose`](decision.zh-CN.md) | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `today` | [`board.create-view`](board.zh-CN.md) | “今天”是单独的一页，不能存成视图；请用列表、表格或分列 |
| `today` | [`board.update-view`](board.zh-CN.md) | “今天”是单独的一页，不能存成视图；请用列表、表格或分列 |
| `too-deep` | [`task.create`](task.zh-CN.md) | 最多八层 |
| `too-deep` | [`task.move`](task.zh-CN.md) | 最多八层 |
| `too-deep` | [`task.split`](task.zh-CN.md) | 最多八层 |
| `too-long` | [`agent.create-request`](agent.zh-CN.md) | 内容太长，Agent 无法处理 |
| `too-many` | [`auth.create-account`](auth.zh-CN.md) | 账号太多了，请先移除不用的。 |
| `too-many` | [`comment.add-passage`](comment.zh-CN.md) | 一段讨论最多指向 20 处原文 |
| `too-many` | [`comment.create`](comment.zh-CN.md) | 一段讨论最多指向 20 处原文 |
| `two-options` | [`decision.reopen`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `two-options` | [`decision.reword`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `two-options` | [`decision.start`](decision.zh-CN.md) | 投票至少要有两个选项 |
| `unavailable` | [`agent.create-request`](agent.zh-CN.md) | Agent 现在无法在这里工作，没有向它发出任何内容 |
| `uncertain` | [`agent.confirm-answer`](agent.zh-CN.md) | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `uncertain` | [`agent.drop-answer`](agent.zh-CN.md) | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `uncertain` | [`agent.place-answer`](agent.zh-CN.md) | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `unclear` | [`property.continue-tidy`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.hand-over`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.tidy`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.tidy-all`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.undo-tidy`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.update`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `unclear` | [`property.update-people`](property.zh-CN.md) | 这篇笔记的属性有写法无法确定，已保持原样 |
| `undo-uncertain` | [`agent.confirm-answer`](agent.zh-CN.md) | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `undo-uncertain` | [`agent.drop-answer`](agent.zh-CN.md) | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `undo-uncertain` | [`agent.place-answer`](agent.zh-CN.md) | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `unknown` | [`identity.link-records`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.remove-device`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.trust-device`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.unlink-records`](identity.zh-CN.md) | 这台设备的记录还没有到，或者签名对不上 |
| `unknown` | [`identity.update-agent`](identity.zh-CN.md) | 请先给它一个名字 |
| `unknown-author` | [`comment.delete`](comment.zh-CN.md) | 作者不明的评论目前还不能删除或恢复 |
| `unknown-author` | [`comment.delete-thread`](comment.zh-CN.md) | 作者不明的评论目前还不能删除或恢复 |
| `unknown-author` | [`comment.restore`](comment.zh-CN.md) | 作者不明的评论目前还不能删除或恢复 |
| `unknown-person` | [`project.set-people`](project.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.assign`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.create`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.set-acceptor`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.set-permission`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unknown-person` | [`task.split`](task.zh-CN.md) | 找不到这个人，请选择一位成员 |
| `unnamed` | [`board.create-view`](board.zh-CN.md) | 请写名称 |
| `unnamed` | [`board.update-view`](board.zh-CN.md) | 请写名称 |
| `unplaced` | [`agent.confirm-answer`](agent.zh-CN.md) | 没有写入，回答仍为你保留 |
| `unplaced` | [`agent.drop-answer`](agent.zh-CN.md) | 没有写入，回答仍为你保留 |
| `unplaced` | [`agent.place-answer`](agent.zh-CN.md) | 没有写入，回答仍为你保留 |
| `unproven` | [`anchor.move`](anchor.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unproven` | [`comment.add-passage`](comment.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unproven` | [`comment.create`](comment.zh-CN.md) | 这个位置已不能确定，请重新选择 |
| `unread` | [`task.update`](task.zh-CN.md) | 说明超过了预览长度。替换全文前请先用 task.get-description 读取全文并传回 digest；添加或勾选步骤、修改一处文字请用 task.edit-description。 |
| `unready` | [`model.choose`](model.zh-CN.md) | 模型目录现在读不到。 |
| `unready` | [`model.create-consent`](model.zh-CN.md) | 模型目录现在读不到。 |
| `unrelated` | [`decision.apply`](decision.zh-CN.md) | 请选择关联或等待这项决策的任务。 |
| `unrelated` | [`decision.conclude`](decision.zh-CN.md) | 请选择关联或等待这项决策的任务。 |
| `unrelated` | [`decision.propose`](decision.zh-CN.md) | 请选择关联或等待这项决策的任务。 |
| `unsaved-draft` | [`layout.apply-team-layout`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unsaved-draft` | [`layout.open-device-tabs`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unsaved-draft` | [`layout.restore-previous-sidebars`](layout.zh-CN.md) | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |
| `unsure` | [`docmodel.get`](docmodel.zh-CN.md) | 无法确定是哪个位置。 |
| `unsure` | [`docmodel.patch`](docmodel.zh-CN.md) | 无法确定是哪个块。 |
| `unsure` | [`mention.store-sending`](mention.zh-CN.md) | 还在确认之前的发送结果，请稍后再试 |
| `untitled` | [`decision.correct`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`decision.create`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`decision.reword`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`decision.update`](decision.zh-CN.md) | 请写下要决定的问题 |
| `untitled` | [`task.create`](task.zh-CN.md) | 请写标题 |
| `untitled` | [`task.split`](task.zh-CN.md) | 请写标题 |
| `untitled` | [`task.update`](task.zh-CN.md) | 请写标题 |
| `waiting` | [`task.create`](task.zh-CN.md) | 任务还在等待 |
| `waiting` | [`task.split`](task.zh-CN.md) | 任务还在等待 |
| `waiting` | [`task.update`](task.zh-CN.md) | 任务还在等待 |
| `words` | [`docmodel.patch`](docmodel.zh-CN.md) | 要改的文字在块中没有恰好出现一次。 |
| `wrong-time` | [`inbox.update`](inbox.zh-CN.md) | 只能推迟到之后 30 天以内的时间 |
