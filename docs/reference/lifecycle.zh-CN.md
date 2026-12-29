# 归档与删除 (`lifecycle`)

[English](lifecycle.md) | 简体中文 | [参考索引](README.zh-CN.md)

归档、删除和恢复文件，连同属于它们的内容。

| 属性 | 值 |
| --- | --- |
| 模块 | `lifecycle` |
| 依赖 | [`document`](document.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 10 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `lifecycle.archive` | 归档 | — | `lifecycle.archive` | 打开笔记时 |
| `lifecycle.restore` | 恢复 | — | `lifecycle.restore` | 打开笔记时 |

## 设置

### 归档保留天数 (`lifecycle.archive-days`)

设置归档文件保留的天数，到期后 Orbit 会提醒你决定是否永久删除；设为 0 表示长期保留且不发送清理提醒。到期不会自动删除文件。

| 属性 | 值 |
| --- | --- |
| 默认值 | `0` |
| 类型与范围 | `integer (0..3650)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `0` | 归档的文件一直保留。 |
| `10` | 归档的文件保留 10 天后提醒清理。 |

### 归档文件夹 (`lifecycle.archive-folder`)

指定归档笔记的存放目录。归档时会保留原有子文件夹结构，已归档的笔记随时可恢复至原路径。

| 属性 | 值 |
| --- | --- |
| 默认值 | `"Archive"` |
| 类型与范围 | `string (<= 200)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `"Archive"` | 归档的笔记移到Archive。 |

### 附件清单 (`lifecycle.attachment-lists`)

指定由 Orbit 自动维护的附件 JSON 清单路径，记录所在文件夹中附件的路径、曾用名及引用该附件的笔记。便于批量核对未引用附件与追踪重命名记录。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 8)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | Orbit 不维护附件清单。 |
| 1 项 | Orbit 维护附件清单A。 |
| 多项 | Orbit 维护… 等 … 份附件清单。 |

## 操作

### 归档 (`lifecycle.archive`)

把文件和文件夹连同预览列出的关联内容移到归档，作为一次操作，可用 ops.undo 一起撤回。归档中已有同名文件夹时并入，名称被占用时加上日期，其他笔记里的链接不变。带上预览的 stamp，并把 expect 作为版本传入。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `files` |
| 所属功能 | `lifecycle.archive` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 否 | 在仓库中的路径 |
| `paths` | `array<string (<= 1000)> (<= 500)` | 否 | 同时处理多个文件和文件夹 |
| `stamp` | `string (<= 40)` | 是 | 本人看过的那次预览的校验值 |
| `keep` | `array<string (<= 200)> (<= 5000)` | 否 | 留下的关联记录 |
| `stay` | `array<string (<= 1000)> (<= 5000)` | 否 | 留在原处的附件 |
| `to` | `string (<= 1000)` | 否 | 归档中的某个文件夹；不写则保留原来的目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tickets` | `array<key(move)> (<= 500)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `outdated` | 预览之后内容有变化，请重新查看。 |

### 删除 (`lifecycle.delete`)

按 Obsidian 的回收站设置删除文件和文件夹，连同预览列出的关联内容。带上预览的 stamp，并把 expect 作为版本传入。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `files` |
| 所属功能 | `lifecycle.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 否 | 在仓库中的路径 |
| `paths` | `array<string (<= 1000)> (<= 500)` | 否 | 同时处理多个文件和文件夹 |
| `stamp` | `string (<= 40)` | 是 | 本人看过的那次预览的校验值 |
| `keep` | `array<string (<= 200)> (<= 5000)` | 否 | 留下的关联记录 |
| `stay` | `array<string (<= 1000)> (<= 5000)` | 否 | 留在原处的附件 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tickets` | `array<key(move)> (<= 500)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `outdated` | 预览之后内容有变化，请重新查看。 |

### 预览归档或删除的影响 (`lifecycle.impact`)

说明文件和文件夹的去向、哪些关联记录可以随行、哪些留下及原因，以及哪些模块无法回答。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `lifecycle.preview-impact` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `enum: archive \| delete \| restore` | 是 | 归档、删除或恢复 |
| `path` | `string (<= 1000)` | 否 | 在仓库中的路径 |
| `paths` | `array<string (<= 1000)> (<= 500)` | 否 | 同时处理多个文件和文件夹 |
| `to` | `string (<= 1000)` | 否 | 在仓库中的路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `stamp` | `string (<= 40)` | 是 | 本人看过的那次预览的校验值 |
| `roots` | `array<object> (<= 500)` | 是 | — |
| `records` | `array<object> (<= 5000)` | 是 | — |
| `unknown` | `array<string (<= 80)> (<= 100)` | 是 | — |
| `expect` | `array<string (<= 20000)> (<= 20000)` | 是 | — |
| `attachments` | `array<object> (<= 5000)` | 否 | 尚不能确定其他笔记使用了什么时没有这一项 |
| `links` | `integer (0..10000000)` | 否 | 有多少其他笔记链接到这里 |
| `goes` | `enum: archive \| vault \| system \| gone \| back` | 否 | — |
| `uncopied` | `integer (0..10000000)` | 否 | 删除后这台设备无法保留副本的文件数 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `outdated` | 预览之后内容有变化，请重新查看。 |

#### 示例

```json
{
  "input": {
    "path": "Plans/Launch.md",
    "action": "archive"
  }
}
```

### 从旧版存储接管：归档与删除 (`lifecycle.import-moves`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `lifecycle.restore` |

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

### 接管到此个人仓库：归档与删除 (`lifecycle.import-moves-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `lifecycle.restore` |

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

### 从旧版存储接管：归档与删除的结果 (`lifecycle.import-outcomes`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `lifecycle.restore` |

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

### 接管到此个人仓库：归档与删除的结果 (`lifecycle.import-outcomes-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `lifecycle.restore` |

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

### 列出需要处理的问题 (`lifecycle.list-finds`)

列出失去笔记的条目、中断的操作、重复的笔记、无人使用和过期的文件，仅限调用者可以决定的部分。不作任何修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `lifecycle.health-check` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `of` | `enum: loose \| stopped \| twice \| unused \| expired \| list` | 否 | — |
| `limit` | `integer (1..200)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `stamp` | `string (<= 40)` | 是 | 本人看过的那次预览的校验值 |
| `counts` | `array<object> (<= 6)` | 是 | — |
| `loose` | `array<object> (<= 200)` | 是 | — |
| `files` | `array<object> (<= 200)` | 是 | — |
| `waits` | `object \| null` | 是 | 还要等什么才能检查其余部分 |
| `expect` | `array<string (<= 20000)> (<= 20000)` | 是 | — |

#### 示例

```json
{
  "input": {
    "of": "loose"
  }
}
```

### 列出归档与删除 (`lifecycle.list-moves`)

最近的在前，说明由谁操作、结果如何，以及能否恢复。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `lifecycle.settle-and-retry` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | 否 | — |
| `since` | `date-time` | 否 | — |
| `limit` | `integer (1..200)` | 否 | — |
| `device` | `string (<= 80)` | 否 | — |
| `state` | `enum: open \| away` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 200)` | 是 | — |
| `all` | `integer (0..10000000)` | 是 | — |

#### 示例

```json
{
  "input": {
    "limit": 20
  }
}
```

### 记下删除前的副本 (`lifecycle.note-copies`)

在这台设备上记住删除前保留了哪些副本。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `lifecycle.restore` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | 是 | 一次归档或删除的编号 |
| `files` | `array<object> (<= 5000)` | 是 | — |

#### 返回

无返回值。

### 打开预览 (`lifecycle.open`)

让本人看到将归档、删除或恢复什么。本人同意之前不作任何修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `lifecycle.preview-impact` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `enum: archive \| delete \| restore` | 是 | 归档、删除或恢复 |
| `path` | `string (<= 1000)` | 否 | 在仓库中的路径 |
| `paths` | `array<string (<= 1000)> (<= 500)` | 否 | 同时处理多个文件和文件夹 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "action": "archive",
    "paths": [
      "Plans",
      "Notes/Old.md"
    ]
  },
  "output": {
    "shown": "here"
  }
}
```

### 记录文件操作结果 (`lifecycle.receipt`)

只有处理文件的设备能记录结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `lifecycle.crash-safe` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | 是 | 一次归档或删除的编号 |

#### 返回

无返回值。

### 恢复 (`lifecycle.restore`)

把归档或删除的文件放回原处，连同当时随行的关联内容。先用 lifecycle.impact 以 restore 预览。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `files` |
| 所属功能 | `lifecycle.restore` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 否 | 在仓库中的路径 |
| `paths` | `array<string (<= 1000)> (<= 500)` | 否 | 同时处理多个文件和文件夹 |
| `stamp` | `string (<= 40)` | 是 | 本人看过的那次预览的校验值 |
| `keep` | `array<string (<= 200)> (<= 5000)` | 否 | 留下的关联记录 |
| `stay` | `array<string (<= 1000)> (<= 5000)` | 否 | 留在原处的附件 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tickets` | `array<key(move)> (<= 500)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `outdated` | 预览之后内容有变化，请重新查看。 |

### 查询归档或删除的结果 (`lifecycle.result`)

说明文件现在在哪里，或为什么没有移动。用这里的 act 调用 ops.undo，可以一起撤回文件和关联内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `lifecycle.crash-safe` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | 是 | 一次归档或删除的编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `enum (7)` | 是 | — |
| `destination` | `string (<= 1000)` | 是 | 在仓库中的路径 |
| `act` | `string (<= 100)` | 是 | — |

### 重试 (`lifecycle.retry`)

在发起的设备上继续一次中断的归档、删除或恢复。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `lifecycle.settle-and-retry` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | 是 | 一次归档或删除的编号 |

#### 返回

无返回值。

### 处理失去笔记的条目 (`lifecycle.settle`)

对 lifecycle.list-finds 列出的条目进行归档、删除、保留或转到另一篇笔记。带上它的 stamp 和 expect。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `files` |
| 所属功能 | `lifecycle.settle-and-retry` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `stamp` | `string (<= 40)` | 是 | 本人看过的那次预览的校验值 |
| `items` | `array<object> (<= 200)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `settled` | `integer (0..200)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `outdated` | 预览之后内容有变化，请重新查看。 |
