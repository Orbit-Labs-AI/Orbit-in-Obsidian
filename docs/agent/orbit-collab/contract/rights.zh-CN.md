---
added: 2026-12-23
---

# 权限

[English](rights.md) | 简体中文

所有插件里谁能做什么，在哪里检查，撤销又会收回什么。这些权限用来安排团队的分工，不用来保密：每台设备上都有整个知识库。它们也拦不住手工做的 Git 提交；只有[受保护的路径](team-files.zh-CN.md#受保护的路径)，在开启 `gitHook` 后例外。成员和维护者看到什么，见[成员指南](../../../human/zh-CN/orbit-collab/pages.md)和[维护者指南](../../../human/zh-CN/orbit-collab/maintainers.md)。

源码：`Obsidian/orbit-core/collab` 中的 `access.js` 和 `permissions.js`、`Obsidian/orbit-identity/src/access.js`、`Obsidian/orbit-sync/src/engine-access.js`，以及各表中的文件

## 人

| 谁 | 指的是 |
| --- | --- |
| 成员 | 这台设备上的 [Git 给出的登录名](people-and-pages.zh-CN.md) |
| 维护者、管理员 | 同一批人：`sync.json` 的 `maintainers` 里，经 Orbit Sync [核实](team-files.zh-CN.md#以谁的版本为准)的人。Orbit Sync 没有给出回答时，以这个文件为准；文件没有写明任何人，就没有管理员 |
| 页面的所有者、编辑者、负责人 | 所有者是页面里的 `Owner`，编辑者和负责人写在页面的[共享记录](people-and-pages.zh-CN.md#页面的共享记录)里 |
| 文件夹的负责人、编辑者 | `access.json` 里的规则指定的人 |
| 拍板成员 | 团队设置里的 `tieBreaker`。拍板成员并不因此成为管理员 |
| Agent | 在谁的设备上运行，就有谁的权限。没有任何请求能投票，或者对页面给出审阅意见 |

## 记录

文件夹规则写在团队文件 `Tools/obsidian/access.json` 里，由 Orbit Identity 替维护者写入。

```json
{
  "schema": 1,
  "enforce": false,
  "rules": {
    "Finance/": { "owners": ["alice"], "editors": [], "duty": "Budget and invoices" },
    "Finance/Travel.md": { "editors": ["*"] }
  }
}
```

1. 键是一个以 `/` 结尾的文件夹，包括其中的全部内容；或者是一个文件。不区分大小写。整个知识库、隐藏的路径、协作存储和私有文件夹不能设规则。
2. 沿着一个路径，各条规则的 `owners` 合在一起。`editors` 和 `duty` 以写有这个字段的最里层规则为准。
3. `editors` 里写登录名；`["*"]` 表示所有成员，`[]` 表示只有负责人。没有这个字段时，由上一层文件夹决定；哪一层都没有，所有成员就都能编辑。
4. 文件最多 200 条规则、64 KiB，一个列表最多 100 个登录名，`duty` 最多 200 个字符。
5. 写错的规则不限制任何人，其他规则照常有效。
6. 只有文件不存在，才表示没有规则。文件损坏，或者 `schema` 是更新的版本时，以 Git 里最新一个读得出来的版本为准；文件打不开时，以上次读到的版本为准。如果都没有，损坏的文件不限制任何人；打不开的文件则让谁都不能编辑，直到能打开为止。
7. 文件读不出来，或者里面有不认识的内容时，修改会被拒绝，这样不会丢掉任何规则。
8. 维护者在 Obsidian 里给文件夹或文件改名、移动位置时，它的规则跟着走。

## 一项权限怎样判断

`can(context, actor, action, path, { doc, to })` 从上往下逐层询问，第一个给出答案的层说了算。

| 层 | 它的答案 | 何时有效 |
| --- | --- | --- |
| 路径、规则 | 指向知识库外面的路径会被拒绝（`unknown`）。规则读完之前，所有人都要等（`loading`） | 始终 |
| 账号 | 还不知道登录名时，所有人都要等（`unknown`）；提交时，只有受限的内容要等 | 在团队知识库里；在其他知识库里，只限要署名的内容 |
| 维护者 | 允许 | 始终 |
| [受保护的路径](team-files.zh-CN.md#受保护的路径) | 拒绝（`protected`） | 始终 |
| 文件夹的负责人 | 允许 | 始终 |
| 页面自己的编辑权限 | `owner` 只让所有者通过，`participants` 还让编辑者和负责人通过。其他人被拒绝（`document`）；记录读完之前，他们要等（`loading`） | 始终；对正文，开启 `enforce` 后才会拒绝 |
| 页面的所有者和编辑者 | 允许 | 始终 |
| 文件夹的编辑者 | 允许；其他人一律拒绝（`folder`） | 开启 `enforce` 时 |

1. 移动或改名时，原位置和新位置都要问；文件夹还要问其中的全部内容。
2. 只有 Markdown 页面有自己的编辑权限。
3. 在下面的表里，“可以改正文”的人通过了这些层；“可以编辑页面”的人还通过了页面自己的编辑权限，不论 `enforce` 是否开启；在这一点上，文件夹的负责人没有特权。
4. 在成员的任务页上，最后一层不阻止任何人编辑，因为每个任务有自己的编辑权限。替其他成员创建这个页面时，这一层照样有效。
5. 写入的前一刻会再问一次。权限或账号变了，就什么都不写。
6. 拉取带来的内容不判断，团队文件除外。[协作存储](store.zh-CN.md)里，提交时只判断对其他成员的页面记录所做的改动；其余内容在读取时检查（[不算数的文件](journal.zh-CN.md#不算数的文件)、[谁的行算数](people-and-pages.zh-CN.md#谁的行算数)）。
7. 只属于本人的事，维护者也不能代做：投票、回应，修改评论的文字、成员名片或保存的视图，撤回通知，给出审阅人的意见。

### `enforce` 改变什么

| | 关闭 | 开启 |
| --- | --- | --- |
| 文件夹规则或页面自己的编辑权限不让改的页面 | 提示条写明由谁负责，并注明**当前仅提示**。正文仍然可以改 | 编辑器、属性和标题都锁住 |
| 新建、移动、改名、归档和删除文件；卡片、发布、重新发送提及 | 放行，在文件列表里会提醒 | 拒绝 |
| Orbit 为页面写的内容，例如人员 | 只看页面自己的编辑权限 | 文件夹规则也要看 |
| Orbit Sync | 除了受保护的内容，全部提交 | 各层拒绝的修改会[暂留](team-files.zh-CN.md#暂留的修改)；维护者的设备列出越过它们的提交 |

## 页面和文件夹

| 操作 | 谁可以 | 在哪里检查 | 界面 | Agent 桥接 | Orbit Sync 提交时 |
| --- | --- | --- | --- | --- | --- |
| 改页面的正文 | 通过各层的人 | `orbit-identity/src/access.js`（`lockView`、`decorate`） | 编辑器、属性、标题 | 无；Agent 先用 `access.check` 询问 | 受保护：另存，并恢复团队的版本（`orbit-sync/src/engine.js`，`protect`）。否则暂留（`engine-access.js`，`verdictOf`），除非 `access-guard.js`（`judgeChange`）放行 |
| 新建页面 | 同上，按新路径判断 | `orbit-identity/src/plugin.js`（`createAttributedNote`）、`workspace.js`（`createDocument`） | 对话框、文件列表 | `document.create` | 同上 |
| 在文件列表里移动、改名、复制或删除 | 同上，文件夹里的全部内容都要通过。复制按新位置判断，受保护的文件不能复制。知识库最上层和一级文件夹：[维护者](split-view.zh-CN.md#谁可以改什么) | `policy.js`（`mayChange`） | 拖动、菜单、按键、粘贴 | 无 | 同上；移动的两端一起暂留，接过其中名称的页面也一样（[暂留的修改](team-files.zh-CN.md#暂留的修改)第 10 条） |
| [归档、删除或恢复](lifecycle.zh-CN.md)，连同关联内容 | 可以移动或删除每一个文件的人。不能移动的附件留在原处；每个任务、投票和讨论各自检查权限 | `lifecycle-service.js`（`assertMay`） | 对话框、菜单、Obsidian 自己的删除 | `document.archive`、`document.delete`、`document.restore` | 同上 |
| 完成中途停下的操作 | 执行它的成员，或管理员 | `lifecycle-service.js`（`mayFinish`） | 清理对话框 | `lifecycle.retry` | 同上 |
| 作者、审阅人、属性的顺序 | 可以编辑页面的人；一次处理所有页面，只有维护者可以 | `page-people.js`（`assertNoteEdit`、`normalizeAll`） | 属性字段、命令 | `document.author`、`document.authors`、`document.reviewers`、`document.normalize`、`document.normalizeAll` | 同正文 |
| 把页面交给另一位所有者 | 所有者或管理员；页面没有所有者时，作者也可以 | `page-people.js`（`setOwner`） | 属性字段 | `document.owner` | 同正文 |
| 页面的编辑权限、编辑者、优先级、负责人和关联投票 | 前两项：所有者或管理员。其他：可以编辑页面的人 | `permissions.js`（`assertCanEdit`）、`document-store.js`（`saveDocument`） | 对话框、菜单、看板 | `document.update` | 协作存储。开启 `enforce` 时，改动其他成员的记录文件会暂留（`page-policies.js`，`foreignWriter`） |
| 卡片的链接行 | 可以改正文的人 | `tweet-card/src/controls.js`（`refusalOf`） | 控件 | `cards.switch`、`cards.resize` | 同正文 |
| 笔记或文件夹的分区，以及 `.split-explorer` 里的其他规则 | 所有人；这个文件受保护，或者团队共享了 `rules` 设置时，只有维护者。对笔记，还要可以改它的正文 | `policy.js`（`mayWriteRules`、`mayChange`） | 菜单、命令、拖放、设置 | 无 | 同其他文件 |

## 任务、投票、评论、审阅

| 操作 | 谁可以 | 在哪里检查 | 界面 | Agent 桥接 | Orbit Sync 提交时 |
| --- | --- | --- | --- | --- | --- |
| 新建任务 | 可以编辑目标任务页的人；放在受限的任务下面时，还要可以修改那个任务 | `workspace.js`（`createOne`）、`task-relations.js`（`assertRelations`） | 看板、转为任务、**申请编辑** | `task.create`、`task.accept` | 对成员任务页的编辑会放行（`board-page.js`，`boardPageExempt`） |
| 修改、完成或归档[任务](tasks.zh-CN.md#修改任务) | 任务的编辑权限允许的人，前提是他可以编辑任务所在的页面。改这项编辑权限和编辑者：所有者或管理员 | `workspace.js`（`_updateTask`、`_toggleTask`） | 看板、收件箱 | `task.update`、`task.toggle`、`task.link`、`task.unlink` | 同上；其他页面里的待办同正文 |
| 开始投票、保存草稿 | 所有人，但不能放进受保护的页面。把列表转为投票：可以改正文的人 | `blocks.js`（`checkPlacement`） | 斜杠菜单、命令 | `decision.create`、`decision.propose` | 成员自己的投票块会放行（`access-guard.js`，`decisionStretch`） |
| 编辑、结束、重新开始、关联、应用、归档或删除投票，解决它的冲突 | 所有者或管理员。已归档的投票只能取消归档；页面已删除时，什么都不能改。页面审阅要在页面上处理 | `owner-gate.js`（`ownerGate`）、`orbit-decisions/src/plugin.js`（`endVote`） | 对话框、看板 | `decision.edit`、`decision.end`、`decision.open`、`decision.conclude`、`decision.link`、`decision.apply`、`decision.delete`；没有归档的请求 | 协作存储 |
| [平票](decisions.zh-CN.md#平票)时拍板 | 拍板成员；在决策格式 1 下，他还必须有权结束这个投票。没有拍板成员时，由投票的所有者决定 | `journal.js`（`tiebreak`）、`vote-view.js`（`endPlan`） | 对话框 | `decision.tiebreak`、`decision.end` | 协作存储 |
| 投票 | 所有成员，或者只有投票指定的成员；每个人只能投自己的票，到投票结束为止 | `journal.js`（`_plan`）、`owner-gate.js`（`ballotGate`） | 投票块、对话框、收件箱 | 无 | 协作存储 |
| [评论](comments.zh-CN.md#讨论)、回复、回应 | 在页面上：所有成员，不能编辑页面的也可以。在任务或投票上：它的编辑权限允许的人 | `comment-writes.js`（`verify`、`verifyTopic`） | 页边、侧边栏、看板、收件箱 | `comment.post`、`comment.add`、`comment.reply`、`comment.react` | 协作存储 |
| 修改评论的文字 | 评论的作者 | `comment-writes.js`（`edit`） | 讨论 | `comment.edit` | 协作存储 |
| 解决讨论、删除评论，以及重新打开或恢复 | 评论的作者（讨论则看第一条评论的作者），或者管理员 | `comment-writes.js`（`resolve`、`remove`、`undo`） | 讨论 | `comment.resolve`、`comment.state` | 协作存储 |
| 把评论移到另一段原文 | 可以编辑页面的人。作者或管理员改的是评论本身，其他人留下一条位置提示 | `comment-writes.js`（`changeRange`） | **重新选择范围** | `comment.reattach`，限作者和管理员 | 协作存储 |
| [通过页面](reviews.zh-CN.md#步骤)、要求修改 | 审阅人，不能编辑页面的也可以；页面受保护时不行 | `review-state.js`（`canStepReview`） | 页面、看板、对话框 | 无 | 这一步的提示行会放行（`access-guard.js`，`reviewMove`） |
| 报告已修改 | 页面的作者。作者里没有成员时，是申请审阅的人；不知道是谁申请的，就是可以编辑页面的人 | 同上 | 同上 | `review.revised` | 同上 |
| 申请审阅、重新审阅 | 审阅人、作者、可以编辑页面的人；作者里没有成员时，还有之前申请审阅的人 | `review-state.js`（`canRequestReview`） | 同上 | `review.request`、`notify.review` | 同上 |
| 成员名片、保存的视图 | 它所属的成员 | `orbit-identity/src/plugin.js`（`memberPatch`）、`journal.js`（`_plan`） | 对话框、看板 | 无 | 协作存储 |

## 消息和发布

| 操作 | 谁可以 | 在哪里检查 | 界面 | Agent 桥接 | Orbit Sync 提交时 |
| --- | --- | --- | --- | --- | --- |
| 发出或撤回通知 | 所有成员，以自己的名义，也可以写上共同发送者。只有发出它的成员能撤回 | `orbit-notify/src/notices.js`（`postNotice`、`withdrawNotice`） | 看板 | `notify.notice`、`notify.review`、`notify.withdraw` | 协作存储 |
| 重新发送页面里的提及 | 页面的所有者、作者、维护者，以及 `orbit_notify_senders` 列出的人，前提是可以改正文 | `resend.js`（`mayResend`）、`orbit-notify/src/agent-requests.js`（`resendMentions`） | 命令、菜单 | `notify.resend` | 协作存储 |
| 宣布新版本 | 维护者 | `releases.js`（`trustedRelease`） | 无 | 无 | 协作存储 |

## 团队文件

| 操作 | 谁可以 | 在哪里检查 | 界面 | Agent 桥接 | Orbit Sync 提交时 |
| --- | --- | --- | --- | --- | --- |
| 文件夹规则和 `enforce` | 维护者 | `orbit-identity/src/access.js`（`write`） | 对话框、设置 | `access.set`、`access.remove`；没有改 `enforce` 的请求 | 成员的版本会被撤回，在任何设备上都不算数（`config-sync.js`，`filterCommit`） |
| 维护者名单、受保护的路径、共享的设置、侧边栏、Obsidian 的设置、构建版本 | 维护者 | `config-policy.js`（`classify`）、`trust.js`（`authorship`） | 成员的控件是锁住的 | 无 | 同上 |
| 哪个文件夹对应哪个仓库；登记表 | 维护者，登记表要手工编辑 | `orbit-projects/src/plugin.js`（`changeBindings`）、`lifecycle-monitor.js`（`declarations`） | 设置、菜单 | `projects.set` | 同上 |
| 拍板成员、决策格式 | 没有拍板成员时是所有人，有了之后只有他自己 | `team-admin.js`（`saveTeamPatch`） | 设置 | `team.set` | 协作存储 |
| 迁移协作存储 | 拍板成员 | `store-ops.js`（`moveClaimedStore`） | 设置 | `store.migrate` | 协作存储 |
| 清理共享文件、压缩任务的历史 | 管理员 | `maintenance.js`（`clean`）、`request-router.js`（`dispatchRequest`） | 清理对话框 | `maintenance.clean`（带 `shared`）、`history.compact` | 协作存储 |
| Orbit 读取哪些文件夹；白板上的位置 | 所有人 | `workspace.js`（`configure`）、`board-positions.js`（`setBoardLayout`） | 看板、**扫描范围…** | 无；`board.layout.set` | 协作存储 |

## Orbit Sync 和 GitHub

| 操作 | 谁可以 | 在哪里检查 | 界面 | Agent 桥接 |
| --- | --- | --- | --- | --- |
| 暂停、恢复、立即同步、清理这台设备、确认维护者的密钥；确认或撤销大量删除；放弃暂留的修改，或者为它申请权限；清空越过规则的提交列表 | 使用这台设备的人；列表只有维护者能清空 | `orbit-sync/src/plugin.js`（`answerRequest`、`deletions`、`accessRequest`） | 状态面板、设置 | `sync.pause`、`sync.resume`、`sync.now`、`sync.cleanup`、`sync.signers`、`sync.deletions`、`sync.access` |
| 解决同步冲突 | 可以改这个文件的人；在任务页里，是可以修改那个任务的人 | `conflicts.js`（`refusal`）、`engine-access.js`（`refusalAt`） | 冲突卡片、收件箱 | 无 |
| 发布页面 | 可以改正文的人，用自己的 GitHub 账号；页面要在绑定的文件夹里，并且没有未完成的审阅 | `publish-run.js`（`refusal`、`reviewKey`、`checkContext`） | 对话框 | 无 |
| [在 GitHub 上评论、审阅和合并](projects.zh-CN.md#在-github-上的操作) | 这个账号能做什么，由 GitHub 决定 | `actions.js`（`actionGuard`） | 项目视图 | 无 |

## 撤销会收回什么

| 撤销 | 由谁 | 收回什么 | 先检查什么 | 遇到什么就停 | 文件 |
| --- | --- | --- | --- | --- | --- |
| 恢复受保护的文件 | 成员设备上的 Orbit Sync | 这次修改；成员的版本放进保留文件夹 | 复制之后，文件没有再变 | 又出现同样的文字，或者 10 分钟内恢复了 3 次：文件保持原样，不提交 | `orbit-sync/src/engine.js`（`protect`） |
| 恢复[团队文件](team-files.zh-CN.md)或构建版本 | Orbit Sync | 成员写的文件版本；启动不了的构建版本 | 从 Git 历史看，这个版本是谁写的；构建版本的文件此后都没有变 | 其他情况，或者没有更早的版本：设备保留现有的 | `config-sync.js`（`filterCommit`）、`held-files.js`（`restoreTrusted`、`putBackBuild`） |
| 放弃暂留的修改 | 使用这台设备的人 | 这次修改；副本放进保留文件夹 | 复制之后，文件没有再变 | 又变过的文件保持原样 | `engine-access.js`（`discardHeld`） |
| 撤销大量删除 | 使用这台设备的人 | 这次删除，按最近一次提交恢复 | 文件仍然不在 | 已经重新出现的文件 | `orbit-sync/src/engine.js`（`restoreDeletions`） |
| 采用冲突的另一个版本，或者两个都要 | 可以改这个文件的人 | 留存的那个版本 | 段落或文件还是冲突留下的样子 | 有更新的内容：它留下，冲突也保留 | `conflicts.js`（`assertUntouched`、`rewrite`） |
| 恢复永久删除的评论或投票 | 删除它的人，或管理员 | 这次删除，包括一起删除的全部内容 | 删除回执还在 | 另一次删除也包括它 | `journal.js`（`restore`） |
| 撤销刚开始的投票 | 投票的所有者 | 投票和它的投票块；由列表转成的，列表会回来 | 投票块还在页面里 | 改过的投票块会留下，并告诉成员 | `orbit-decisions/src/plugin.js`（`undoStart`）、`blocks.js`（`removePlacement`） |
| 恢复已归档的页面，或者随删除的页面一起处理的内容 | 可以把每一个文件移回去的人。如果页面是以别的方式回来的：执行那次操作的成员的设备，1 天后还有维护者的 | 移动、附件和记录，各自检查权限，附件还要看执行那次操作的成员的权限。别的操作所做的，只恢复[靠这一页留下的条目](lifecycle.zh-CN.md#页面回来时) | 按 ID 或文字，确实是当时那一页 | 原位置有了另一个页面：恢复到它旁边 | `lifecycle-service.js`（`restore`、`bringBack`、`reconcile`）、`lifecycle-items.js`（`STEP_UNDO`） |
| [文件列表](split-view.zh-CN.md#撤销和恢复)里的撤销和恢复 | 可以移动这个项目的人 | 一条记录；恢复还会收回之后的所有记录 | 项目还在这条记录留下它的地方 | 撤销：只要有一个项目后来又移动过，就什么都不撤销 | `move-engine.js`（`undo`、`restore`） |

撤销一次编辑时，它[写进 `Author` 的名字](people-and-pages.zh-CN.md#谁编辑了页面)和日期也会收回。

## 错误

| 成员看到的文字 | 何时出现 |
| --- | --- |
| **由 {owners} 负责 · 你没有编辑权限** | 成员不能修改的页面上的提示条 |
| **编辑规则仍在加载，请稍候再试。** | `loading` |
| **请先把 Git 邮箱设为 GitHub noreply 地址并刷新身份，再写入。** | `unknown` |
| **受保护的文件：{path}{owners}** | `protected` |
| **文档权限限制此次编辑{owners}。** | `document` |
| **编辑规则限制对 {path} 执行 {action}{owners}。** | `folder` |
| **你没有此条目的编辑权限。** | 页面、任务或投票自己的编辑权限不允许 |

遇到 `loading` 和 `unknown`，请求得到 `NOT_READY`，其他情况得到 `FORBIDDEN`。

## 接口

| 名称 | 给出什么 |
| --- | --- |
| `api.access.can(action, path, { actor, to })` | `ok`、`reason`、`owners`、`enforced`。`action` 是 `edit`、`create`、`rename`、`move`、`delete` 或 `manage` |
| `api.access.editRefusal(path)`、`editRefusal(verdict, { managed })` | 可以改正文时是 `null`，否则是 `reason`、`owners` 和 `pending`。凡是要写入的地方都问它；在团队知识库里，没有回答就是拒绝 |
| `api.access.effective(path)`、`rules()`、`enforce()` | 一个路径的负责人、编辑者和职责，以及它们来自哪条规则；全部规则；开关的状态 |
| `api.access.openDialog(path)`、`askToEdit(path, owner)` | **负责人与权限**；给负责人的一个任务 |
| `orbit-access:changed` | 规则、管理员、登录名或某项编辑权限变了：请重新询问 |

代码块 `orbit-access` 在页面里显示规则：全部规则，或者第一行所写路径的规则。Agent 用 `access.get` 和 `access.check` [询问](../agent-bridge-reference.zh-CN.md)。

## 旧版本

0.1.0-dev.22 及以前，Orbit Sync 不看页面的共享记录，所以那里的编辑权限所拒绝的修改也会提交；谁都能解决冲突；`sync.json` 没有写明任何人时，拍板成员就是管理员。
