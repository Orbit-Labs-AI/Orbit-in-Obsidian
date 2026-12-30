# 流程与自动化 (`flow`)

[English](flow.md) | 简体中文 | [参考索引](README.zh-CN.md)

带批准关口的流程模板、紧急豁免与声明式规则，以及发生某件事时自动请你的 Agent 处理。

| 属性 | 值 |
| --- | --- |
| 模块 | `flow` |
| 依赖 | [`access`](access.zh-CN.md)、[`agent`](agent.zh-CN.md)、[`task`](task.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 6 全平台 |

## 操作

### 通过关口步骤 (`flow.approve`)

有资格的人批准项目当前流程的一步。做事的人不能批准需要职责分离的步骤；退回后的批准从新一轮开始。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.gate` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `step` | `string (<= 60)` | 是 | 步骤编号 |
| `note` | `string (<= 400)` | 否 | 说明 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `key(flow-action)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-approved` | 这一步已经满足 |
| `no-step` | 这个模板里没有这一步 |
| `no-template` | 没有这个流程模板 |
| `not-approval-step` | 这一步由审阅或决策决定，不能直接批准 |
| `not-approver` | 你不在这一步的批准人名单中 |
| `not-open` | 前面的步骤还没有完成，请先完成它们 |
| `separation` | 做这件事的人不能批准这一步 |

### 为项目绑定流程模板 (`flow.bind-template`)

把项目绑定到模板的当前版本；已绑定旧版本的项目只有明确要求升级才会换版。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.gate` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `template` | `string (<= 80)` | 是 | 模板编号 |
| `version` | `integer (1..10000)` | 否 | 指定版本；不写取最新 |
| `upgrade` | `boolean` | 否 | 明确升级已有绑定 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `template` | `string (<= 80)` | 是 | — |
| `version` | `integer (1..10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-bound` | 项目已绑定另一个版本；要更新请明确选择升级 |
| `no-project` | 找不到项目 |
| `no-template` | 没有这个流程模板 |
| `not-lead` | 只有项目负责人或维护者可以设置原则与绑定模板 |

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

### 停用自动规则 (`flow.disable-rule`)

发现规则在因果链里绕圈时由系统停用它，并留下原因。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `flow.rule` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `rule` | `key(flow-rule)` | 是 | — |
| `why` | `enum: loop` | 是 | — |
| `at` | `date-time` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `rule` | `key(flow-rule)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-trusted` | 只有规则本身才能记录发出的消息和停用原因 |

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

### 签发紧急豁免 (`flow.grant-exception`)

模板指定的紧急负责人为一次受关口保护的动作签发限时豁免，必须写明原因与到期时间，并自动生成补交任务。基础权利、只能由人批准的步骤、未解决的冲突和任何 Agent 都不能豁免。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.exception` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `kind` | `enum: task-done \| project-close \| note-publish` | 是 | — |
| `reason` | `string (<= 400)` | 是 | 豁免原因 |
| `expiresAt` | `date-time` | 是 | 到期时刻 |
| `step` | `string (<= 60)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `exception` | `key(flow-exception)` | 是 | — |
| `followUp` | `key(task)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `conflict` | 有未解决的冲突，不能签发豁免 |
| `no-reason` | 签發豁免必须写明原因 |
| `no-template` | 没有这个流程模板 |
| `not-emergency` | 只有模板指定的紧急负责人可以签发豁免 |
| `not-waivable` | 基础权利或只能由人批准的步骤不能豁免 |
| `past` | 豁免到期时间必须在将来 |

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

### 发出规则消息 (`flow.record-notice`)

记录一条规则发出的消息、到期提醒或停用说明；同一编号只记一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `flow.rule` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `notice` | `key(flow-notice)` | 是 | 消息编号 |
| `rule` | `key(flow-rule)` | 否 | — |
| `project` | `key(project)` | 否 | 哪个项目 |
| `why` | `enum: post \| deadline \| loop` | 是 | — |
| `at` | `date-time` | 是 | — |
| `text` | `string (<= 400)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `notice` | `key(flow-notice)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-trusted` | 只有规则本身才能记录发出的消息和停用原因 |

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

### 编写流程模板 (`flow.save-template`)

维护者写下一个带名称、步骤和批准人数的流程模板。每次实质修改生成新版本，已绑定的项目保持原版本，新项目用新版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.template` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 80)` | 否 | 模板编号；新建可不写 |
| `name` | `string (<= 120)` | 是 | 名称 |
| `guards` | `array<enum: task-done \| project-close \| note-publish> (<= 3)` | 是 | 守住哪些动作 |
| `stages` | `array<array<object> (<= 20)> (<= 20)` | 是 | — |
| `emergency` | `string (<= 80) \| null` | 否 | 紧急负责人 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 80)` | 是 | — |
| `version` | `integer (1..10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `invalid` | 模板至少要有一步，步骤编号不能重复，需要的批准人数不能超过有资格的人数 |
| `not-maintainer` | 只有维护者可以编写流程模板 |

### 退回关口步骤 (`flow.send-back`)

批准人把一步退回要求修改；这一步和之后各步的批准从新一轮重新开始。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.gate` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 是 | 哪个项目 |
| `step` | `string (<= 60)` | 是 | 步骤编号 |
| `note` | `string (<= 400)` | 否 | 说明 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `key(flow-action)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-step` | 这个模板里没有这一步 |
| `no-template` | 没有这个流程模板 |
| `not-approval-step` | 这一步由审阅或决策决定，不能直接批准 |
| `not-approver` | 你不在这一步的批准人名单中 |
| `not-open` | 前面的步骤还没有完成，请先完成它们 |
| `separation` | 做这件事的人不能批准这一步 |

### 设置自动规则 (`flow.set-rule`)

项目负责人或维护者声明一条规则：发生这件事时发出这条消息。规则只能调用登记的动作，同一事件最多触发一次，因果链超过三步会自行停用并说明原因；到期只提醒，绝不代替批准。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `flow.rule` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 否 | 哪个项目 |
| `when` | `enum: task-created \| task-done \| subtasks-done \| notice-posted` | 是 | — |
| `action` | `enum: post` | 是 | — |
| `title` | `string (<= 120)` | 是 | 消息标题 |
| `words` | `string (<= 400)` | 是 | 消息内容 |
| `deadline` | `date-time` | 否 | 提醒时刻；只提醒，不批准 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `rule` | `key(flow-rule)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `invalid` | 模板至少要有一步，步骤编号不能重复，需要的批准人数不能超过有资格的人数 |
| `no-project` | 找不到项目 |
| `not-lead` | 只有项目负责人或维护者可以设置原则与绑定模板 |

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
