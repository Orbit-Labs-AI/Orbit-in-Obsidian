---
added: 2026-12-23
---

# 协作存储

[English](store.md) | 简体中文

Orbit 在共享知识库里保存什么，每台设备自己又留着什么：每个位置放什么、由谁写、何时消失、谁能读到。放在这里的事件、历史记录包和历史，见[协作日志](journal.zh-CN.md)。

源码：`Obsidian/orbit-core/collab/store-layout.js`、`Obsidian/orbit-core/collab/store-removals.js`、`Obsidian/orbit-collab-core/store-catalog.js`、`Obsidian/orbit-collab-core/store-move.js`、`Obsidian/orbit-core/storage/account-state.js`、`Obsidian/orbit-core/runtime/diagnostics.js`、`Obsidian/orbit-core/runtime/quit.js`、`Obsidian/orbit-identity/src/store-ops.js`、`Obsidian/orbit-identity/src/maintenance.js`

## 记录

协作存储是知识库最上层的 `Collaboration/` 文件夹，和笔记一样由 Orbit Sync 通过 Git 共享。表中的 `<YYYY-MM>` 是记录所在的 UTC 月份，`<login>` 是 GitHub 登录名，`<device>` 是设备 ID。

| 位置 | 路径 | 内容 | 由谁写 | 何时消失 |
| --- | --- | --- | --- | --- |
| `readme` | `Collaboration/README.md` | 这个文件夹的用途 | Identity，缺少时补上 | 不会 |
| `catalog` | `Collaboration/catalog.json` | 给 Agent 看的这张表 | 维护者设备上的 Identity | 不会 |
| `scope` | `Collaboration/team/scope.json` | 从哪些文件夹读取任务和提及；成员名单所在的页面 | Board，由成员设置 | 不会 |
| `team` | `Collaboration/team/team.json` | 拍板成员和决策格式 | Identity，由拍板成员设置 | 不会 |
| `members` | `Collaboration/team/members.json` | 从名单页面读出的登录名 | Identity，名单变化时 | 不会 |
| `memberFolders` | `Collaboration/team/folders` | `<login>.json`：哪些文件夹属于某位成员 | Identity | 不会 |
| `tasks` | `Collaboration/records/tasks` | `<uuid>.md`：早期版本的任务笔记；新任务写在成员自己的笔记里 | 成员和 Agent | 有人删除这篇笔记时 |
| `tasksDb` | `Collaboration/records/tasks-db` | `<YYYY-MM>/<login>--<device>.jsonl`：页面的编辑权限、编辑者、优先级、负责人、关联决策和 ID | 文件名里的那台设备 | 不会 |
| `tasksBase` | `Collaboration/records/tasks.base` | 早期版本写的任务列表 | 不再写入 | 迁移协作存储时；有人改过就保留 |
| `decisions` | `Collaboration/records/decisions` | `<uuid>.md`：展示一项决策的笔记 | Decisions | 随决策一起；有人加过文字就保留 |
| `canvases` | `Collaboration/records/canvases` | `<uuid>.canvas`：导出成白板文件的任务 | Board | 不会 |
| `releases` | `Collaboration/records/releases` | `<tool>-v<version>.json`：要求所有人安装的版本 | 维护者 | 不会 |
| `publications` | `Collaboration/records/publications` | `<uuid>.json`：页面发布到了哪里 | Projects | 这个页面再次发布时 |
| `notices` | `Collaboration/records/notices` | `<YYYY-MM>/<uuid>.json`：留言板上的一条通知 | Notify | 到期 30 天后由发送者的设备删除，或发送者撤回时 |
| `noticeAddresses` | `Collaboration/records/notice-addresses` | `<YYYY-MM>/<uuid>.json`：通知来自和发给哪些 Agent | Notify | 随通知一起 |
| `events` | `Collaboration/log/events` | `<YYYY-MM>/<uuid>.json`：决策、投票、评论、回应、成员名片或视图的一次改动 | 每个插件，通过协作日志 | 移入历史记录包 |
| `history` | `Collaboration/log/history` | `<YYYY-MM>/<uuid>.json`：笔记里任务或提及的一次改动 | Identity | 移入历史记录包 |
| `packs` | `Collaboration/log/packs/events` | `<uuid>.json` 和 `<uuid>.index.json`：已完结的事件 | Identity | 不会 |
| `historyPacks` | `Collaboration/log/packs/history` | `<uuid>.json` 和 `<uuid>.index.json`：较早的历史 | Identity | 不会 |
| `purged` | `Collaboration/log/purged` | `<uuid>.json`：成员删除了什么 | Identity | 撤销删除时 |
| `flags` | `Collaboration/log/flags` | `<uuid>.json`：已归档、已拍板或投票已延长 | Identity | `archived`：决策移出归档时 |
| `admin` | `Collaboration/log/admin` | `<YYYY-MM>/<event>.json`：哪位管理员以所有者的名义做了改动 | Identity | 不会 |
| `documents` | `Collaboration/log/documents` | `<YYYY-MM>/<id>.json`：删除后又出现在别处的页面 | Identity | 不会；早期版本写的普通删除记录在清理时删除 |
| `lifecycle` | `Collaboration/log/lifecycle` | `<YYYY-MM>/<uuid>.json`：一次归档、删除或恢复；`<YYYY-MM>/<device>.actions.jsonl`：Identity 随后自行做了什么 | Identity | 不会 |
| `diagnostics` | `Collaboration/log/diagnostics` | `<YYYY-MM>/<login>--<device>.jsonl`：错误和警告 | 文件名里的那台设备 | 3 个月后 |
| `explorer` | `Collaboration/log/explorer` | `<YYYY-MM>/<device>.jsonl`：分区的改动 | 那台设备上的 Split View | 3 个月后；有名称的存档除外 |
| `staging` | `Collaboration/log/staging` | 正在写入的改动所用的文件 | 协作日志 | 立即；遗留的在 1 天后 |
| `accounts` | `Collaboration/state/accounts` | `<login>/<namespace>--<device>.json`：[账户状态](#账户状态) | 文件名里的那台设备 | 逐条到期；整个文件在[清理](#清理)时 |
| `devices` | `Collaboration/state/devices` | `<login>--<device>.json`：设备运行哪个构建版本 | 文件名里的那台设备，构建版本变化时 | 清理时 |
| `anchors` | `Collaboration/state/anchors` | `<topic>--<login>--<device>.json`：评论所指的段落现在在哪里 | 那台设备上的 Comments | 不再有讨论需要它时 |
| `index` | `Collaboration/state/index` | 早期版本的 `<login>.json`；已没有版本读取 | 不再写入 | 清理时 |
| `conflicts` | `Collaboration/state/conflicts` | `<uuid>.json`：两位成员都改过的段落的另一个版本 | Sync | 有人选定版本时 |
| `boards` | `Collaboration/state/boards` | `default/<login>--<device>.jsonl`：白板上的位置 | 文件名里的那台设备 | 随任务一起 |
| `reports` | `Collaboration/reports` | Agent 的报告；Orbit 不读取 | Agent | 不会 |

1. 名称里带 `<device>` 的文件只由那台设备写入；其他设备只读取，最多删除它。这个 ID 就是 `orbit-identity-device` 里的 ID；`anchors` 只取前 8 个字符，`explorer` 用自己的 ID。
2. 以 `.tmp` 结尾的文件属于正在进行的写入。Orbit Sync 从不提交协作存储里的这种文件。
3. Orbit 不从协作存储读取任务或提及，只有 `tasks` 里的笔记例外。
4. Obsidian 退出时，会先写完 `accounts`、`diagnostics` 和 `boards` 里还没写入的内容，全部加起来最多等 3 秒。
5. Orbit 从协作存储里删掉一个文件之前，先在这台设备上记下它的路径和内容标记（`removeRecord`、`noteRemovals`）。这条记录只对删掉的那份内容有效。`anchors` 里的文件不论哪个版本都有效，因为 Orbit 会就地改写它们，而且每个文件只由一台设备写入。其他不见了的文件，哪怕只有一个，Orbit Sync 都会先问；哪些只是移动、不算不见，见[等待确认的删除](sync.zh-CN.md#等待确认的删除)。

## 谁能读到什么

1. 拿到知识库的人都能读到整个协作存储。它是共享的，不是保密的。
2. 这些位置存有成员或 Agent 写的文字：`tasks`、`tasksDb`（早期版本留下的任务副本）、`decisions`、`canvases`、`releases`、`notices`、`events`、`history`、`packs`、`historyPacks`、`anchors`、`conflicts` 和 `reports`。
3. 其他位置只有 ID、登录名、路径、时间、设置和名称，没有笔记、评论或任务的文字。
4. 删除或归档只是隐藏，不会抹掉内容，见[删除与恢复](journal.zh-CN.md#删除与恢复)。

## 存储结构

团队的协作存储使用上面的结构 2。早期版本使用结构 1；知识库在迁移之前一直用它。

| 结构 1，在 `Agent/collaboration/` 下 | 结构 2，在 `Collaboration/` 下 |
| --- | --- |
| `settings.json`、`team.json`、`members.json`、`member-folders/` | `team/scope.json`、`team/team.json`、`team/members.json`、`team/folders/` |
| `tasks/`、`tasks-db/`、`tasks.base`、`decisions/`、`canvases/`、`releases/`、`publications/` | 名称不变，在 `records/` 下 |
| `notices/`、`notice-addresses/` | 名称不变，在 `records/` 下，每月一个文件夹 |
| `events/`、`history/`、`admin/`、`documents/`、`lifecycle/` | 名称不变，在 `log/` 下，每月一个文件夹 |
| `purged/`、`flags/`、`diagnostics/`、`staging/` | 名称不变，在 `log/` 下 |
| `packs/`、`history/packs/`、`explorer-history/` | `log/packs/events/`、`log/packs/history/`、`log/explorer/` |
| `accounts/`、`devices/`、`anchors/`、`index/`、`conflicts/`、`boards/` | 名称不变，在 `state/` 下 |
| `README.md`、`catalog.json`、`reports/` | 名称不变 |

1. 有 `Collaboration/store.json`，就是结构 2。只看这个文件在不在；里面写的是谁在何时做了迁移。
2. `Collaboration` 不区分大小写，它下面的一切都区分。
3. 只有能列出协作存储的文件夹、其中又没有 `store.json` 时，才是结构 1。文件夹存在却打不开，按结构 2 处理。
4. 连知识库本身都列不出来时，设备沿用已知的结构，2 秒后再看，然后隔 10 秒，之后每 60 秒一次。还不知道结构的设备会等待。
5. `store.json` 出现或消失时，无论发生在本机还是来自拉取，所有插件立即切换，不用重启。

## 迁移协作存储

`store.migrate` 把知识库从结构 1 迁移到结构 2。

1. 只有拍板成员能发起，而且 Orbit Sync 必须正在同步这台设备。迁移期间 Orbit Sync 等待，所以团队在一次提交里收到全部改动。
2. 这些情况会拒绝：团队没有拍板成员，Orbit 还不知道任何成员，协作日志有诊断问题，或有成员还没准备好。`force: true` 可以不等没准备好的成员。
3. 成员至少有一台设备运行能读结构 2 的构建版本，而且最近 30 天用过的设备都不低于它，才算准备好。使用时间取两者中较晚的一个：设备记录构建版本的时间，和它最新的账户状态。
4. 先检查所有文件。只要有一个文件没有安全的新路径，或者要放进月份文件夹的记录没有有效的 `at`，就什么都不移动。
5. 已有的文件从不覆盖。两份相同，就删掉旧的；不同，就都保留并列出。只有 Orbit 生成的页面会让位给有人写过的页面。
6. 有文件移不动时，已移动的文件会移回去。
7. 移动过的笔记里的相对链接会改好。`store.json` 最后写入。
8. 迁移中途停下时，包括 Obsidian 退出，这台设备上的 Orbit Sync 会一直等到迁移完成或退回，所以团队不会收到半次迁移。用 `store.migrate` 完成它；第 2 条的检查只剩拍板成员这一项。只有在 Orbit Sync 里点**恢复**才会提前结束等待，文件就按当时的样子共享出去。
9. 旧设备之后仍写进旧文件夹的文件，由 Identity 在启动时和文件到达 10 秒后归位。`accounts`、`devices` 和 `anchors` 以较新的文件为准，时间相同或未知时两份都保留。`index`、`members` 和 `memberFolders` 以新位置的文件为准。其他文件按第 5 条处理。留在原处的文件，包括无法和副本比对的，都会在 Identity 的状态里列出。

## 这台设备自己的文件

这些文件都不会提交。Orbit Sync 从配置文件夹只提交 Obsidian 的五个设置文件、共享插件的构建文件、主题和 CSS 片段。

| `<config>/plugins/` 下的文件夹 | 文件 | 内容 |
| --- | --- | --- |
| 每个有设置的插件 | `data.json` | 设置；哪些由团队共享，见[团队文件](team-files.zh-CN.md)页 |
| `orbit-identity` | `index/<login>.json` | 历史上次记录时的任务 |
| `orbit-identity` | `index/sources.cache.json`、`history-entries.json`、`journal-cache/` | 笔记、历史和协作日志的缓存，包括其中的文字 |
| `orbit-identity` | `snapshots/moves-index.<device>.json` | 从 Git 读出的页面去向 |
| `orbit-comments` | `snapshots/comment-locations.<device>.json` | 评论所在的位置 |
| `orbit-notify` | `delivery/<device>/`、`stats-cache/` | 这台设备提醒过什么；每日统计 |
| `orbit-projects` | `snapshots/` | GitHub 的回应 |
| `orbit-tweet-card` | `cache.json` | 卡片 |
| `orbit-sync` | `device.json`、`config-state.json` | 这台设备的选择；Orbit Sync 信任什么 |

1. `.git/orbit-sync/` 存放 Orbit Sync 必须记住的内容，例如暂留的修改和已另存的版本，还有这台设备上的慢操作。
2. Obsidian 的本地存储里有设备 ID（`orbit-identity-device`）、没有发出的草稿、Orbit 从协作存储里删掉而还没提交的内容（`orbit-store-removals`）、[只留在这台设备上](team-files.zh-CN.md#私有文件夹)的页面有哪些设置在等它回来（`orbit-kept-settings`）和视图的样子，键以 `orbit-` 或 `split-explorer-` 开头。清空它，设备就会得到新的 ID；对团队来说，它就是一台新设备。
3. 缓存缺失、损坏或版本不同时，会重新生成。其他小记录用 `Obsidian/orbit-core/runtime/record-file.js` 的 `readRecord` 读取：暂时读不出来的文件不算空文件，也不会被覆盖；损坏的文件改名为 `<file>.unreadable-<time>` 保留。
4. 视图先用快照（`viewSnapshot`、`fileSnapshot`）立即画出上次的样子。版本、账户和设备都相同，快照才有效。本地存储里的快照最多 256 KiB，`snapshots/` 里的最多 4 MiB，除非使用者另定上限；超出的不保存。

### 读不出来的设置

Board、Comments、Notify、Split View、Diagrams 和 Cards 通过 `plugin-data.js` 读写 `data.json`。

1. 文件读不出来时，200 毫秒后再读一次。仍然失败，就把原始字节复制到旁边的 `data.unreadable-<hash>.json`，继续使用现在的设置，并用通知说明副本在哪里。
2. 读不出来的设置不会变成默认值再存回去。连副本都存不下时，什么都不保存。
3. 保存后会再读一次文件。新设置不在里面，保存就失败，错误码是 `ORBIT_SETTINGS_NOT_SAVED`；只写了一半的文件会恢复原来的内容。如果其他程序同时写了别的设置，就保留那些设置。

## 账户状态

同一个 GitHub 账户的所有设备必须一致的内容。每台设备为每个命名空间写一个文件，并读取这个账户其他设备的文件。

```json
{ "schema": 1, "login": "alice", "namespace": "notify", "device": "<device>", "entries": { "visit:at": [1766476800000, 1766476800000] } }
```

一个条目由键、值和毫秒时间组成。

| 命名空间 | 内容 | 条目保留多久 |
| --- | --- | --- |
| `identity` | 确认过的提醒；入门指南的状态 | 180 天；`onboarding.v1` 长期保留 |
| `notify` | 读过、归档、暂缓和提醒过什么；收件箱从何时算起（`feed:readBefore`、`feed:parts`）；上次查看团队动态的时间 | 180 天；`r:`、`b:`、`ia:` 和 `ix:` 30 天，`z:` 31 天；`visit:` 和 `feed:` 长期保留 |
| `workspace` | 打开的标签页 | 180 天 |

1. 一个键以最新的条目为准，不论哪台设备写的。时间相同时，以设备 ID 较大的为准。值为 `null` 表示删除这个键。
2. 成员的新选择优先于这台设备见过的所有版本，即使那个版本来自时钟偏快的设备。写入时用条目 `@orbit:clock:<n>` 记下被取代的版本，它的值写明键、设备和时间。
3. 时间比本机时钟早到 24 小时以上的条目留在文件里，等到只提前不足 24 小时时才生效。
4. 设备先读过自己的文件，或确定没有这个文件，才会写入。期间文件有变化，就保留文件，稍后再写。
5. 读不出来的文件，不论属于这台设备还是别的设备，都会在 2 秒后重读，再隔 10 秒重读，之后每 60 秒一次。
6. 写入前等待 1.5 秒。失败后依次在 5 秒、30 秒、2 分钟后重试，之后每 5 分钟一次。
7. 一个文件最多 20,000 个条目、900,000 字节。超出后先删最旧的条目，长期保留的除外。超过 1 MiB 的文件不读取，它的设备也不再写入。
8. 值里没有笔记或评论的文字，也没有标题；但会出现笔记的路径。

## 诊断记录

每个插件的错误、警告和慢操作，每行一个 JSON 对象。

```json
{ "v": 1, "ts": "2026-12-23T08:00:00.000Z", "login": "alice", "device": "1f0c2b7a", "plugin": "orbit-identity", "build": "<build>", "level": "warn", "event": "store.layout-unseen", "data": { "layout": 2 } }
```

| 级别 | 写到哪里 | 最迟 |
| --- | --- | --- |
| `error`、`warn` | `diagnostics` 位置，团队共享 | 60 秒 |
| 带 `keep: true` 的 `info` | `diagnostics` 位置 | 30 分钟 |
| `perf`；带 `keep: "local"` 的 `info` | `.git/orbit-sync/diagnostics/<YYYY-MM-DD>.jsonl`，只在这台设备上 | 30 分钟 |
| 其他 `info` | 内存，和其他级别一起保留最近 500 条 | 立即 |

1. 一次操作至少用了 250 毫秒，并且是上次写入以来同类中最慢的 3 次之一，才单独记录；其余只在 `perf.summary` 里计数。
2. 记录保存之前，知识库的路径换成 `<vault>`，用户文件夹换成 `~`，邮箱地址换成 `<email>`，URL 里的用户部分换成 `<credentials>`，GitHub 令牌换成 `<token>`。`text`、`body`、`excerpt` 这类键的值换成 `<redacted>`。
3. 一台设备的文件每月最多 4 MiB，之后只再收 1 MiB 的错误和警告，然后到下个月之前什么都不写。本机文件每天最多 2 MiB，另有同样大小的一份较早部分，保留 14 天。
4. 写入失败时，其中的错误和警告再试一次，其余丢弃。写入超过 30 秒的，都不再重试。

## 清理

**重建缓存并清理**先列出要做什么，确认后才执行。`maintenance.clean` 供 Agent 做同样的事；除非 `dryRun` 是 `false`，它只列出清单。

1. 协作存储正在迁移、Orbit Sync 正在同步，或协作日志有诊断问题时，不删除任何内容。
2. 在这台设备上，它删除安装程序 7 天前留下的内容、协作存储里超过 1 天的 `*.tmp` 文件、其他账户的历史基准，以及已移入账户状态的提醒回执，然后重新生成缓存。`.trash` 里的内容只计数。
3. 共享部分只有维护者能做。它删除 `index` 里的文件、Orbit 在协作存储首页以下生成的 README 页面（正打开着的除外）、早期版本留在 `documents` 里的页面删除记录，以及 `devices` 和 `accounts` 里沉默设备的文件。协作存储里只要有一个文件夹无法列出内容，就什么都不删除。期间 Orbit Sync 等待，所以团队只收到一次提交。
4. 设备的记录、最新的账户状态，以及协作存储里名称含有其 ID 前 8 个字符的所有文件，时间都在 180 天以前，才算沉默。其中有一样读不出来，就不算沉默。它在 `accounts` 里的文件只要还有一项有效，例如长期保留的项，也不会移除。
5. 只要最近 30 天用过的设备里还有构建版本需要它们，`index` 里的文件和 README 页面就先保留。

## Agent 文件夹

知识库最上层的这些文件夹，用哪个名称、大小写如何，Orbit 都能找到。排在前面的名称优先，新建文件夹时也用它。

| 键 | 名称 |
| --- | --- |
| `archive` | `Archive` |
| `attachments` | `Attachments`、`attachments` |
| `store` | `Collaboration`、`collaboration` |
| `guides` | `Guides`、`guides`、`materials` |
| `memory` | `Memory`、`memory` |
| `templates` | `Templates`、`templates` |
| `tools` | `Tools`、`tools` |

## 错误

| 成员看到的文字 | 何时出现 |
| --- | --- |
| **Orbit 正在把共享记录迁移到新的存储结构，请稍后再试。** | 迁移期间写入 |
| **只有拍板成员 @{login} 可以迁移存储。** | 迁移第 1 条 |
| **这项操作需要由 Orbit Sync 同步本设备，团队才能完整地收到改动。请先开启它，再试一次。** | 迁移第 1 条；清理第 3 条 |
| **存储迁移未完成，因此拍板成员设备上的 Orbit Sync 保持暂停。** | 迁移第 8 条 |
| **{legacy} 中有 {count} 个文件与 {path} 中的副本不同，已保留在原处等待检查：{files}** | 迁移第 9 条 |
| **Orbit 暂时读不到这台设备保存的状态，原文件未改动，稍后会自动重试。** | 账户状态第 5 条 |
| **Orbit 暂时读不到另一台设备保存的状态，原文件未改动，稍后会自动重试。** | 账户状态第 5 条 |
| **未能列出所有共享文件夹的内容，因此没有删除任何文件。** | 清理第 3 条 |
| **{plugin}：设置文件读不出来，继续使用现在的设置。原文件已另存为 {path}。** | 设置第 1 条 |

## 接口

| 名称 | 给出什么 |
| --- | --- |
| `store.status`、`store.migrate` | 存储结构、谁还没准备好、上次迁移；执行迁移 |
| `store.catalog` | 以 JSON 列出所有位置（`catalogOf`） |
| `maintenance.status`、`maintenance.clean` | 清理会做什么；执行清理 |
| `diagnostics.recent`、`diagnostics.stats`、`diagnostics.flush` | 内存里的记录；计数；立即写入 |
| `place(key)`、`recordAt(key, id, at)` | 一个位置的路径；其中一条记录的路径 |
| `resolveTop(names, key)`、`teamConfigPath(names, file)` | Agent 文件夹在这个知识库里的实际名称；`Tools/obsidian/` 里的文件 |
| `AccountState` | 账户状态的一个命名空间 |
| `createLogger(app, { plugin, build })` | 一个插件的诊断记录；使用者在卸载时调用 `dispose()` |

请求的说明见[桥接参考](../agent-bridge-reference.zh-CN.md)。

## 旧版本

- 0.0.6 之前的版本只认识结构 1。0.0 系列后来的版本只能找到名为 `collaboration/` 的协作存储，大小写必须一致。
- 0.0 系列的版本仍会读取 `index`。0.1.0-dev.17 之前的版本发现缺少 README 页面时会重新写入。
- 版本遇到不认识的位置会忽略。0.0 系列不认识 `admin`、`documents`、`diagnostics`、`catalog`、`explorer` 和 `boards`；0.1.0-dev.18 之前的版本不认识 `publications`、`notices`、`lifecycle` 和 `staging`；0.1.0-dev.20 之前的版本不认识 `tasksDb`。
