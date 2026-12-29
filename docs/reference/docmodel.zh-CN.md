# 文档模型 (`docmodel`)

[English](docmodel.md) | 简体中文 | [参考索引](README.zh-CN.md)

按块读取笔记，并作为唯一的写入途径，只改指定的位置。

| 属性 | 值 |
| --- | --- |
| 模块 | `docmodel` |
| 依赖 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 13 全平台 |

## 操作

### 清除没有发生的写入记录 (`docmodel.drop-intent`)

确定没有写入笔记后，清除为这次写入留下的记录。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `docmodel.patch` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 80)` | 是 | 谁的哪项工作 |

#### 返回

无返回值。

### 摘录笔记片段 (`docmodel.excerpt`)

摘录指定行涉及的完整块。缩短摘录时会闭合代码和公式。要修改原文，请先用 docmodel.get 读取。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.pages` |
| 所属功能 | `docmodel.excerpt` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `line` | `integer (0..100000000)` | 是 | 行号，从零开始 |
| `endLine` | `integer (0..100000000)` | 否 | 行号，从零开始 |
| `budget` | `integer (32..200000)` | 否 | 摘录字数上限，默认为 4000 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 笔记路径 |
| `version` | `string (<= 40)` | 是 | 这次回答依据的笔记版本，写入时作为 `since` 传回 |
| `passage` | `object \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "line": 2,
    "endLine": 4
  }
}
```

### 按块读取笔记 (`docmodel.get`)

读取整篇笔记或一个章节的块，每个块都带有位置，供 docmodel.patch 修改时使用。编辑器中尚未保存的文字也算在内。没有读完时，把 `next` 作为 `after` 再次调用。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.pages` |
| 所属功能 | `docmodel.read-by-places` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `at` | `string (<= 2000)` | 否 | 只读这个章节或块；不写就是整篇笔记 |
| `since` | `string (<= 40)` | 否 | 给出 `at` 时的版本 |
| `words` | `string (<= 1000)` | 否 | 只要含有这些文字的块 |
| `budget` | `integer (200..200000)` | 否 | 一次最多返回的字数，默认 12000 |
| `after` | `string (<= 2080)` | 否 | 上一次回答中的 `next` |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 笔记路径 |
| `version` | `string (<= 40)` | 是 | 这次回答依据的笔记版本，写入时作为 `since` 传回 |
| `section` | `string (<= 2000)` | 否 | 修改整个章节时用这个位置。只在完整显示该章节时提供。 |
| `blocks` | `array<object> (<= 100000)` | 是 | 按顺序排列的块 |
| `left` | `object` | 是 | — |
| `next` | `string (<= 2080) \| null` | 是 | 作为 `after` 传入以继续读取；读完时为 null |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 暂时无法读取这篇笔记。 |
| `gone` | 笔记中已没有这个位置。 |
| `no-note` | 没有这篇笔记。 |
| `stale` | 读第一页之后笔记已有修改。 |
| `unsure` | 无法确定是哪个位置。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "words": "sediment"
  }
}
```

### 读取笔记大纲 (`docmodel.get-outline`)

列出笔记的标题和各章节的长短。笔记可能很长时先读大纲，再用 docmodel.get 读需要的章节。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.pages` |
| 所属功能 | `docmodel.read-by-places` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 笔记路径 |
| `version` | `string (<= 40)` | 是 | 这次回答依据的笔记版本，写入时作为 `since` 传回 |
| `characters` | `integer (0..100000000)` | 是 | 整篇字数 |
| `headings` | `array<object> (<= 100000)` | 是 | 按顺序排列的标题 |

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

### 修改笔记中的块 (`docmodel.patch`)

只修改、加入、删除或移动指定的块，要么全部写入，要么都不写，撤销一次即可全部撤回。先用 docmodel.get 读笔记，把得到的 `version` 作为 `since`，把块的位置作为 `at`。无法确定目标仍是读到的那个块时不会写入，并会说明现在的内容和接下来应传入的值。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `host.pages` |
| 所属功能 | `docmodel.patch` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 给出这些位置的那次读取的 `version`；只有作者写了 ^id 的块可以不带 |
| `edits` | `array<object> (<= 200)` | 是 | 各处修改，位置都以读到的笔记为准 |
| `key` | `string (<= 200)` | 否 | 这次写入的名称；同一次调用用同一名称再次请求，也只写一次 |
| `dryRun` | `boolean` | 否 | 只检查，不写入。带 `key` 时还会说明使用这个 key 的那次写入结果如何 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 笔记路径 |
| `version` | `string (<= 40)` | 是 | 写入后的版本，下次修改时作为 `since` |
| `back` | `array<object> (<= 1000)` | 是 | 撤回这次修改所需的 edits，新块的位置也在其中；如果先前写入之后笔记又有修改，则为空 |
| `saved` | `boolean` | 是 | 是否已写入文件；false 表示已在打开的笔记中，随笔记一起保存 |
| `already` | `boolean` | 是 | 调用之前是否已经写入。只写入过一次，之后可能有人修改或撤销 |
| `wrote` | `string (<= 40)` | 否 | 与 `already` 一起给出：那次写入后的版本；与 `version` 不同，说明之后笔记又有修改 |
| `kept` | `enum: meant \| pending \| saved` | 否 | 写到哪一步 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `bad-id` | 块 ID 请用 1 到 128 个英文字母、数字或连字符，不带 ^。 |
| `broken` | 这段文字会破坏笔记的结构。 |
| `busy` | 暂时无法修改这篇笔记。 |
| `changed` | 读取之后这个块已有修改。 |
| `conflict` | 无法确定之前那次是否已经写入。 |
| `cut` | 只显示了这个块或章节的一部分。请用 docmodel.get 单独读取并调大 budget，或用 words 只修改已读到的文字。 |
| `duplicate-id` | 这个 ID 重复、已属于另一个块，或该块已有其他 ID。请先核对现有 ID 再选择。 |
| `gone` | 笔记中已没有这个块。 |
| `in-conflict` | 这篇笔记有合并冲突。请先选择要保留的版本，再做其他修改。 |
| `invalid` | 有一处修改缺少内容或写错。 |
| `managed` | 这一部分由 Orbit 自行维护。 |
| `no-id-place` | 在这里增删 ID 会改变 Markdown 结构。请读取单个完整块并核对已有的 ID。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 两处修改有重叠。 |
| `private` | 本次运行读取过私密内容，只能写入仅本人可见的笔记。 |
| `reused` | 这个请求编号已用于另一次调用。 |
| `spills` | 这样修改会影响没有指定的块。 |
| `unsure` | 无法确定是哪个块。 |
| `words` | 要改的文字在块中没有恰好出现一次。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "edits": [
      {
        "do": "words",
        "at": "/7mq2c1xd",
        "find": "120 million",
        "text": "about 118 million"
      },
      {
        "do": "insert",
        "at": "/p0s8wz4e",
        "where": "after",
        "text": "Checked against the survey of 2025."
      }
    ]
  }
}
```

### 记下即将写入的内容 (`docmodel.set-intent`)

在这台设备上记下一次笔记写入前后的版本，避免重复写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `docmodel.patch` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 80)` | 是 | 谁的哪项工作 |
| `path` | `string (<= 1100)` | 是 | 笔记 |
| `file` | `string (<= 200) \| null` | 是 | 笔记的持久编号 |
| `request` | `string (<= 40)` | 是 | 请求的内容 |
| `was` | `string (<= 40)` | 是 | 写入前的版本 |
| `version` | `string (<= 40)` | 是 | 写入后的版本 |
| `back` | `string (<= 5000000)` | 是 | 撤回所需的修改 |
| `rawBack` | `string (<= 1000000)` | 否 | 撤销时使用的原始换行符；逆向修改的 JSON 超过 1,000,000 个字符时省略。 |
| `state` | `enum: meant \| pending \| saved` | 是 | 写到哪一步 |

#### 返回

无返回值。
