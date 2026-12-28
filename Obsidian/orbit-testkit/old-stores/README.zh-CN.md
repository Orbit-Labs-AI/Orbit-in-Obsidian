---
added: 2026-12-29
updated: 2026-12-29
---

# 旧版存储测试样本

[English](README.md) | 简体中文

由历史团队版与个人版自身代码生成的确定性合成存储样本，每份样本都配有由对应旧版读取器读出的纯 JSON 预期内容。后续每一项迁移与新读取器都将针对这 26 份存储样本完成校验：解包样本，在 `FIXTURE_CLOCK` 下运行新读取器，并将结果与 `expected/` 中对应的 JSON 逐项比对。

## 预期内容格式

每份存储都在 `expected/` 目录下对应一个同名 `.json` 文件，采用统一的顶层结构：

- `store`、`edition`、`build`、`layout`、`storeRoot`、`referenceClock` 与 `description` 标识样本名称、版本线（`team` 或 `personal`）、布局版本、存储根目录（`Collaboration` 或 `Orbit`）以及参考时钟（`2026-09-15T12:00:00.000Z`）。
- `peopleMustStillSee` 在正常版本、老化与叠加样本上为 `null`，在每一份损坏或事故样本上是一句英文说明，明确人在打开该存储后必须仍然看到的内容。
- `knownReaderDefects` 在正常样本上为 `[]`。当旧版自身读取器对某类事故处理有缺陷时，`expected/` 保留正确预期而非错误输出，并在 `knownReaderDefects`（含 `id`、`collection`、`summary`）中标注该缺陷，以便新读取器证明自己找回了旧版丢失的数据。
- `expectedWarnings` 独立于旧版计数器，按文件列出结构化告警（`path`、`kind`、`reason`，以及可选的 `entity`、`entityId`、`originalPath` 与 `uniqueEdit`）。
- `collections` 按集合分组，全部使用人类可读的字段名，不含旧版内部封包、日志 head 或原始 YAML 格式。
- `readerHealth` 记录旧版读取器自身的健康计数（团队版为 `journalErrors`、`heldFiles`、`heldRecords`；个人版为 `commentSetAside`、`commentHeld`、`choiceUnreadable`、`publicationUnreadable`、`taskDamagedLines`）。

`collections` 内的每条记录都带有 `oldId`（旧版标识）和 `oldFile`（存放该记录的库内相对路径）以及可读字段：

- 成员与设备（`people`、`devices`）：严格从库内已存储文件推导（`members.json`、日志中的 `member` 事件、成员目录文件、设备文件、`sync.json` 维护者列表、名册 Markdown，以及评论/通知中实际出现的 `observedAgents`）；绝不凭空编造未落盘的代理标识。
- 任务（`tasks`）：`origin`、`title`、`state`（`open`、`in-progress`、`in-review`、`done`、`cancelled`）、`priority`、`due`、`parent`、`blockedBy`、`related`、`relatedPages`、`archived`、`when`、`updatedAt`、`text`。团队版任务额外包含 `who`、`assignees`、`permission`、`editors` 与 `relatedDecisions`；个人版任务不含任何成员字段，带有 `labels`、`project`、`cycle`、`related` 与 `rank`，并且对 `note-checkbox` 与 `document-task` 显式输出 `timestampsRecorded: false`、`when: ""` 与 `updatedAt: ""`，确保换一天扫描不会改变持久化事实。
- 评论（`comments`）：`page`、`quote`、`anchorMoved`、`anchorStatus`、`state`、`agent`、`when`、`text` 以及 `answers`（每条回复含 `oldId`、`oldFile`、`when`、`text` 及可选的 `who` / `agent`）。团队版评论额外包含 `packed`、`who`、`adminBy`、`hintFiles`、`reactions` 与 `fieldConflicts`（仅在并发写入同一字段产生冲突时出现）。
- 决策（`decisions`，团队版）与选择（`choices`，个人版）：团队版决策包含 `title`、`text`、`state`（`draft`、`open`、`ended`、`concluded`、`archived`）、`phase`、`waiting`、`counting`、`resolution`（`resolved`，或在缺少必需分片包时为 `open` 并附 `missing`）、`mode`、`allowOther`、`eligible`、`quorum`、`permission`、`editors`、`priority`、`taskId`、`links`、`options`、`who`、`outcome`、`decidedBy`、`tiebreak`、`closesAt`、`votes`（含 `choices`、`otherText`、`withdrawn`、`who`、`when`）、`answers`、`referenceNote`、`packed`、`when` 及可选 `fieldConflicts`；个人版选择包含 `title`、`text`、`state`、`options`、`chosenOption`、`rationale`、`priority`、`revisitAt`、`when`、`updatedAt` 与 `links`。
- 通知消息（`messages`，团队版）：`title`、`text`、`who`、`agent`、`to`、`recipientsStatus`（`resolved`，或在地址文件缺失时为 `open` 并附 `missing`、`notify: false`、`wake: false`）、`state`、`readBy`、`unreadBy`、`when`、`expires`、`addressFile`、`pages`、`tasks` 与 `decisions`。已读与未读接收人由对应标签版本的 `Notices` 与 `Lists` 读取器结合 `accountState` 标记计算得出。
- 页面与生命周期（`pages`、`lifecycleOps`、`lifecycleActions`、`purged`、`attachments`）：被移动的文档保留为一条存活记录并附有序 `previousPaths` 与 `moves` 别名（绝不把旧路径伪造为删除），已归档页面暴露 `state: "archived"` 与 `archivedFrom`，旧版前置属性记录在 `legacyProperties` 中，另含生命周期操作与动作日志、彻底删除凭据及附件清单。
- 共享日志、配置与设备状态（含 `before` 与 `after` 的 `history`、`publications`、含 `summary` 的 `releases`、`views`、`accountState`、`whiteboards`、`canvases`、含 `base` 与 `line` 的 `conflicts`、`explorer`、`diagnostics`、`reports`、`teamConfig` / `personalConfig`，以及包含经对应版本读取器校验 `validated` 的 `pluginSettings`、含完整 `inbox` 行的 `delivery`、`historyBaseline`、`syncDeviceFiles`、`syncState`、`recoveryState`、`rebuildableCaches`、`localStorage`、`secretRefs` 的 `deviceState`）。

## 如何比对某一类记录

新读取器或迁移模块不必一次性实现全部集合。可以先挑一份样本和一类集合（例如 `decisions` 或 `messages`），在 `FIXTURE_CLOCK` 下打开解包后的存储，将新读取器输出投影为上述纯 JSON 形状，再按 `oldId` 逐条比对：

```js
import assert from "node:assert/strict";
import { FIXTURE_CLOCK, openUnpackedObsidian, readExpected } from "./index.mjs";

const storeName = "team-dev23";
const expected = readExpected(storeName);
const { host } = await openUnpackedObsidian(storeName, { now: FIXTURE_CLOCK });

try {
  const actualDecisions = await myNewReader.readDecisions(host.app);
  const byId = list => new Map(list.map(row => [row.oldId, row]));

  assert.deepEqual(
    byId(actualDecisions),
    byId(expected.collections.decisions),
    "new reader must preserve every decision field, vote rule, eligibility, and outcome",
  );
} finally {
  await host.dispose();
}
```

编写比对测试时遵循四条原则：

1. 始终传入 `FIXTURE_CLOCK`（或在 `openUnpackedObsidian` 中省略 `now`，默认使用 `bundle.meta.referenceClock ?? FIXTURE_CLOCK`）以核对依赖时间的视图，例如 `messages[].state`（`active` 与 `expired`）或 `decisions[].phase`。换一天重读同一份存储，持久化事实必须保持完全一致。
2. 绝不猜测缺失事实。 当 `expected` 将记录标记为未决（`accident-pack-deletions-first` 的 `resolution: "open"` 或 `accident-notice-missing-address` 的 `recipientsStatus: "open"`）时，断言新读取器保留记录正文、将未知字段保持开放、不编造胜出结果或人类投递，并在配套的 `-stage2` 样本送达缺失文件后对同一个 `oldId` 完成精确收敛。
3. 按文件核对告警，不只看计数。 按 `path` 与 `kind` 将新读取器上报的告警或隔离文件与 `expected.expectedWarnings` 逐条对照，并验证同一集合内所有未受损的兄弟记录与 `expected` 完全一致。
4. 证明测试能够失败。 单独篡改一条落盘记录（移除投票人、清空 `editors`、调低 `quorum`、互换两条回复、打乱移动链、删去或损坏一条记录），确认比对测试会明确拒绝该样本。

## 解包方式与接口

所有存储以纯文本、便于 diff 审阅的 `ORBIT-STORE v1` 封包格式存放在 `stores/`（`lib/bundle.mjs`）。每条文件记录其路径、编码（`utf8`、`base64` 或 `blob`）、尾换行模式、字节长度与 SHA-256 摘要，封包头记录整体 `sha256`、`localStorage` 与 `secretStorage`。包含行尾空格或 Git 冲突标记行的负载会自动改用 `base64` 编码，既保证 `git diff --check` 完全干净，又精确还原解包字节。32 KiB 及以上的大文件会在 `blobs/` 中去重只存一份，使共享的 205 KiB 长文档仅占一次体积，整个 `old-stores/` 目录远低于 3 MB 上限（全部 26 份样本约 2.0 MB）。

`index.mjs` 导出 `FIXTURE_CLOCK`、`TEAM_STORES`、`MIXED_STORES`、`AGED_STORES`、`OVERLAY_STORES`、`PERSONAL_STORES`、`ACCIDENT_STORES`、`listAvailableStores`、`readStore`、`readExpected`、`unpackStore`、`unpackStoreToDisk` 与 `openUnpackedObsidian`：

```js
import { FIXTURE_CLOCK, readExpected, unpackStore, unpackStoreToDisk } from "./index.mjs";
import { createMemoryDisk } from "../disk.mjs";

const expected = readExpected("team-dev23");
unpackStore("team-dev23", "/tmp/empty-target-dir");

const disk = createMemoryDisk({}, { platform: "linux", ignoresCase: false });
unpackStoreToDisk("accident-case-unicode-names", disk);
```

安全与冲突规则：

- 除非显式传入 `{ allowExisting: true }`，`unpackStore` 在探测或写入前会拒绝任何非空目标目录（`code === "ORBIT_TARGET_NOT_EMPTY"`）。文件系统冲突探测在独立临时子目录中进行，绝不触碰或删除目标目录中原有的文件。
- `unpackStore`（在不区分大小写或执行 Unicode 规范化的宿主文件系统上）与 `unpackStoreToDisk`（在不区分大小写的 `darwin` 或 `win32` 内存盘上）都会在写入任何文件前预检路径冲突，一旦碰撞即抛出 `code === "ORBIT_FS_COLLISION"` 且保持磁盘零改动。若需同时保留两份碰撞拼写（`Docs/Plan.md` 与 `Docs/plan.md`、NFC `Docs/café.md` 与 NFD `Docs/cafe\u0301.md`），请解包到区分大小写的 Linux 内存盘（`createMemoryDisk({}, { platform: "linux", ignoresCase: false })`）或区分大小写的宿主卷。

## 重新生成

`generate.mjs` 通过 `quiet-git.cjs` 调用 `git archive` 将历史 Git 标签解出到带有 `.orbit-old-stores-tags.json` 归属标记的全新私有目录，离线运行各标签自身读写器（注入固定时钟与确定性 ID），写出 `stores/`、`blobs/` 与 `expected/`，并在退出时仅清理它自己创建并标记的私有目录：

```sh
node Obsidian/orbit-testkit/old-stores/generate.mjs
node Obsidian/orbit-testkit/old-stores/generate.mjs --check
```

`--tags-dir` 安全规则：

- `generate.mjs` 与 `extractBuildTags` 会拒绝任何缺少 `.orbit-old-stores-tags.json` 归属标记或包含外部文件的现有非空 `--tags-dir`，调用方原有文件一概不受影响。
- 当 `--tags-dir` 传入已存在的空目录或带标记目录且未指定 `--keep-tags` 时，`generate.mjs` 会在其下新建私有子目录用于解包，退出时只删除该子目录，绝不删除调用方目录。
- 可传入 `--only`（逗号分隔样本名）重建子集、`--keep-tags` 保留解出的标签目录，或结合 `--tags-dir` 使用 `--skip-extract` 复用已有标签目录。执行 `--check` 可在不修改仓库文件的前提下验证逐字节确定性。

## 旧版本

10 份正常、老化与设备叠加样本基于 6 个 Git 标签生成：`orbit-collab-v0.1.0-dev.20`、`orbit-collab-v0.1.0-dev.21`、`orbit-collab-v0.1.0-dev.22`、`orbit-collab-v0.1.0-dev.23`、`orbit-personal-v0.0.11` 与 `orbit-personal-v0.0.12`：

- 四份团队版（`team-dev20`–`team-dev23`）及 `team-mixed-dev20-dev23`（由 `dev.20` 与 `dev.23` 设备交替写入）：包含 3 位虚构成员（含中文名）、每人 2 台设备、记录中真实出现过的代理、中文文本、表情符号与共享的 205 KiB 长文档。
- 两份个人版（`personal-0.0.11`、`personal-0.0.12`）：包含 2 台设备、零成员字段、已取消任务、跨设备更新后删除的任务与共享的 205 KiB 长文档。
- 一份老化团队样本（`team-dev23-aged`）：包含 2 代压缩事件包及打包后对已打包评论线程的再次修订、2 代压缩历史包、改名成员及其保留别名、超过 180 天未活跃的退役设备、历经两次更名的页面与指向旧路径的任务链接、一条已取消任务与一条已归档任务，以及携带全部 12 个调研旧版前置属性的笔记。
- 两份设备/配置叠加样本：`team-dev23-device-overlay`（覆盖 `Tools/obsidian/` 下全部 6 个托管配置文件，含 `layout.json`、`protection.json`、`projects.json`、`registries.json`；插件本地 `orbit-sync/{device,local,config-state}.json` 及自定义 `gitBinary`；生命周期重试队列；已验证布局缓存与工作区闩锁；分栏区段/私有历史/清理水位与库外 `.split-explorer-history/`；上次登录账号；按成员隔离的决策草稿；以及发布发件箱）与 `personal-0.0.12-device-overlay`（含 `sent` 与 `deleted` 条目的已删除发布缓存、未发送草稿与可重建快照缓存）。

### 各版本集合计数

| 集合 | `team-dev20` | `team-dev21` | `team-dev22` | `team-dev23` | `team-mixed` | `team-aged` | `team-overlay` | `personal-0.0.11` | `personal-0.0.12` | `personal-overlay` | 为空原因 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `people` | 3 | 3 | 3 | 3 | 3 | 3 | 3 | — | — | — | 个人版仅单人使用，无团队成员名册 |
| `devices` | 6 | 6 | 6 | 6 | 6 | 2 | 1 | 2 | 2 | 1 | — |
| `tasks` | 9 | 9 | 9 | 9 | 9 | 3 | 0 | 9 | 9 | 1 | 团队叠加样本聚焦团队配置与设备恢复状态 |
| `comments` | 3 | 3 | 3 | 3 | 3 | 2 | 0 | 2 | 2 | 0 | 叠加样本聚焦设备/配置状态而非讨论串 |
| `decisions` | 4 | 4 | 4 | 4 | 4 | 2 | 1 | — | — | — | 团队投票决策；个人版使用 `choices` |
| `choices` | — | — | — | — | — | — | — | 4 | 4 | 0 | 个人单人选择；个人叠加样本聚焦发布缓存 |
| `messages` | 4 | 4 | 4 | 4 | 4 | 0 | 0 | — | — | — | 团队通知；老化与叠加样本保持小而聚焦 |
| `pages` | 5 | 5 | 5 | 5 | 6 | 2 | 0 | — | — | — | 团队受跟踪页面与移动别名；个人版无此集合 |
| `lifecycleOps` | 4 | 4 | 4 | 4 | 4 | 0 | 1 | 4 | 4 | 0 | — |
| `lifecycleActions` | 1 | 1 | 1 | 1 | 1 | 0 | 1 | — | — | — | 团队生命周期动作日志；个人版无此集合 |
| `attachments` | 1 | 1 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 | — |
| `purged` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | 团队日志彻底删除凭据；个人版无团队日志 |
| `history` | 3 | 3 | 3 | 3 | 3 | 5 | 0 | 10 | 12 | 1 | — |
| `projects` | — | — | — | — | — | — | — | 1 | 1 | 1 | 个人版项目绑定文件；团队版使用 `teamConfig.projects` |
| `publications` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 2 | — |
| `releases` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | 团队发布公告；个人版无此集合 |
| `views` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | 团队日志中的共享看板视图；个人版无此集合 |
| `accountState` | 2 | 2 | 2 | 2 | 2 | 0 | 0 | 3 | 3 | 0 | — |
| `whiteboards` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 2 | 2 | 0 | — |
| `canvases` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | — |
| `conflicts` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | 团队 `orbit-sync` 冲突卡片；个人版无 `orbit-sync` |
| `explorer` | 2 | 2 | 2 | 2 | 2 | 0 | 1 | 1 | 1 | 0 | — |
| `diagnostics` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | — |
| `reports` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | 团队生成的报告目录；个人版无此集合 |
| `teamConfig`（键数） | 12 | 12 | 12 | 12 | 12 | 12 | 16 | — | — | — | 团队配置键数（叠加样本补齐全部 6 个托管文件） |
| `personalConfig`（键数） | — | — | — | — | — | — | — | 7 | 7 | 7 | 个人配置键数；团队版使用 `teamConfig` |
| `deviceState.pluginSettings` | 9 | 9 | 9 | 9 | 9 | 0 | 1 | 5 | 6 | 0 | 仅包含该版本真正读取 `data.json` 的插件 |
| `deviceState.delivery` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | — |
| `deviceState.historyBaseline` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | 团队任务观测基线；个人版无此集合 |
| `deviceState.syncDeviceFiles` | 2 | 2 | 2 | 2 | 2 | 0 | 3 | — | — | — | 团队插件本地 `orbit-sync` 设备文件；个人版无此集合 |
| `deviceState.syncState` | 8 | 8 | 8 | 13 | 13 | 0 | 0 | — | — | — | 团队 `.git/orbit-sync/` 状态；个人版无此集合 |
| `deviceState.recoveryState`（键数） | 2 | 2 | 2 | 4 | 4 | 0 | 10 | 2 | 2 | 3 | — |
| `deviceState.rebuildableCaches` | 5 | 5 | 5 | 5 | 5 | 0 | 1 | 1 | 1 | 1 | 标明可重建缓存，绝不视作主数据 |
| `deviceState.localStorage` | 7 | 7 | 7 | 9 | 9 | 1 | 11 | 5 | 5 | 5 | — |
| `deviceState.secretRefs` | 1 | 1 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 1 | — |

主要版本差异：`team-mixed-dev20-dev23` 含 6 个受跟踪 `pages`（`dev.20` 对端设备额外跟踪一页）；`team-dev23` 与 `team-mixed-dev20-dev23` 含 13 个 `deviceState.syncState` 文件与 4 个 `recoveryState` 键，而 `dev.20`–`dev.22` 为 8 个与 2 个（`dev.23` 新增 `disk-names.json`、`half-moves.json`、`held-config.json`、`held-since.json`、`renames.json`、`keptSettings` 与 `storeRemovals`）；`personal-0.0.12` 记有 12 条 `history`，`personal-0.0.11` 为 10 条（且前者将投递状态存放在按设备拆分的独立文件而非 `data.json` 内）。

### 损坏与事故样本

全部 16 份事故样本都是小巧独立的团队 `dev.23` 测试库，专门检验文件损坏、同步竞态、分阶段恢复与文件系统边界：

| 样本 | 损坏或事故情形 | 人必须仍然看到的内容 | `dev.23` 读取器 |
| --- | --- | --- | --- |
| `accident-cut-file` | 截断的 JSON 事件文件与截断的 JSONL 历史行与完好记录并存 | 完好评论、决策、通知、任务及有效历史行；截断文件在 `expectedWarnings` 中上报 | 正常 |
| `accident-empty-file` | 零字节事件文件与通知文件与完好记录并存 | 所有完好评论、决策、通知与任务；零字节文件在 `expectedWarnings` 中标记 | 正常 |
| `accident-git-conflict-markers` | 事件 JSON 与 Markdown 笔记内含 Git 冲突标记且与完好记录并存 | 所有完好评论、决策、通知与未受损兄弟任务；冲突文件被标记或拒绝而不拖垮整个存储 | 正常 |
| `accident-cloud-conflict-copies` | iCloud、Dropbox 与 Obsidian Sync 冲突副本（其中一份包含独有离线编辑）与原文件并存 | 原记录只展示一次且不重复任务；冲突副本的独有编辑在 `expectedWarnings` 中保留一次供恢复 | 缺陷 core-08 |
| `accident-case-unicode-names` | 仅在大小写或 Unicode 规范化形式（NFC 与 NFD）上不同的文件名 | 全部 4 篇笔记中各自独立的任务（保留各自真实的 `scanMarkdown` 派生 ID）与评论，互不静默覆盖 | 缺陷 core-09 |
| `accident-unknown-version` | 未来 schema 99 事件与通知记录与合法 schema 1 记录并存 | 所有已知版本的评论、决策、通知与任务保持完好；schema 99 记录被安全暂存并告警 | 正常 |
| `accident-concurrent-same-field` | 两台设备基于同一父节点并发修改评论与决策的同一字段 | 冲突字段的双方并发值全部保留在 `fieldConflicts` 中等待人工选择 | 正常 |
| `accident-clocks-year-apart` | 系统时钟分别在 2025 与 2027 年的设备对 2026 年记录发表回复与投票 | 无论时钟偏移，原评论、两条偏时回复及决策的全部投票均完整可见 | 正常 |
| `accident-pack-beside-events` | 压缩事件包与其已包含的活跃散落事件同时存在 | 所有已打包决策、投票与评论仅出现一次，无重复、无报错 | 正常 |
| `accident-pack-without-index` | 散落事件已清理，仅收到事件包本体而缺少配套索引文件 | 即使没有索引文件，包内全部决策、投票与评论仍然可读 | 正常 |
| `accident-pack-deletions-first` | 阶段 1：活跃散落事件先于事件包被删除（一条缺开案事件，一条缺结案事件） | 基线决策完好，缺开案决策触发暂存告警，缺结案决策如实展示 `ended` / `waiting: "owner"`、`outcome: null`、`resolution: "open"` 并指明缺失分片包（绝不猜测胜出选项） | 缺陷 core-07 |
| `accident-pack-deletions-first-stage2` | 阶段 2：缺失的事件包送达 | 两条已打包决策按原 ID 恢复真实结果（`a` 与 `x`），暂存记录与告警归零 | 正常 |
| `accident-notice-missing-address` | 阶段 1：定向发给代理的通知缺少配套地址文件 | 人类基线通知完好；代理通知保留完整正文与 ID，`to: []`、`recipientsStatus: "open"`、`notify: false`、`wake: false` 并指明缺失地址文件（绝不推断投递给人类） | 缺陷 core-06 |
| `accident-notice-missing-address-stage2` | 阶段 2：缺失的配套地址文件送达 | 同一通知 ID 仅解析到 `chenmo@Orbit Agent@Synthetic-Lite`，零人类投递且重复到达幂等 | 正常 |
| `accident-zeroed-file` | 断电未落盘导致事件文件与投递状态文件被 NUL 字节填满 | 所有完好评论、决策、通知与任务可见；全零文件在 `expectedWarnings` 中上报且不崩溃 | 正常 |
| `accident-mangled-task-page` | 托管任务页中一条任务块被字符级合并破坏，同页另一任务块完好 | 同页未损坏任务与其他笔记中的任务仍可见，同时对损坏任务块发出告警 | 缺陷 core-05 |

以下 5 份事故样本暴露了 `dev.23` 读取器自身的真实缺陷。对于每一项，`expected/` 均保留正确预期、在 `knownReaderDefects` 中登记，并由 `old-stores-accidents.test.mjs` 按 ID 与字段断言精确差异，同时要求同一集合中所有未受损兄弟记录完全一致：

- core-05（`dev23-mangled-task-page-drops-intact-siblings`）：托管任务页中单个任务块损坏时，`parsePersonalTasks` 会中止整页解析并静默丢弃同页完好任务。
- core-06（`dev23-notice-missing-address-broadens-to-human`）：配套地址文件缺失时，`noticeRecipients` 会回退到人类接收人，将仅发给代理的通知扩大发给人类成员。
- core-07（`dev23-pack-deletions-first-hides-incomplete-close`）：结案事件在分片包到达前被删除时，`Journal` 仅将决策显示为 `ended` / `waiting: "owner"` 且无不完整历史标记。
- core-08（`dev23-cloud-conflict-copy-duplicates-note-tasks`）：`scanMarkdown` 会扫描 Obsidian Sync 的冲突副本 Markdown 文件并重复生成其中的任务。
- core-09（`dev23-obsidian-nfc-collapses-nfd-sibling-note`）：NFC 路径规范化将 NFD 兄弟笔记折叠到 NFC 笔记上并隐藏其任务。

## 样本未证明的边界

- 缺失地址文件与代理发给人类成员的普通通知无法仅凭磁盘区分： 在最后一个团队版中，当发送者为单一主体且接收人全为人类时，`needsAddresses` 为 `false`，`orbit-notify` 同样不会写出配套地址文件。磁盘形态上 `accident-notice-missing-address` 与该情形一致，因此新读取器只有将这类缺少地址文件的旧通知一律保持未决，直到收件方得以确认，才能满足预期。
- 手动放入 `--keep-tags` 解包目录内的外部文件： 通过 `--keep-tags` 保留的 `--tags-dir` 由生成器归属并标记；若有人在其中的某个版本解包目录内手动放入额外文件，下次重新解包到该目录时会将其一并清理。
- Windows 原生宿主文件系统行为： Windows 下不区分大小写的路径冲突预检通过 `createMemoryDisk(..., { platform: "win32", ignoresCase: true })` 验证，未在 Windows 真机上执行。
