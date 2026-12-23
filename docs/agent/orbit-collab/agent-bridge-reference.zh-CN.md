---
added: 2026-11-15
updated: 2026-12-23
---

# Agent 桥接参考

[English](agent-bridge-reference.md) | 简体中文

知识库在 Obsidian 里打开时，Agent 用一条命令就能读取和改动它。本页说明全部 114 个请求：每个请求改动什么，谁可以发送，回答什么，什么时候拒绝。背后的规则写在文中提到的契约页里。页面的正文不归桥接管：Agent 直接写文件。`Collaboration/` 里的文件，Agent 从不自己写，`Collaboration/reports` 除外。

源码：`Obsidian/orbit-core/node/agent.mjs`、`Obsidian/orbit-core/runtime/request-errors.js`、`Obsidian/orbit-identity/src/request-router.js`、`Obsidian/orbit-decisions/src/agent.js`、`Obsidian/orbit-notify/src/agent-board.js`、`Obsidian/orbit-notify/src/notices.js`，以及 Orbit Notify、Sync、Projects 和 Cards 的 `src` 文件夹里的 `plugin.js`。参数列和代码表由 `Obsidian/orbit-collab-core/test/helpers` 里的 `bridge-reference.mjs --write` 写入。

## 发送请求

```bash
node Obsidian/orbit-collab-core/agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json> [--mode collab|personal|auto]
```

1. 请求是一个文件，里面是一个 JSON 对象，UTF-8 编码，最大 1 MiB。`operation` 是请求的名称，其他字段是它的参数，例如 `{"operation":"document.author","path":"Notes/Plan.md","member":"bob"}`。请求不能直接写在命令行里。
2. `--vault` 是知识库在 Obsidian 自带命令行里的名称，`--path` 是它的顶层文件夹。两者指的不是同一个知识库时，什么都不发送。
3. Obsidian 要正在运行并打开这个知识库，命令行已开启，Orbit 的插件已启用。
4. 名称的开头决定由哪个插件回答：`decision.` 是 Orbit Decisions，`notify.` 是 Orbit Notify，`sync.` 是 Orbit Sync，`projects.` 是 Orbit Projects，`cards.` 是 Orbit Cards，其他都是 Orbit Identity。
5. `--mode` 只和个人版有关。`personal` 把 `notify.`、`projects.` 和 `cards.` 以外的请求都交给个人版；默认的 `auto` 只在团队版的对应插件没有加载时才交给它。
6. 请求的文字不经过 Obsidian 的命令行。桥接把它写进一个临时文件夹；Obsidian 核对 SHA-256，执行请求，再把回答放在那里。桥接最多等 120 秒。

## 回答和拒绝

1. 成功时，命令把插件的回答原样输出为 JSON，外面不加任何包装，退出码是 0。
2. 否则向错误输出写一行，退出码是 1：`Orbit agent request [<code>]: <message>`。插件对原因另有说法时，例如 `stale`，就写成 `[<code>/<detail>]`。
3. 根据代码决定怎么做。消息是给人看的，用界面的语言或英文。

| 代码 | 含义 |
| --- | --- |
| `INVALID_ARGUMENT` | 有参数缺失、无法识别或无效，路径越出知识库或从它的根开始也算。先改正请求，不要原样再发。 |
| `UNKNOWN_OPERATION` | 当前版本里没有插件回答这个请求。 |
| `FORBIDDEN` | 操作者不能这样做：编辑规则、受保护的页面、页面的所有者或文件夹的负责人、维护者或拍板成员说了算。 |
| `HIDDEN_PATH` | 路径在 Agent 不工作的地方：隐藏、归档或私有的文件夹，或者被设置或协议排除的路径。 |
| `NOT_FOUND` | 条目不存在，或者已经不在了。 |
| `CONFLICT` | 条目在请求期间有变化，或者它现在的状态不允许这样做。重新读取，再作决定。 |
| `NOT_READY` | 知识库或插件还没准备好：身份、协作存储、协作日志或规则正在加载，或者需要修复。 |
| `PLUGIN_DISABLED` | 回答这个请求的插件没有启用，或者版本太旧。 |
| `TRANSPORT_ERROR` | 请求没有到达插件，或者结果没有传回来。再次写入之前，先读取条目的状态。 |
| `FAILED` | 其他任何失败。看消息；结果不明的写入不要重复。 |

4. 收到 `TRANSPORT_ERROR` 时，写入可能已经发生。重复任何操作之前，先读取条目。
5. 并非每次拒绝都有合适的代码。什么都没有写入时也可能是 `FAILED`，例如 `document.create`、`document.update`、`task.`、`review.`、`lifecycle.`，归档、删除和恢复，以及 `workspace.canvas`、`board.layout.set`、`comment.open`、`projects.set`、`sync.access` 和 `notify.resend`。这时消息会写明原因。如果说有内容变了，就重新读取，再作决定；如果是没有权限，就去问负责人。
6. 路径越出知识库或没有给出时，`document.create` 和 `document.update` 回答 `NOT_READY`。

## 所有请求的规则

1. 操作者是 Agent 所在电脑的那位成员。Agent 替这位成员做事，能做的和他一样多，不会更多。没有请求可以另外指定由谁来做。
2. 有些事由人决定。Agent 从不自己投票、通过页面审阅、在平票时拍板，也不自己决定别人的内容怎样处理。有些请求要等人决定之后才能发送，各节会写明。
3. 请求不接受的参数会被拒绝，并写明是哪一个，所以拼写错误不会被忽略。
4. 路径从知识库的顶层写起，在任何系统上都用 `/`：`Notes/Plan.md`。隐藏、私有和归档的文件夹不开放，多数回答 `HIDDEN_PATH`；只有 Orbit Cards 的请求在那里也能用。
5. 先读后写。ID 和版本只能取自回答。写入时要写明以哪个版本为准：`expectedHeads` 是条目的 `heads`，`expectedHash` 和 `expectedSourceHash` 是页面的 `documentHash`。在那之后有人改过，就什么都不写入。只带 `path` 的 `comment.select` 会给出页面的 `documentHash`。
6. `agent` 写作 `{ "harness": "Claude Code", "model": "Opus 5.5" }`，两段文字各 1 到 40 个字符，不能有 `@` 和换行。写下的内容会同时显示 Agent 和操作者。凡是接受它的请求，都应带上。
7. 可以带 `dryRun` 的请求，默认只说明会做什么；`dryRun` 为 `false` 时才真正执行。先把说明给人看。

## 成员和团队

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `identity.get` | 无 | `{ actor, members }`：操作者的登录名，以及所有成员的 `id`（登录名）、`label`（别名）、`aliases` 和 `joined` |
| `team.get` | 无 | `tieBreaker`、`decisionFormat`，以及由谁在何时修改；文件无效时有 `problem`；`readiness`：谁的设备能读决策格式 2；`admins`：维护者 |
| `team.set` | `tieBreaker`、`decisionFormat`、`force` | 修改这些设置，并回答新的设置。由拍板成员发送；还没有拍板成员时，任何人都可以。`decisionFormat` 只能从 1 改到 2，不能改回；每位成员都有合适的设备才行，除非写 `force: true`。有人要求时才发送 |

## 页面

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `document.create` | `path`、`content`、`authorship` | 用 `content` 新建页面，并加上属性：`Author` 是 `agent`，`Owner` 是操作者。写 `authorship: "operator"` 时，作者是操作者。回答 `{ path, authors }`。文件夹必须已经存在；已有的页面从不覆盖 |
| `document.update` | `path`、`patch`、`expectedHash`、`policyRevision` | 修改页面的字段，见第 2 条。必须给出 `expectedHash`。回答 `{ path, documentHash, policyRevision }` |
| `document.author` | `path`、`member` | 把一位成员加入 `Author`。回答 `{ path, authors }` |
| `document.authors` | `path`、`add`、`remove`、`set` | 一次改几位：`add`、`remove`，或者用 `set` 给出整个列表；可以写 `agent` |
| `document.reviewers` | `path`、`set` | 把 `Reviewer` 设为整个列表 `set`：只能是成员，不能是 `agent`；`[]` 去掉所有人。回答 `{ path, reviewers }` |
| `document.owner` | `path`、`to` | 把页面转交给成员 `to`。由页面的所有者或维护者发送；没有所有者时，作者也可以。回答 `{ path, owner }` |
| `document.normalize` | `path`、`final` | 整理一个页面的属性。回答 `{ path, kind, changed, changes, details, kept, missing }`；`missing` 只列出缺少什么。`final: true` 还会替换旧版本留下的属性 |
| `document.normalizeAll` | `dryRun`、`final`、`folder`、`limit` | 对所有页面做同样的事，或只对 `folder` 下面的页面，最多 `limit` 个。回答 `totals`，以及 `rows` 里每个有内容可报告的页面。真正执行要由维护者发送 |

1. 除非表里另有说明，能编辑这个页面或在那里新建页面的人，都可以发送这些请求。属性和页面的共享记录见[成员和页面](contract/people-and-pages.zh-CN.md#七个属性)。
2. `document.update` 的 `patch` 可以有 `priority`、`permission`、`editors`、`assignees` 和 `decisionId`，它们写入页面的共享记录。只有所有者和维护者可以改 `permission` 和 `editors`。带有 `orbit_kind: document-task` 的页面，还可以有[任务的字段](#任务和提及)，写入页面的属性，但不能有 `links` 和 `mentions`。
3. `policyRevision` 是共享记录的版本，取自 `workspace.query` 或先前的回答；没有记录时是 `""`。给出它以后，记录如果已经变了，就回答 `CONFLICT`。
4. `document.update` 说笔记已保存、共享设置没有保存时，先把两处都重新读取，再试一次。

## 文件夹规则

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `access.get` | 无 | `{ file, enforce, rules, errors }`：团队的规则。`enforce` 为 `true` 时才有约束力 |
| `access.check` | `action`、`path`、`actor`、`to` | 操作者或成员 `actor` 能不能做某件事：`{ ok, reason, owners, enforced, effective }`。`action` 是 `edit`、`create`、`rename`、`move`、`delete` 或 `manage`，`to` 是新的路径 |
| `access.set` | `path`、`rule` | 设定一个文件夹（`Notes/`）或页面的规则：`{ owners, editors, duty }`。`editors: ["*"]` 让所有人都能编辑；没有 `editors` 时，看上一级文件夹。由维护者发送。回答全部规则 |
| `access.remove` | `path` | 去掉这条规则。由维护者发送。回答全部规则 |

1. 写文件之前，先问 `access.check`。它会考虑文件夹规则、受保护的路径和页面的编辑权限。它不看归档、私有和隐藏的文件夹：那些地方同样不开放。
2. `reason` 是 `folder`、`document`、`protected`、`manage`、`loading` 或 `unknown`，`owners` 写明该问谁。`ok` 和 `enforced` 都是 `false` 时，规则只是建议。
3. 没有什么能阻止程序违反规则写文件，但写下的内容到不了团队：Orbit Sync 会把改动暂留下来；在受保护的位置，则会撤回。见[同步](#同步)。

## 归档、删除和恢复

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `lifecycle.impact` | `action`、`paths`、`choices` | 说明会有哪些内容随这些页面和文件夹一起处理，不改动任何内容。`action` 是 `archive`（默认）或 `delete`。`items` 的每一项有 `key`、`title`、当前的 `choice`，以及 `may` 里允许的选择；另有 `attachments` 和 `links` |
| `document.archive` | `paths`、`choices`、`to`、`dryRun`、`agent` | 把页面和文件夹连同属于它们的内容移入归档。`to` 是在归档里的新位置，只能用于一个路径。回答 `{ dryRun, operation, impact }` |
| `document.delete` | `paths`、`choices`、`dryRun`、`agent` | 同样的步骤，但文件进入 Obsidian 设定的回收站。只有 `choices` 写明时才删除决策或讨论，否则归档 |
| `document.restore` | `path`、`operationId`、`accept`、`dryRun` | 按原来或现在的 `path`，或按 `operationId`，恢复一个已归档的页面和一起处理的内容；页面删除后已经回来的，只恢复一起处理的内容。见第 4 条 |
| `lifecycle.retry` | `operationId` | 马上再试 `partial` 操作里没有完成的步骤，不能先看说明。由执行操作的成员或维护者发送。回答这次操作 |
| `lifecycle.settle` | `choices`、`dryRun`、`agent` | 页面没有经过 Orbit 就消失时，例如通过 Git，归档或保留属于它的条目。`choices` 可以写 `keep` 和 `archive`。回答 `{ dryRun, impact, operation }` |
| `lifecycle.scan` | 无 | 查找问题，不改动任何内容：`{ at, counts, findings }` |
| `lifecycle.collect` | `dryRun` | 清除这台设备上已不存在的任务的白板位置，以及超过 1 天的操作 `.tmp` 文件。只看说明时，`positions` 和 `temporary` 是列表；真正执行时是数量 |
| `lifecycle.health` | `refresh` | 这台设备上次检查的结果：`state`（`ok`、`attention` 或 `failed`）、`findings`（最多 20 条）、`needPerson`、`registries` 和 `errors`。`refresh: true` 马上检查 |
| `lifecycle.log` | `since`、`limit`、`device` | `entries`：设备自己修复了什么，每条都有 `undo`；`operations`：归档、删除和恢复；`problems`：读不出来的行。最新的在前。`since` 是 ISO 时间，`device` 是一台设备的 ID，`limit` 是 1 到 500，默认 100 |

1. 必须有权处理每一个文件，文件夹下面的也算；否则什么都不做。归档本身、协作存储和包含它们的文件夹会被拒绝。
2. 先把说明给负责的人看。`choices` 写作 `{ "<key>": "keep" }`，值是 `keep`、`archive` 或 `delete`；附件的键是 `attachment:<path>`。键不认识、条目是 `fixed`、或者 `may` 不允许的选择都会被忽略：要在说明里核对每个条目的 `choice`。Agent 从不自己选择，也不自己用 `accept` 接受文件。
3. `operation.state` 是 `applied`；有内容留下来时是 `partial`，`errors` 写明是什么、为什么。
4. `document.restore` 的说明列出 `moves`（会移回的）、`here`（已经在原处的）、`missing`（不见了的，先从回收站或 Git 找回）、`settings`（会恢复编辑权限和优先级的页面）、`items` 和 `attachments`。`unsure` 是 Orbit 无法证明就是当时那份的文件，并附有 `reason`：除非有人看过，并在 `accept` 里写明路径，否则它们留在原处。真正执行时回答 `operations`，留下来的在 `left` 里。
5. 哪些内容属于页面，见[文档生命周期](contract/lifecycle.zh-CN.md#哪些内容属于页面)；那里也说明[每种问题是什么意思](contract/lifecycle.zh-CN.md#设备自行做什么)。

## 审阅

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `review.list` | 无 | 审阅中的页面，最近有变化的在前：`path`、`title`、`state`、`round`、`reviewers`、`requester`、`decisionId`，以及操作者的 `canReview`、`canRevise`、`canRequest`、`waiting` 和 `next` |
| `review.request` | `path` | 请审阅人审阅，并在页面里补上需要的内容。已通过的页面开始新的一轮；审阅正在进行时，保持不变。回答的内容和 `review.list` 里的一项相同 |
| `review.revised` | `path` | 报告已按要求修改完，开始下一轮。只能在 `changes-requested` 状态下发送。回答同上 |
| `review.timeline` | `path` | 页面的经过：`{ path, title, review, events, lanes, notes }`，包括提交、各个步骤、审阅结论和评论 |

1. 没有请求能通过页面或要求修改。那是审阅人的事。
2. 请人审阅的步骤：写好页面，用 `document.reviewers` 设定审阅人，发送 `review.request`，在任务结束时发送一条 `notify.review`，写上所有 `paths`。
3. 可以发送 `review.request` 的有：审阅人、作者、能编辑页面的所有人；作者只有 Agent 时，还有上次请求审阅的成员。其他人得到 `FORBIDDEN`。没有审阅人的页面不能审阅。
4. `bannerPending: true` 表示：这一步已经算数，只是页面里的那一行还没有写入。不要再发一次。
5. 页面的副本，以及删除后重新写的已通过页面，下次请求时开始自己的审阅。还没有通过的审阅会继续：页面以同样的名称重新写好后，下一次 `review.request` 仍属于原来的审阅。详见[审阅属于哪个页面](contract/reviews.zh-CN.md#审阅属于哪个页面)。

## 任务和提及

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `workspace.query` | `member`、`status`、`kind`、`text`、`includeArchived` | 页面里的任务、待办和提及，最新的在前。`member` 是登录名或 `@me`：与这位成员有关的内容。`kind` 是 `task`、`todo`、`document-task`、`mention` 或 `request`。`text` 在标题和路径里查找。`includeArchived` 加上已归档的任务 |
| `workspace.scan` | 无 | 马上读取有变化的页面。回答 `{ items, diagnostics, quarantined, persistence }`：有多少条目，以及哪些页面因为读不出来而被搁置 |
| `workspace.canvas` | `ids`、`title` | 把 1 到 200 个条目写进协作存储里的一张新画布。回答 `{ path, count, snapshot }` |
| `task.create` | `values` | 在第一位被指派人的任务页里新建任务，没有指派人时在操作者的任务页里。`values` 必须有 `title`；`children` 建立子任务，最多 100 个 `{ id }` 或 `{ title }`。回答任务；它的 `children` 写明每个子任务是否 `ok` |
| `task.update` | `id`、`patch`、`expectedHeads` | 修改 `patch` 里的字段；列表会整个替换旧的列表。回答任务 |
| `task.toggle` | `id`、`expectedHeads`、`done` | 完成任务或待办，或者重新打开它。给出 `done` 时，如果已经是这个状态，就什么都不做。回答任务 |
| `task.accept` | `id`、`values` | 把提及或请求转为任务，页面里的文字不变。如果已经转过，就回答那个任务。`values` 可以有 `title`、`description`、`assignees`、`priority`、`due`、`labels`、`project`、`cycle` 和 `status` |
| `task.link` | `id`、`taskId`、`expectedHeads` | 写明提及 `id` 由任务 `taskId` 处理。提及所在的页面会先写入固定编号；无法写入时照样关联，但文字或路径一变，关联就会断开。`expectedHeads` 是任务的。回答任务 |
| `task.unlink` | `id`、`taskId`、`expectedHeads` | 撤回这种关联，提及已经不在时也可以 |
| `board.layout.get` | 无 | 白板：`{ nodes, revision }`，每个节点有 `id`、`x`、`y` 和 `at` |
| `board.layout.set` | `nodes` | 移动卡片：`nodes` 是一组 `{ id, x, y, at, base }`。`base` 是你看到的位置，没有时写 `null`。在那之后有人移动过的卡片留在原处，并列在 `conflicts` 里。回答 `{ path, changed }` |

1. 每个条目有 `id`、`heads`、`values` 里的字段、`assignees`，以及 `source` 里的 `path`、`line` 和所在页面的 `documentHash`、`policyRevision`。`relatedIds` 是双方的相关任务，`related` 只有记在这个任务里的。
2. 任务的字段是 `title`、`description`、`status`、`assignees`、`priority`、`due`、`labels`、`project`、`cycle`、`parentId`、`blockedBy`、`related`、`links`、`mentions`、`decisionId`、`permission`、`editors`、`rank` 和 `archived`。各个字段的值见[任务和提及](contract/tasks.zh-CN.md#任务页)。
3. 谁能修改任务，由它的 `permission` 决定；`permission` 和 `editors` 只有它的所有者和维护者能改。
4. 待办或提及周围的文字变了，它的 ID 可能就失效了。每次写入之前，都要重新查询。
5. `links` 显示的是[关联页面](contract/tasks.zh-CN.md#关联的页面)现在的位置。笔记里写的还是以前的路径时，`movedLinks` 会列出它。要保留的链接，按显示的样子发回，它仍然指向原来那个页面。

## 评论

这些请求由 Orbit Comments 回答，它必须已启用。能看到页面的人都可以在那里评论，没有编辑权限也可以；归档的页面，Agent 不评论。讨论和段落见[评论](contract/comments.zh-CN.md#讨论)。

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `comment.threads` | `path`、`state`、`author`、`writer`、`since`、`limit`、`cursor`、`document` | 页面上的讨论，最近有动静的在前：`{ threads, next, total, revision }`。`path` 可以是页面以前的名称；`state` 是 `open`、`resolved` 或 `all`（默认）；`author` 是登录名；`writer` 是 `agent`、`human` 或 `any`；`since` 是 ISO 时间；`document` 是 `live`（默认）、`archived`、`deleted` 或 `any`；`limit` 是 1 到 100，默认 50。取下一部分时，把 `next` 作为 `cursor` |
| `comment.thread` | `id` | 一个讨论，按第一条评论的 `id` |
| `comment.select` | `path`、`selector` | 说明选择器选中哪一段，不写入：`{ path, documentHash, mode, from, to, startLine, endLine, quote, length }` |
| `comment.post` | `path`、`selector`、`text`、`agent` | 在一段文字上开始讨论；没有 `selector` 时，针对整个页面。必须有 `agent`。回答讨论 |
| `comment.reply` | `threadId`、`parentId`、`text`、`agent`、`expectedHeads` | 回复评论 `parentId`，没有给出时回复第一条。必须有 `agent` 和被回复评论的 `expectedHeads`。已解决的讨论不能回复。回答讨论 |
| `comment.state` | `id`、`resolved`、`deleted`、`agent`、`expectedHeads` | 二选一：`resolved` 解决或重新打开讨论，用第一条评论；`deleted` 删除或恢复一条评论。由它的作者或维护者发送。必须有 `agent` 和 `expectedHeads`。回答讨论 |

1. 讨论里的 `path` 是页面现在的位置。`anchor` 有这段文字现在的样子（`quote`、`startLine`、`endLine`）、写评论时的样子（`original`）和它的 `status`。`comments` 的每一条有 `authors`、`agent`、`createdAt`、`body` 和 `heads`。`document.state` 说明页面后来怎样了。
2. 选择器是下面其中一种：
   - `{ "quote": "…", "prefix": "…", "suffix": "…", "occurrence": 2 }`；只有 `quote` 是必需的，`occurrence` 在 `prefix` 和 `suffix` 筛选之后计数
   - `{ "start": { "quote": "…" }, "end": { "quote": "…" } }`
   - `{ "lines": { "from": 3, "to": 5 } }`，从文件的第 1 行数起
   - `{ "heading": ["Plan", "Risks"] }`，表示一节
   - `{ "block": { "kind": "table", "heading": ["Plan"], "occurrence": 1 } }`；`kind` 是 `heading`、`paragraph`、`list`、`item`、`code`、`math`、`table`、`callout`、`quote`、`embed`、`rule`、`footnote`、`html` 或 `comment`
   - `{ "document": true }`，表示整个页面
3. Orbit 从不猜测。选择器对应几处或一处都没有时，会被拒绝，消息里最多列出 10 个候选。先用 `comment.select` 试一试。

较早的请求使用锚点，也能用于任务和决策的讨论。

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `comment.query` | `path`、`member`、`text` | 任务、决策和页面的讨论及全部评论，和看板列出的一样。`text` 在评论里查找 |
| `comment.capture` | `path`、`expectedHash`、`from`、`to`、`mode` | 用已保存页面的第 `from` 到第 `to` 个字符生成锚点，两个都是 0 时用整个页面；不写入。必须有 `expectedHash`。`mode` 是 `text` 或 `structure` |
| `comment.add` | `topicKind`、`topicId`、`text`、`parentId`、`anchor`、`expectedHeads`、`expectedTopicHeads`、`expectedParentHeads`、`expectedSourceHash`、`agent` | 写一条评论。`topicKind` 是 `task`、`decision` 或 `document`，`topicId` 是那个任务、决策或讨论。没有 `topicId` 时，在页面上开始新的讨论，需要 `anchor`。回答评论 |
| `comment.edit` | `id`、`patch`、`expectedHeads`、`expectedTopicHeads`、`expectedSourceHash`、`agent`、`resolve` | `patch` 里是新的 `text`，由作者发送；或者是 `deleted`，维护者也可以发送。回答评论 |
| `comment.resolve` | `id`、`resolved`、`expectedHeads`、`expectedTopicHeads`、`expectedSourceHash`、`agent`、`resolve` | 用第一条评论解决或重新打开讨论。由它的作者或维护者发送。回答评论 |
| `comment.reattach` | `id`、`anchor`、`expectedHeads`、`expectedTopicHeads`、`expectedSourceHash`、`agent`、`resolve` | 给讨论换一个 `anchor`，也可以换到别的页面。由它的作者或维护者发送，并且要有权编辑那个页面。回答评论 |
| `comment.react` | `id`、`value`、`expectedHeads`、`expectedCommentHeads`、`expectedTopicHeads`、`expectedSourceHash`、`resolve` | 设定操作者的回应：`like`、`dislike` 或 `neutral`。`expectedHeads` 是这个回应的，第一次写 `[]`；`expectedCommentHeads` 是评论的。回答这个回应 |
| `comment.reactions` | `id` | `{ like, dislike, own, excluded }`：各有多少，操作者自己的回应，以及有多少因冲突不算数 |
| `comment.open` | `id`、`source`、`anchor` | 在 Obsidian 里显示一条评论；写 `source: true` 时显示它的页面 |

4. 这里的 `expectedHeads` 是评论本身的，`expectedTopicHeads` 是任务、决策或第一条评论的，`expectedParentHeads` 是被回复评论的。`expectedSourceHash` 属于页面。`resolve: true` 会解决所写字段里的冲突。
5. 没有 `agent` 时，评论的作者只有操作者。

## 决策

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `decision.query` | `status`、`owner`、`text`、`eligible`、`linked`、`includeOlder`、`results`、`limit` | `{ count, older, held, decisions }`，最近有变化的在前。`status` 是 `draft`、`open` 或 `closed`，以现在的状态为准；`owner` 和 `eligible` 是登录名或 `@me`；`linked` 是任务或页面；`results: true` 加上票数；`limit` 是 1 到 500，默认 50。`older` 是没有加载的已打包决策的数量，用 `includeOlder: true` 加载；`held` 是这台设备读不出来的数量 |
| `decision.get` | `id` | 一项决策：它的字段；现在的 `state`，包括 `phase`、`deadline`、`outcome` 和 `waiting`；`tally` 和其中的选票；`result`；`tiebreak`；`reference`，含有投票块的页面；`linkedFrom`；`comments`，是数量；有冲突时还有 `conflicts` |
| `decision.create` | `values`、`start`、`insert`、`mention` | 新建投票并马上开始；写 `start: false` 时是草稿。`insert` 把投票块放进页面，`mention` 在它上方加一行姓名。回答 `{ decision, path, line }` |
| `decision.propose` | `values` | 保存一份草稿，另有自己的笔记。`values` 同上，还可以有 `links`；没有 `options` 时，选项是同意和不同意。回答记录 |
| `decision.edit` | `id`、`expectedHeads`、`patch` | 修改草稿或进行中的投票，`context` 和 `priority` 之后也能改；`patch` 可以有 `values` 里除 `taskId` 以外的字段。回答 `{ decision, changed, recheck, voided }`：`recheck` 表示会请投票人重新确认，`voided` 列出不再算数的选票 |
| `decision.link` | `id`、`expectedHeads`、`add`、`remove` | `add` 和 `remove` 是一组 `{ kind, target, relation }`。`kind` 是 `task`、`page` 或 `decision`；决策之间的 `relation` 是 `supersedes`、`follows` 或 `related`。移除页面时，使用 `links` 里显示的路径；一次请求可以把一个页面换成后来用上它旧名称的页面。回答 `{ decision, changed }` |
| `decision.open` | `id`、`expectedHeads`、`closesAt` | 开始草稿的投票，或者重新开始投票并清除结果。过了截止时间，需要新的 `closesAt`。回答记录 |
| `decision.end` | `id`、`expectedHeads`、`choice` | 按票数结束投票；平票时由所有者用 `choice` 决定。回答 `{ decision }`；早已结束、什么都没写时，带有 `ended: true`；停止投票、改由别人拍板时，带有 `stopped: true` 和 `decider` |
| `decision.conclude` | `id`、`expectedHeads`、`outcome`、`rationale` | 不管票数如何，用选项 `outcome` 结束投票，理由写在 `rationale` 里。回答记录 |
| `decision.tiebreak` | `id`、`choice` | 为别人的投票在平票时拍板，最早在结束 2 分钟之后。由拍板成员发送。回答 `{ decision }` |
| `decision.apply` | `id`、`expectedHeads`、`expectedTaskHeads`、`confirmed`、`patch` | 把结果写进关联的任务：`patch` 可以有 `status` 和 `assignees`，`expectedTaskHeads` 是任务的，`confirmed: true` 表示有人同意。回答任务 |
| `decision.delete` | `id`、`expectedHeads` | 删除决策和它的选票、评论。回答 `{ receipt, keys }`；用这个 `receipt` 发送 `journal.restore` 可以恢复 |

1. 没有请求能投出、修改或撤回选票。`decision.conclude`、`decision.tiebreak`、`decision.apply` 和 `choice`，要等有权决定的人提出要求才发送。
2. 所有人都可以查询、新建和提议。其他步骤由所有者或维护者发送，`decision.tiebreak` 除外。它和 `decision.link`、新的截止时间，以及对问题、选项或规则的任何修改，都需要决策格式 2（`format`）。
3. `id` 可以只写开头的 8 个或更多字符，只要对应的决策只有一项。
4. `values` 必须有 `title` 和 `options`；后者是一组文字，或一组 `{ id, label }`。还可以有 `mode`、`allowOther`、`eligible`、`quorum`、`closesAt`、`priority`、`context` 和 `taskId`。`closesAt` 是 ISO 时间，或者用 `YYYY-MM-DD` 表示那一天结束时。在 `decision.edit` 里，文字或 `id` 已有的选项保留它的选票。
5. `insert` 是 `{ path }`，再加上其中一个：`line`（放在这一行之后，0 是最前面）、`after`（放在含有这段文字的段落或列表之后）或 `heading`（放在这一节的末尾）。都没有时，投票块放在页面的末尾。`mention` 是 `"all"` 或一组登录名。
6. 第一次写入之前，会检查所有内容。如果投票块仍然放不进页面，`detail` 是 `insert-failed` 或 `note-failed`：决策已经建立，不要再建一项。
7. 页面审阅背后的决策不能在这里修改（`review`），只能删除；由审阅来决定它。`detail` 里的其他词，例如 `stale`、`below-quorum` 和 `counting`，见[决策与投票](contract/decisions.zh-CN.md#错误)。

## 通知

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `notify.list` | 无 | 操作者的收件箱，不含标题和文字：`{ actor, feed, activity, todo }`。每条有 `id`、`kind`、`section`、`read`，以及 `path` 或 `sourcePath`；待办还有 `category`、`targetId` 和 `archived` |
| `notify.board` | `agent`、`scope`、`kind`、`unread`、`path`、`thread`、`order`、`limit`、`cursor` | 收件箱和通知合在一起，给操作者看，或者给它的 `agent` 看：`{ identity, scope, order, total, unread, items, next, remaining }`。见第 4 条 |
| `notify.get` | `agent`、`id` | `notify.board` 里一条的全部内容：通知的文字和链接，任务，决策，审阅，或者讨论。这一条所指的评论是完整的；其他评论如果 32 KiB 放不下，会被截断，并带有 `truncated` 和原来的 `length` |
| `notify.ack` | `agent`、`ids`、`read` | 把 1 到 500 条标为已读，写 `read: false` 时标为未读：有 `agent` 时只对这个 Agent 有效，否则和 `notify.read` 一样。回答 `{ identity, updated, unknown }`；`unknown` 是不在它的留言板上的 ID 和重复的 ID 的数量 |
| `notify.identities` | `agent` | `{ you, members, agents, patterns }`：是谁在问，有哪些成员，这台设备认识哪些 Agent，以及地址怎样写 |
| `notify.read` | `ids`、`read` | 把操作者的 1 到 500 条动态或待办标为已读或未读，在所有设备上都有效。回答 `{ updated }` |
| `notify.archive` | `ids` | 归档待办，并把动态标为已读；任务或投票本身不变。回答 `{ updated }` |
| `notify.restore` | `ids` | 撤回归档。回答 `{ updated }` |
| `notify.notice` | `agent`、`body`、`to`、`with`、`title`、`paths`、`decisions`、`tasks`、`key`、`days` | 以操作者的名义发通知。必须有 `agent` 和 `body`（1 到 2,000 个字符）。回答 `{ notice, status, recipients }`，见第 2 条 |
| `notify.review` | `summary`、`paths`、`decisions`、`tasks`、`key`、`to`、`title`、`body`、`days`、`agent` | 向操作者报告完成的工作，并弹出横幅。必须有 `summary`（1 到 200 个字符）；没有给出 `body` 时，正文也用它。回答和 `notify.notice` 一样，另有 `skipped`，见第 3 条 |
| `notify.withdraw` | `notice` | 撤回一条通知，对所有人都撤回。由发出它的成员发送。回答 `{ withdrawn }` |
| `notify.resend` | `path` | 重新发送页面里的提及，做法是在页面上加一条评论。由页面的所有者、作者、维护者或 `orbit_notify_senders` 里的成员发送，并且要能编辑页面。回答 `{ path, commentId }` |
| `notify.stats` | `days`、`refresh`、`series`、`keywords` | 最近 7、30（默认）、90 或 365 `days` 的[团队动态](contract/activity.zh-CN.md#团队动态)。`series` 只留一个登录名，`keywords: false` 去掉关键词，`refresh: true` 重新计算 |
| `reminders.list` | `accept` | Orbit Identity 找到的、操作者的待办和提及，有 `id`、`category`、`targetId`、`title`、`sourcePath`、`due` 和 `acknowledged`。`accept: ["decision-close"]` 加上这个较新的类别 |
| `reminders.open` | `id` | 在 Obsidian 里显示提醒所指的内容 |
| `reminders.ack` | `id` | 在所有设备上把提醒标为看过；任务本身不变。回答 `{ id, acknowledged, deviceLocal }` |

1. 地址可以是登录名（`bob`）、某位成员的一个 Agent（`bob@Codex@GPT-6`，或 `{ "login": "bob", "harness": "Codex", "model": "GPT-6" }`）、某位成员的所有 Agent（`bob@*`），或者任何成员的同一种 Agent（`*@Codex@GPT-6`）。`to` 是表示所有人的 `"*"`，或 1 到 50 个地址，默认是操作者。`with` 写 1 到 9 位其他发送者。
2. `title` 是一行，最多 120 个字符；`paths`、`tasks` 和 `decisions` 各最多 20 项，而且必须存在；`days` 是 1 到 90，默认 30。`key` 相同的第二条通知不会发出：这时 `status` 是 `duplicate`，否则是 `posted`。操作者是收件人时，它说明横幅怎样了：`submitted`、`pending`、`folded`（这一类已关闭）、`disabled` 或 `failed`。
3. `notify.review` 在任务结束时发送一次。没有 `key` 时，相同的内容只发一次。`paths` 里正在等待审阅的页面，如果还没有决策，会补上；补不上时，页面连同 `reason` 列在 `skipped` 里，通知照样发出。有路径不存在时，就不发送。
4. `scope` 是 `all`（默认）、`mine`（写给提问者的）、`member`（给操作者的，包括收件箱）或 `sent`。`kind`、`path`、`thread` 和 `unread: true` 缩小范围。`order` 是 `newest` 或 `oldest`，`limit` 是 1 到 100，默认 20。一部分最多 32 KiB；取下一部分时，把 `next` 作为 `cursor`，不会漏掉任何一条。
5. Agent 的已读标记是它自己的，从不影响操作者的。各个分区、标记和通知见[通知收件箱](contract/notifications.zh-CN.md#分区)。

## 同步

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `sync.status` | 无 | `state` 和 `message`，还没推送的提交 `unpushed`，`conflicts` 和其中的 `path`、`line`、`logins`，`heldAccess`，`heldDeletes`，`heldEmptied`，跳过的文件 `skipped`，`paused`，`holds`（同步正在等待的 Orbit 工作），`branch`，以及 `config` 里团队设置的状态 |
| `sync.now` | 无 | 马上同步，并回答状态。暂停期间什么都不做 |
| `sync.pause` | `minutes` | 暂停 `minutes` 分钟：默认 60，0 表示直到 `sync.resume`，最多 10,080。正在进行的同步停下之后才回答，同一文件夹上另一个 Obsidian 的同步也算，所以这时仓库是空闲的。回答状态 |
| `sync.resume` | 无 | 结束暂停。没有暂停时，不再等待中途断掉的 Orbit 操作；现有的内容会同步出去。回答状态 |
| `sync.access` | `action`、`path`、`paths` | 这台设备暂留的修改：`{ enforce, problem, held, total, notes, error, crossed }`。`action` 用来处理它们，见第 2 条 |
| `sync.deletions` | `action` | `action: "confirm"` 让等待中的大批删除同步出去，`"restore"` 找回文件。回答状态 |
| `sync.cleanup` | `dryRun` | 清除 `.git` 和 Obsidian 文件夹里的残留，例如超过 30 天的另存版本。回答 `{ dryRun, count, bytes, items }` |
| `sync.signers` | `action`、`commit`、`fingerprint`、`fingerprints` | `action: "status"`（默认）说明维护者的提交是否必须签名，以及这台设备信任哪些密钥。`"pin"` 信任一个 `fingerprint`（`SHA256:…`）、几个 `fingerprints`，或 `commit` 里的版本；要有维护者写明才发送 |

1. 用 Git 在仓库里工作，或者移动许多文件之前，先暂停，之后再恢复。
2. 文件夹规则生效时，操作者无权做的修改不会提交，见[暂留的修改](contract/team-files.zh-CN.md#暂留的修改)。`action` 是 `list`（默认）；`ask` 向负责人发出申请；`discard` 换回团队的版本，操作者的版本存入 `.git/orbit-sync/kept/`；`restore` 对删除做同样的事；`keep` 让它继续暂留。它们需要一个 `path`，或几个 `paths`。`dismiss` 清空 `notes`；`clear` 清空 `crossed`，由维护者发送。
3. `discard` 和 `restore` 之后，`held` 里仍是处理之前的列表；做了什么，看 `result`。`ask` 有几个路径却中途失败时，消息会列出已经发出的申请：不要再发一次。
4. 这台设备上 Orbit Sync 已关闭，或者由 Obsidian Git 同步时，`sync.now`、`sync.pause`、`sync.deletions`、`discard` 和 `restore` 会被拒绝。
5. `heldEmptied` 给出 `count` 和 `files`，也就是变成空白或全是零字节的文件，例如断电之后。成员在同步状态里选择恢复或按现状同步之前，团队一直保留它们原来的内容。没有请求能代为选择。

## 项目和卡片

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `projects.list` | 无 | `{ projects, problem }`：每个绑定的文件夹有 `id`、`name`、`folder`、`repo`；文件夹不见了时有 `broken` |
| `projects.set` | `projects` | 替换全部[绑定](contract/projects.zh-CN.md#绑定)：`{ "<id>": { name, folder, repo, docs } }`。由维护者发送。回答 `{ projects }` |
| `projects.status` | 无 | 与 GitHub 的连接：`source`、`connected`、`login`、`apiBase`，`cache` 里的限额，以及 `counts` 里已保存的未关闭拉取请求和议题的数量；没有保存列表时是 `null` |
| `cards.switch` | `path`、`line`、`card` | 把 `line` 里的链接显示为[卡片](contract/cards-and-diagrams.zh-CN.md#哪些链接是卡片)（`card: true`）或链接。回答 `{ changed }` |
| `cards.resize` | `path`、`line`、`width` | 设定卡片的宽度，100 到 4000 像素；`null` 表示默认宽度。回答 `{ changed }` |
| `cards.refresh` | `path` | 重新获取一篇笔记的卡片。回答 `{ cards }`，即卡片的数量 |

`cards.switch` 和 `cards.resize` 会改动笔记，需要编辑权限。没有什么要改时，`changed` 是 `false`；设定宽度时，如果那一行不是卡片，也是如此。那一行没有单独的链接时，会被拒绝（`NOT_FOUND`）。

## 协作存储、协作日志和诊断记录

| 请求 | 参数 | 回答和规则 |
| --- | --- | --- |
| `store.status` | 无 | `layout`，迁移到结构 2 是否正在进行或 `unfinished`，谁已经 `ready`，以及上次迁移 `last` |
| `store.catalog` | 无 | 协作存储的全部[位置](contract/store.zh-CN.md#记录)，写作 JSON：`{ schema, layout, root, places, local }` |
| `store.migrate` | `force` | 把[协作存储迁移](contract/store.zh-CN.md#迁移协作存储)到结构 2。由拍板成员发送。`force: true` 不等待使用旧版本的成员。回答 `store.status` |
| `maintenance.status` | 无 | `{ blocked, admin, device, shared, lifecycle }`：[清理](contract/store.zh-CN.md#清理)会做什么；需要等待时，`blocked` 写明原因 |
| `maintenance.clean` | `dryRun`、`shared` | 清理这台设备并重建它的缓存；写 `shared: true` 时清理协作存储，由维护者发送。只看说明时回答 `{ blocked, items }`，真正执行时回答 `{ removed, failed, rebuilt }` |
| `journal.receipts` | 无 | 各次删除，最新的在前：`id`、`actor`、`at`、`entities` 和 `restorable` |
| `journal.restore` | `receipt` | 按 `receipt` [撤回一次删除](contract/journal.zh-CN.md#删除与恢复)。由删除的成员或维护者发送。回答各个键，例如 `decision/<id>`。有人要求时才发送 |
| `journal.held` | 无 | `{ files, records, ignored }`：这台设备上[不算数的内容](contract/journal.zh-CN.md#不算数的文件)、原因，以及由谁加入 |
| `journal.capacity` | 无 | `{ active, limit, hidden, loose, packs, coldTopics, settleDays, warning }`：协作日志有多满 |
| `journal.cold` | `keys`、`kind`、`path`、`review`、`hidden` | 还没有加载的[已打包](contract/journal.zh-CN.md#打包)主题：`{ count, topics }`。`kind` 是 `decision`（可以加 `review`）或 `thread`（可以加 `path`）；或者写 `hidden: true`；或者写 `keys`，例如 `["decision/<id>"]` |
| `journal.thaw` | `keys`、`kind`、`path`、`review`、`hidden` | 为这次会话加载这样的主题；`keys`、`kind` 和 `hidden` 必须给出一个。回答数量 |
| `journal.compact` | 无 | 马上打包已了结的主题。回答 `{ packs, topics, events, removed, repaired, healed, temporary }`；什么都没做时有 `reason` |
| `history.query` | `id`、`limit` | 任务和提及的[观察到的历史](contract/journal.zh-CN.md#观察到的历史)，全部的，或某个 `id` 的，最新的在前。`limit` 是 1 到 500，默认 50 |
| `history.compact` | `dryRun` | 打包这些历史。只看说明也要由维护者发送。回答 `{ dryRun, records, bytes, packs, removed }` |
| `diagnostics.recent` | `limit`、`level`、`plugin`、`event`、`since` | 内存里最新的[诊断记录](contract/store.zh-CN.md#诊断记录)，最后一条排在末尾。`level` 是 `error`、`warn`、`perf` 或 `info`，`plugin` 是插件的 ID，`event` 是名称的开头，`since` 是 ISO 时间；`limit` 是 1 到 500，默认 100 |
| `diagnostics.stats` | 无 | 启动以来各级别的数量，还有多少等待写入，以及 `file`，即这台设备本月的文件 |
| `diagnostics.flush` | 无 | 马上写入等待中的记录。回答 `{ written }` |

## 旧版本

- 0.1.0-dev.22 及之前，多数 `comment.` 请求会忽略不认识的参数；它们拒绝时常常回答 `FAILED`，尽管什么都没有写入。
- 0.1.0-dev.22 及之前，没有 `set` 的 `document.reviewers` 会去掉所有审阅人；`document.update` 不认识 `policyRevision`。
- 0.1.0-dev.22 及之前，路径以 `./` 开头或带有 `\` 时，`access.check` 对受限的页面也回答 `ok: true`。
- 0.1.0-dev.22 及之前，`board.layout.set` 不认识 `base`：以后移动的为准。
- 0.1.0-dev.22 及之前，`notify.get` 把每条评论截断到 2,000 个字符，而且不说明；`notify.resend` 总是失败。
- 0.1.0-dev.19 之前的版本不认识 `notify.board`、`notify.get`、`notify.ack`、`notify.identities`、`lifecycle.health` 和 `lifecycle.log`。
