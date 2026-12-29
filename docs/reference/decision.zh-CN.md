# 决策 (`decision`)

[English](decision.md) | 简体中文 | [参考索引](README.zh-CN.md)

记下要决定的问题、选项、结果和理由，以后还能查到。

| 属性 | 值 |
| --- | --- |
| 模块 | `decision` |
| 依赖 | [`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) |
| 适用范围 | 可开关；个人空间 |
| 平台 | 37 未声明 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `decision.create` | 新建决策 | — | `detail.open-new` | — |
| `decision.open` | 打开决策 | — | `decision.open` | — |

## 设置

### 投票平票拍板人 (`decision.tie-breaker`)

只用于只能选一项的投票。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 80)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 投票平票时，大家再投一次。 |
| 文本 | 投票平票时，由…决定。 |

## 操作

### 归档决策 (`decision.archive`)

收起决策，仍可查看；不再提醒，也不再让任务等待。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的智能体 |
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

选定一个或几个选项，或写下自己的决定，并说明理由。等它的任务随即可以开始。只能由人做。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.outcome` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `outcome` | `array<string (<= 40)> (<= 20)` | 否 | 选定的选项 |
| `words` | `string (<= 200)` | 否 | 选项之外的决定 |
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

### 记录问题 (`decision.create`)

写下一个要决定的问题，可带选项、优缺点、背景和相关条目。只记录问题，不替人决定。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或智能体 |
| 所属功能 | `decision.create` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `question` | `string (<= 300)` | 是 | 要决定什么 |
| `options` | `array<object> (<= 20)` | 否 | 可以选什么 |
| `background` | `string (<= 10000)` | 否 | 作决定前应当了解的情况 |
| `closes` | `date \| date-time` | 否 | 日期或时刻；写日期就到那天结束 |
| `again` | `date` | 否 | 哪天再看一次这个决定还对不对 |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | 否 | 先决定哪一个 |
| `related` | `array<string> (<= 100)` | 否 | 还涉及哪些任务、笔记和决策 |
| `follows` | `array<string> (<= 100)` | 否 | 由哪些决策引出 |
| `replaces` | `array<string> (<= 100)` | 否 | 取代哪些决策 |
| `waiting` | `array<string> (<= 100)` | 否 | 哪些任务要等它决定 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `decided` | 已经决定了。请先重新打开，再修改。 |
| `same-option` | 已经有这个选项 |
| `untitled` | 请写下要决定的问题 |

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
| 权限 | 本人，或经确认后的智能体 |
| 所属功能 | `decision.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 哪些决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

### 查看决策 (`decision.get`)

给出问题、选项和优缺点、背景、结果和理由，以及谁在等它。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `decision.query` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | — |
| `revision` | `string (<= 20000)` | 是 | — |
| `wording` | `string (<= 40)` | 是 | 看到的是哪一版措辞，由 decision.get 给出 |
| `question` | `string (<= 300)` | 是 | — |
| `state` | `enum: open \| decided \| replaced` | 是 | — |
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

### 查询决策 (`decision.list`)

按文字、状态和关联查找。不写状态时，待决定的在前，然后是该再看的和已决定的。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `decision.query` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | 否 | 问题、选项、背景或理由中的文字 |
| `states` | `array<enum: open \| decided \| replaced> (<= 10)` | 否 | — |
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

### 打开决策 (`decision.open`)

打开可搜索的决策列表。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `decision.browse` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 重新决定 (`decision.reopen`)

只有本人能撤回结果。上次的理由可以修改或清空，历史保留。等它的任务重新等待。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `decision.outcome` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

### 恢复决策 (`decision.restore`)

从回收站取回；不在回收站的，从归档取回。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的智能体 |
| 所属功能 | `decision.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 哪些决策 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | 是 | 写入的决策 |

### 修改决策 (`decision.update`)

修改问题、选项、优缺点、背景、理由、日期和关联；列表写加入和移除。作出决定后，只有本人能更正问题或选项。Agent 要请本人重新打开后才能修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或智能体 |
| 所属功能 | `decision.edit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | 是 | 哪个决策 |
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
| `same-option` | 已经有这个选项 |
| `untitled` | 请写下要决定的问题 |
