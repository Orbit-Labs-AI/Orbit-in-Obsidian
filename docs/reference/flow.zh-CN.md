# 自动化 (`flow`)

[English](flow.md) | 简体中文 | [参考索引](README.zh-CN.md)

某件事发生时，自动请你的 Agent 处理。

| 属性 | 值 |
| --- | --- |
| 模块 | `flow` |
| 依赖 | [`agent`](agent.zh-CN.md)、[`task`](task.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 2 全平台 |

## 操作

### 修改自动化并重新同意 (`flow.change`)

修改一条自动化，并同意按新的内容运行。只能由本人确认。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.automation` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | 是 | 哪一条自动化 |
| `when` | `string (<= 120)` | 是 | 什么事件触发 |
| `ask` | `string (<= 4000)` | 是 | 请 Agent 做什么 |
| `agreed` | `object` | 是 | — |

#### 返回

无返回值。

### 拟一条自动化 (`flow.create`)

写好一条自动化，先不开启；本人看过后再开启。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `flow.automation` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `when` | `string (<= 120)` | 是 | 什么事件触发 |
| `ask` | `string (<= 4000)` | 是 | 请 Agent 做什么 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请写明要请 Agent 做什么 |
| `unknown` | 这件事不能触发自动化 |

#### 示例

```json
{
  "input": {
    "when": "task.created",
    "ask": "Look through my notes for what I already have on this, and tell me in three sentences what I should know before I start."
  }
}
```

### 删除自动化 (`flow.delete`)

删除一条自动化。它已得到的回答保留；撤销后恢复为关闭状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `flow.automation` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | 是 | 哪一条自动化 |

#### 返回

无返回值。

### 清除旧的执行记录 (`flow.forget-run`)

只由自动化自己清除：只保留最近的执行记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.run` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(automation-run)` | 是 | — |

#### 返回

无返回值。

### 列出自动化 (`flow.list`)

列出这台设备上的自动化：由什么触发、请 Agent 做什么、是否开启、上次执行的情况。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `flow.automation` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automations` | `array<object> (<= 1000)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 记录一次执行 (`flow.record-run`)

只由自动化自己记录：哪件事触发了它，以及进行到哪一步。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.run` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(automation-run)` | 是 | — |
| `automation` | `string (<= 400)` | 是 | — |
| `under` | `string (<= 80)` | 是 | — |
| `on` | `string (<= 400)` | 是 | — |
| `at` | `date-time` | 是 | — |
| `state` | `enum: due \| asked \| skipped` | 是 | — |
| `why` | `enum: off \| late \| often \| gone \| terms \| agent \| null` | 是 | — |

#### 返回

无返回值。

### 关闭自动化 (`flow.turn-off`)

关闭一条自动化，内容保留；尚未开始的也不再执行。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `flow.automation` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | 是 | 哪一条自动化 |

#### 返回

无返回值。

### 开启自动化 (`flow.turn-on`)

保存一条自动化并开启：以后每次发生这件事，这台设备都会用所示的模型和账号自动请 Agent 处理。只能由本人开启。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.automation` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automation` | `key(automation) \| null` | 是 | 哪一条自动化 |
| `when` | `string (<= 120)` | 是 | 什么事件触发 |
| `ask` | `string (<= 4000)` | 是 | 请 Agent 做什么 |
| `agreed` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请写明要请 Agent 做什么 |
| `unknown` | 这件事不能触发自动化 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `flow.run` | 同一件事只执行一次 | `flow.forget-run`、`flow.record-run` | 只由自动化自己清除：只保留最近的执行记录。 只由自动化自己记录：哪件事触发了它，以及进行到哪一步。 |
