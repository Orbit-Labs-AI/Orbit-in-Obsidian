# 审阅（`review`）

[English](README.md) | 简体中文

说明谁对一篇笔记的哪个版本给出了意见、现在轮到谁，以及之后有什么变化。审阅记录绑定在 [`document`](../document/README.zh-CN.md) 提供的笔记持久编号上，因此改名和互换名称后仍然跟着原来的笔记，复制出来的笔记重新开始。

- 状态： `waiting`、`sent-back`（“要求修改”）、`revised`、`approved`、`changed`（“已通过，之后有修改”）、`withdrawn`。状态由 `review.reviews` 中的步骤和答复推算（`evaluateReview`），每台设备结果相同。只有发起请求才开始新的一轮。
- 旧版审阅：`old.ts` 读取团队版的决策和审阅提示行、早期笔记属性及个人版审阅记录。导入的审阅和笔记使用相同的共享或私密存储，因此可以在原记录上继续审阅。旧版通过记录会显示已知的审阅人和日期，但不能确认当前版本，也不能满足任务的前置条件。复制带决策编号的提示行不会复制审阅记录。
- 不依赖 Git 的版本： 每次答复都会保存当时的全文（`review.texts`）。一个版本是整篇笔记连同属性，不包括换行符、字节顺序标记，以及早先版本留在笔记里的那一行彩色提示（`countedText`）。之后的任何修改都会自动显示，在 Obsidian 之外的修改也一样。
- 只有一种读法： 笔记上方的提示行、弹窗、列表、收件箱、统计和 Agent 都通过 `read.ts` 中的 `Reviews` 读取；谁可以做什么，只看合约中的 `reviewRights` 一张表。
- 最终由本人决定： `review.approve`、`review.send-back` 和 `review.reopen` 都是 `agent: "never"`，无论点按、回车还是 `Mod+Enter`，都需要本人操作。Agent 可以提交审阅、标为已修改、查询和核验。
- 两台设备： 两份答复都会保留。针对较新版本的答复有效，另一份同时显示；针对同一版本时，要求修改优先于通过。同一篇笔记有两份记录时，以更严格的规则和更早的日期为准。
- 笔记上方的提示行（`line.ts`）：为当前查看的人写的一句话（`told.ts`）、现在等他做的一件事，其余操作收在一个图标后面。它随 Orbit 启动，高度始终不变；早先版本的那一行如果只有它自己的固定文字，就不再重复显示。弹窗使用同样的步骤（`steps.ts`）。
- 弹窗： 中间显示请求的说明、需要改什么，或自本人上次答复以来的变化；审阅人、评论和历史各自收成一行。
- 收件箱里等待的事（`waiting.ts`，`inbox.waiting`）：取自 `Reviews` 的 `turn`。被请的人得到 `review` 类条目，截止日为 `due`，`from` 为发起人，发起期间摘录末尾带着发起时写的那句话；要求修改时，发起人得到带理由的 `revise` 类条目（用 `toldOf`，与页首提示行同一句话）；无人可审或有人交还时，发起人得到 `settle` 类条目（“选择由谁审阅”）。一篇审阅只有一条：新一轮、新请了一位审阅人、通过失效各算一个新的 `round`；通过失效的一轮取其通过记录的 ID 而不是版本，因此改十次仍是一条。失效的通过在笔记最后一次修改五分钟后经 `Waiting` 的 `next` 提醒（模块自身不设时钟）。已归档笔记不提醒任何人；独自使用时条目不写出人名。
- 在收件箱中点按：由 `offeredOf` 给出文字和操作；只有本机 `review.seen` 记有该行的版本且本人有权通过时才提供“通过”，点按携带该行版本；`opens` 在未提供通过时打开笔记（私密笔记打开审阅弹窗）。
- `review.list`（`list.ts`）：给 Agent 和视图等待优先的列表，支持 `states`、`waitingOnly`、`search`；团队中另有 `askedByMe` 和 `person`（现在轮到谁）。各行带有 `version`、`approvedVersion`、`turn`、`people`，并在本机本人查看时带有 `seen`。分栏过滤直接读取的纯数据由 `inPaneOrder(rows, me, solo)` 给出（轮到自己的在前，不含已撤回）。
- `review.hand-in`（`hand-in.ts`）：Agent 用一句话总结（至多 200 字）连同各至多 20 篇笔记、任务和决策交付一次。每篇笔记经 `review.submit` 提交；未能提交的进 `skipped` 并写明原因，其余继续。同样调用两次不会重复写入。`message` 在包内时由一次 `message.create` 写明全部内容（团队发给 `people`，否则发本人）并用固定的 `sending` 键去重；没有 `message` 时回答中为 `message: null`，每篇已提交笔记自带摘要。
- 任务等待审阅（`ties.ts`）：为 `task.ties` 提供 `review` 类前置（`review:…` 键）；当前版本通过时为 `finished`，通过后有修改时回到 `open`，撤回或笔记已删除、归档时为 `canceled`。
- 时间线的纯数据（`timeline.ts`）：`review.list-steps` 返回 `steps`（新的在前：发起、答复（含 `counts: false` 且标明原因的意见）、评论与回复、移动、归档与删除）、`more` 和 `missing`（时间线不包含编辑历史，因此这里会列出 `history`）。

[审阅契约](../../contracts/review.ts)只在个人工作区启用本模块（`when: { workspace: "solo" }`）。`review.open-list` 列在 `toBuild` 中，因此该命令未注册。
