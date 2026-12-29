# 嵌入条目 (`embed`)

[English](embed.md) | 简体中文 | [参考索引](README.zh-CN.md)

让任务、决策和讨论直接出现在正文里，标题和状态随时更新。

| 属性 | 值 |
| --- | --- |
| 模块 | `embed` |
| 依赖 | [`detail`](detail.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 9 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 操作

### 取条目的写法 (`embed.get`)

给出把一个条目写进笔记的 Markdown。没有 Orbit 的读者看到的是标题。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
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
| 权限 | 本人或智能体 |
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
