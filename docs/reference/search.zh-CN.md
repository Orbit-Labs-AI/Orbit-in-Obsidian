# 搜索 (`search`)

[English](search.md) | 简体中文 | [参考索引](README.zh-CN.md)

在笔记、附件、任务和评论里查找，你和 Agent 用的是同一个搜索。

| 属性 | 值 |
| --- | --- |
| 模块 | `search` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md)、`jobs`、[`model`](model.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 16 全平台，6 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `search.obsidian` | 用 Obsidian 搜索 | — | `search.open` | — |
| `search.open` | 打开搜索 | — | `search.open` | — |

## 设置

### 不搜索的文件夹 (`search.closed-folders`)

这些文件夹中的内容不会出现在你或 Agent 的搜索结果中；Obsidian 排除的文件同样不搜索。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 200)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 搜索 所有文件夹。 |
| 1 项 | 搜索不包括一个文件夹。 |
| 多项 | 搜索不包括这些文件夹。 |

### 最近的搜索记录 (`search.keep-recent`)

保存最近的搜索词以便再次使用。记录只保存在这台设备上，可以随时清除。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备 记住 最近的搜索。 |
| `false` | 这台设备 不记住 最近的搜索。 |

### 放大镜中的 Orbit 搜索 (`search.replace-magnifier`)

放大镜打开 Orbit 搜索，除笔记外还能找到任务和评论；停用后打开 Obsidian 自带的搜索。要更换快捷键，请在 Obsidian 的快捷键设置中搜索“打开搜索”。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 在这台设备上，放大镜打开 Orbit 的搜索。 |
| `false` | 在这台设备上，放大镜打开 Obsidian 自带的搜索。 |

## 操作

### 复制搜索结果 (`search.copy`)

在本人窗口中，把找到的笔记和条目复制为链接。Agent 只能拿到有权查看的链接，不会修改剪贴板。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`workers`、`clipboard` |
| 所属功能 | `search.copy` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 2000)` | 是 | 要找的内容。写法与 Obsidian 的搜索相同：空格表示都要有，OR、-、括号、"原文"、/正则/，path:、file:、tag:、content:、line:、block:、section:、task:、task-todo:、task-done:、match-case:、ignore-case:、[属性:值]；另有 heading:、links:、linked-from:。只用筛选条件时可以为空 |
| `kinds` | `array<string (<= 60)> (<= 20)` | 否 | 只要这些类型：note（名称）、heading、text、table、file，以及其他模块的 task、comment、project、decision 等；不写就是全部 |
| `path` | `string (<= 1100)` | 否 | 只在这个文件夹或文件里找，从仓库顶层写起，如 项目 或 项目/三角洲.md |
| `changed` | `union (4)` | 否 | 什么时候修改过，如 { ref: "last-days", days: 7 } 或 { from: "2026-12-01" } |
| `matchCase` | `boolean` | 否 | 区分大小写 |
| `order` | `enum: fit \| changed \| created \| name` | 否 | 怎样排列，不写就是最相关的在前 |
| `reverse` | `boolean` | 否 | 倒过来排 |
| `hops` | `integer (0..2)` | 否 | 从找到的笔记再往外走几步：0 不走（不写也一样），1 走一步，2 走两步。走出来的笔记与问题没有相同的词，但与找到的笔记相连：两者之间有链接、有相同的标签、一方的标题出现在另一方的标题里，或者意思相近。走出来的笔记最多 30 篇，排在直接找到的之后，不计入 limit |
| `after` | `string (<= 200)` | 否 | 上一次回答中的 next |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `copied` | `integer (0..1000000000)` | 是 | 复制了几条 |
| `links` | `array<string (<= 20000)> (<= 200)` | 否 | 未使用剪贴板时返回的链接 |
| `next` | `string (<= 200)` | 否 | 上一次回答中的 next |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `bad-words` | 这条搜索写得不完整，或者其中的写法无法识别 |

#### 示例

```json
{
  "input": {
    "words": "sediment core"
  }
}
```

### 删除已存搜索 (`search.delete`)

删除一个已存的搜索，笔记和条目不受影响。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `search.saved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `key(search)` | 是 | 哪一个 |

#### 返回

无返回值。

### 查找笔记和条目 (`search.find`)

按文字、名称、属性、链接和时间查找笔记、附件、任务、评论等，返回每处匹配的位置和片段。只返回调用者可以读取的内容，并说明哪些没有搜索。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files`、`workers` |
| 所属功能 | `search.find` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 2000)` | 是 | 要找的内容。写法与 Obsidian 的搜索相同：空格表示都要有，OR、-、括号、"原文"、/正则/，path:、file:、tag:、content:、line:、block:、section:、task:、task-todo:、task-done:、match-case:、ignore-case:、[属性:值]；另有 heading:、links:、linked-from:。只用筛选条件时可以为空 |
| `kinds` | `array<string (<= 60)> (<= 20)` | 否 | 只要这些类型：note（名称）、heading、text、table、file，以及其他模块的 task、comment、project、decision 等；不写就是全部 |
| `path` | `string (<= 1100)` | 否 | 只在这个文件夹或文件里找，从仓库顶层写起，如 项目 或 项目/三角洲.md |
| `changed` | `union (4)` | 否 | 什么时候修改过，如 { ref: "last-days", days: 7 } 或 { from: "2026-12-01" } |
| `matchCase` | `boolean` | 否 | 区分大小写 |
| `order` | `enum: fit \| changed \| created \| name` | 否 | 怎样排列，不写就是最相关的在前 |
| `reverse` | `boolean` | 否 | 倒过来排 |
| `hops` | `integer (0..2)` | 否 | 从找到的笔记再往外走几步：0 不走（不写也一样），1 走一步，2 走两步。走出来的笔记与问题没有相同的词，但与找到的笔记相连：两者之间有链接、有相同的标签、一方的标题出现在另一方的标题里，或者意思相近。走出来的笔记最多 30 篇，排在直接找到的之后，不计入 limit |
| `limit` | `integer (1..200)` | 否 | 最多几篇和几条，不写就是 20 |
| `places` | `integer (1..200)` | 否 | 每篇最多给出几处，不写就是 3 |
| `after` | `string (<= 200)` | 否 | 上一次回答中的 next |
| `meaning` | `boolean` | 否 | 也按意思查找，措辞不同也能找到。不写时，已经为此选好模型就会用；false 表示只按文字 |
| `private` | `boolean` | 否 | 也查找私密条目。读到之后，本次运行不能再向他人写入或发送内容；不写则完全不碰私密条目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `found` | `array<object> (<= 230)` | 是 | 找到的笔记、附件和条目，按顺序排列；直接找到的最多 `limit` 条，走出来的在其后 |
| `all` | `object` | 是 | — |
| `looked` | `object` | 是 | — |
| `complete` | `boolean` | 是 | 可以搜索的都查过了；为 false 时不能说“没有” |
| `left` | `array<object> (<= 30)` | 是 | 哪些内容没有搜索 |
| `next` | `string (<= 200) \| null` | 是 | 还有更多时，作为 after 再次传入 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `bad-words` | 这条搜索写得不完整，或者其中的写法无法识别 |
| `too-slow` | 这个正则表达式算得太久，已经停止 |
| `unknown-kind` | 没有这种类型，或者它的模块没有启用 |

#### 示例

```json
{
  "input": {
    "words": "\"sediment core\" -draft",
    "path": "Projects",
    "changed": {
      "ref": "last-days",
      "days": 30
    }
  }
}
```

### 清除最近的搜索 (`search.forget`)

从这台设备上去掉一条或全部最近的搜索。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `search.recent` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `recent` | `key(recent)` | 否 | 哪一条；不写就是全部 |

#### 返回

无返回值。

### 读取附件里的文字 (`search.list-excerpts`)

按需读取 PDF、Word 文档、白板或文本文件中的文字，无需事先建立索引。在支持本机文字识别的电脑上，还能读取图片和扫描页中的文字。笔记用 docmodel.get 读取。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `search.files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 附件在仓库中的路径，或持久编号（file:…） |
| `page` | `integer (1..100000)` | 否 | 从第几页开始 |
| `budget` | `integer (200..200000)` | 否 | 一次最多几个字，不写就是 12000 |
| `after` | `string (<= 200)` | 否 | 上一次回答中的 next |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 附件的路径 |
| `version` | `string (<= 80)` | 是 | 这些文字出自文件的哪个版本 |
| `pages` | `integer (0..1000000000) \| null` | 是 | 一共几页；不分页时为 null |
| `excerpts` | `array<object> (<= 2000)` | 是 | 按顺序排列的文字 |
| `unread` | `array<object> (<= 2000)` | 是 | 没有读出文字的页 |
| `next` | `string (<= 200) \| null` | 是 | 还有更多时，作为 after 再次传入 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `closed` | 这个文件在不搜索的文件夹里 |
| `damaged` | 这个文件已损坏，无法读取 |
| `locked` | 这个文件有密码，无法读取 |
| `no-file` | 没有这个文件 |
| `no-reader` | Orbit 还不能读取这种文件 |
| `no-text` | 这个文件中没有找到可搜索的文字。 |
| `too-large` | 这个文件太大，无法读取 |

#### 示例

```json
{
  "input": {
    "file": "Attachments/Survey 2025.pdf",
    "page": 3
  }
}
```

### 打开搜索 (`search.open`)

打开搜索，可以带上要找的内容。也可以改用 Obsidian 自带的搜索打开。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `search.magnifier` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 2000)` | 否 | 要找的内容。写法与 Obsidian 的搜索相同：空格表示都要有，OR、-、括号、"原文"、/正则/，path:、file:、tag:、content:、line:、block:、section:、task:、task-todo:、task-done:、match-case:、ignore-case:、[属性:值]；另有 heading:、links:、linked-from:。只用筛选条件时可以为空 |
| `kinds` | `array<string (<= 60)> (<= 20)` | 否 | 只要这些类型：note（名称）、heading、text、table、file，以及其他模块的 task、comment、project、decision 等；不写就是全部 |
| `path` | `string (<= 1100)` | 否 | 只在这个文件夹或文件里找，从仓库顶层写起，如 项目 或 项目/三角洲.md |
| `changed` | `union (4)` | 否 | 什么时候修改过，如 { ref: "last-days", days: 7 } 或 { from: "2026-12-01" } |
| `matchCase` | `boolean` | 否 | 区分大小写 |
| `order` | `enum: fit \| changed \| created \| name` | 否 | 怎样排列，不写就是最相关的在前 |
| `reverse` | `boolean` | 否 | 倒过来排 |
| `hops` | `integer (0..2)` | 否 | 从找到的笔记再往外走几步：0 不走（不写也一样），1 走一步，2 走两步。走出来的笔记与问题没有相同的词，但与找到的笔记相连：两者之间有链接、有相同的标签、一方的标题出现在另一方的标题里，或者意思相近。走出来的笔记最多 30 篇，排在直接找到的之后，不计入 limit |
| `with` | `enum: orbit \| obsidian` | 否 | 用哪一个，不写就是 Orbit 的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "words": "sediment core"
  },
  "output": {
    "shown": "here"
  }
}
```

### 在原处打开 (`search.open-place`)

打开笔记或附件，停在指定的位置，并标出要找的文字。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `search.open-place` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 笔记或附件的路径 |
| `at` | `string (<= 2000)` | 否 | 停在哪里，照抄 search.find 给出的 at |
| `version` | `string (<= 80)` | 否 | search.find 给出的 version |
| `mark` | `string (<= 400)` | 否 | 在那里标出哪些文字 |
| `beside` | `enum: here \| tab \| split \| window` | 否 | 在哪里打开，不写就是当前标签页 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |
| `exact` | `boolean` | 是 | 是否停在了原处；false 表示那段文字已被修改，只打开了文件 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-file` | 没有这个文件 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "at": "/k3f9x2ab",
    "mark": "sediment core"
  },
  "output": {
    "shown": "here",
    "exact": true
  }
}
```

### 重建索引 (`search.rebuild`)

丢掉这台设备上的索引，重新读入。笔记和条目不受影响，期间仍可搜索。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`workers` |
| 所属功能 | `search.status` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 记住这次搜索 (`search.remember`)

打开一处结果后，在这台设备上记住这次搜索。Agent 的搜索不会记入。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `search.recent` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `question` | `object` | 是 | — |

#### 返回

无返回值。

### 保存搜索 (`search.save`)

给一次搜索起名并保存，以后点一下就能再用；也可以修改已存的搜索。在团队里只有本人能看到。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `search.saved` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `key(search)` | 否 | 修改哪一个；不写就新存一个 |
| `name` | `string (<= 100)` | 是 | 名称 |
| `question` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `key(search)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-name` | 请填写搜索名称。 |

#### 示例

```json
{
  "input": {
    "name": "Cores of this month",
    "question": {
      "words": "sediment core",
      "changed": {
        "ref": "this-month"
      }
    }
  }
}
```

### 查看索引状态 (`search.status`)

说明索引准备到哪一步、占用多少，以及哪些内容不能搜索。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `search.status` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `enum: resting \| reading \| ready \| failed` | 是 | — |
| `notes` | `object` | 是 | — |
| `meaning` | `object \| null` | 是 | 按意思查找准备得怎样；没有启用时为 null |
| `characters` | `integer (0..1000000000)` | 是 | 内存中有多少字 |
| `room` | `integer (0..1000000000)` | 是 | 这台设备最多放多少字，其余的在搜索时再读 |
| `left` | `array<object> (<= 30)` | 是 | 哪些内容没有搜索 |

#### 示例

```json
{
  "input": {}
}
```

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `search.copy` | 复制搜索结果 | `search.copy` | 在本人窗口中，把找到的笔记和条目复制为链接。Agent 只能拿到有权查看的链接，不会修改剪贴板。 |
