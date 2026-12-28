---
added: 2026-12-29
updated: 2026-12-29
---

# 旧版存储

[English](README.md) | 简体中文

由历史团队版和个人版各自真实代码写入的确定性合成存储，并配有用对应版本自带读取器读出的纯 JSON 预期内容。后续迁移和新读取器都用这 21 个存储验证自身：解包一个存储、运行新读取器，并将结果与 `expected/` 中同名 JSON 逐项比对。

## 预期内容

每个存储在 `expected/` 下都有一个同名 `.json` 文件，顶层结构一致：

- `store`、`edition`、`build`、`layout`、`storeRoot` 和 `description` 标识样本名称、版本线（`team` 或 `personal`）、布局版本及存储根目录（`Collaboration` 或 `Orbit`）。
- `peopleMustStillSee` 在正常版本存储中为 `null`，在每个损坏或意外存储中是一句英文要求，说明人打开该存储后仍必须看到的内容。
- `knownReaderDefects` 在正常存储中为 `[]`。当旧版本自身读取器在某个意外场景下读错时，`expected/` 仍保留正确预期而非错误结果，并把该缺陷记入 `knownReaderDefects`（含 `id`、`collection` 和 `summary`），以验证新读取器能找回旧读取器丢失的数据。
- `collections` 按集合分组，用人能直接读懂的词表达每条记录，不含内部存储信封、日志头指针或原始 YAML 序列化形态。
- `readerHealth` 记录旧读取器自身的健康计数（团队版为 `journalErrors`、`heldFiles`、`heldRecords`；个人版为 `commentSetAside`、`commentHeld`、`choiceUnreadable`、`publicationUnreadable`、`taskDamagedLines`）。

`collections` 内的每条记录都带有 `oldId`（旧标识）和 `oldFile`（所在仓库相对路径），以及易读字段：

- 任务（`tasks`）：`origin`、`title`、`state`（`open`、`in-progress`、`in-review`、`done`、`cancelled`）、`priority`、`due`、`parent`、`blockedBy`、`relatedPages`、`archived`、`when`、`updatedAt`、`text`。团队任务额外包含 `who`、`assignees` 和 `relatedDecisions`；个人任务不含任何成员字段，额外包含 `labels`。
- 评论（`comments`）：`page`、`quote`、`anchorMoved`、`anchorStatus`、`state`、`agent`、`when`、`text` 和 `answers`（每条回复含 `oldId`、`oldFile`、`when`、`text` 及可选 `who` / `agent`）。团队评论额外包含 `packed`、`who`、`adminBy`、`hintFiles`、`reactions` 以及 `fieldConflicts`（仅当并发写入留下相互竞争的字段值时出现）。
- 决议（`decisions`，团队版）与选择（`choices`，个人版）：`title`、`text`、`state`、`options`、`when`；团队决议另含 `who`、`outcome`、`decidedBy`、`closesAt`、`votes`、`answers`、`referenceNote`、`packed` 及可选 `fieldConflicts`；个人选择另含 `chosenOption`、`rationale`、`priority`、`revisitAt`、`updatedAt` 和 `links`。
- 消息（`messages`，团队版）：`title`、`text`、`who`、`agent`、`to`、`state`、`readBy`、`unreadBy`、`when`、`expires`、`addressFile`、`pages`、`tasks` 和 `decisions`。
- 页面与生命周期（`pages`、`lifecycleOps`、`purged`、`attachments`）：当前路径与 `previousPaths`、`state`、权限、未完成或已完成的迁移步骤、清除回执以及个人附件清单。
- 共享日志、配置与本机状态（`history`、`publications`、`releases`、`views`、`accountState`、`whiteboards`、`canvases`、`conflicts`、`explorer`、`diagnostics`、`reports`、`teamConfig` / `personalConfig`，以及包含 `pluginSettings`、`delivery`、`syncState`、`localStorage` 和 `secretRefs` 的 `deviceState`）。

## 解包与接口

所有存储以纯文本、可读 diff 的 `ORBIT-STORE v1` 格式保存在 `stores/` 中（`lib/bundle.mjs`）。每条文件记录保存路径、编码（`utf8`、`base64` 或 `blob`）、末尾换行标记、字节长度与 SHA-256 摘要，文件头还保存清单级 `sha256`、`localStorage` 和 `secretStorage`。32 KiB 及以上的文件会在 `blobs/` 中去重保存一次，因此共用的 205 KiB 规格长文档只存一份，整个 `old-stores/` 目录远低于 3 MB 上限。打包格式也能让 Git 在各种操作系统上完整保存 `.git/orbit-sync/` 文件以及仅大小写或 Unicode 规范化形式不同的路径。

`index.mjs` 导出 `TEAM_STORES`、`MIXED_STORES`、`PERSONAL_STORES`、`ACCIDENT_STORES`、`listAvailableStores`、`readStore`、`readExpected`、`unpackStore`、`unpackStoreToDisk` 和 `openUnpackedObsidian`：

```js
import { readExpected, unpackStore, unpackStoreToDisk } from "./index.mjs";
import { createMemoryDisk } from "../disk.mjs";

const expected = readExpected("team-dev23");
unpackStore("team-dev23", "/tmp/unpacked-store");

const disk = createMemoryDisk({}, { platform: "linux", ignoresCase: false });
unpackStoreToDisk("accident-case-unicode-names", disk);
```

在大小写不敏感或会自动做 Unicode 规范化的宿主机文件系统上，`unpackStore` 会检测路径冲突并抛出 `code === "ORBIT_FS_COLLISION"` 错误（可传入 `{ allowCollision: true }` 覆盖，或改用 `unpackStoreToDisk` 解包到区分大小写的内存磁盘）。

## 重新生成

`generate.mjs` 通过 `quiet-git.cjs` 调用 `git archive` 将历史 Git 标签解出到临时目录，使用固定时钟与确定性 ID 离线运行各标签自己的写入器与读取器，重新写出 `stores/`、`blobs/` 与 `expected/`，并在退出时删除临时目录：

```sh
node Obsidian/orbit-testkit/old-stores/generate.mjs
node Obsidian/orbit-testkit/old-stores/generate.mjs --check
```

传入 `--only` 与逗号分隔的存储名可只重建子集；`--tags-dir` 指定解包目录；`--keep-tags` 保留解出的标签目录；`--skip-extract` 复用已有标签目录。执行 `--check` 会在不改动文件的前提下逐字节验证与已提交文件完全一致。

## 旧版本

7 个版本存储由 6 个 Git 标签生成：`orbit-collab-v0.1.0-dev.20`、`orbit-collab-v0.1.0-dev.21`、`orbit-collab-v0.1.0-dev.22`、`orbit-collab-v0.1.0-dev.23`、`orbit-personal-v0.0.11` 和 `orbit-personal-v0.0.12`，外加 `team-mixed-dev20-dev23`（由一台 `dev.20` 设备 `mayabrooks` 与 `dev.23` 设备 `linwei`、`chenmo` 交替写入）。每个团队版存储包含 3 位虚构成员（含中文姓名）、每人 2 台设备和 1 个助手；每个个人版存储包含 2 台设备且不含任何成员字段。所有版本存储均包含中文、表情符号和共用的 205 KiB 长文档。

### 各版本集合统计

| 集合 | `team-dev20` | `team-dev21` | `team-dev22` | `team-dev23` | `team-mixed-dev20-dev23` | `personal-0.0.11` | `personal-0.0.12` | 为空原因 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `people` | 3 | 3 | 3 | 3 | 3 | — | — | 个人版只有单人使用，无成员名册 |
| `devices` | 6 | 6 | 6 | 6 | 6 | 2 | 2 | — |
| `tasks` | 9 | 9 | 9 | 9 | 9 | 8 | 8 | — |
| `comments` | 3 | 3 | 3 | 3 | 3 | 2 | 2 | — |
| `decisions` | 4 | 4 | 4 | 4 | 4 | — | — | 团队投票决议；个人版改用 `choices` |
| `choices` | — | — | — | — | — | 4 | 4 | 个人单人选择；团队版改用 `decisions` |
| `messages` | 4 | 4 | 4 | 4 | 4 | — | — | 团队通知与助手广播；个人版无此集合 |
| `pages` | 6 | 6 | 6 | 6 | 7 | — | — | 团队受跟踪页面权限与移动记录；个人版无此集合 |
| `lifecycleOps` | 4 | 4 | 4 | 4 | 4 | 4 | 4 | — |
| `purged` | 1 | 1 | 1 | 1 | 1 | — | — | 团队日志清除回执；个人版无团队日志 |
| `attachments` | — | — | — | — | — | 1 | 1 | 个人版附件清单；团队版无此集合 |
| `history` | 3 | 3 | 3 | 3 | 3 | 6 | 8 | — |
| `projects` | — | — | — | — | — | 1 | 1 | 个人版仓库绑定文件；团队版将仓库信息存在设置中 |
| `publications` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `releases` | 1 | 1 | 1 | 1 | 1 | — | — | 团队版本发布公告；个人版无此集合 |
| `views` | 1 | 1 | 1 | 1 | 1 | — | — | 团队日志中的共享看板视图；个人版无此集合 |
| `accountState` | 2 | 2 | 2 | 2 | 2 | 3 | 3 | — |
| `whiteboards` | 1 | 1 | 1 | 1 | 1 | 2 | 2 | — |
| `canvases` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `conflicts` | 1 | 1 | 1 | 1 | 1 | — | — | 团队 `orbit-sync` 冲突卡片；个人版无 `orbit-sync` |
| `explorer` | 2 | 2 | 2 | 2 | 2 | 1 | 1 | — |
| `diagnostics` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `reports` | 1 | 1 | 1 | 1 | 1 | — | — | 团队生成报告目录；个人版无此集合 |
| `teamConfig` | 9 | 9 | 9 | 9 | 9 | — | — | 团队工作区配置键；个人版改用 `personalConfig` |
| `personalConfig` | — | — | — | — | — | 6 | 6 | 个人工作区配置键；团队版改用 `teamConfig` |
| `deviceState.pluginSettings` | 10 | 10 | 10 | 10 | 10 | 8 | 8 | — |
| `deviceState.delivery` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `deviceState.syncState` | 8 | 8 | 8 | 13 | 13 | — | — | 团队 `.git/orbit-sync/` 本机同步状态；个人版无此集合 |
| `deviceState.localStorage` | 9 | 9 | 9 | 9 | 9 | 5 | 5 | — |
| `deviceState.secretRefs` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |

上表中有三处版本差异：`team-mixed-dev20-dev23` 有 7 个受跟踪 `pages`（`dev.20` 对端设备多跟踪了一个页面）；`team-dev23` 与 `team-mixed-dev20-dev23` 有 13 个 `deviceState.syncState` 文件而 `dev.20`–`dev.22` 为 8 个（`dev.23` 新增 `disk-names.json`、`half-moves.json`、`held-config.json`、`held-since.json` 与 `renames.json`）；`personal-0.0.12` 有 8 条 `history` 记录而 `personal-0.0.11` 为 6 条（因为 `0.0.11` 通过 `migrateFromMarkdown` 迁移嵌套依赖任务，且投递状态仍内联在 `data.json` 中而非按设备拆文件）。

### 损坏与意外场景

全部 14 个意外存储都是基于团队版 `dev.23` 的小型独立仓库，用于检验文件损坏、同步竞态与文件系统边界情况：

| 存储 | 损坏或意外情形 | 人仍必须看到的内容 | `dev.23` 读取器 |
| --- | --- | --- | --- |
| `accident-cut-file` | 完好记录旁存在被截断的 JSON 事件文件与截断的 JSONL 目录日志行 | 完好的评论、决议、通知、任务和有效日志行；被截断的事件文件报为不可读 | 通过 |
| `accident-empty-file` | 完好记录旁存在零字节事件和通知文件 | 所有完好的评论、决议、通知和任务；零字节文件标记为不可读 | 通过 |
| `accident-git-conflict-markers` | 完好记录旁的 JSON 事件文件与 Markdown 笔记含 Git 冲突标记 | 所有完好的评论、决议、通知和相邻完好任务；含冲突标记的文件被标记或拒绝而不破坏其余存储 | 通过 |
| `accident-cloud-conflict-copies` | 有效原件旁存在 iCloud、Dropbox 与 Obsidian Sync 冲突副本 | 原评论、决议、通知和任务只显示一次；冲突副本既不重复生成也不遮挡有效数据 | 缺陷 core-08 |
| `accident-case-unicode-names` | 仅字母大小写或 Unicode 形式（NFC 与 NFD）不同的文件名 | 全部 4 篇笔记各自独立的任务与评论，不会由一个路径静默覆盖另一个 | 缺陷 core-09 |
| `accident-unknown-version` | 有效 schema 1 记录旁出现来自未来版本的 schema 99 事件和通知 | 所有已知版本的评论、决议、通知和任务完好可见；schema 99 记录被安全暂存 | 通过 |
| `accident-concurrent-same-field` | 两台设备基于同一父版本并发修改同一条评论和同一条决议的同一字段 | 每个冲突字段的两个并发值都保留在 `fieldConflicts` 中，直到有人选定保留项 | 通过 |
| `accident-clocks-year-apart` | 系统时钟分别在 2025 与 2027 年的设备对 2026 年记录写入回复与投票 | 无论时钟偏移多大，根评论、两条偏移时间的回复以及决议上的全部投票都可见 | 通过 |
| `accident-pack-beside-events` | 打包文件与其所包含的活跃散落事件文件同时存在 | 打包中的每条决议、投票与评论恰好出现一次，无重复也无报错 | 通过 |
| `accident-pack-without-index` | 散落事件已清理且打包文件到达，但伴随索引文件缺失 | 即使缺少索引文件，打包文件内的每条决议、投票与评论仍全部可见 | 通过 |
| `accident-pack-deletions-first` | 打包文件到达前散落事件先被删除（一条缺起始事件，一条缺结案事件） | 基准决议完好，缺起始事件的决议带暂存告警，缺结案事件的决议仍保持已结案状态 | 缺陷 core-07 |
| `accident-notice-missing-address` | 定向发给助手的通知缺少伴随地址文件 | 基准通知和定向助手通知都可见，不会把仅发给助手的通知静默扩大到人类成员 | 缺陷 core-06 |
| `accident-zeroed-file` | 断电未落盘留下的全 NUL 字节事件文件与投递状态文件 | 所有完好的评论、决议、通知和任务；全零文件报为不可读而不崩溃 | 通过 |
| `accident-mangled-task-page` | 托管任务页中一个任务块因字符级合并损坏，同页另一个任务块完好 | 托管页中完好的相邻任务和其他笔记中的全部任务都可见，并对损坏任务块给出告警 | 缺陷 core-05 |

以下 5 个意外样本暴露了 `dev.23` 读取器的真实缺陷。这些样本在 `expected/` 中均保留正确预期并在 `knownReaderDefects` 中标出，由 `old-stores-accidents.test.mjs` 核验与 `dev.23` 的差异：

- core-05（`dev23-mangled-task-page-drops-intact-siblings`）：单个任务块损坏时，`parsePersonalTasks` 中止整页解析并丢弃同页完好的相邻任务。
- core-06（`dev23-notice-missing-address-broadens-to-human`）：伴随地址文件缺失时，`noticeRecipients` 回退到人类成员列表，把仅发给助手的通知错误扩大给本人。
- core-07（`dev23-pack-deletions-first-silently-reopens-decision`）：结案事件在打包到达前被删除时，`Journal` 在无告警的情况下将已结案决议重新显示为 `open`。
- core-08（`dev23-cloud-conflict-copy-duplicates-note-tasks`）：`scanMarkdown` 会扫描 Obsidian Sync 冲突副本笔记并重复生成任务。
- core-09（`dev23-obsidian-nfc-collapses-nfd-sibling-note`）：NFC 路径规范化会把 NFD 同名兄弟笔记折叠到 NFC 笔记上，导致其中的任务被静默隐藏。
