# 上下文 (`context`)

[English](context.md) | 简体中文 | [参考索引](README.zh-CN.md)

为笔记、段落、评论或任务中的请求组装可引用、可核对版本的上下文包。再次核对文件位置和共享范围，不把私密原文放进同事的请求。

| 属性 | 值 |
| --- | --- |
| 模块 | `context` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md)、[`ops`](ops.zh-CN.md)、[`search`](search.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 4 全平台 |

## 操作

### 核对来源的现状 (`context.check-sources`)

按调用者的权限检查各来源现在的标题和是否变化；无权查看的来源不返回标题。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `context.freshness` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `sources` | `array<object> (<= 1000)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `sources` | `array<object> (<= 1000)` | 是 | — |

#### 示例

```json
{
  "input": {
    "sources": [
      {
        "address": "file:k7m2q9xd4p",
        "revision": "a1b2c3d4e5"
      }
    ]
  }
}
```

### 读取请求所引用的讨论 (`context.discussion`)

按评论、讨论或任务编号读取当前调用者可见的讨论和回复。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `context.pack` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `on` | `key(comment \| thread \| task)` | 是 | 评论、讨论或任务 |

#### 返回

`array<object> (<= 10000)`

### 核对来源的私密标记 (`context.record-privacy`)

按编号顺序返回私密标记。找不到或看不到的记录一律返回空值。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `context.privacy` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `keys` | `array<key(task \| project \| file)> (<= 100)` | 是 | 要核对的记录 |

#### 返回

`array<boolean | null> (<= 100)`
