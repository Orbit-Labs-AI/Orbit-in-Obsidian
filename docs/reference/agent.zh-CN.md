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

### 并行 Swarm 子任务 (`agent.at-once`)

每个请求同时最多运行这么多个 Swarm 子任务；这台设备上所有请求合计最多四个。

| 属性 | 值 |
| --- | --- |
| 默认值 | `2` |
| 类型与范围 | `integer (1..8)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `2` | 这台设备上每个请求同时最多运行 2 个 Swarm 子任务。 |

### 每天可接收的异地请求数 (`agent.daily-remote`)

这台设备每天自动回复的异地请求数，按本地时间在午夜重置，不计你自己的其他设备。设为 0 时，每条来自他人的请求都要等你确认才会回复。

| 属性 | 值 |
| --- | --- |
| 默认值 | `20` |
| 类型与范围 | `integer (0..1000)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `0` | 这台设备收到他人的请求时，每条都要你确认才会回复。 |
| `20` | 这台设备每天最多自动回复他人的 20 个异地请求。 |

### 允许 Agent 直接修改 (`agent.full-access`)

允许你自己的 Agent 在不逐次弹出批准确认的情况下直接修改笔记与任务；所有修改均保留完整撤销记录。仅对你本人的 Agent 生效，投票、审阅与结论仍始终由人决定。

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

### 单次运行时长上限 (`agent.minutes`)

设置 Agent 单次运行的最长时间。到时停止，已完成的内容保留，可以继续运行。

| 属性 | 值 |
| --- | --- |
| 默认值 | `60` |
| 类型与范围 | `integer (1..240)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `60` | Agent 一次最多运行 60 分钟。 |

### 其他 Agent 程序的位置 (`agent.program-paths`)

指定 Agent 程序的完整路径，仅在 Orbit 找不到已安装的程序时需要填写。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 20)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 这台设备自动查找其他 Agent 程序。 |
| 1 项 | 这台设备为 A 指定了位置，其余自动查找。 |
| 多项 | 这台设备为 3 个 Agent 程序指定了位置，其余自动查找。 |

### 中断后的自动重试 (`agent.try-again`)

运行中断后自动重试。重试可能产生额外的模型请求，因此默认关闭。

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

### 回答 Agent 的追问 (`agent.answer-ask-back`)

由本人回答 Agent 的追问后继续运行；留空时采用 Agent 预选的默认回答。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.ask-back` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | 是 | — |
| `answer` | `string (<= 4000)` | 否 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-trusted` | 只有这台设备的本人可以回答 |
| `over` | 请求已撤回或已过期 |

#### 示例

```json
{
  "input": {
    "askBack": "ask-back:k7m2q9xd4p",
    "answer": "Use the Q4 template"
  }
}
```

### 采纳建议的修改 (`agent.apply-proposal`)

由本人按当前权限和版本一次性执行 Agent 带回的修改建议，支持常规撤销。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.proposals` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |
| `applied` | `integer (0..50)` | 是 | — |
| `acts` | `array<string (<= 200)> (<= 50)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-applied` | 这条修改建议已经处理过 |
| `not-found` | 找不到这条修改建议 |
| `not-trusted` | 只有本人可以采纳修改建议 |

#### 示例

```json
{
  "input": {
    "proposal": "proposal:k7m2q9xd4p"
  }
}
```

### 记下 Agent 的追问 (`agent.ask-back`)

只由处理请求的运行记录：每个请求同时只能有一个待回答的问题，等待期间不计时。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.ask-back` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | 是 | — |
| `request` | `key(request)` | 是 | — |
| `run` | `key(run)` | 是 | — |
| `question` | `string (<= 2000)` | 是 | — |
| `defaultAnswer` | `string (<= 2000)` | 是 | — |
| `options` | `array<string (<= 400)> (<= 10)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-asking` | 这个请求已经有一个问题在等待回答 |
| `over` | 请求已撤回或已过期 |

### 把问题交给 Agent 程序 (`agent.ask-program`)

只由处理请求的运行自己调用：把本人确认过的问题和要读的内容交给他连接的程序，每次运行只交一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `processes` |
| 所属功能 | `agent.programs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `run` | `key(run)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 结束等待中的追问 (`agent.cancel-ask-back`)

只由 Orbit 在请求停止或结束时取消尚未回答的追问。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.ask-back` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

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
| `moved` | 你查看后原文或回答已有修改，请查看当前内容后重新决定 |
| `no-answer` | 这个回答已经写入，或已不在这台设备上 |
| `no-place` | 找不到可以写入的位置；你可以复制这段回答 |
| `not-allowed` | 只有 Orbit 自己可以这样记录 |
| `uncertain` | 回答可能已在原处。请查看后再确认，也可以复制回答。 |
| `undo-uncertain` | 回答可能仍在笔记中。请查看原处再确认，也可以复制回答。 |
| `unplaced` | 没有写入，回答仍为你保留 |

### 连接 Agent 程序 (`agent.connect-program`)

本人读过说明后，同意在这台电脑上把自己的问题交给这个程序。说明有变化时会再问一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.programs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | `enum: claude \| codex \| agy \| pi` | 是 | — |
| `notice` | `string (<= 80)` | 是 | 所读说明的编号 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-connected` | 请先检查这个程序，再连接它。 |
| `notice-changed` | 说明刚刚已更改，请重新阅读。 |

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
| `day-limit` | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `limit` | 等候的请求已满，或额度已用完 |
| `no-home` | 这台设备上没有这个 Agent |
| `not-trusted` | 这台设备没有确认这个请求 |
| `over` | 请求已撤回或已过期 |
| `reused` | 这个请求已经交给 Agent，内容不能再改 |
| `rule` | 你的设置不允许这样请求 |
| `too-long` | 内容太长，Agent 无法处理 |
| `unavailable` | Agent 现在无法在这里工作，没有向它发出任何内容 |

### 识别 Agent 参与的修改 (`agent.credit-activity`)

根据请求记录、协作署名标记或 Agent 笔记路径，判断一次修改属于本人、Agent 还是外部程序，并标明代表的人与模型。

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

### 断开 Agent 程序 (`agent.disconnect-program`)

从现在起不再把问题交给这个程序，正在进行的回答也会停止。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.programs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | `enum: claude \| codex \| agy \| pi` | 是 | — |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "kind": "claude"
  }
}
```

### 忽略建议的修改 (`agent.dismiss-proposal`)

不再采纳这条修改建议。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.proposals` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-applied` | 这条修改建议已经处理过 |
| `not-trusted` | 只有本人可以忽略修改建议 |

#### 示例

```json
{
  "input": {
    "proposal": "proposal:k7m2q9xd4p"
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
| `moved` | 你查看后原文或回答已有修改，请查看当前内容后重新决定 |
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

### 列出 Swarm 子任务 (`agent.list-parts`)

列出一次请求的所有 Swarm 子任务、当前状态、正在做什么以及不重复计算的费用汇总。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.swarm` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `root` | `key(request)` | 是 | 顶层请求 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `parts` | `array<object> (<= 12)` | 是 | — |
| `active` | `integer (0..12)` | 是 | — |
| `totalCost` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "root": "request:k7m2q9xd4p"
  }
}
```

### 列出其他 Agent 程序 (`agent.list-programs`)

说明 Claude Code、Codex、Antigravity 和 Pi 在这台电脑上是否已安装、已连接，以及连接前要读的说明；在手机和平板上说明它们在电脑上运行。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.programs` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `canRunHere` | `boolean` | 是 | — |
| `note` | `object \| null` | 是 | — |
| `programs` | `array<object> (<= 20)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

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
| `to` | `enum: waiting \| working \| publishing \| answered \| failed` | 是 | — |
| `why` | `enum (36) \| null` | 是 | — |
| `answer` | `string (<= 400) \| null` | 是 | — |
| `unread` | `integer (0..1000000)` | 是 | — |
| `cost` | `object` | 否 | — |
| `hadStep` | `boolean` | 否 | — |
| `session` | `string (<= 80)` | 否 | — |
| `nextRun` | `key(run)` | 否 | — |
| `terms` | `object` | 否 | — |
| `attempt` | `integer (0..1000)` | 否 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 记下程序提供的模型 (`agent.note-models`)

只由提问的运行自己记录：程序在回答之前列出的模型和思考档位，供下次选择。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.programs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | — |
| `kind` | `enum: claude \| codex \| agy \| pi` | 是 | — |
| `models` | `array<object> (<= 1000)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 写入回答 (`agent.place-answer`)

本人查看后，将保留的回答写回原处一次；如果原文已有修改则不写入。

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
| `moved` | 你查看后原文或回答已有修改，请查看当前内容后重新决定 |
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

### 抹除请求的追问 (`agent.purge-ask-back`)

彻底抹除请求时，清理这台设备上的追问和答复。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.ask-back` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-trusted` | 这台设备没有确认这个请求 |

### 抹除请求的修改建议 (`agent.purge-proposal`)

彻底抹除请求时，清理这台设备上的修改建议。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.proposals` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |

#### 返回

无返回值。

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
| `day-limit` | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `limit` | 等候的请求已满，或额度已用完 |
| `no-home` | 这台设备上没有这个 Agent |
| `not-trusted` | 这台设备没有确认这个请求 |
| `over` | 请求已撤回或已过期 |
| `reused` | 这个请求已经交给 Agent，内容不能再改 |
| `rule` | 你的设置不允许这样请求 |
| `too-long` | 内容太长，Agent 无法处理 |
| `unavailable` | Agent 现在无法在这里工作，没有向它发出任何内容 |

### 记录 Agent 的修改建议 (`agent.record-proposal`)

当 Agent 不能直接执行修改时，由 Orbit 记录建议的修改供接收者一键采纳。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.proposals` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |
| `request` | `key(request)` | 否 | — |
| `run` | `key(run)` | 否 | — |
| `agent` | `string (<= 40)` | 否 | — |
| `why` | `string (<= 1000)` | 否 | — |
| `steps` | `array<object> (<= 50)` | 否 | — |
| `state` | `enum: open \| partial \| applied \| undone` | 否 | — |
| `appliedActs` | `array<string (<= 200)> (<= 50)` | 否 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 继续已中断的请求 (`agent.resume-request`)

在中断后由本人亲自点击继续这个请求，重新检查权限与额度后再开始下一次尝试。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.go-on` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求 |
| `ask` | `object` | 否 | — |
| `question` | `string (<= 1000000)` | 否 | 重启后重新输入的问题内容 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `attempt` | `integer (1..1000)` | 是 | — |
| `run` | `key(run)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 原文或讨论已有变化，没有发给 Agent |
| `day-limit` | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `limit` | 等候的请求已满，或额度已用完 |
| `need-question` | 重启后未保存原问题，请重新输入问题以继续 |
| `no-home` | 这台设备上没有这个 Agent |
| `not-trusted` | 这台设备没有确认这个请求 |
| `over` | 请求已撤回或已过期 |
| `reused` | 这个请求已经交给 Agent，内容不能再改 |
| `rule` | 你的设置不允许这样请求 |
| `too-long` | 内容太长，Agent 无法处理 |
| `unavailable` | Agent 现在无法在这里工作，没有向它发出任何内容 |

#### 示例

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### 检查本机 Agent 程序 (`agent.scan-programs`)

本人点按后，在这台电脑上检查程序版本、模型列表和所选 Pi 账号的本地登录状态，不刷新登录信息，不提问。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人；依赖服务 `processes` |
| 所属功能 | `agent.programs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kinds` | `array<enum: claude \| codex \| agy \| pi> (<= 4)` | 否 | — |
| `pi` | `object` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `programs` | `array<object> (<= 20)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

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

### 分出 Swarm 子任务 (`agent.start-part`)

从本人正在运行的请求里分出一个子任务交给自己的另一个 Agent，最多 2 层、同时 4 个、总共 12 个。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.swarm` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `root` | `key(request)` | 是 | 顶层请求 |
| `parent` | `key(request)` | 是 | 父级请求 |
| `agent` | `string (<= 40)` | 是 | 交给哪个 Agent |
| `title` | `string (<= 200)` | 是 | 这一步做什么 |
| `prompt` | `string (<= 60000)` | 是 | 给子任务的指令 |
| `name` | `string (<= 80)` | 否 | 子任务的名字；用同一个名字再问一次，得到的是同一个子任务 |
| `model` | `string (<= 200) \| null` | 否 | — |
| `thinking` | `string (<= 80) \| null` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `part` | `key(part)` | 是 | — |
| `request` | `key(request)` | 是 | — |
| `depth` | `integer (1..2)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `at-once-limit` | 同时运行的子任务已达上限，请等待其中一个结束。 |
| `cross-person` | 来自他人的请求不能拆成多个 Swarm 子任务。 |
| `depth-limit` | Swarm 最多嵌套两层，不能继续向下拆分。 |
| `model` | 这个程序现在没有这个模型或思考档位，请换一个。 |
| `not-connected` | 请先检查这个程序，再连接它。 |
| `not-running` | 只有正在运行中的请求才能拆分或停止子任务。 |
| `not-trusted` | 只有这台设备的本人可以管理其他 Agent 程序或停止 Swarm 子任务。 |
| `parts-limit` | 同一次请求最多拆分为 12 个子任务。 |
| `program-missing` | 这台电脑上没有找到对应的 Agent 程序。 |
| `secret` | 这段文字里可能有密钥或登录凭据，不能交给 Swarm 子任务。 |
| `unbounded` | 这个程序的权限无法限制在 Orbit 操作内，因此只为本人只读回答，不能替他人执行。 |

#### 示例

```json
{
  "input": {
    "root": "request:k7m2q9xd4p",
    "parent": "request:k7m2q9xd4p",
    "agent": "claude",
    "title": "Check open questions",
    "prompt": "List the unresolved questions in this note."
  }
}
```

### 按事先的同意请求 Agent (`agent.start-request`)

只由 Orbit 自己调用。本人事先同意过的请求，核对内容、模型、账号和去向都与同意时一致后才开始。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `agent.request` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `consent` | `string (<= 400)` | 是 | — |
| `ask` | `object` | 是 | — |
| `until` | `date-time` | 是 | 最晚开始时间 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `day-limit` | {person} 的这台设备今天接收的请求已满，本地零点后再试。 |
| `gone` | 请求所涉及的内容已不在 |
| `limit` | 等候的请求已满，或额度已用完 |
| `no-home` | 这台设备上没有这个 Agent |
| `not-agreed` | 本人没有同意过这样的请求 |
| `not-trusted` | 这台设备没有确认这个请求 |
| `over` | 请求已撤回或已过期 |
| `reused` | 这个请求已经交给 Agent，内容不能再改 |
| `rule` | 你的设置不允许这样请求 |
| `too-long` | 内容太长，Agent 无法处理 |
| `unavailable` | Agent 现在无法在这里工作，没有向它发出任何内容 |

### 停止 Swarm 子任务 (`agent.stop-part`)

停止一个正在运行的子任务及其下级子任务；其余子任务继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.stop` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `part` | `key(part)` | 是 | 要停止的子任务 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-running` | 只有正在运行中的请求才能拆分或停止子任务。 |
| `not-trusted` | 只有这台设备的本人可以管理其他 Agent 程序或停止 Swarm 子任务。 |

#### 示例

```json
{
  "input": {
    "part": "part:k7m2q9xd4p"
  }
}
```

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
| `next` | `key(request)` | 否 | 接下来优先处理的请求 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `late` | 回答已经在写入，不能再停止 |
| `not-trusted` | 只有这台设备的本人可以停止请求 |

### 撤销已采纳的修改建议 (`agent.undo-proposal`)

在本人一次点击下逆序撤销这条修改建议已执行的全部步骤。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `agent.proposals` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | 是 | — |
| `undone` | `integer (0..50)` | 是 | — |
| `stayed` | `integer (0..50)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-found` | 找不到这条修改建议 |
| `not-trusted` | 只有本人可以撤销修改建议 |
| `nothing-to-undo` | 这条修改建议没有可撤销的修改 |

#### 示例

```json
{
  "input": {
    "proposal": "proposal:k7m2q9xd4p"
  }
}
```

### 更新 Swarm 子任务进度 (`agent.update-part`)

只由执行该子任务的运行记录当前活动、费用、结果或结束状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `agent.progress` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `part` | `key(part)` | 是 | — |
| `run` | `key(run)` | 否 | — |
| `state` | `enum: waiting \| working \| publishing \| answered \| failed \| stopped` | 否 | — |
| `activity` | `string (<= 240)` | 否 | — |
| `model` | `string (<= 200) \| null` | 否 | — |
| `thinking` | `string (<= 80) \| null` | 否 | — |
| `why` | `enum (36) \| null` | 否 | — |
| `cost` | `object` | 否 | — |
| `result` | `string (<= 200000)` | 否 | — |
| `endedAt` | `date-time` | 否 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-running` | 只有正在运行中的请求才能拆分或停止子任务。 |

#### 示例

```json
{
  "input": {
    "part": "part:k7m2q9xd4p",
    "activity": "Reading note"
  }
}
```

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
| `how` | `enum: reply \| comment \| below \| instead \| turn \| null` | 是 | — |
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
