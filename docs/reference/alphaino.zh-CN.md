# AlphainO (`alphaino`)

[English](alphaino.md) | 简体中文 | [参考索引](README.zh-CN.md)

Orbit 自带的 Agent：对话、通过操作使用工具、把回答写进块里。

| 属性 | 值 |
| --- | --- |
| 模块 | `alphaino` |
| 依赖 | `context`、`logs`、[`model`](model.zh-CN.md)、[`ops`](ops.zh-CN.md) |
| 适用范围 | — |
| 平台 | 13 未声明 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `alphaino.open` | 打开与 AlphainO 的对话 | — | — | — |

## 设置

### 回答的长短 (`alphaino.answer-length`)

只是给 AlphainO 的要求，问题里写明的长短优先。

| 属性 | 值 |
| --- | --- |
| 默认值 | `as-needed` (按需要) |
| 类型与范围 | `as-needed` (按需要)、`short` (简短)、`thorough` (详细) |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `as-needed` (按需要) | AlphainO 的回答该长则长，该短则短。 |
| `short` (简短) | AlphainO 的回答尽量简短。 |
| `thorough` (详细) | AlphainO 的回答尽量详细。 |

### 按回车发送 (`alphaino.enter-sends`)

决定在对话里按回车是发送还是换行。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 和 AlphainO 对话时，回车发送，Shift+回车换行。 |
| `false` | 和 AlphainO 对话时，回车换行，Mod+回车发送。 |

### 给 AlphainO 的说明 (`alphaino.instructions`)

每次提问前它都会先读这段说明。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 4000)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 回答我之前，AlphainO 没有要先读的说明。 |
| 文本 | 回答我之前，AlphainO 先读我写的说明。 |
