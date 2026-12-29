# 嵌入条目 (`embed`)

[English](embed.md) | 简体中文 | [参考索引](README.zh-CN.md)

让任务、决策和讨论直接出现在正文里，标题和状态随时更新。

| 属性 | 值 |
| --- | --- |
| 模块 | `embed` |
| 依赖 | [`detail`](detail.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 9 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `embed.open-here` | 打开光标处的条目 | — | `embed.open-here` | 打开笔记时 |
| `embed.open-picker` | 插入任务、决策或讨论… | — | `embed.open-picker` | 打开笔记时 |

## 操作

### 取条目的写法 (`embed.get`)

给出把一个条目写进笔记的 Markdown。没有 Orbit 的读者看到的是标题。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | 是 | 哪一条，例如 task:it12bhwxblp5xmmv |
| `as` | `enum: link \| card \| block` | 否 | 显示成什么样 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | 是 | 哪一条，例如 task:it12bhwxblp5xmmv |
| `title` | `string (<= 1000)` | 是 | 现在的标题；看不到时为空 |
| `state` | `string (<= 200) \| null` | 是 | 现在的状态 |
| `says` | `string (<= 2000) \| null` | 是 | 一句话说明，例如负责人和截止日期 |
| `is` | `enum: here \| deleted \| on-its-way \| unknown` | 是 | — |
| `markdown` | `string (<= 8192)` | 是 | 照抄进笔记；卡片和实时块要单独成行 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-block` | 这种条目没有实时块。 |

#### 示例

```json
{
  "input": {
    "item": "task:it12bhwxblp5xmmv",
    "as": "card"
  }
}
```

### 列出笔记里的条目 (`embed.list`)

列出一篇笔记里提到的任务、决策、讨论等条目，连同它们现在的标题和状态，不必逐个再查。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `at` | `string (<= 2000)` | 否 | 条目所在的块，照抄 embed.list 或 docmodel.get 的结果 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `since` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `items` | `array<object> (<= 500)` | 是 | — |
| `left` | `integer (0..1000000)` | 是 | 没有列出的条数 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md"
  }
}
```

### 条目出现在哪些笔记里 (`embed.list-places`)

列出哪些笔记提到了一个条目，连同那一行文字。归档或删除前先看一眼。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.places` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | 是 | 哪一条，例如 task:it12bhwxblp5xmmv |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `places` | `array<object> (<= 500)` | 是 | — |
| `left` | `integer (0..1000000)` | 是 | 没有列出的条数 |

#### 示例

```json
{
  "input": {
    "item": "decision:d2m9qa1x7k3p"
  }
}
```

### 打开光标处的条目 (`embed.open-here`)

不用鼠标，打开光标所在的任务、决策或讨论。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.act` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 否 | 哪篇笔记 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-item` | 光标处没有条目。 |

### 插入任务、决策或讨论… (`embed.open-picker`)

在光标处选一个条目，写成链接。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.insert` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 否 | 哪篇笔记 |

#### 返回

无返回值。

### 改变条目的显示 (`embed.update`)

把笔记里的一个条目换成链接、卡片或实时块，其他文字不动，撤销一次即可撤回。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.form` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 读到的笔记版本 |
| `at` | `string (<= 2000)` | 是 | 条目所在的块，照抄 embed.list 或 docmodel.get 的结果 |
| `item` | `string (<= 400)` | 是 | 哪一条，例如 task:it12bhwxblp5xmmv |
| `as` | `enum: link \| card \| block` | 是 | 显示成什么样 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `since` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `at` | `string (<= 2000)` | 是 | 条目所在的块，照抄 embed.list 或 docmodel.get 的结果 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `moved` | 这个条目已不在原处，未作任何修改。 |
| `no-block` | 这种条目没有实时块。 |
| `no-note` | 没有这篇笔记。 |
| `not-alone` | 它在句子、标题或表格里，只能是链接。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "at": "/k3f9x2ab",
    "item": "task:it12bhwxblp5xmmv",
    "as": "card"
  }
}
```

### 更新条目的标题 (`embed.update-titles`)

条目改名以后，把笔记里写的旧标题换成现在的标题，供没有 Orbit 的读者阅读。自己写的说法不动。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `embed.titles` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `changed` | `integer (0..10000)` | 是 | 改了几处 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md"
  }
}
```

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `embed.act` | 在正文里处理条目 | `embed.open-here` | 不用鼠标，打开光标所在的任务、决策或讨论。 |
| `embed.form` | 改变条目的显示 | `embed.update` | 把笔记里的一个条目换成链接、卡片或实时块，其他文字不动，撤销一次即可撤回。 |
| `embed.insert` | 插入条目 | `embed.open-picker` | 在光标处选一个条目，写成链接。 |
| `embed.places` | 条目出现在哪里 | `embed.list-places` | 列出哪些笔记提到了一个条目，连同那一行文字。归档或删除前先看一眼。 |
| `embed.read` | 供 Agent 读取的条目 | `embed.get`、`embed.list` | 给出把一个条目写进笔记的 Markdown。没有 Orbit 的读者看到的是标题。 列出一篇笔记里提到的任务、决策、讨论等条目，连同它们现在的标题和状态，不必逐个再查。 |
| `embed.titles` | 更新条目标题 | `embed.update-titles` | 条目改名以后，把笔记里写的旧标题换成现在的标题，供没有 Orbit 的读者阅读。自己写的说法不动。 |
