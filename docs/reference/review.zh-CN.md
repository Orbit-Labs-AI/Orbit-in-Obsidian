# 审阅 (`review`)

[English](review.md) | 简体中文 | [参考索引](README.zh-CN.md)

跟踪 Agent 或你修改后的笔记审阅状态，按版本通过、要求修改，并自动发现通过后的变动。

| 属性 | 值 |
| --- | --- |
| 模块 | `review` |
| 依赖 | [`detail`](detail.zh-CN.md)、[`document`](document.zh-CN.md)、[`editor`](editor.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 26 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `review.approve` | 通过 | — | `review.approve` | 打开笔记时 |
| `review.open-list` | 在分栏中查看待审阅的笔记 | — | `review.open-list` | — |
| `review.open-new` | 请人审阅 | — | `review.open-new` | 打开笔记时；团队空间 |
| `review.reopen` | 重新打开审阅 | — | `review.reopen` | 打开笔记时 |
| `review.submit` | 提交审阅 | — | `review.submit` | 打开笔记时 |

## 操作

### 通过 (`review.approve`)

由本人通过他看到的这一版笔记，并保存当时的全文；之后有修改会自动标出。只能由人操作。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；依赖服务 `files` |
| 所属功能 | `review.approve` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `version` | `string (<= 64)` | 否 | 看到的是哪一版，来自 review.check 或 review.list；不写就是这台设备上最后显示的那一版 |
| `reason` | `string (<= 4000)` | 否 | 附注理由（可选） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 是 | 审阅编号（review:…） |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `round` | `integer (1..100000)` | 是 | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | 是 | — |
| `version` | `string (<= 64)` | 是 | 笔记全文的版本摘要 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 你查看之后这篇笔记又改过了，请先看修改内容再决定。 |
| `deleted` | 这篇笔记已删除，无法继续审阅。 |
| `folder` | 只能审阅笔记文件，不能审阅文件夹。 |
| `no-note` | 找不到这篇笔记。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |
| `on-its-way` | 这篇笔记还在同步中，请稍后再试。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 核验审阅状态 (`review.check`)

返回一篇笔记当前的审阅状态、轮次、理由、并发结论与版本核验结果，不依赖 Git。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.check` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `withText` | `boolean` | 否 | 同时返回调用者上次答复的版本与当前全文，用于对比 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `exists` | `boolean` | 是 | — |
| `approved` | `boolean` | 是 | — |
| `review` | `key(review) \| null` | 是 | 审阅编号（review:…） |
| `file` | `key(file) \| null` | 是 | 持久文件编号（file:…） |
| `path` | `string (<= 1000) \| null` | 是 | 仓库内的笔记路径 |
| `title` | `string (<= 300)` | 是 | — |
| `fileState` | `enum: here \| on-its-way \| deleted \| unknown` | 是 | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn \| null` | 是 | — |
| `round` | `integer (1..100000) \| null` | 是 | — |
| `currentVersion` | `string (<= 64) \| null` | 是 | 笔记全文的版本摘要 |
| `approvedVersion` | `string (<= 64) \| null` | 是 | 笔记全文的版本摘要 |
| `reason` | `string (<= 4000)` | 是 | — |
| `note` | `string (<= 2000)` | 是 | — |
| `waiting` | `boolean` | 是 | — |
| `since` | `date-time \| null` | 是 | — |
| `holding` | `object \| null` | 是 | — |
| `others` | `array<object> (<= 200)` | 是 | — |
| `askedBy` | `object \| null` | 是 | 谁发起的；独自使用时只写 Agent |
| `people` | `array<object> (<= 250)` | 是 | 请了谁，各自怎么答复；独自使用时为空 |
| `turn` | `array<string (<= 80)> (<= 50)` | 是 | 现在轮到谁 |
| `enough` | `enum: one \| every` | 是 | — |
| `due` | `date \| null` | 是 | — |
| `can` | `array<enum (8)> (<= 8)` | 是 | 调用者现在可以做什么 |
| `seen` | `boolean` | 否 | 调用者在这台设备上看过这一版；没有就是不知道 |
| `answered` | `string (<= 64) \| null` | 是 | 调用者上次答复的是哪一版；没有答复过，或不知道是哪一版，就是 null |
| `answeredText` | `string (<= 2000000) \| null` | 否 | 调用者上次答复时的全文，没有答复过就是通过的那一版；null 表示没有保存 |
| `currentText` | `string (<= 2000000) \| null` | 否 | — |
| `revision` | `string (<= 20000) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 交付并请人核对 (`review.hand-in`)

Agent 完成工作后调用一次：用一句话总结，列出要看的笔记、任务和决策。笔记会逐篇提交审阅，没能提交的会说明原因；任务和决策只列出，不改变状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.agent-notice` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `summary` | `string (<= 200)` | 是 | 一句话总结 |
| `text` | `string (<= 10000)` | 否 | 详细说明，Markdown |
| `notes` | `array<string (<= 1000)> (<= 20)` | 否 | — |
| `tasks` | `array<string> (<= 20)` | 否 | — |
| `decisions` | `array<string> (<= 20)` | 否 | — |
| `people` | `array<string (<= 80)> (<= 50)` | 否 | 请哪些成员审阅；Agent 不写就是请它的使用者 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `submitted` | `array<key(review)> (<= 20)` | 是 | — |
| `skipped` | `array<object> (<= 20)` | 是 | — |
| `message` | `key(message) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请写一句总结，并列出要看的内容。 |
| `unknown-person` | 找不到这位成员，或他已离开团队。 |

#### 示例

```json
{
  "input": {
    "summary": "The rollout plan is ready",
    "notes": [
      "Notes/Plan.md"
    ]
  }
}
```

### 查询审阅列表 (`review.list`)

列出正在审阅或已审阅的笔记，默认将等待处理的排在前面。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `states` | `array<enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn> (<= 10)` | 否 | — |
| `waitingOnly` | `boolean` | 否 | 只列出等待你处理的笔记 |
| `askedByMe` | `boolean` | 否 | 只列出本轮由我发起的审阅（团队中） |
| `person` | `string (<= 80)` | 否 | 只列出现在等这位成员处理的审阅（团队中） |
| `search` | `string (<= 200)` | 否 | 按路径、标题、理由或说明筛选 |
| `limit` | `integer (1..500)` | 否 | — |
| `after` | `key(review)` | 否 | 审阅编号（review:…） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reviews` | `array<object> (<= 500)` | 是 | — |
| `more` | `key(review) \| null` | 是 | 审阅编号（review:…） |

#### 示例

```json
{
  "input": {
    "waitingOnly": true
  }
}
```

### 查看审阅时间线 (`review.list-steps`)

按时间列出一篇笔记的审阅经过：发起、答复、笔记的修改，以及其中的评论和回复。看不到的来源会单独说明。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.trajectory` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `kinds` | `array<enum (12)> (<= 20)` | 否 | — |
| `limit` | `integer (1..500)` | 否 | — |
| `before` | `string (<= 400)` | 否 | 更早的：上一页最后一条的 id |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `steps` | `array<object> (<= 500)` | 是 | — |
| `more` | `boolean` | 是 | — |
| `missing` | `array<object> (<= 10)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 找不到这篇笔记。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 打开待审阅的笔记 (`review.open`)

在新标签页中打开这篇待审阅的笔记；不打开私密或系统路径。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.copy-link` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 仓库内的笔记路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `folder` | 只能审阅笔记文件，不能审阅文件夹。 |
| `no-note` | 找不到这篇笔记。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  },
  "output": {
    "shown": "here"
  }
}
```

### 在分栏中查看待审阅的笔记 (`review.open-list`)

把分栏视图中的文件列表换成等你审阅的笔记；再按一次换回来。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `review.explorer-list` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### 请人审阅 (`review.open-new`)

打开一个小窗口，选择由谁审阅、哪天之前、几个人通过才算数；此时还没有写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `review.ask` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `people` | `array<string (<= 80)> (<= 50)` | 否 | 请哪些成员审阅；Agent 不写就是请它的使用者 |
| `enough` | `enum: one \| every` | 否 | — |
| `due` | `date \| null` | 否 | 希望哪天之前看完；null 去掉日期 |
| `note` | `string (<= 2000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 找不到这篇笔记。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |
| `private` | 私密笔记只留在你这里，不能请别人审阅。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 重新打开审阅 (`review.reopen`)

由本人将已通过的笔记重新放回待审阅，开启新一轮。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；依赖服务 `files` |
| 所属功能 | `review.reopen` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 是 | 审阅编号（review:…） |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `round` | `integer (1..100000)` | 是 | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | 是 | — |
| `version` | `string (<= 64)` | 是 | 笔记全文的版本摘要 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `deleted` | 这篇笔记已删除，无法继续审阅。 |
| `folder` | 只能审阅笔记文件，不能审阅文件夹。 |
| `no-note` | 找不到这篇笔记。 |
| `no-review` | 这篇笔记还没有审阅记录。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |
| `not-approved` | 只有已通过的笔记才能重新打开。 |
| `on-its-way` | 这篇笔记还在同步中，请稍后再试。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 标为已修改 (`review.revise`)

作者或 Agent 按要求改完笔记后，标记已修改并进入下一轮等待复审。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.revised` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `note` | `string (<= 2000)` | 否 | 说明改了什么（可选） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 是 | 审阅编号（review:…） |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `round` | `integer (1..100000)` | 是 | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | 是 | — |
| `version` | `string (<= 64)` | 是 | 笔记全文的版本摘要 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `deleted` | 这篇笔记已删除，无法继续审阅。 |
| `folder` | 只能审阅笔记文件，不能审阅文件夹。 |
| `no-note` | 找不到这篇笔记。 |
| `no-review` | 这篇笔记还没有审阅记录。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |
| `not-sent-back` | 没有人要求修改这篇笔记，不能标为已修改。 |
| `on-its-way` | 这篇笔记还在同步中，请稍后再试。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md",
    "note": "Added the missing table"
  }
}
```

### 要求修改 (`review.send-back`)

由本人对当前版本的笔记提出修改要求并写明理由。只能由人操作。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；依赖服务 `files` |
| 所属功能 | `review.changes` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `version` | `string (<= 64)` | 否 | 看到的是哪一版，来自 review.check 或 review.list；不写就是这台设备上最后显示的那一版 |
| `reason` | `string (<= 4000)` | 是 | 需要改什么，为什么 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 是 | 审阅编号（review:…） |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `round` | `integer (1..100000)` | 是 | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | 是 | — |
| `version` | `string (<= 64)` | 是 | 笔记全文的版本摘要 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 你查看之后这篇笔记又改过了，请先看修改内容再决定。 |
| `deleted` | 这篇笔记已删除，无法继续审阅。 |
| `folder` | 只能审阅笔记文件，不能审阅文件夹。 |
| `no-note` | 找不到这篇笔记。 |
| `no-reason` | 要求修改时请写明理由。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |
| `on-its-way` | 这篇笔记还在同步中，请稍后再试。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md",
    "reason": "Clarify section 2"
  }
}
```

### 提交审阅 (`review.submit`)

将一篇笔记提交审阅；Agent 修改笔记后调用它，让你在页首和列表中看到待审阅状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `review.request` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 否 | 审阅编号（review:…） |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `path` | `string (<= 1000)` | 否 | 仓库内的笔记路径 |
| `note` | `string (<= 2000)` | 否 | 修改说明（可选） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `review` | `key(review)` | 是 | 审阅编号（review:…） |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `round` | `integer (1..100000)` | 是 | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | 是 | — |
| `version` | `string (<= 64)` | 是 | 笔记全文的版本摘要 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `already-approved` | 当前版本已经通过，无需重复发起；如需再次审阅请由本人重新打开。 |
| `deleted` | 这篇笔记已删除，无法继续审阅。 |
| `folder` | 只能审阅笔记文件，不能审阅文件夹。 |
| `no-note` | 找不到这篇笔记。 |
| `no-target` | 请指明哪篇笔记或哪条审阅。 |
| `on-its-way` | 这篇笔记还在同步中，请稍后再试。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md",
    "note": "Drafted the rollout section"
  }
}
```

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `review.list` | 允许 Agent 与收件箱查询审阅列表 | `review.list` | 列出正在审阅或已审阅的笔记，默认将等待处理的排在前面。 |
