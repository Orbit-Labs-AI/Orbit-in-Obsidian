# 决策 (`decision`)

[English](decision.md) | 简体中文 | [参考索引](README.zh-CN.md)

记下要决定的问题、选项、结果和理由，以后还能查到。

| 属性 | 值 |
| --- | --- |
| 模块 | `decision` |
| 依赖 | [`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 37 全平台 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `decision.create` | 新建决策 | — | `detail.open-new` | — |
| `decision.open` | 打开决策 | — | `decision.open` | — |

## 设置

### 默认平票拍板人 (`decision.tie-breaker`)

填写已确认成员的完整编号，留空由发起人拍板。只用于新建且未指定拍板人的决策。默认人选已不是已确认成员时不再沿用，由发起人拍板。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 80)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 新决策平票时，默认由发起人拍板。 |
| 文本 | 新决策平票时，默认由…拍板。 |

## 操作

### 落实结果 (`decision.apply`)

一次完成结果带来的修改：开始、取消或交办相关任务，新建后续任务。按看到的决策版本执行，可撤销。笔记不变，其中的卡片会显示结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `decision.apply` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `review` | `string (<= 100000)` | 是 | 确认时看到的决策版本 |
| `checks` | `array<object> (<= 300)` | 否 | 操作前看到的任务名称、状态和相关字段 |
| `start` | `array<string> (<= 100)` | 否 | — |
| `cancel` | `array<string> (<= 100)` | 否 | — |
| `assign` | `array<object> (<= 100)` | 否 | — |
| `create` | `array<string (<= 300)> (<= 20)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 记录已变，请核对后再确认。 |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `not-owner` | 请由发起人操作。 |
| `not-voting` | 现在不能投票 |
| `task-changed` | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `unrelated` | 请选择关联或等待这项决策的任务。 |

### 归档决策 (`decision.archive`)

收起决策，仍可查看；不再提醒，也不再让任务等待。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.archive` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 哪些决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

### 作出决定 (`decision.conclude`)

选定一个或几个选项，或写下自己的决定，并说明理由。等它的任务随即可以开始。apply 写明随之落实的修改，与决定一起写入，撤销一次即可全部收回。只能由人做。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；可用于笔记按钮 |
| 所属功能 | `decision.outcome` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `review` | `string (<= 100000)` | 否 | 确认时看到的决策版本 |
| `outcome` | `array<string (<= 40)> (<= 20)` | 否 | 选定的选项 |
| `words` | `string (<= 200)` | 否 | 选项之外的决定 |
| `apply` | `object` | 否 | 随决定一起落实：开始、取消或交办相关任务，新建后续任务 |
| `preparedBy` | `object` | 否 | 由本人拟好时，agent 为空；由自己的 Agent 拟好时，写它的名称 |
| `preparedVersion` | `string (<= 40)` | 否 | — |
| `reason` | `string (<= 10000)` | 否 | 理由 |
| `again` | `date \| null` | 否 | 哪天再看一次这个决定还对不对 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `archived` | 请先从归档恢复这条决策。 |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `no-option` | 找不到这个选项 |
| `nothing-chosen` | 请选一个选项，或写下你的决定 |
| `replaced` | 这条决策已被取代，请打开后续决策。 |
| `reworded` | 问题或选项刚刚变了，请看过再选。 |
| `task-changed` | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `unrelated` | 请选择关联或等待这项决策的任务。 |

### 复制决策块 (`decision.copy-block`)

返回可粘贴到其他笔记的决策块，仅本人操作时复制到剪贴板。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `clipboard` |
| 所属功能 | `decision.place` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `block` | `string (<= 8192)` | 是 | — |
| `copied` | `boolean` | 是 | — |

### 更正措辞 (`decision.correct`)

改正错字或说法，意思不变：已投的票照样算数。只有人能保留已投的票。Agent 可在投票前更正，投票后请用 decision.reword 重新提问。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `decision.wording` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `question` | `string (<= 300)` | 否 | 要决定什么 |
| `options` | `array<object> (<= 20)` | 否 | 改写哪些选项 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `ballots-cast` | 已经有人投票。请说明只是更正，还是换了问题重新投。 |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `no-option` | 找不到这个选项 |
| `reworded` | 问题或选项刚刚变了，请看过再选。 |
| `same-option` | 已经有这个选项 |
| `untitled` | 请写下要决定的问题 |

### 记录问题 (`decision.create`)

写下一个要决定的问题，可带选项、优缺点、背景和相关条目。只记录问题，不替人决定。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.create` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `several` | `boolean` | 否 | 可以选几个 |
| `own` | `boolean` | 否 | 可以写自己的答案 |
| `majority` | `boolean` | 否 | 单选须获过半数选票 |
| `quorum` | `integer (1..1000)` | 否 | 至少几个人投票才算数 |
| `voters` | `array<string (<= 80)> (<= 100)` | 否 | 谁可以投票；不写就是所有成员 |
| `tieBreaker` | `string (<= 80)` | 否 | 平票拍板人；新建时未指定则沿用团队默认人选，没有默认人选时由发起人拍板 |
| `question` | `string (<= 300)` | 是 | 要决定什么 |
| `options` | `array<object> (<= 20)` | 否 | 可以选什么 |
| `background` | `string (<= 10000)` | 否 | 作决定前应当了解的情况 |
| `closes` | `date \| date-time` | 否 | 日期或时刻；写日期就到那天结束 |
| `again` | `date` | 否 | 哪天再看一次这个决定还对不对 |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | 否 | 先决定哪一个 |
| `related` | `array<string> (<= 100)` | 否 | 还涉及哪些任务、笔记和决策 |
| `sourceNote` | `string (<= 1100)` | 否 | 来源笔记，在新建决策时才登记 |
| `follows` | `array<string> (<= 100)` | 否 | 由哪些决策引出 |
| `replaces` | `array<string> (<= 100)` | 否 | 取代哪些决策 |
| `waiting` | `array<string> (<= 100)` | 否 | 哪些任务要等它决定 |
| `open` | `boolean` | 否 | 创建后立即开放 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `not-voting` | 现在不能投票 |
| `past` | 截止时间已过 |
| `same-option` | 已经有这个选项 |
| `two-options` | 投票至少要有两个选项 |
| `untitled` | 请写下要决定的问题 |
| `voting-rules` | 请检查投票人和投票规则。 |

#### 示例

```json
{
  "input": {
    "question": "Which printer do we order from?",
    "options": [
      {
        "words": "North Press",
        "for": [
          "Two days faster"
        ]
      },
      {
        "words": "Lotus Print"
      }
    ]
  }
}
```

### 删除决策 (`decision.delete`)

放进回收站，可以恢复；等它的任务不再等待。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 哪些决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

### 丢弃未保存的决策草稿 (`decision.discard-draft`)

丢弃一份未保存的决策草稿；10 秒内可通过撤销找回，超时后自动清除。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.unsaved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 是 | 未保存决策草稿的编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 是 | 未保存决策草稿的编号 |
| `restorableUntil` | `date-time` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这份草稿。 |

#### 示例

```json
{
  "input": {
    "draft": "decision-draft:example"
  }
}
```

### 查看决策 (`decision.get`)

给出问题、选项和优缺点、背景、结果和理由，以及谁在等它。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.query` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `proposal` | `object` | 否 | — |
| `poll` | `object` | 否 | — |
| `decision` | `key(decision)` | 是 | — |
| `revision` | `string (<= 100000)` | 是 | 确认时看到的决策版本 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `question` | `string (<= 300)` | 是 | — |
| `state` | `enum (9)` | 是 | — |
| `archived` | `boolean` | 是 | — |
| `options` | `array<object> (<= 20)` | 是 | — |
| `background` | `string (<= 10000)` | 是 | — |
| `reason` | `string (<= 10000)` | 是 | — |
| `closes` | `date-time \| null` | 是 | — |
| `again` | `date \| null` | 是 | — |
| `due` | `boolean` | 是 | 该再看一次了 |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | 是 | — |
| `outcome` | `object \| null` | 是 | — |
| `earlier` | `object \| null` | 是 | 回答旧措辞的结果，已不算数 |
| `waiting` | `array<object> (<= 100)` | 是 | — |
| `related` | `array<object> (<= 200)` | 是 | — |
| `follows` | `array<object> (<= 100)` | 是 | — |
| `replaces` | `array<object> (<= 100)` | 是 | — |
| `replacedBy` | `array<object> (<= 100)` | 是 | — |
| `step` | `string (<= 80) \| null` | 是 | 下一步可以调用的操作 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这个决策 |

### 查看决策历史 (`decision.history`)

按时间顺序列出这项决策的修改、投票、异议、讨论评论以及按规则产生的节点（开始投票、自动延长、投票结束、平票、结果与落实），每条带作者与 Agent 标注。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |
| `question` | `string (<= 300)` | 是 | — |
| `state` | `enum (9)` | 是 | — |
| `archived` | `boolean` | 是 | — |
| `entries` | `array<object> (<= 500)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条决策。 |

#### 示例

```json
{
  "input": {
    "decision": "decision:7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4"
  }
}
```

### 从旧版存储接管：决策 (`decision.import-decisions`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `decision.record` |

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

### 接管到此个人仓库：决策 (`decision.import-decisions-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `decision.record` |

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

### 导入旧版决策草稿 (`decision.import-drafts`)

把 dev.23 团队空间（`orbit-decisions-drafts`）与个人空间（`orbit-ui-draft:choice`）留在这台设备上的未保存决策草稿一次性迁入，不重复导入。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.unsaved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 50)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `imported` | `array<key(decision-draft)> (<= 50)` | 是 | — |
| `skipped` | `integer (0..50)` | 是 | — |

### 保留未保存的决策草稿 (`decision.keep-draft`)

把写到一半的决策内容保存在这台设备上并按账号和工作空间隔离，切换语言、窗口、账号或重启后不丢失。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.unsaved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 否 | 未保存决策草稿的编号 |
| `target` | `string \| null` | 否 | — |
| `question` | `string (<= 300)` | 否 | — |
| `options` | `array<string (<= 200)> (<= 20)` | 否 | — |
| `background` | `string (<= 10000)` | 否 | — |
| `reason` | `string (<= 10000)` | 否 | — |
| `ownWords` | `string (<= 200)` | 否 | — |
| `closes` | `date-time \| null` | 否 | — |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 是 | 未保存决策草稿的编号 |

### 记下决策位置 (`decision.keep-placements`)

仅由决策模块在笔记发生变化时更新本机索引。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.places` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `cards` | `array<object> (<= 500)` | 是 | — |

#### 返回

无返回值。

### 查询决策 (`decision.list`)

按文字、状态和关联查找。不写状态时，待决定的在前，然后是该再看的和已决定的。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.query` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | 否 | 问题、选项、背景或理由中的文字 |
| `states` | `array<enum (9)> (<= 10)` | 否 | — |
| `archived` | `boolean` | 否 | 也列出已归档的 |
| `due` | `boolean` | 否 | 只列该再看一次的 |
| `archiveOnly` | `boolean` | 否 | 只看归档 |
| `trash` | `boolean` | 否 | 只看回收站 |
| `about` | `key(task \| file \| decision \| github)` | 否 | 涉及或等待它的条目 |
| `limit` | `integer (1..500)` | 否 | — |
| `after` | `string (<= 400)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<object> (<= 500)` | 是 | — |
| `more` | `string (<= 400) \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "states": [
      "open"
    ]
  }
}
```

### 列出未保存的决策草稿 (`decision.list-drafts`)

列出当前账号与工作空间在这台设备上保留的未保存决策草稿（含从 dev.23 或 Personal 导入的草稿）。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.unsaved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `includeDiscarded` | `boolean` | 否 | 是否包含 10 秒撤销窗口内刚丢弃的草稿 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `drafts` | `array<object> (<= 100)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 提出异议 (`decision.object`)

为看到的结果写下自己的异议。留空撤回。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间 |
| 所属功能 | `decision.discussion` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `review` | `string (<= 100000)` | 是 | 确认时看到的决策版本 |
| `words` | `string (<= 1000)` | 是 | 异议 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 记录已变，请核对后再确认。 |
| `not-voting` | 现在不能投票 |
| `reworded` | 问题或选项刚刚变了，请看过再选。 |

### 打开决策 (`decision.open`)

打开可搜索的决策列表。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.browse` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 把决策放进笔记 (`decision.place`)

插入引用同一决策的交互块。指定位置时请带上看到的笔记版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.place` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |
| `path` | `string (<= 1100)` | 否 | 笔记在仓库中的路径 |
| `since` | `string (<= 40)` | 否 | 读取笔记时的版本 |
| `at` | `integer (0..100000000)` | 否 | 正文的位置，按换行符计数 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |
| `block` | `string (<= 8192)` | 是 | — |
| `path` | `string (<= 1100) \| null` | 是 | 笔记在仓库中的路径 |
| `version` | `string (<= 40) \| null` | 是 | 读取笔记时的版本 |
| `receipt` | `string (<= 200) \| null` | 是 | 这次插入的撤销密钥 |

### 决策所在的笔记 (`decision.places`)

列出当前可见的引用位置，包含归档、移动和已删除的笔记。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.places` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `places` | `array<object> (<= 10000)` | 是 | — |
| `archived` | `boolean` | 是 | — |

### 拟好决策 (`decision.propose`)

为自己私下拟好答案、理由和随之落实的修改，轮到自己决定时才显示。不会投票、作决定或更改任务。问题或选票变动后不再显示。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.outcome` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `review` | `string (<= 100000)` | 是 | 确认时看到的决策版本 |
| `outcome` | `array<string (<= 40)> (<= 20)` | 否 | 选定的选项 |
| `words` | `string (<= 200)` | 否 | 选项之外的决定 |
| `apply` | `object` | 否 | 随决定一起落实：开始、取消或交办相关任务，新建后续任务 |
| `reason` | `string (<= 10000)` | 是 | 提出这个答案的理由 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `archived` | 请先从归档恢复这条决策。 |
| `changed` | 记录已变，请核对后再确认。 |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `no-option` | 找不到这个选项 |
| `nothing-chosen` | 请选一个选项，或写下你的决定 |
| `replaced` | 这条决策已被取代，请打开后续决策。 |
| `reworded` | 问题或选项刚刚变了，请看过再选。 |
| `task-changed` | 相关任务已变化或无法查看，请按最新内容再决定。 |
| `unrelated` | 请选择关联或等待这项决策的任务。 |

### 清除已过期的决策草稿 (`decision.purge-draft`)

由模块在 10 秒撤销窗口结束后彻底清除已丢弃的决策草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.unsaved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 是 | 未保存决策草稿的编号 |

#### 返回

无返回值。

### 把列表变成决策 (`decision.quick`)

以列表上方的文字为问题，把选中的列表变成选项。团队投票默认三天后截止。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.quick` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 否 | 笔记在仓库中的路径 |
| `since` | `string (<= 40)` | 否 | 读取笔记时的版本 |
| `at` | `integer (0..100000000)` | 否 | 正文的位置，按换行符计数 |
| `end` | `integer (0..100000000)` | 否 | 正文的位置，按换行符计数 |
| `question` | `string (<= 300)` | 否 | — |
| `options` | `array<string (<= 200)> (<= 20)` | 否 | — |
| `closes` | `date` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| placed` | 是 | — |
| `decision` | `key(decision) \| null` | 是 | — |
| `block` | `string (<= 8192)` | 是 | — |
| `path` | `string (<= 1100) \| null` | 是 | 笔记在仓库中的路径 |
| `version` | `string (<= 40) \| null` | 是 | 读取笔记时的版本 |
| `receipt` | `string (<= 200) \| null` | 是 | 这次插入的撤销密钥 |

### 重新决定 (`decision.reopen`)

只有本人能撤回结果。上次的理由可以修改或清空，历史保留。等它的任务重新等待。投过票的会重新开放投票，没有投过票的回到草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.outcome` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `closes` | `date \| date-time \| null` | 否 | 新的截止时间，null 表示不设。原来的还没到时可以省略 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `archived` | 请先从归档恢复这条决策。 |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `deadline` | 请给出新的截止时间，或写明不设截止时间。 |
| `not-voting` | 现在不能投票 |
| `past` | 截止时间已过 |
| `replaced` | 这条决策已被取代，请打开后续决策。 |
| `two-options` | 投票至少要有两个选项 |

### 提议决策 (`decision.request`)

从带有 #决策 的段落打开新决策，保留来源，不写入笔记。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.request` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 否 | 笔记在仓库中的路径 |
| `since` | `string (<= 40)` | 否 | 读取笔记时的版本 |
| `at` | `integer (0..100000000)` | 否 | 正文的位置，按换行符计数 |
| `file` | `key(file)` | 否 | 持久文件编号（file:…） |
| `paragraph` | `string (<= 10000)` | 否 | — |
| `task` | `key(task)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| offered` | 是 | — |

### 恢复决策 (`decision.restore`)

从回收站取回；不在回收站的，从归档取回。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 哪些决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

### 找回已丢弃的决策草稿 (`decision.restore-draft`)

在 10 秒撤销窗口内由原账号找回刚刚丢弃的决策草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.unsaved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 是 | 未保存决策草稿的编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | 是 | 未保存决策草稿的编号 |
| `question` | `string (<= 300)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `expired` | 这份草稿的 10 秒撤销时间已过，无法恢复。 |
| `missing` | 找不到这份草稿。 |
| `wrong-account` | 请切回写下这份草稿的账号再恢复。 |

### 换个问题重新投 (`decision.reword`)

真正改变问题、选项或答法，所有人重新投票；原来的票保留在历史里。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `decision.wording` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `question` | `string (<= 300)` | 否 | 要决定什么 |
| `options` | `array<object> (<= 20)` | 否 | 改写哪些选项 |
| `add` | `array<string (<= 200)> (<= 20)` | 否 | — |
| `remove` | `array<string (<= 40)> (<= 20)` | 否 | — |
| `several` | `boolean` | 否 | 可以选几个 |
| `own` | `boolean` | 否 | 可以写自己的答案 |
| `closes` | `date \| date-time \| null` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `no-option` | 找不到这个选项 |
| `not-voting` | 现在不能投票 |
| `past` | 截止时间已过 |
| `reworded` | 问题或选项刚刚变了，请看过再选。 |
| `same-option` | 已经有这个选项 |
| `two-options` | 投票至少要有两个选项 |
| `untitled` | 请写下要决定的问题 |

### 设置默认平票拍板人 (`decision.set-tie-breaker`)

填写已确认成员的完整编号，留空由发起人拍板。只用于新建且未指定拍板人的决策。默认人选已不是已确认成员时不再沿用，由发起人拍板。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `decision.tie-breaker` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tieBreaker` | `string (<= 80)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `voting-rules` | 请检查投票人和投票规则。 |

### 开始投票 (`decision.start`)

把草稿交给大家投票，投票人随即看到。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `decision.start-end` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `review` | `string (<= 100000)` | 否 | 确认时看到的决策版本 |
| `rules` | `object` | 否 | 草稿的投票规则 |
| `closes` | `date \| date-time \| null` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `past` | 截止时间已过 |
| `two-options` | 投票至少要有两个选项 |

### 撤销插入决策 (`decision.undo-placement`)

恢复原文。由这次插入创建的决策也一起撤销，已有决策保留。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.quick` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `receipt` | `string (<= 200)` | 是 | 这次插入的撤销密钥 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 笔记在仓库中的路径 |

### 修改决策 (`decision.update`)

修改问题、选项、优缺点、背景、理由、日期和关联；列表写加入和移除。投票进行中，发起人可以改截止时间，Agent 只补充优缺点、背景、优先级和关联。作出决定后，独自使用时本人还能更正问题或选项；在团队里，要先由发起人重新打开。Agent 要请本人重新打开后才能修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `decision.edit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `rules` | `object` | 否 | 草稿的投票规则 |
| `set` | `object` | 否 | — |
| `closes` | `date \| date-time \| null` | 否 | 日期或时刻；null 去掉截止时间 |
| `options` | `object` | 否 | — |
| `points` | `object` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `archived` | 请先从归档恢复这条决策。 |
| `circle` | 决策不能取代自己 |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `no-option` | 找不到这个选项 |
| `not-voting` | 现在不能投票 |
| `past` | 截止时间已过 |
| `same-option` | 已经有这个选项 |
| `untitled` | 请写下要决定的问题 |

### 投票 (`decision.vote`)

投下自己的一票，或改投。只有本人能投，回答的是当时看到的措辞；之后投的票取代之前的。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；可用于笔记按钮；团队空间 |
| 所属功能 | `decision.vote` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `options` | `array<string (<= 40)> (<= 20)` | 是 | 选哪些；写自己的答案时可以为空 |
| `words` | `string (<= 200)` | 否 | 自己的答案 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `competing` | 问题或选项有两个版本，请先选定一个。 |
| `no-option` | 找不到这个选项 |
| `no-own-words` | 这次投票不能写别的答案 |
| `not-a-voter` | 这次投票没有请你参加 |
| `not-voting` | 现在不能投票 |
| `nothing-chosen` | 请选一个选项，或写下你的决定 |
| `one-answer` | 只能选一个 |
| `reworded` | 问题或选项刚刚变了，请看过再选。 |

### 撤回选票 (`decision.withdraw-vote`)

投票进行中收回自己的一票。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；可用于笔记按钮；团队空间 |
| 所属功能 | `decision.withdraw` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-voting` | 现在不能投票 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `decision.discussion` | 讨论决策 | `decision.object` | 为看到的结果写下自己的异议。留空撤回。 |
| `decision.history` | 决策的历史 | `decision.history` | 按时间顺序列出这项决策的修改、投票、异议、讨论评论以及按规则产生的节点（开始投票、自动延长、投票结束、平票、结果与落实），每条带作者与 Agent 标注。 |
| `decision.record` | 决策记录 | `decision.import-decisions`、`decision.import-decisions-solo` | 保留旧记录的来源、作者和日期，不修改原文。 保留旧记录的来源、作者和日期，不修改原文。 |
