# 同步与备份 (`sync`)

[English](sync.md) | 简体中文 | [参考索引](README.zh-CN.md)

让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。

| 属性 | 值 |
| --- | --- |
| 模块 | `sync` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 21 全平台，11 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `sync.open` | 查看同步状态 | — | `sync.open` | — |
| `sync.pause` | 暂停同步 | — | `sync.pause` | 仅电脑 |
| `sync.resume` | 继续同步 | — | `sync.resume` | 仅电脑 |
| `sync.run` | 立即同步 | — | `sync.now` | 仅电脑 |
| `sync.show-conflicts` | 查看同步冲突 | — | `sync.show-conflicts` | — |

## 设置

### Git 同步 (`sync.git`)

在这台设备上通过 Git 自动提交、推送和拉取修改。关闭此项不会开启 Obsidian Sync，也不会关闭单独设置的 Git 实时备份。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备已开启 Git 同步。 |
| `false` | 这台设备已关闭 Git 同步。 |

### 同步方式 (`sync.method`)

选择这台设备同步笔记与 Orbit 记录的方式。可单独使用 Obsidian Sync 或 Git，也可以在电脑端以 Obsidian Sync 同步并以 Git 实时备份，或仅在本地使用。

| 属性 | 值 |
| --- | --- |
| 默认值 | `obsidian-sync` (Obsidian Sync) |
| 类型与范围 | `obsidian-sync` (Obsidian Sync)、`git` (Git)、`both` (Obsidian Sync，Git 备份)、`none` (不同步) |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |
| 需重启 | 是 |

| 取值 | 说明句 |
| --- | --- |
| `obsidian-sync` (Obsidian Sync) | 这台设备用 Obsidian Sync 同步。 |
| `git` (Git) | 这台设备用 Git 同步。 |
| `both` (Obsidian Sync，Git 备份) | 这台设备用 Obsidian Sync 同步，用 Git 备份。 |
| `none` (不同步) | 这台设备不与其他设备同步。 |

## 操作

### 选择保留哪个版本 (`sync.choose`)

对一个没有同步的文件，发出这里的版本，或采用另一个版本。只对刚看过的版本生效。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.skipped-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 是 | 仓库内的文件路径 |
| `version` | `string (<= 200)` | 是 | 刚看过的版本 |
| `action` | `enum: send \| take` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `accepted` | `boolean` | 是 | — |

#### 示例

```json
{
  "input": {
    "path": "Plan.md",
    "version": "reviewed",
    "action": "send"
  }
}
```

### 重新选择本机同步方式 (`sync.choose-device`)

保留损坏的设置副本，然后保持关闭或启用 Git 同步。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；仅电脑 |
| 所属功能 | `sync.damaged-device-choice` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `enabled` | `boolean` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `enabled` | `boolean` | 是 | — |

### 对比未同步的到达修改 (`sync.compare-held`)

查看本地保留版本与到达版本的差异、作者、规则和提交编号。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.skipped-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 是 | 仓库内的文件路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 是 | 仓库内的文件路径 |
| `version` | `string (<= 200)` | 是 | — |
| `local` | `string (<= 2000000) \| null` | 是 | — |
| `incoming` | `string (<= 2000000) \| null` | 是 | — |
| `base` | `string (<= 2000000) \| null` | 是 | — |
| `binary` | `boolean` | 是 | — |
| `detail` | `object` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这项等待核对的到达修改。 |

### 核对并结束暂缓的批次 (`sync.end-hold`)

仅当本机的批次版本仍相同时才会结束。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `sync.holds` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | 是 | 批次编号 |
| `unfinished` | `boolean` | 否 | — |

#### 返回

无返回值。

### 重新跟随 (`sync.follow-again`)

把本地提交另存为 orbit-kept- 开头的分支，让当前分支和暂存区跟随共享版本。不改动任何文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.exact-commit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `head` | `string (<= 64)` | 是 | 刚才查看的本地分支提交编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `accepted` | `boolean` | 是 | — |

#### 示例

```json
{
  "input": {
    "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

### 列出没有同步的文件 (`sync.held`)

列出留在这台设备上的文件、各自的原因和可以做的选择，每次最多 100 个。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.skipped-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | 否 | 跳过前面多少个文件 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `total` | `integer (>= 0)` | 是 | — |
| `files` | `array<object> (<= 100)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 暂缓同步一批修改 (`sync.hold`)

记录操作并等待当前同步结束。整批修改完成后用返回的编号继续同步。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.holds` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `operation` | `string (<= 200)` | 是 | — |
| `for` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | 是 | 批次编号 |

### 从旧版存储接管：有冲突的版本 (`sync.import-conflicts`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `sync.conflict-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：有冲突的版本 (`sync.import-conflicts-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `sync.conflict-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 保留我的分支 (`sync.keep-branch`)

让此分支保留本地提交，不再为这次提交询问。仍可在同步页选择重新跟随。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.exact-commit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `head` | `string (<= 64)` | 是 | 刚才查看的本地分支提交编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `accepted` | `boolean` | 是 | — |

#### 示例

```json
{
  "input": {
    "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

### 记下选择进行到哪一步 (`sync.keep-conflict-receipt`)

在这台设备上记下待完成的写入，避免重试时重复应用。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `sync.conflict-safe-choice` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | 是 | 由 sync.list-conflicts 返回的冲突编号 |
| `step` | `enum: prepared \| saved` | 是 | — |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "conflict": "local-conflict:draft",
    "step": "prepared"
  }
}
```

### 列出待解决的冲突 (`sync.list-conflicts`)

列出你能核对的冲突，可只查看一个文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.conflict-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 否 | 仓库内的路径 |
| `offset` | `integer (>= 0)` | 否 | 跳过多少条 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | 是 | — |
| `total` | `integer (>= 0)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 更新编辑提示 (`sync.mark-editing`)

仅在本机实际编辑了可共享的笔记后更新提示，不锁定文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.presence-editing` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 是 | 仓库内的文件路径 |

#### 返回

无返回值。

### 立即收发修改 (`sync.now`)

收取别处的修改，发出这里等待的修改，完成后说明结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.control-commands` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `phase` | `enum (7)` | 是 | — |
| `apart` | `boolean` | 否 | — |
| `waiting` | `integer (>= 0)` | 是 | — |
| `held` | `integer (>= 0)` | 是 | — |
| `says` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看同步状态 (`sync.open`)

打开同步页，查看修改是否已发出、哪些文件没有同步，以及现在可以做什么。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `surroundings` |
| 所属功能 | `sync.panel` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 暂停同步 (`sync.pause`)

暂停本机的 Git 同步。未指定分钟数时，需要手动继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent；仅电脑 |
| 所属功能 | `sync.control-commands` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `minutes` | `integer (1..10080)` | 否 | — |

#### 返回

无返回值。

### 查看谁在编辑 (`sync.presence`)

查看最近三分钟在其他设备或由 Agent 编辑过的章节。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.presence-editing` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 是 | 仓库内的文件路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `people` | `array<object> (<= 200)` | 是 | — |

### 对比两个版本 (`sync.read-conflict`)

按当前名称找到文件，列出此刻能做的选择。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.conflict-follows-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | 是 | 由 sync.list-conflicts 返回的冲突编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `object` | 是 | — |
| `issue` | `object` | 是 | — |
| `current` | `string (<= 20480) \| null` | 是 | — |
| `picks` | `array<object> (<= 200)` | 是 | — |
| `review` | `string (<= 256) \| null` | 是 | 由 sync.read-conflict 返回、只适用于所见版本的核对令牌 |
| `allowed` | `array<enum: first \| second \| both \| current> (<= 4)` | 是 | — |
| `reason` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "conflict": "conflict:plan"
  }
}
```

### 保存本机同步选择 (`sync.record-choice`)

记录已检查的旧设置版本，不修改旧文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `sync.damaged-device-choice` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `version` | `string (<= 128)` | 是 | — |

#### 返回

无返回值。

### 保存两版内容或核对后的选择 (`sync.record-conflict`)

只登记这台设备正在核对的两版内容或已确认写入的选择。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.conflict-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `conflict` | `key(conflict)` | 是 | 共享冲突编号 |
| `step` | `enum: open \| choose` | 是 | — |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "conflict": "conflict:plan",
    "step": "open"
  }
}
```

### 记录暂缓同步的批次 (`sync.record-hold`)

在本机保留批次信息，以便中断后继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `sync.holds` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `operation` | `string (<= 200)` | 是 | — |
| `for` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | 是 | 批次编号 |

### 结束暂缓同步的批次 (`sync.release`)

仅结束指定批次。未完成的批次继续暂缓同步。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.holds` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | 是 | 批次编号 |
| `unfinished` | `boolean` | 否 | — |

#### 返回

无返回值。

### 解决文件冲突 (`sync.resolve-conflict`)

只修改已核对的部分。即使文件内容不变，也会记下选择。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `sync.conflict-safe-choice` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | 是 | 由 sync.list-conflicts 返回的冲突编号 |
| `review` | `string (<= 256)` | 是 | 由 sync.read-conflict 返回、只适用于所见版本的核对令牌 |
| `take` | `enum: first \| second \| both \| current` | 是 | 核对后列出的可选操作之一 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | 是 | 由 sync.list-conflicts 返回的冲突编号 |
| `changed` | `boolean` | 是 | — |
| `state` | `enum: chosen \| competing` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请先完成当前文件的编辑，再重试。 |
| `denied` | 你没有修改这个文件的权限。两个版本都已保留。 |
| `full` | 没有足够空间保留原版。请腾出空间后重试。 |
| `stale` | 这段内容已变，请重新核对后再选择。 |
| `waiting` | 另一版尚未到达。在此之前请保留两个文件。 |

#### 示例

```json
{
  "input": {
    "conflict": "conflict:plan",
    "review": "reviewed",
    "take": "first"
  }
}
```

### 继续同步 (`sync.resume`)

继续本机暂停的同步，不影响尚未完成的批次。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent；仅电脑 |
| 所属功能 | `sync.control-commands` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 检查同步是否完成 (`sync.settle`)

在归档、移动或删除前同步，并说明还有哪些修改在等待。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.settled-check` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `settled` | `boolean` | 是 | — |
| `says` | `object \| null` | 是 | — |

### 查看同步冲突 (`sync.show-conflicts`)

打开对比窗口，查看一处冲突、一个文件或所有待处理的文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.conflict-card` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 否 | 仓库内的路径 |
| `conflict` | `key(conflict \| local-conflict)` | 否 | 由 sync.list-conflicts 返回的冲突编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "path": "Plan.md"
  }
}
```

### 了解同步进度 (`sync.status`)

说明这台设备用什么同步、修改是否已发出、为什么停下、有几项等人决定；也可以只问一个文件到了哪里。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `sync.delivery-status` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 4000)` | 否 | 仓库内的文件路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paused` | `object` | 否 | — |
| `holds` | `array<object> (<= 128)` | 否 | — |
| `damaged` | `boolean` | 否 | — |
| `teamGit` | `object` | 否 | — |
| `by` | `array<enum: git \| obsidian-sync> (<= 2)` | 是 | — |
| `phase` | `enum (7)` | 是 | — |
| `apart` | `boolean` | 否 | — |
| `waiting` | `integer (>= 0)` | 是 | — |
| `since` | `date-time \| null` | 是 | — |
| `says` | `object \| null` | 是 | — |
| `cause` | `enum (40) \| null` | 是 | — |
| `file` | `object \| null` | 是 | — |
| `ownCommits` | `object \| null` | 是 | — |
| `held` | `integer (>= 0)` | 是 | — |
| `asks` | `integer (>= 0)` | 是 | — |
| `conflicts` | `integer (>= 0)` | 否 | — |
| `rightsPending` | `integer (>= 1)` | 否 | 正在等待 Orbit 核实团队编辑规则的到达修改数量 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这个文件 |

#### 示例

```json
{
  "input": {
    "file": "Plan.md"
  }
}
```

### 批量采用另一版本 (`sync.take-held`)

先在本机保留原文，再逐个采用另一版本。仅处理因权限暂留且已查看的版本；遇到变化立即停止。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.skipped-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `files` | `array<object> (<= 100)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `done` | `integer (0..100)` | 是 | — |
| `stopped` | `string (<= 4000) \| null` | 是 | 仓库内的文件路径 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `sync.conflict-follows-note` | 冲突卡片跟随笔记改名与移动 | `sync.read-conflict` | 按当前名称找到文件，列出此刻能做的选择。 |
| `sync.exact-commit` | 严格提交已核查的字节内容 | `sync.follow-again`、`sync.keep-branch` | 把本地提交另存为 orbit-kept- 开头的分支，让当前分支和暂存区跟随共享版本。不改动任何文件。 让此分支保留本地提交，不再为这次提交询问。仍可在同步页选择重新跟随。 |
| `sync.settled-check` | 重大操作前确认同步已对齐 | `sync.settle` | 在归档、移动或删除前同步，并说明还有哪些修改在等待。 |
