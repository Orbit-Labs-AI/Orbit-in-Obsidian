# Agent (`agent`)

[English](agent.md) | 简体中文 | [参考索引](README.zh-CN.md)

把一个由本人确认的请求交给这台设备上的 Agent，并如实显示进度。

| 属性 | 值 |
| --- | --- |
| 模块 | `agent` |
| 依赖 | [`context`](context.zh-CN.md)、[`identity`](identity.zh-CN.md)、[`ops`](ops.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 15 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 设置

### 同时处理的请求 (`agent.at-once`)

其余请求排队，轮到时自动开始。

| 属性 | 值 |
| --- | --- |
| 默认值 | `2` 个请求 |
| 类型与范围 | `integer (1..8), step 1` 个请求 |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `2` | 这台设备同时处理 2 个请求。 |

### 我的 Agent 直接修改 (`agent.full-access`)

只对自己的 Agent 有效，每次修改都可以撤销。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 我的 Agent 修改内容时不用问我。 |
| `false` | 我的 Agent 修改内容前先问我。 |

### 一次最长运行多久 (`agent.minutes`)

到时间后停下，已经做的保留，可以继续。

| 属性 | 值 |
| --- | --- |
| 默认值 | `60` 分钟 |
| 类型与范围 | `integer (1..240), step 1` 分钟 |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `60` | Agent 一次最多运行 60 分钟。 |

### 其他 Agent 程序的位置 (`agent.program-paths`)

只在 Orbit 找不到已经安装的程序时需要。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<text> (<= 20)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 这台设备自动查找其他 Agent 程序。 |
| 1 项 | 这台设备为 A 指定了位置，其余自动查找。 |
| 多项 | 这台设备为 3 个 Agent 程序指定了位置，其余自动查找。 |

### 中断后自动再试 (`agent.try-again`)

可能多用一次模型请求，所以默认不重试。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 请求中断后，Orbit 自动再试一次。 |
| `false` | 请求中断后，Orbit 等我重新开始。 |

## 操作

### 确认回答是否在笔记里 (`agent.confirm-answer`)

只有本人查看笔记后才能确认写入或撤销的结果。不会修改笔记。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.answer-in-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求的回答 |
| `seen` | `string (<= 80)` | 是 | 查看时的回答和笔记版本 |
| `present` | `boolean` | 是 | 回答是否在笔记里 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `being-undone` | 这个回答正在撤销 |
| `being-written` | 这个回答正在写入 |
| `moved` | 你看过之后原文或回答又有变化，请看过现在的内容再决定 |
| `no-answer` | 这个回答已经写入，或已不在这台设备上 |
| `no-place` | 找不到可以写入的位置；你可以复制这段回答 |
| `not-allowed` | 只有 Orbit 自己可以这样记录 |
| `uncertain` | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `undo-uncertain` | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `unplaced` | 没有写入，回答仍为你保留 |

### 请求 Agent (`agent.create-request`)

把一个完整的请求交给这台设备上自带的 Agent；先试运行看清条件，再由本人点击确认。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；需预演确认 |
| 所属功能 | `agent.request` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ask` | `object` | 是 | — |
| `until` | `date-time` | 是 | 最晚开始时间 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `device` | `string (<= 400)` | 是 | — |
| `pays` | `string (<= 200)` | 是 | — |
| `stays` | `enum: device` | 是 | — |
| `starts` | `enum: at-once` | 是 | — |
| `change` | `enum: suggest` | 是 | — |
| `model` | `string (<= 400)` | 是 | — |
| `thinking` | `string (<= 80) \| null` | 是 | — |
| `account` | `string (<= 400)` | 是 | — |
| `destination` | `string (<= 400)` | 是 | — |
| `seal` | `string (<= 400)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `limit` | 已有一个请求在处理，或额度已用完 |
| `no-home` | 这台设备上没有这个 Agent |
| `not-trusted` | 这台设备没有确认这个请求 |
| `over` | 请求已撤回或已过期 |
| `reused` | 这个请求已经交给 Agent，内容不能再改 |
| `rule` | 你的设置不允许这样请求 |
| `too-long` | 内容太长，Agent 无法处理 |
| `unavailable` | Agent 现在无法在这里工作，没有向它发出任何内容 |

### 识别 Agent 参与的修改 (`agent.credit-activity`)

根据请求记录、Assisted-by 标记或 Agent 笔记路径，判断一次修改属于本人、Agent 还是外部程序，并标明代表的人与模型。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.activity-credit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 否 | — |
| `text` | `string (<= 20000)` | 否 | — |
| `path` | `string (<= 1000)` | 否 | — |
| `person` | `string (<= 80)` | 否 | — |
| `agent` | `string (<= 80)` | 否 | — |
| `model` | `string (<= 200)` | 否 | — |
| `fromOutside` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `source` | `enum: own \| agent \| outside` | 是 | — |
| `assisted` | `boolean` | 是 | — |
| `person` | `string (<= 80) \| null` | 是 | — |
| `agent` | `string (<= 80) \| null` | 是 | — |
| `model` | `string (<= 200) \| null` | 是 | — |
| `reason` | `enum: request \| trailer \| agent-page \| stamp \| outside \| person` | 是 | — |
| `says` | `object` | 是 | — |

#### 示例

```json
{
  "input": {
    "text": "fix(agent): clarify summary\n\nAssisted-by: Pi:claude-sonnet-4",
    "person": "me"
  }
}
```

### 标出更新中的 Agent 作者 (`agent.describe-attribution`)

为一条编辑、评论或消息生成包含人、Agent 与模型标记的作者信息；个人空间中不显示他人的名字。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.notification-attribution` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | 否 | — |
| `agent` | `string (<= 80)` | 否 | — |
| `model` | `string (<= 200)` | 否 | — |
| `trailer` | `string (<= 500)` | 否 | — |
| `kind` | `enum: edit \| comment \| message` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `assisted` | `boolean` | 是 | — |
| `person` | `string (<= 200) \| null` | 是 | — |
| `agent` | `string (<= 200) \| null` | 是 | — |
| `model` | `string (<= 200) \| null` | 是 | — |
| `label` | `object` | 是 | — |
| `summary` | `object` | 是 | — |
| `tags` | `array<object> (<= 8)` | 是 | — |

#### 示例

```json
{
  "input": {
    "person": "me",
    "agent": "alphaino",
    "model": "claude-sonnet-4",
    "kind": "comment"
  }
}
```

### 丢弃保留的回答 (`agent.drop-answer`)

从这台设备上删去没有写入的回答，只记下它已丢弃。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `agent.answer-in-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求的回答 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `being-undone` | 这个回答正在撤销 |
| `being-written` | 这个回答正在写入 |
| `moved` | 你看过之后原文或回答又有变化，请看过现在的内容再决定 |
| `no-answer` | 这个回答已经写入，或已不在这台设备上 |
| `no-place` | 找不到可以写入的位置；你可以复制这段回答 |
| `not-allowed` | 只有 Orbit 自己可以这样记录 |
| `uncertain` | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `undo-uncertain` | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `unplaced` | 没有写入，回答仍为你保留 |

### 保留回答 (`agent.keep-answer`)

只由 Orbit 自己记录：写入之前先保留，没有写入就说明原因，写入之后只留下结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.answer-in-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求的回答 |
| `as` | `object` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-answer` | 这个回答已经写入，或已不在这台设备上 |
| `not-allowed` | 只有 Orbit 自己可以这样记录 |

### 记录请求的进度 (`agent.move-request`)

只由处理这个请求的运行自己记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.progress` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `run` | `key(run)` | 是 | — |
| `to` | `enum: publishing \| answered \| failed` | 是 | — |
| `why` | `enum (32) \| null` | 是 | — |
| `answer` | `string (<= 400) \| null` | 是 | — |
| `unread` | `integer (0..1000000)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 写入回答 (`agent.place-answer`)

本人看过之后，把保留的回答写到原处一次；原文又有变化就不写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.answer-in-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求的回答 |
| `seen` | `string (<= 80)` | 是 | agent.view-answer 给出的 seen |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `answer` | `string (<= 400) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `being-undone` | 这个回答正在撤销 |
| `being-written` | 这个回答正在写入 |
| `moved` | 你看过之后原文或回答又有变化，请看过现在的内容再决定 |
| `no-answer` | 这个回答已经写入，或已不在这台设备上 |
| `no-place` | 找不到可以写入的位置；你可以复制这段回答 |
| `not-allowed` | 只有 Orbit 自己可以这样记录 |
| `uncertain` | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `undo-uncertain` | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `unplaced` | 没有写入，回答仍为你保留 |

### 清理已抹除记录的保留回答副本 (`agent.purge-answers`)

由 Orbit 在彻底抹除记录时清理这台设备上的对应保留回答。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.answer-in-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `answers` | `array<key(request)> (<= 1000)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `integer (0..1000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-trusted` | 这台设备没有确认这个请求 |

### 清理已抹除记录的请求副本 (`agent.purge-requests`)

由 Orbit 在彻底抹除记录时清理这台设备上的对应请求。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.progress` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `requests` | `array<key(request)> (<= 1000)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `integer (0..1000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-trusted` | 这台设备没有确认这个请求 |

### 接受异地请求 (`agent.receive-request`)

只接受这台设备已核对并允许的请求。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.request` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ask` | `object` | 是 | — |
| `until` | `date-time` | 是 | 最晚开始时间 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `device` | `string (<= 400)` | 是 | — |
| `pays` | `string (<= 200)` | 是 | — |
| `stays` | `enum: device` | 是 | — |
| `starts` | `enum: at-once` | 是 | — |
| `change` | `enum: suggest` | 是 | — |
| `model` | `string (<= 400)` | 是 | — |
| `thinking` | `string (<= 80) \| null` | 是 | — |
| `account` | `string (<= 400)` | 是 | — |
| `destination` | `string (<= 400)` | 是 | — |
| `seal` | `string (<= 400)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `limit` | 已有一个请求在处理，或额度已用完 |
| `no-home` | 这台设备上没有这个 Agent |
| `not-trusted` | 这台设备没有确认这个请求 |
| `over` | 请求已撤回或已过期 |
| `reused` | 这个请求已经交给 Agent，内容不能再改 |
| `rule` | 你的设置不允许这样请求 |
| `too-long` | 内容太长，Agent 无法处理 |
| `unavailable` | Agent 现在无法在这里工作，没有向它发出任何内容 |

### 补记已写入的回答 (`agent.settle-request`)

回答确实已在原处时，由 Orbit 自己补记；停止过的请求保持停止。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.progress` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `answer` | `string (<= 400) \| null` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 停止请求 (`agent.stop-request`)

停止正在处理的请求；还没有到达的请求从此不能开始。回答开始写入后不能再停止。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.stop` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `late` | 回答已经在写入，不能再停止 |
| `not-trusted` | 只有这台设备的本人可以停止请求 |

### 查看保留的回答 (`agent.view-answer`)

给出保留的回答、原因，以及原处现在的文字。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.answer-in-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求的回答 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string (<= 1000000)` | 是 | — |
| `whole` | `boolean` | 是 | — |
| `why` | `enum (14) \| null` | 是 | — |
| `says` | `object \| null` | 是 | — |
| `how` | `enum: reply \| comment \| below \| instead \| null` | 是 | — |
| `was` | `string (<= 1000000) \| null` | 是 | — |
| `now` | `string (<= 1000000) \| null` | 是 | — |
| `over` | `string (<= 1000000) \| null` | 是 | — |
| `seen` | `string (<= 80) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `being-written` | 这个回答正在写入 |
| `no-answer` | 这个回答已经写入，或已不在这台设备上 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `agent.notification-attribution` | 在消息和评论里标出 Agent 的工作 | `agent.describe-attribution` | 为一条编辑、评论或消息生成包含人、Agent 与模型标记的作者信息；个人空间中不显示他人的名字。 |
