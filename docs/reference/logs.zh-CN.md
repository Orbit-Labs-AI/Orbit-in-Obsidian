# 日志与状态 (`logs`)

[English](logs.md) | 简体中文 | [参考索引](README.zh-CN.md)

由程序记录 Agent 与模块做过什么，以及每件工作现在进行到哪里，供本人与 Agent 查阅。

| 属性 | 值 |
| --- | --- |
| 模块 | `logs` |
| 依赖 | `events`、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 5 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `logs.open` | 打开日志与状态 | — | `logs.open` | — |
| `logs.open-state` | 查看当前状态 | — | `logs.open` | — |

## 操作

### 清空这台设备的错误日志 (`logs.clear-incidents`)

由本人点击清空这台设备上的错误与拒绝日志，不影响工作空间记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `logs.incidents` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `clearedDays` | `integer (0..1000000)` | 是 | — |
| `clearedEntries` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `person-only` | 只有本人可以在窗口中清空这台设备的错误日志。 |

#### 示例

```json
{
  "input": {}
}
```

### 清空这台设备的运行记录 (`logs.clear-runs`)

由本人点击清空这台设备上的 Agent 运行记录，不影响工作空间记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `logs.runs` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `cleared` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `person-only` | 只有本人可以在窗口中清空这台设备的运行记录。 |

#### 示例

```json
{
  "input": {}
}
```

### 生成问题报告 (`logs.export-report`)

把选定范围的日志、运行与当前状态整理为可复制文本；默认隐去所有名称、路径与内容，除非本人勾选。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `logs.report` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `day` | `date` | 否 | 按哪一天加载，不写则为今天 |
| `kind` | `enum: mine \| agent \| incoming \| failed` | 否 | 筛选类别 |
| `person` | `string (<= 80)` | 否 | 成员编号 |
| `agent` | `string (<= 80)` | 否 | Agent 编号 |
| `item` | `string (<= 500)` | 否 | 条目或文件编号 |
| `runs` | `array<string> (<= 20)` | 否 | — |
| `includeState` | `boolean` | 否 | 包含当前状态汇总 |
| `includeNames` | `boolean` | 否 | 包含成员、路径与标题名称（默认关闭） |
| `includeContents` | `boolean` | 否 | 包含提问摘要与错误详情（默认关闭） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string (<= 128000)` | 是 | — |
| `bytes` | `integer (0..128000)` | 是 | — |
| `redacted` | `object` | 是 | — |
| `counts` | `object` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `agent-unredacted` | Agent 只能读取脱敏后的报告，不能导出名称或正文内容。 |

#### 示例

```json
{
  "input": {
    "day": "2026-12-29",
    "includeState": true
  }
}
```

### 查看 Agent 运行详情 (`logs.get-run`)

给出一次 Agent 运行的提问、读取来源、写出的修改、耗时、费用与结束方式。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `logs.runs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 否 | — |
| `request` | `key(request)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | — |
| `request` | `key(request)` | 是 | — |
| `agent` | `string (<= 80)` | 是 | Agent 编号 |
| `person` | `string (<= 80)` | 是 | 成员编号 |
| `started` | `date-time` | 是 | — |
| `ended` | `date-time \| null` | 是 | — |
| `durationMs` | `integer (>= 0) \| null` | 是 | — |
| `outcome` | `enum: running \| answered \| stopped \| failed` | 是 | — |
| `why` | `string (<= 80) \| null` | 是 | — |
| `model` | `string (<= 200) \| null` | 是 | — |
| `question` | `string (<= 400)` | 是 | — |
| `read` | `array<object> (<= 64)` | 是 | — |
| `changed` | `array<object> (<= 64)` | 是 | — |
| `steps` | `integer (0..10000)` | 是 | — |
| `answer` | `string (<= 500) \| null` | 是 | 条目或文件编号 |
| `answerState` | `string (<= 40) \| null` | 是 | — |
| `usage` | `object \| null` | 是 | — |
| `private` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-found` | 在这台设备上找不到这条运行记录。 |

#### 示例

```json
{
  "input": {
    "run": "run:demo1"
  }
}
```

### 列出日志 (`logs.list`)

按天分页列出我的操作、Agent 代做、同步与他人修改以及失败记录；不越权返回私密记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `logs.acts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `day` | `date` | 否 | 按哪一天加载，不写则为今天 |
| `kind` | `enum: mine \| agent \| incoming \| failed` | 否 | 筛选类别 |
| `person` | `string (<= 80)` | 否 | 成员编号 |
| `agent` | `string (<= 80)` | 否 | Agent 编号 |
| `item` | `string (<= 500)` | 否 | 条目或文件编号 |
| `before` | `string (<= 300)` | 否 | 上一页给出的游标 |
| `limit` | `integer (1..200)` | 否 | 最多条数，默认 50 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `day` | `date` | 是 | — |
| `entries` | `array<object> (<= 200)` | 是 | — |
| `next` | `string (<= 300) \| null` | 是 | — |
| `daysAvailable` | `array<date> (<= 366)` | 是 | — |
| `droppedOnDay` | `integer (0..1000000)` | 是 | — |
| `incomplete` | `boolean` | 是 | — |
| `missing` | `array<object> (<= 50)` | 是 | — |

#### 示例

```json
{
  "input": {
    "day": "2026-12-29",
    "kind": "agent",
    "limit": 20
  }
}
```

### 打开日志与状态 (`logs.open`)

打开日志与状态页面，可定位到指定标签、日期、条目或某次 Agent 运行。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `logs.acts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tab` | `enum: log \| state` | 否 | — |
| `day` | `date` | 否 | 按哪一天加载，不写则为今天 |
| `kind` | `enum: mine \| agent \| incoming \| failed` | 否 | 筛选类别 |
| `person` | `string (<= 80)` | 否 | 成员编号 |
| `agent` | `string (<= 80)` | 否 | Agent 编号 |
| `item` | `string (<= 500)` | 否 | 条目或文件编号 |
| `run` | `key(run)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "tab": "state"
  },
  "output": {
    "shown": "here"
  }
}
```

### 记下错误或拒绝 (`logs.record-incident`)

由程序将模块错误、操作拒绝、后台工作或同步失败记入这台设备的有限日志，不存正文与密钥。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `logs.incidents` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `at` | `date-time` | 否 | — |
| `kind` | `enum: error \| refused \| job \| sync \| agent` | 是 | — |
| `where` | `string (<= 160)` | 是 | — |
| `code` | `string (<= 80)` | 是 | — |
| `op` | `string (<= 120)` | 否 | — |
| `person` | `string (<= 80)` | 否 | 成员编号 |
| `agent` | `string (<= 80)` | 否 | Agent 编号 |
| `item` | `string (<= 500)` | 否 | 条目或文件编号 |
| `message` | `string (<= 400)` | 是 | — |
| `private` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `day` | `key(day)` | 是 | — |
| `id` | `string (<= 80)` | 是 | — |
| `trimmed` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以写入日志记录。 |

#### 示例

```json
{
  "input": {
    "kind": "refused",
    "where": "task",
    "code": "unseen",
    "op": "task.delete",
    "message": "The record changed before deletion."
  }
}
```

### 记下 Agent 运行经过 (`logs.record-run`)

由程序在 Agent 运行开始、检查点或结束时记下提问摘要、读取来源、写出的修改与耗时，供本人查阅。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `logs.runs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | — |
| `request` | `key(request)` | 是 | — |
| `agent` | `string (<= 80)` | 是 | Agent 编号 |
| `person` | `string (<= 80)` | 是 | 成员编号 |
| `started` | `date-time` | 是 | — |
| `ended` | `date-time \| null` | 否 | — |
| `outcome` | `enum: running \| answered \| stopped \| failed` | 是 | — |
| `why` | `string (<= 80) \| null` | 否 | — |
| `model` | `string (<= 200) \| null` | 否 | — |
| `question` | `string (<= 400)` | 是 | — |
| `read` | `array<object> (<= 64)` | 否 | — |
| `changed` | `array<object> (<= 64)` | 否 | — |
| `steps` | `integer (0..10000)` | 否 | — |
| `private` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以写入日志记录。 |

#### 示例

```json
{
  "input": {
    "run": "run:demo1",
    "request": "request:demo1",
    "agent": "alphaino",
    "person": "ada",
    "started": "2026-12-29T03:00:00.000Z",
    "outcome": "answered",
    "question": "Summarize open tasks"
  }
}
```

### 清理已抹除记录的设备错误条目 (`logs.scrub-incidents`)

由 Orbit 在彻底抹除记录时清理这台设备上关联到该记录的错误条目。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `logs.incidents` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `incidents` | `array<object> (<= 30)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `integer (0..10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以写入日志记录。 |

### 清理已抹除记录的设备运行记录 (`logs.scrub-runs`)

由 Orbit 在彻底抹除记录时清理这台设备上关联到该记录的运行记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `logs.runs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `runs` | `array<key(run)> (<= 1000)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `integer (0..1000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以写入日志记录。 |

### 读取当前状态 (`logs.state`)

列出正在进行、等待、同步和无法继续的事项，附原因与可做的一步，最急的在前。等本人决定的事在 inbox.list。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `logs.state` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `bucket` | `enum: blocked \| waiting \| syncing \| running` | 否 | 只列这一类 |
| `module` | `string (<= 80)` | 否 | 只列这个模块 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `at` | `date-time` | 是 | — |
| `counts` | `object` | 是 | — |
| `items` | `array<object> (<= 200)` | 是 | — |
| `missing` | `array<object> (<= 50)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```
