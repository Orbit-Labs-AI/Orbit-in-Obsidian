# 统计 (`metrics`)

[English](metrics.md) | 简体中文 | [参考索引](README.zh-CN.md)

统计写作、任务、评论、决策和审阅，每个数字都说明算法。

| 属性 | 值 |
| --- | --- |
| 模块 | `metrics` |
| 依赖 | `events`、[`store`](store.zh-CN.md)、[`ui`](ui.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 39 全平台，3 有差异（[详情](platforms.zh-CN.md)） |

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

### 说明一个指标 (`metrics.explain`)

给出指标的算法、口径版本、定义、实际计入的分子与分母、样本和缺少的部分。只列提问者能看到的数字，不列出其他人的标题或名字。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.measure` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | 是 | 指标编号，来自 metrics.list-definitions，如 task.done |
| `metricVersion` | `integer (1..100)` | 否 | 口径版本；不写就是当前版本 |
| `days` | `integer (1..400)` | 否 | 几天，默认 30 |
| `to` | `date` | 否 | 到哪一天为止，默认今天 |
| `who` | `string (<= 80)` | 否 | me 是本人；everyone 是整个团队 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | 是 | 指标编号，来自 metrics.list-definitions，如 task.done |
| `version` | `integer (1..100)` | 是 | — |
| `state` | `enum: known \| no-denominator \| incomplete \| module-off \| unknown` | 是 | — |
| `from` | `date` | 是 | — |
| `to` | `date` | 是 | — |
| `who` | `string (<= 80)` | 是 | — |
| `numerator` | `number \| null` | 是 | null 表示没有统计到，从不写成 0 |
| `denominator` | `number \| null` | 是 | null 表示没有统计到，从不写成 0 |
| `bounds` | `object` | 否 | — |
| `percentiles` | `object` | 否 | — |
| `samples` | `integer (0..1000000000)` | 否 | — |
| `missing` | `array<object> (<= 20)` | 是 | — |
| `value` | `number \| null` | 是 | null 表示没有统计到，从不写成 0 |
| `name` | `object` | 是 | — |
| `domain` | `object` | 是 | — |
| `aggregation` | `object` | 是 | — |
| `formula` | `object` | 是 | — |
| `how` | `object` | 是 | — |
| `unit` | `object` | 是 | — |
| `visibility` | `object` | 是 | — |
| `sources` | `array<object> (<= 12)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-metric` | 指标字典里没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-version` | 这个指标没有这个口径版本。 |
| `only-self` | 个人的指标只有本人可以查看；团队合计请用“全体”。 |

#### 示例

```json
{
  "input": {
    "metric": "flow.throughput",
    "days": 7
  },
  "output": {
    "metric": "flow.throughput",
    "version": 1,
    "state": "known",
    "from": "2026-12-23",
    "to": "2026-12-29",
    "who": "me",
    "value": 4,
    "numerator": 4,
    "denominator": null,
    "name": {
      "zh": "交付吞吐量",
      "en": "Delivery throughput"
    },
    "domain": {
      "zh": "任务流动",
      "en": "Task flow"
    },
    "aggregation": {
      "zh": "按主实体去重计数",
      "en": "Distinct count by grain"
    },
    "formula": {
      "zh": "期内进入 done 的末级正式任务数",
      "en": "Leaf tasks that entered done in the period"
    },
    "how": {
      "zh": "单位窗口内进入 done 的末级正式任务数。",
      "en": "Leaf tasks that entered done in the window."
    },
    "unit": {
      "zh": "项/期",
      "en": "tasks per period"
    },
    "visibility": {
      "zh": "项目与团队面板",
      "en": "Project and team panels"
    },
    "sources": [
      {
        "zh": "任务记录",
        "en": "Task records"
      }
    ],
    "missing": []
  }
}
```

### 预测完工时间 (`metrics.forecast`)

用最近 28 或 56 天每天的交付吞吐量，按给定种子做确定性的重采样模拟，给出剩余事项的 50 分位与 85 分位完工日，以及截止日前的完成概率。没有正的吞吐样本时明确拒绝，不编造日期。团队样本同样要求至少四人计入。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.measure` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | 否 | 默认 flow.throughput |
| `remaining` | `integer (1..1000)` | 是 | 还剩多少项 |
| `days` | `integer (28..56)` | 是 | 采样窗 28 或 56 天 |
| `seed` | `integer (0..2147483647)` | 是 | 随机种子 |
| `draws` | `integer (100..50000)` | 否 | — |
| `to` | `date` | 否 | — |
| `milestone` | `date` | 否 | — |
| `who` | `string (<= 80)` | 否 | me 是本人；everyone 是整个团队 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | 是 | 指标编号，来自 metrics.list-definitions，如 task.done |
| `state` | `enum: known \| unknown` | 是 | — |
| `remaining` | `integer (1..1000)` | 是 | — |
| `days` | `integer (28..56)` | 是 | — |
| `seed` | `integer (0..2147483647)` | 是 | — |
| `draws` | `integer (100..50000)` | 是 | — |
| `completed` | `integer (0..1000000000)` | 是 | — |
| `samples` | `integer (0..1000000000)` | 是 | — |
| `from` | `date` | 是 | — |
| `to` | `date` | 是 | — |
| `who` | `string (<= 80)` | 是 | — |
| `p50` | `date \| null` | 是 | — |
| `p85` | `date \| null` | 是 | — |
| `chance` | `number (0..1) \| null` | 是 | — |
| `histogram` | `array<object> (<= 1000)` | 是 | — |
| `missing` | `array<object> (<= 20)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-metric` | 指标字典里没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-samples` | 没有可供预测的完工记录。 |
| `no-window` | 采样窗只能是 28 天或 56 天。 |
| `only-self` | 个人的指标只有本人可以查看；团队合计请用“全体”。 |

#### 示例

```json
{
  "input": {
    "remaining": 14,
    "days": 28,
    "seed": 7
  },
  "output": {
    "metric": "flow.throughput",
    "state": "known",
    "remaining": 14,
    "days": 28,
    "seed": 7,
    "draws": 5000,
    "completed": 5000,
    "samples": 28,
    "from": "2026-12-02",
    "to": "2026-12-29",
    "who": "me",
    "p50": "2027-01-05",
    "p85": "2027-01-12",
    "chance": null,
    "histogram": [],
    "missing": []
  }
}
```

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
| `catalog` | `array<object> (<= 40)` | 是 | 36 个标准指标的唯一定义 |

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

### 打开一个指标页面 (`metrics.page-get`)

给出页面上每个问题绑定的指标、口径版本、时段和位置。个人页面只给本人。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.metric-pages` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | 是 | — |
| `name` | `string (<= 80)` | 是 | 页面名称 |
| `scope` | `enum: mine \| shared` | 是 | — |
| `mine` | `boolean` | 是 | — |
| `owner` | `string (<= 80)` | 否 | — |
| `items` | `array<object> (<= 40)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `denied` | 个人的指标页面只有本人可以查看。 |
| `no-page` | 找不到这个指标页面。 |

#### 示例

```json
{
  "input": {
    "page": "page:abc"
  },
  "output": {
    "page": "page:abc",
    "name": "Delivery",
    "scope": "mine",
    "mine": true,
    "items": []
  }
}
```

### 查看指标页面 (`metrics.page-list`)

列出本人的个人页面和团队共享页面；只含问题与布局，不含任何计算结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.metric-pages` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: all \| mine \| shared` | 否 | 默认全部 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pages` | `array<object> (<= 200)` | 是 | — |

#### 示例

```json
{
  "input": {},
  "output": {
    "pages": []
  }
}
```

### 保存指标页面 (`metrics.page-set`)

新建或修改一个指标页面：只保存查询声明和摆放位置，从不保存计算后的结果。个人页面只在这台设备上，属于本人；共享页面由维护者发布，并用 if 核对所改版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `metrics.metric-pages` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | 否 | — |
| `name` | `string (<= 80)` | 是 | 页面名称 |
| `scope` | `enum: mine \| shared` | 是 | — |
| `items` | `array<object> (<= 40)` | 是 | — |
| `if` | `string (<= 300)` | 否 | 所改页面的版本；对不上就拒绝 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `denied` | 个人的指标页面只有本人可以查看。 |
| `no-page` | 找不到这个指标页面。 |
| `not-maintainer` | 共享页面由维护者发布。 |
| `not-shared` | 个人空间没有共享指标页面。 |
| `not-yours` | 这个个人页面属于别人。 |
| `stale` | 这个页面刚被别人改过，请重新打开后再保存。 |
| `unnamed` | 请写页面名称。 |

#### 示例

```json
{
  "input": {
    "name": "Delivery",
    "scope": "mine",
    "items": [
      {
        "widget": "figure",
        "metric": "flow.throughput",
        "version": 1,
        "days": 30,
        "col": 1,
        "row": 0,
        "span": 4
      }
    ]
  },
  "output": {
    "page": "page:abc"
  }
}
```

### 查询一个指标 (`metrics.query`)

按指标字典中的一个指标取值，并明确说出状态：已知、没有可除的分母、不完整（附上下界）、来源模块未开启，或尚不能计算。后四种的 value 永远是 null，绝不是 0。团队合计在可计入者少于四人时不给数字，以免用两次提问相减算出某一个人的份额。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `metrics.measure` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | 是 | 指标编号，来自 metrics.list-definitions，如 task.done |
| `metricVersion` | `integer (1..100)` | 否 | 口径版本；不写就是当前版本 |
| `days` | `integer (1..400)` | 否 | 几天，默认 30 |
| `to` | `date` | 否 | 到哪一天为止，默认今天 |
| `who` | `string (<= 80)` | 否 | me 是本人；everyone 是整个团队 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | 是 | 指标编号，来自 metrics.list-definitions，如 task.done |
| `version` | `integer (1..100)` | 是 | — |
| `state` | `enum: known \| no-denominator \| incomplete \| module-off \| unknown` | 是 | — |
| `from` | `date` | 是 | — |
| `to` | `date` | 是 | — |
| `who` | `string (<= 80)` | 是 | — |
| `numerator` | `number \| null` | 是 | null 表示没有统计到，从不写成 0 |
| `denominator` | `number \| null` | 是 | null 表示没有统计到，从不写成 0 |
| `bounds` | `object` | 否 | — |
| `percentiles` | `object` | 否 | — |
| `samples` | `integer (0..1000000000)` | 否 | — |
| `missing` | `array<object> (<= 20)` | 是 | — |
| `value` | `number \| null` | 是 | null 表示没有统计到，从不写成 0 |
| `unit` | `object` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-metric` | 指标字典里没有这个指标，请先用 metrics.list-definitions 查看。 |
| `no-version` | 这个指标没有这个口径版本。 |
| `only-self` | 个人的指标只有本人可以查看；团队合计请用“全体”。 |

#### 示例

```json
{
  "input": {
    "metric": "writing.memberWords",
    "days": 7
  },
  "output": {
    "metric": "writing.memberWords",
    "version": 1,
    "state": "known",
    "from": "2026-12-23",
    "to": "2026-12-29",
    "who": "me",
    "value": 1200,
    "unit": {
      "zh": "字",
      "en": "words"
    },
    "numerator": 1200,
    "denominator": null,
    "missing": []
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
