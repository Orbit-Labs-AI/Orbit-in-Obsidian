# 统计 (`metrics`)

[English](metrics.md) | 简体中文 | [参考索引](README.zh-CN.md)

统计写作、任务、评论、决策和审阅，每个数字都说明算法。

| 属性 | 值 |
| --- | --- |
| 模块 | `metrics` |
| 依赖 | `events`、[`store`](store.zh-CN.md)、[`ui`](ui.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 37 全平台，3 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `metrics.open` | 打开统计 | — | `metrics.open` | — |

## 设置

### 按成员统计 (`metrics.by-member`)

允许在团队统计中查看和对比单个成员的数据。停用时仅显示团队合计，每位成员仍可查看自己的统计数据。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间；维护者 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 统计里可以按成员查看和对比。 |
| `false` | 统计里只显示团队合计。 |

### 写作计入团队统计 (`metrics.share-writing`)

将每天的写作字数计入团队合计，不包含笔记路径、标题、正文内容或具体时段。停用后，已保存和尚未发送的字数都会从团队合计中撤回，你自己的统计仍然保留；重新启用后只计入之后的写作。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 我的写作字数计入团队合计。 |
| `false` | 我的写作字数只有自己能看到。 |

## 操作

### 从旧版存储接管：每日统计 (`metrics.import-days`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `metrics.incremental` |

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

### 接管到此个人仓库：每日统计 (`metrics.import-days-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `metrics.incremental` |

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

### 读取统计 (`metrics.list`)

给出一个时段内写作、任务、评论、决策和审阅的数字，与前一个同样长的时段对比，并说明哪些没有统计到。默认只给合计，其他内容用 also 指定。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.agent-read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `days` | `integer (1..400)` | 否 | 几天，默认 30 |
| `to` | `date` | 否 | 到哪一天为止，默认今天 |
| `who` | `string (<= 80)` | 否 | 谁的；个人空间里总是本人，团队里默认整个团队 |
| `metrics` | `array<string (<= 100)> (<= 200)` | 否 | 只要这些指标，now 里的也一样 |
| `also` | `array<enum (8)> (<= 8)` | 否 | 还要什么 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `from` | `date` | 是 | — |
| `to` | `date` | 是 | — |
| `before` | `object \| null` | 是 | 对比的时段；没有完整数字时为 null |
| `who` | `string (<= 80)` | 是 | me 是本人；everyone 是整个团队；或成员名 |
| `figures` | `array<object> (<= 200)` | 是 | — |
| `days` | `array<date> (<= 400)` | 否 | — |
| `now` | `array<object> (<= 200)` | 否 | — |
| `score` | `object` | 否 | — |
| `folders` | `array<object> (<= 12)` | 否 | — |
| `keywords` | `array<object> (<= 60)` | 否 | — |
| `hours` | `array<array<integer (0..1000000000)> (<= 24)> (<= 7)` | 否 | 从星期一开始，每天 24 个数 |
| `pairs` | `array<object> (<= 200)` | 否 | — |
| `people` | `array<object> (<= 1000)` | 否 | — |
| `coverage` | `object` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-metric` | 没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-person` | 团队里没有这个人。 |
| `not-by-member` | 这个团队只统计合计。维护者可以在设置里允许按成员查看。 |

#### 示例

```json
{
  "input": {
    "days": 7,
    "metrics": [
      "task.done",
      "metrics.words"
    ],
    "also": [
      "days"
    ]
  }
}
```

### 查看指标的算法 (`metrics.list-definitions`)

列出这里能统计的每个指标：编号、名称、单位和算法。引用数字前先看清它算了什么。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.agent-read` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metrics` | `array<object> (<= 200)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 打开统计 (`metrics.open`)

打开统计页，可以指定时段、日期和看谁的；只影响这一次打开。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.statistics` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `days` | `integer (1..400)` | 否 | 最近几天 |
| `day` | `date` | 否 | 只看这一天 |
| `who` | `string (<= 80)` | 否 | me 是本人；everyone 是整个团队；或成员名 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "days": 7
  },
  "output": {
    "shown": "here"
  }
}
```

### 从 Git 补齐统计 (`metrics.run-count`)

在后台读取 Git 历史中还没统计过的提交，算出每天的写作数字并保存。打开统计时会自动进行；again 会清空已有结果，从头再算。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；仅电脑；依赖服务 `vaultHistory`、`workers` |
| 所属功能 | `metrics.git-word-delta` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `again` | `boolean` | 否 | 从头再算 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `commits` | `integer (0..1000000000)` | 是 | — |
| `days` | `integer (0..1000000000)` | 是 | — |
| `from` | `date \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `unread` | 暂时读不了 Git 历史，已有的数字保持不变。请稍后重试。 |

#### 示例

```json
{
  "input": {}
}
```

### 记下每日统计 (`metrics.update-days`)

写入本人在这台设备上或 Git 历史中的每日数字，供本人的其他设备读取；在团队中也计入合计。只含数字，不含路径、标题和文字。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.incremental` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `days` | `array<object> (<= 400)` | 是 | — |
| `complete` | `boolean` | 否 | 替换这天此前的统计 |
| `private` | `boolean` | 否 | 只留在本人的设备上 |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "days": [
      {
        "day": "2026-12-29",
        "from": "counted",
        "notes": {
          "3k9x1m2p7qwe": {
            "own": 120,
            "ownCut": 4,
            "is": "new"
          }
        },
        "changes": 3
      }
    ]
  }
}
```
