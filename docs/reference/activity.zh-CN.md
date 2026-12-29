# 动态 (`activity`)

[English](activity.md) | 简体中文 | [参考索引](README.zh-CN.md)

按时间列出仓库里发生过的事，标出你上次查看之后的新变化。

| 属性 | 值 |
| --- | --- |
| 模块 | `activity` |
| 依赖 | `events` |
| 适用范围 | 可开关 |
| 平台 | 11 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `activity.open` | 打开动态 | — | `activity.open` | — |

## 设置

### 启动时打开新动态 (`activity.open-on-start`)

在这台设备启动同步后，有上次查看之后的新变化时打开动态页。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备启动后有新动态时，打开动态页。 |
| `false` | 这台设备启动时，不自动打开动态页。 |

## 操作

### 从旧版存储接管：旧版任务动态 (`activity.import-task-changes`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `activity.partial-history` |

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

### 接管到此个人仓库：旧版任务动态 (`activity.import-task-changes-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `activity.partial-history` |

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

### 查看动态 (`activity.list`)

从新到旧列出笔记、任务、评论和决策上发生过的事：谁、什么时候、做了什么。想知道某一处怎么改的，用 history 读取那篇笔记的版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `activity.timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `period` | `enum: fresh \| today \| week \| month \| all` | 否 | 哪段时间；不写就是全部 |
| `who` | `array<string (<= 170)> (<= 50)` | 否 | 谁做的：本人、自己的其他设备、Agent、其他人、外部来源，或上次查询返回的人员编号 |
| `what` | `array<string (<= 100)> (<= 50)` | 否 | 哪些模块或哪种事，如任务、任务完成、笔记 |
| `where` | `string (<= 1000)` | 否 | 哪个文件夹，或哪个项目的编号 |
| `search` | `string (<= 200)` | 否 | 标题、位置或名字里的文字 |
| `concerns` | `boolean` | 否 | 只看与使用者有关的 |
| `own` | `boolean` | 否 | false 时不列使用者亲手做的；不写则都列出 |
| `record` | `string (<= 400)` | 否 | 只看这个条目 |
| `since` | `date-time` | 否 | 只看这之后的 |
| `before` | `string (<= 400)` | 否 | 上一次答案的 next，接着往前读 |
| `limit` | `integer (1..500)` | 否 | 最多几条，不写是 50 |
| `each` | `boolean` | 否 | 同一条目的连续几次也逐条列出，不合并 |
| `soon` | `boolean` | 否 | 不等慢的来源，它们列在 missing 里 |
| `git` | `boolean` | 否 | 也读 Git 的提交，会启动程序；有人在看时才用。Agent 不写时为 true，其他情况为 false |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `lines` | `array<object> (<= 500)` | 是 | — |
| `next` | `string (<= 400) \| null` | 是 | — |
| `who` | `array<object> (<= 1000)` | 是 | 这段时间里都有谁 |
| `what` | `array<object> (<= 300)` | 是 | 这段时间里有哪几种事 |
| `since` | `date-time \| null` | 是 | 这之后的记录完整；为空时没有缺失 |
| `partial` | `boolean` | 是 | 有些改动还没到达这台设备，或无法读取 |
| `arrived` | `string (<= 1000000)` | 是 | — |
| `missing` | `array<object> (<= 50)` | 是 | 没能读取的来源；列表因此不完整 |

#### 示例

```json
{
  "input": {
    "period": "today",
    "limit": 20
  }
}
```

### 全部标为已看 (`activity.mark-seen`)

记住这台设备上看到了哪里；之后到达的才算新的。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `activity.visit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `arrived` | `string (<= 1000000)` | 是 | activity.list 给出的位置 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-looked` | 只有本人看过的才算已看 |

### 记下笔记的修改 (`activity.note-changes`)

在这台设备上按天记下哪些笔记改过、改动从哪里来；不记内容，只保留最近 120 个使用日，总共不超过 10,000 条。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `activity.personal-log` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `changes` | `array<object> (<= 5000)` | 是 | — |
| `noted` | `date-time` | 是 | 到什么时候为止都已记下 |
| `began` | `date-time` | 否 | 带来更早的日志时：它从什么时候开始 |

#### 返回

无返回值。

### 打开动态 (`activity.open`)

打开动态页，可以指定时间、人、内容和位置；只影响这一次打开。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `activity.timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `period` | `enum: fresh \| today \| week \| month \| all` | 否 | 哪段时间；不写就是全部 |
| `who` | `array<string (<= 170)> (<= 50)` | 否 | 谁做的：本人、自己的其他设备、Agent、其他人、外部来源，或上次查询返回的人员编号 |
| `what` | `array<string (<= 100)> (<= 50)` | 否 | 哪些模块或哪种事，如任务、任务完成、笔记 |
| `where` | `string (<= 1000)` | 否 | 哪个文件夹，或哪个项目的编号 |
| `search` | `string (<= 200)` | 否 | 标题、位置或名字里的文字 |
| `concerns` | `boolean` | 否 | 只看与使用者有关的 |
| `own` | `boolean` | 否 | false 时不列使用者亲手做的；不写则都列出 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "period": "fresh"
  },
  "output": {
    "shown": "here"
  }
}
```

### 接管本机的笔记动态 (`activity.take-over`)

读取本机个人版的修改日志，保留原日期和已有动态，不修改旧文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；依赖服务 `transfer.old-device` |
| 所属功能 | `activity.personal-log` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |
