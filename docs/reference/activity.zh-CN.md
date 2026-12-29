# 动态 (`activity`)

[English](activity.md) | 简体中文 | [参考索引](README.zh-CN.md)

按时间列出仓库里发生过的事，标出你上次查看之后的新变化。

| 属性 | 值 |
| --- | --- |
| 模块 | `activity` |
| 依赖 | `events` |
| 适用范围 | 可开关 |
| 平台 | 11 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `activity.open` | 打开动态 | — | `activity.open` | — |

## 操作

### 查看动态 (`activity.list`)

从新到旧列出笔记、任务、评论和决策上发生过的事：谁、什么时候、做了什么。想知道某一处怎么改的，用 history 读取那篇笔记的版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `activity.timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `period` | `enum: fresh \| today \| week \| month \| all` | 否 | 哪段时间；不写就是全部 |
| `who` | `array<string (<= 170)> (<= 50)` | 否 | 谁做的：me、agents、others、outside，或答案中 who 给出的 id |
| `what` | `array<string (<= 100)> (<= 50)` | 否 | 哪些模块或哪种事，如 task、task.finished、document |
| `where` | `string (<= 1000)` | 否 | 哪个文件夹，或哪个项目的编号 |
| `search` | `string (<= 200)` | 否 | 标题、位置或名字里的文字 |
| `concerns` | `boolean` | 否 | 只看与使用者有关的 |
| `record` | `string (<= 400)` | 否 | 只看这个条目 |
| `since` | `date-time` | 否 | 只看这之后的 |
| `before` | `string (<= 400)` | 否 | 上一次答案的 next，接着往前读 |
| `limit` | `integer (1..500)` | 否 | 最多几条，不写是 50 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `lines` | `array<object> (<= 500)` | 是 | — |
| `next` | `string (<= 400) \| null` | 是 | — |
| `who` | `array<object> (<= 1000)` | 是 | 这段时间里都有谁 |
| `what` | `array<object> (<= 300)` | 是 | 这段时间里有哪几种事 |
| `since` | `date-time \| null` | 是 | 这之后的记录完整；为空时没有缺失 |
| `arrived` | `string (<= 1000000)` | 是 | — |
| `missing` | `array<object> (<= 50)` | 是 | 没能读取的来源；列表因此不完整 |

#### 示例

```json
{
  "input": {
    "period": "today",
    "limit": 20
  }
}
```

### 全部标为已看 (`activity.mark-seen`)

记住这台设备上看到了哪里；之后到达的才算新的。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `activity.visit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `arrived` | `string (<= 1000000)` | 是 | activity.list 给出的位置 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-looked` | 只有本人看过的才算已看 |

### 打开动态 (`activity.open`)

打开动态页，可以指定时间、人、内容和位置；只影响这一次打开。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `activity.timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `period` | `enum: fresh \| today \| week \| month \| all` | 否 | 哪段时间；不写就是全部 |
| `who` | `array<string (<= 170)> (<= 50)` | 否 | 谁做的：me、agents、others、outside，或答案中 who 给出的 id |
| `what` | `array<string (<= 100)> (<= 50)` | 否 | 哪些模块或哪种事，如 task、task.finished、document |
| `where` | `string (<= 1000)` | 否 | 哪个文件夹，或哪个项目的编号 |
| `search` | `string (<= 200)` | 否 | 标题、位置或名字里的文字 |
| `concerns` | `boolean` | 否 | 只看与使用者有关的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "period": "fresh"
  },
  "output": {
    "shown": "here"
  }
}
```
