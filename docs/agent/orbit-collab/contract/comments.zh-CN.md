---
added: 2026-12-23
---

# 评论

[English](comments.md) | 简体中文

评论是什么，属于哪个页面和哪段原文，怎样跟着原文走，还没发出去的文字怎么办，以及怎样读取页面的修改记录。成员看到的样子见[指南](../../../human/zh-CN/orbit-collab/comments.md)。改动怎样保存，见[协作日志](journal.zh-CN.md)；谁能做什么，见[权限](rights.zh-CN.md)页。

源码：`Obsidian/orbit-collab-core/comments.js`、`Obsidian/orbit-collab-core/comment-writes.js`、`Obsidian/orbit-collab-core/anchor-hints.js`、`Obsidian/orbit-core/collab/anchor-track.js`、`Obsidian/orbit-core/comments/draft-page.js`、`Obsidian/orbit-core/comments/edition.js`、`Obsidian/orbit-core/comments/rendered-sections.js`、`Obsidian/orbit-core/collab/changes.js`

## 记录

| 记录 | 位置 | 何时消失 |
| --- | --- | --- |
| 评论、回应 | [协作日志](journal.zh-CN.md) | 不会消失；删除只是把它隐藏 |
| 位置提示 | `Collaboration/state/anchors/<thread>--<login>--<device>.json`，全队共享 | [位置提示](#位置提示)，第 5 条和第 6 条 |
| 正在写的评论和回复 | 本地存储，`orbit-comments-drafts:<login>` | 发送或清空之后 |
| 还没发出的回复、没存的编辑 | 本地存储，`orbit-comments-unsent:<login>` | 写进协作日志，或成员放弃它们之后 |
| 每个讨论跟踪到哪个版本 | 本地存储，`orbit-comments-anchor-follow` | 随讨论一起；超过 512 个讨论时，先去掉最早的 |
| 每个讨论上次的位置 | Orbit Comments 文件夹里的 `snapshots/comment-locations.<device>.json` | 不会消失；每次重写 |
| 上次查看页面修改记录的情况 | 本地存储，`orbit-changes-seen` | 超过 1,000 个页面时，先去掉最早的 |

在看板和决策里写的回复，也用同样的办法保存，只是名称不同，例如 `orbit-board-drafts:<login>`。

```json
{
  "owner": "alice", "authors": ["alice"],
  "taskId": "", "decisionId": "", "documentId": "<uuid>", "parentId": "",
  "text": "Which week?", "resolved": false, "deleted": false,
  "anchor": {
    "kind": "range", "path": "Notes/Plan.md", "documentKey": "",
    "documentHash": "<sha256>", "textHash": "<sha256>", "from": 8, "to": 26,
    "quote": "We ship on Friday.", "prefix": "# Plan\n\n", "suffix": "\n\n## Risks\n"
  }
}
```

1. `taskId`、`decisionId` 和 `documentId` 只填一个。页面上的讨论，以第一条评论的 ID 作为自己的 ID：这条评论的 `documentId` 就是它自己的 ID，所有回复也带着它。`parentId` 写明回复的是哪条评论。
2. 只有页面讨论的第一条评论有 `anchor`：针对整个页面（`document`），或针对一段原文（`range`）。`documentKey` 是页面在[共享记录](people-and-pages.zh-CN.md#页面的共享记录)里的 `documentId`，没有就留空。位置按 UTF-16 单元计算，换行一律算作 `\n`，不计字节顺序标记。`quote` 最多 4,000 个字符，`prefix` 和 `suffix` 各 64 个。
3. `range` 补上原文的完整长度和两端，所以可以比 `quote` 更长。带 `mode: "structure"` 时，它代表一个完整的结构：段落、列表、列表项、代码、公式、表格、标注块、引用、嵌入、脚注、HTML 块、分隔线、隐藏的注释，或者标题连同它的章节。
4. `origin` 说明页面上的一条评论或回复是对着什么写的，以后不再改变：版本（文件的 SHA-256 和 Git 的 blob ID）、当时的原文（截到 1,000 个字符）、所在的行和标题。
5. `authors` 写明成员；评论由 Agent 写时，成员前面还有 `agent`，另有字段 `agent` 写明它运行在什么工具里、用什么模型。两者都由协作日志填写。
6. 一条评论最多 10,000 个字符。知识库之外的图片和媒体从不加载；图片只显示它的说明文字。代码怎么写，就怎么显示、着色、画成图表和复制。

## 讨论

1. 身份已确认的团队成员，只要看得到页面，就能在上面评论、回复和回应，即使只有部分人能编辑它。在任务和决策上则需要编辑权。
2. 评论的文字只有作者能改。评论由它的作者或管理员删除和恢复。讨论由发起人（第一条评论的作者）或管理员解决和重新打开。
3. 评论以已保存的文字为准；还没保存的输入会先保存。归档里、私有文件夹里和共享工作区之外的页面，都不能评论。
4. 每次写入都要写明成员看到的版本：评论的（`expectedHeads`）、讨论的（`expectedTopicHeads`）、所回复评论的（`expectedParentHeads`）和页面的（`expectedSourceHash`）。只要有一个已经变了，就什么都不写。
5. 已解决的讨论不能再回复，要先重新打开。任务和决策可以有好几组对话；全部对话都已解决，或者最新的评论已解决并且出自主事的人（所有者、负责人或管理员），整个讨论就算已解决。
6. 页面不在了或者无法确定时，不接受新的文字、回复和回应。讨论的发起人仍可以解决和重新打开讨论，删除和恢复自己在其中的评论；管理员可以处理全部评论。
7. 页面已删除或在归档里时，讨论不出现在界面的任何列表里。请求 `comment.threads` 带上 `document: "any"` 仍会给出它。页面回来，讨论也回来。
8. 这台设备读不出来的评论，在讨论里仍占一条，没有文字，只写明原因。
9. 页面别处改动时，阅读视图会保留已经画好的段落。因此每有一份新保存的文字，Orbit 都重新向 Obsidian 询问一个段落在哪几行，而且只有 Obsidian 显示的正是这份文字时才采用。在那之前，这个段落上不写评论，旁边也不出现标记、评论卡片或选框；大约 13 秒内 Orbit 会自己再看几次。嵌入到别处的页面片段不带页面的其余部分，要评论其中的段落，请到原页面上评论。

### 讨论属于哪个页面

1. 带 `documentKey` 的讨论，属于唯一带这个 ID 的页面。有好几个页面带它时，讨论的状态是 `ambiguous`。
2. 其他讨论都属于写下时名称为 `path` 的那个页面。这个页面在本机改名或移动，或者随提交改名或移动，讨论都跟着走；别的页面后来用上这个名称，讨论也留在原来的页面上。
3. 文件消失后，讨论先等着，直到查明它移到了哪里。
4. 页面回到最后的位置，讨论也就回来：ID 相同或文字相同时立即回来；文字不同时，要等移动情况读完，并且其中没有指向别处。
5. 页面删除后，讨论归之后第一个写在这个名称下的页面，除非同样的文字又放回了原处。文字变了再放回来的，算是新的页面：如果中间有别的页面用过这个名称，讨论就在那个页面上，不管它现在在哪里。

### 状态

| `status` | 讨论 | 卡片上的文字 |
| --- | --- | --- |
| `attached` | 找得到原文。`exact: false` 表示是按文字或历史找到的，不在当初记下的位置 | |
| `attached`，带 `deleted: true` | 原文的文字没有了，但知道它在前后文之间的位置 | **被评论的文字已删除。** |
| `pending` | 正在定位；屏幕上保留上次的位置 | |
| `ambiguous` | 有几处同样吻合 | **这段文字在文档中出现了多次，无法确定是哪一处。** |
| `detached` | 失去了原文或页面 | **被评论的原文已被修改或删除。** |
| `deleted` | 页面已被删除 | 不出现在任何列表里 |

失去原文的讨论会留下 `fallback`：原来标题下最近的结构，没有就取那一节，再没有就取整个页面。`follow` 说明历史里发生了什么：**评论后已改动**，或者**跟踪已结束**，并写明原因和版本。在请求的回答里，`exact: false` 写作 `moved`，针对整个页面的讨论，状态是 `document`。

## 跟踪原文

从选中原文时的版本开始，页面每个提交过的版本都会用来跟踪原文，一直跟到今天的文字。每台设备都根据同一份历史，各自算出结果。

| 规则 | 页面发生了什么 | 评论怎样 |
| --- | --- | --- |
| C1 | 原文之外有改动 | 跟着原文移动 |
| C2 | 原文被编辑，或在原处被替换 | 留在那里，对应现在的文字 |
| C3 | 结构增加或减少了列表项、行或句子 | 覆盖整个结构 |
| C4 | 原文被移走 | 跟到唯一能确定的新位置 |
| C5 | 页面改名或移动 | 跟着走，别的页面用上旧名称时也一样 |
| C6 | 段落、列表项或引用变成了其中的另一种 | 保持不变 |
| C7 | 选中的文字没有了，所在的块还在 | 改为对应整个块，并说明这一点 |
| E1 | 原文被删除，被替换而看不出换成了哪一处，或者有几处完全一样 | 结束：`removed`、`replaced` 或 `ambiguous` |
| E2 | 结构被破坏：表格缺了第二行，代码缺了围栏，章节缺了标题 | 结束：`broken`；仍然留意那几行 |
| E3 | 页面被删除 | 结束：`deleted` |
| E4 | 没有哪个版本含有原文，或者历史读不出来 | 状态是 `not-followed`；由记下的文字决定 |
| R1 | E1 之后，又有一处能确定 | 重新跟踪 |
| R2 | E2 之后，那几行周围的结构又完整了 | 重新跟踪 |
| R3 | E3 之后，页面回来了，并且有一处文字相同 | 重新跟踪 |

1. 起点是 blob ID 相同的版本；没有时，在时间最近的 24 个版本里找 SHA-256 相同的。都没有时，连同前后文一起查找原文：先看选中之前的最后一个版本和之后的五个版本，再从最新的往回找。
2. 结束之后，每个新版本都与最后一次能确定的版本比较。`ambiguous` 之后，任何能确定的一处都算；`removed` 和 `replaced` 之后，只认文字相同的一处。
3. 一个值属于它上方或前面的标签：标题、以冒号或问号结尾的一行、上级列表项、冒号前的名称、所在行的第一个单元格。值被替换后，评论仍留在那里，即使旧的值现在出现在别的标签下。
4. 紧挨着原文粘贴一份副本后，两处都无法确定。一旦两处有了差别，评论会自己回来。
5. 历史读完之前，以及 E4 之后，由记下的文字决定：先看当初的位置，再找 `quote`，最后看 `prefix` 和 `suffix` 之间的内容。至少要留下 60% 的词，而且最好的一处要明显领先。
6. 版本来自 Git：页面用过的各个名称下的提交，最多 24 个名称。大于 2 MiB 的版本读不出来。设备从上次跟踪到的版本继续，这个版本由提交和 blob ID 一起认定。合并之后，如果这个提交对应的已是另一份文字，就从起点重新跟踪。

## 位置提示

1. **重新选择范围**把评论移到本页的另一段原文。这需要页面的编辑权，对已解决的讨论也有效。讨论的发起人或管理员写入新的 `anchor`；其他人写一条带 `source: "selected"` 的提示，最多 4,000 个字符。
2. 以最新的选择为准。它使锚点和更早的提示都失效；新的 `anchor` 使所有提示失效。
3. 设备自己也会写提示：成员自己的输入挪动了原文，2 秒后写 `mapped`，同一讨论最多每 10 秒一次；发起人的设备相隔 5 秒、两次在同一处找到改动过的原文，而且最近 10 分钟没有其他设备写过提示，就写 `confirmed`。两种都只用于未解决的讨论，并且只在单凭记下的文字找不到那里时才写。
4. 写提示的人是成员，并且可以编辑页面，提示才算数。还不知道页面的权限时，所有提示都不算数，也都不删除。
5. 讨论被永久删除、换了新的 `anchor`、已解决或已打包时，设备会删除自己的提示。比最新的选择更早，或者比新的 `anchor`、解决或删除更早的提示，任何设备都会删除；设备不明的提示，在 30 天后删除。
6. 讨论解决或打包后，成员选定的范围仍然保留。这台设备看不到的讨论，或者有冲突的讨论，提示全部保留。提示对应的 `anchor` 这台设备还没见过时，也保留。
7. 超过 16 KB 的文件，或者日期超前一天以上的文件，不予理会。

```json
{
  "schema": 1, "topicId": "<uuid>", "writer": "bob", "device": "0a1b2c3d", "source": "selected",
  "anchorHash": "<sha256>", "at": "2026-12-23T08:00:00.000Z", "path": "Notes/Plan.md", "documentKey": "",
  "documentHash": "<sha256>", "textHash": "<sha256>", "from": 8, "to": 26,
  "quote": "We ship on Friday.", "prefix": "# Plan\n\n", "suffix": "\n\n## Risks\n"
}
```

## 草稿与发送

1. 草稿从动笔起就属于它的作者，也属于它的页面或讨论。以后只看这一点，不看屏幕上是哪个页面、哪个账号。
2. 页面按文档 ID 识别；没有 ID 时，按路径，以及这台设备当时知道哪些页面已经离开这个路径，不论是否已提交（`api.moves.leftFrom`）。**发送**会发到页面现在的位置；位置变了，会告诉成员。页面在哪里无法确定时，什么都不发送，文字保留。涉及这个页面的提交还没读完时，只有同一路径上的页面，内容仍和开始写评论时一样，才会发送。同名的页面会给出这些文字，并附上警告。已删除的页面不在任何地方，即使它用过的名称现在属于另一个页面；改名后又改回来的，仍是同一个页面。
3. 成员写评论期间页面有了改动时，只要同样的文字仍在唯一确定的一处，评论就发到那里。否则拒绝发送，文字保留。
4. 评论在发送之前就有 ID，所以再试一次也不会写成两条。
5. 被拒绝的评论回到它的卡片里，并写明原因。被拒绝的回复，在回复框空着时回到回复框；否则留在讨论里，带有**重试**和**编辑**。Obsidian 关闭时还在发送的回复也是这样。卡片或讨论不在屏幕上时，会有一条通知，可以**打开**；任务和决策的则可以复制。
6. 卡片关闭后文字还在：下次选中的范围与它的原文重叠时会给出；原文已经没有了，就在这个页面的下一次评论时给出，并说明这一点。
7. 另一个账号登录时，打开的卡片会关闭。里面的文字、有关的通知和**撤销**，都等作者回来。
8. 编辑评论期间，评论在别处有了改动，就会显示新版本，并再问一次。评论已被删除时，保存会让它回来；已被永久删除时，文字会放进回复框。
9. 设备保留 64 份草稿，共 200,000 个字符；还没发出的回复和编辑另算，数量相同。本次启动之前的草稿先让位；放不下的留在内存里，并告诉成员。
10. 卡片里有文字、正在发送、文字无法保存，或者有关的通知还开着时（`hasUnsavedWork()`），Orbit Sync 不会为了更新而重新加载 Orbit Comments。

## 删除与撤销

1. **删除**把评论标为 `deleted`：文字隐藏，回复保留。**永久删除**通过[删除回执](journal.zh-CN.md#删除与恢复)隐藏评论和它下面的全部内容，页面不在了也可以用。
2. 删除的人在 8 秒内可以就地撤销，每个视图里都可以。
3. 之后，有回复的已删除评论显示为**此评论已删除**，作者和管理员可以**恢复**。没有回复的不再显示；请求 `comment.state` 可以让它回来，`journal.restore` 可以撤销永久删除。

## 回应

1. 每位成员对一条评论只有一个回应：`like`、`dislike`，撤回之后是 `neutral`。已删除的评论不能回应，已解决的讨论可以。
2. 同一成员的两台设备给出不同的回应时，在成员决定之前都不算。

## Agent 的评论

1. Agent 以这台设备上成员的权限写评论。`agent` 含有 `harness` 和 `model`，各 1 到 40 个字符，不能有 `@` 和换行。请求里写明作者、操作者或所有者时，会被拒绝。
2. 选择器指出原文：引文加上 `prefix`、`suffix` 或 `occurrence`，起点和终点，行号，标题，结构，或者整个页面。有几处符合或者一处都没有时，请求被拒绝，消息里列出最多 10 个候选。从不猜测。
3. Agent 不在归档的页面上评论。

[桥接参考](../agent-bridge-reference.zh-CN.md)里有这些请求：`comment.threads`、`comment.thread`、`comment.select`、`comment.post`、`comment.reply` 和 `comment.state`。

## 提及

评论和笔记用同样的规则。

1. `@` 加上成员的登录名、名称或别名，就提及这位成员，不分大小写。名称里有空格时要加花括号：`@{Alice Chen}`。
2. `@all`、`@everyone` 和 `@所有人` 提及所有成员。
3. 后面可以直接接中文，不用空格；以能认出的最长名称为准。
4. 两位成员共用的名称，谁也不提及。不认识、但可以是 GitHub 登录名的名称，就当作那个登录名。
5. 代码、公式、链接、网址、隐藏的注释和 `\@` 都不算提及。

## 页面的修改记录

1. 修改记录就是页面在 Git 里的提交，包括它以前各个名称下的，不含合并提交：先取最新的 100 次，再取到 300 次。取到上限时会说明。
2. 同一成员接连的提交，间隔不到 30 分钟，或者属于同一次编辑，就算作一处改动。上次查看的位置总会把它们分开。成员就是提交的 noreply 邮箱里的登录名。
3. 成员上次查看时还没有的改动算新的，较早写成、后来才到的也算。自己的改动从不算新。还没看过时，这台设备上的 Orbit 第一次询问之后的改动算新。
4. 一次查看只对一个账号、一个页面和一台设备有效：在标签页里读过修改记录，或者修改记录的按钮在页面旁边显示过，就算看过。
5. 大于 1 MiB 的版本不做对比。
6. 评论显示在写下它时的版本上，按 blob ID 查找；查不到就按时间。

## 错误

| 成员看到的文字 | 何时出现 |
| --- | --- |
| **你写评论期间，这段内容有了改动。请重新选中它，你的文字还在。** | [草稿](#草稿与发送)，第 3 条 |
| **你评论的那个页面已被移走、替换或删除。评论没有发送，你的文字还在。** | 草稿，第 2 条 |
| **请先保存原文，再添加评论。** | 在页面里输入的文字，4 秒内还没有写进文件 |
| **身份或视图已改变。请重新选择文字，你写的内容已保留。** | 评论发出之前，另一个账号登录了，或者 Orbit Identity 重新启动了 |
| **未保存，草稿已保留。请检查身份、原文和讨论是否有变化，再重试。** | 新评论因其他原因被拒绝 |
| **你在撰写时，这个讨论有了更新。** | 动笔写回复之后，讨论或所回复的评论有了改动。点击**查看最新内容（保留草稿）**，就接受新的版本 |
| **你编辑期间，这条评论有了改动。请对照下面的最新版本，再保存一次。** | 草稿，第 8 条 |
| **你正在写的评论暂时无法保存在本机。请先发送，或复制一份，再关闭 Obsidian。** | 草稿，第 9 条 |

诊断记录会写明原因：`comments.action-failed`、`comments.read-failed`、`comments.place-failed`、`comments.follow-failed`、`comments.hints-write-failed`、`comments.thread-failed`、`changes.read-failed`。

Agent 的评论请求被拒绝时没有写入任何内容，代码说明原因：评论、讨论、页面或自己的表态在读取之后改过，或者讨论已解决，是 `CONFLICT`；操作者没有这项权限，是 `FORBIDDEN`；评论或引用的文字不存在，是 `NOT_FOUND`（`detail`：`ORBIT_COMMENT_SELECTOR_NOT_FOUND`）；请求本身有误，例如引文出现在多处，是 `INVALID_ARGUMENT`（`detail`：`ORBIT_COMMENT_SELECTOR_AMBIGUOUS`）。

## 接口

其他插件使用 `app.plugins.plugins["orbit-comments"].api`，版本 1。每次加载都会新建一个。

| 名称 | 给出什么 |
| --- | --- |
| `renderDiscussion(parent, options)` | 画出一个讨论。`options` 必须有 `owner`、`topicKind`（`task`、`decision` 或 `document`）和 `topicId`。返回的函数会移除这个讨论，它还有 `open`、`close`、`refresh`、`reply`、`focus`、`count` 和 `editing` |
| `openDiscussion(options)` | 讨论已在屏幕上时跳到那里，否则在 `container` 或 `anchor` 里画出它 |
| `reveal({ topicId, commentId, leaf })` | 在讨论的原文处打开页面，位置是 `tab`、`split`、`window` 或当前的窗格 `current`。给出 `{ ok, status }`，值为 `attached`、`moved` 或 `detached` |
| `openThread({ topicId, path, commentId, leaf })` | 同上，讨论显示在侧栏里 |
| `open({ path, topicId, commentId })` | 打开一个页面，或者像 `reveal` 那样打开一个讨论 |
| `topics({ path, member, text })`，也叫 `query` | 页面、任务和决策上的讨论 |
| `threads(filters)`、`thread(id)`、`threadsRevision()` | 页面上的讨论，内容与 `comment.threads` 相同；一段文字，讨论有变化时它也不同 |
| `capture`、`add`、`edit`、`remove`、`resolve`、`react`、`changeRange`、`reattach` | 各种写入，要带上[讨论](#讨论)第 4 条里的版本。`reattach` 还可以把讨论移到另一个页面 |
| `reactions(id)`、`displayQuote(id)` | 回应的数量和成员自己的回应；Markdown 形式的原文 |
| `canChangeRange(id)`、`startRangeChange(id)` | 成员能不能更改范围；开始更改 |

`open`、`reveal`、`openThread`、`threads`、`thread` 和各种写入被拒绝时，会用界面语言说明原因：错误的 `memberMessage` 是给成员看的那句话，有代码时也带上 `code`。

| 事件 | 含义 |
| --- | --- |
| `orbit-comments:ready`、`orbit-comments:unload` | 接口可以用了；接口不能再用了 |
| `orbit-comments:changed` | 评论、评论的位置或账号有了变化 |
| `orbit-comments:open-thread` | 由别的插件发出：效果与 `openThread` 相同 |
| `orbit-history-source:changed` | 历史换了来源，或者现在可以读取了 |

- Identity 里只有一个位置留给评论服务。`registerCommentsProvider(factory)` 接收 `factory` 返回的服务，结束前一个，并给出一个可以撤下它的函数。Orbit Comments 关闭时，`api.comments` 是 `null`：评论仍能从协作日志读取，但每个 `comment.*` 请求都会被拒绝。
- 页面的各个版本，来自最近一次用 `registerHistorySource(app, source)` 登记的来源。`source.versions(path, { blob, hash, at, locate, binding }, { base, after, limit })` 给出 `{ base, start, versions, more, total }`，最早的在前；页面被删除的版本带 `text: null`；遇到 E4 时给出 `null`。

### 团队版和个人版

团队版和个人版共用评论的界面，`Obsidian/orbit-core/comments/`。不同之处由适配器给出。插件继承 `CommentsCorePlugin`，在 `onload` 之前就要有 `this.adapter`；没有插件在场时运行的代码，要在读取协作日志之前用 `useEdition(adapter)` 装上它。团队版用的是 `TEAM_ADAPTER`。它的字段不够用时，可以覆盖类里的方法，例如 `watchChanges`。

| 字段 | 给出什么 | 没有它时 |
| --- | --- | --- |
| `service(app)` | 带有评论的接口；还没就绪时是 `null` | 没有评论 |
| `connect(plugin)` | 登记评论服务，并设置 `plugin.service` 和 `plugin.unregister` | |
| `can(action, record, actor)` | 成员能不能在任务或决策的讨论里写 | 谁都可以，除非记录有冲突 |
| `text(key)` | 涉及人和角色的文字，以及提到本版本的插件或共享工作区的文字，用英文 | `DEFAULT_TEXTS` 里的中性说法 |
| `catalogs` | 译文。错误的原文只有在其中能找到时才显示 | 显示笼统的提示 |
| `edition` | 值为 `team` 时，正文标记上的登录名带 `@` | 不带 `@` |
| `host` | 以哪个插件的语言设置为准 | 用 Obsidian 的语言 |
| `after`、`warming(app)` | 视图要等哪些启动阶段；宿主是否还在启动 | 视图立即启动 |
| `events` | 哪些事件会刷新 `thread`、`sidebar`、`posted`、`service` 和 `legacy` 这几部分 | `orbit-comments:changed` |
| `touches(detail)`、`carriesPayload(event, detail)` | 存储的一处改动会不会涉及评论；旧事件是不是只重复了一遍 | 每次改动都刷新 |
| `excluded(path)`，或者 `store` | 哪些页面不能评论：用规则给出，或者给出存储的文件夹 | 所有页面都能评论 |
| `archived(path, app)`、`hidden(path)` | 哪些页面没有页边栏和标记 | 没有这样的页面 |
| `followPath(app, path)` | 页面现在在哪里，供侧栏使用 | 侧栏一直等待 |
| `loadSettings()`、`saveSettings(values)`、`settingsTab(plugin)`、`deviceKey` | 设置、设置页，以及**显示已解决的讨论**的键 | `data.json`，没有设置页，`orbit-comments-show-resolved` |
| `openHistory(path)`、`changesOf(path)`、`changesSince(path)` | 修改记录；其中的改动 `{ all, others }`；上次查看的时间 | 没有修改记录的按钮 |
| `start(plugin)`、`stop(plugin)`、`follow(plugin)` | 在加载和卸载时运行；跟随存储的布局 | |
| `board`、`purge` | 值为 `false` 时，隐藏通往看板的入口，或隐藏**永久删除** | 两者都有 |

1. `service(app)` 给出 `version: 1`、`getActor`、`get`、`list`、`refresh` 和 `comments`；后者也有 `version: 1`，还有 `document`、`location`、`query`、`pathThreads`、`revision`、`canWrite`、`capture`、`add`、`edit`、`resolve` 和 `refresh`。
2. 其余的都可以没有，对应的部分就不显示：回应、**撤销**、**重新选择范围**、永久删除、已打包和读不出来的评论、人的名称和头像。
3. 这个文件夹里的代码不引用协作日志、权限规则、存储布局、译文表和 Git，只通过适配器使用 Identity 和 Orbit Sync。那里的文字不提只有团队版才有的插件，由 `rule-comments-core` 检查。

## 旧版本

- 0.1.0-dev.18 之前的版本写下的评论没有 `authors`、`origin` 和 `range`，所有者就算作者。那些版本不认识这些字段：从遇到第一条这样的评论起，它们读不到任何新内容，也拒绝每一次写入。
- 0.1.0-dev.22 及更早的版本，在讨论解决或打包后，不再记得成员选定的范围。
- 0.1.0-dev.22 及更早的版本，用另一种格式保存跟踪的进度。更新之后，每台设备会把每个讨论从头再跟踪一遍。
- 0.0.2 和 0.0.3 不认识 `selected`，仍显示旧的原文。
