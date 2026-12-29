# AlphainO (`alphaino`)

[English](alphaino.md) | 简体中文 | [参考索引](README.zh-CN.md)

Orbit 自带的 Agent：读取提问处的内容，经所选模型写出回答。

| 属性 | 值 |
| --- | --- |
| 模块 | `alphaino` |
| 依赖 | [`context`](context.zh-CN.md)、[`logs`](logs.zh-CN.md)、[`model`](model.zh-CN.md)、[`ops`](ops.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 12 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `alphaino.open` | 打开 AlphainO | — | `alphaino.open` | — |
| `alphaino.open-new` | 就这里问 AlphainO | — | `alphaino.open-new` | 打开笔记时 |

## 设置

### 回答详略程度 (`alphaino.answer-length`)

为 AlphainO 设定默认回答长度（按需要、简短或详细）。若单次提问中明确指定了篇幅要求，以提问中的要求为准。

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

### 按回车键发送 (`alphaino.enter-sends`)

开启后按回车发送、Shift 加回车换行，关闭后用 Mod 加回车发送；触屏键盘上的回车始终换行。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 在这台设备的对话中，按回车发送消息。 |
| `false` | 在这台设备的对话中，按回车换行。 |

### 给 AlphainO 的说明 (`alphaino.instructions`)

AlphainO 每次回答你之前都会先读这段说明，例如使用哪种语言、先说什么。说明只用于你自己的对话，不会发送到共享对话。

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

## 操作

### 把回答写进对话 (`alphaino.add-answer`)

写下一个请求的回答，只写一次；对话和问题由请求决定。只有处理它的运行可以写。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.live-answer` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求 |
| `words` | `string (<= 1000000)` | 是 | 内容，Markdown |
| `whole` | `boolean` | 是 | 是否写完 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `turn` | `key(turn)` | 是 | — |
| `already` | `boolean` | 是 | 之前已写入 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `deleted` | 这段对话已删除，没有写入；你的文字还在 |
| `empty` | 还没有写内容 |
| `not-yours` | 只有处理这个请求的运行可以写它的回答 |
| `over` | 请求已撤回或已过期 |
| `secret` | 回答中可能包含密钥或登录凭据，未写入团队对话。 |

### 清除下一个问题的附件和选项 (`alphaino.clear-next`)

清除这台设备上这次发送用过的内容，不改动后来加上的内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.attach` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `string (<= 80)` | 是 | 哪段对话，或 new |
| `after` | `string (<= 80) \| null` | 否 | 只撤销这次修改 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `back` | `object` | 是 | — |

### 把问题写进对话 (`alphaino.create-question`)

不指定 chat 时新建对话。默认私密；只有本人提供 share 发送编号才会写入团队对话。此操作本身不会请求 Agent。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `share` | `string (<= 240)` | 否 | 仅限新发的团队消息：用同一个发送编号重试，其他人可阅读问题和回答 |
| `turn` | `key(turn)` | 否 | 新问题的编号，由发送的键得出；不写则自动生成 |
| `chat` | `key(chat)` | 否 | 哪段对话 |
| `words` | `string (<= 1000000)` | 是 | 内容，Markdown |
| `names` | `array<object> (<= 10000)` | 否 | — |
| `about` | `array<object> (<= 1000)` | 否 | — |
| `files` | `array<object> (<= 20)` | 否 | 从仓库外带进来的文件 |
| `model` | `string (<= 400)` | 否 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80)` | 否 | 思考档位，必须是这个模型提供的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | 是 | — |
| `turn` | `key(turn)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `audience` | 团队对话只能由发起人发送纯文字。私密内容、附件和密钥不能共享。 |
| `deleted` | 这段对话已删除，没有写入；你的文字还在 |
| `empty` | 还没有写内容 |
| `taken` | 这个编号下已有另一条内容，这次没有写入；你的文字还在 |

#### 示例

```json
{
  "input": {
    "words": "What does this note leave open?"
  }
}
```

### 删除对话 (`alphaino.delete-chat`)

在你的所有设备上隐藏一段对话，可以恢复；文字仍留在你的记录文件中。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | 是 | 哪段对话 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `at-work` | AlphainO 还在这段对话里工作，请先停止 |

#### 示例

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### 读取对话 (`alphaino.get-chat`)

给出放得下的最近几条，按阅读顺序排列；left 说明还有多少条更早的。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | 是 | 哪段对话 |
| `before` | `key(turn)` | 否 | 只要这一条之前的 |
| `budget` | `integer (200..1000000)` | 否 | 最多多少字，默认 12000 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | `string (<= 200)` | 是 | 对话的标题 |
| `about` | `array<object> (<= 1000) \| null` | 是 | — |
| `model` | `string (<= 400) \| null` | 是 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80) \| null` | 是 | 思考档位，必须是这个模型提供的 |
| `turns` | `array<object> (<= 10000)` | 是 | — |
| `left` | `integer (0..1000000)` | 是 | — |

#### 示例

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### 查看回答的依据 (`alphaino.get-sources`)

列出回答时读到的内容，以及之后有没有改过。你现在不能查看的来源不给出标题和位置。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.answer-sources` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `sources` | `array<object> (<= 1000)` | 是 | — |
| `left` | `integer (0..1000000)` | 是 | — |
| `earlier` | `integer (0..1000000)` | 是 | — |

#### 示例

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### 记下读到的内容 (`alphaino.keep-reading`)

只由 Orbit 自己记录：写入回答之前，记下交给模型的来源和版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.answer-sources` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | 哪一个请求 |
| `sources` | `array<object> (<= 1000)` | 是 | — |
| `left` | `integer (0..1000000)` | 是 | — |
| `earlier` | `integer (0..1000000)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 自己可以这样记录 |

### 列出对话 (`alphaino.list-chats`)

按最近一次问答排列，可用标题里的字查找。正文里的字由搜索查找。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 200)` | 否 | 标题里的字 |
| `limit` | `integer (1..200)` | 否 | 最多几段 |
| `after` | `string (<= 400)` | 否 | 上一次回答中的 next |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chats` | `array<object> (<= 200)` | 是 | — |
| `next` | `string (<= 400) \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "words": "harbour"
  }
}
```

### 打开 AlphainO (`alphaino.open`)

在笔记旁打开一段对话，可以停在其中一条；不写就是上一次的对话。什么都不写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | 否 | 哪段对话 |
| `turn` | `key(turn)` | 否 | 哪一条问或答 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### 就这里问 AlphainO (`alphaino.open-new`)

打开一段新对话：选中了文字就关于它，否则关于这篇笔记，也可以直接给出内容和写好的问题。问题只放进输入框，由本人看过再发送；已有的草稿保留在前面。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 否 | 哪篇笔记 |
| `about` | `array<object> (<= 1000)` | 否 | — |
| `words` | `string (<= 20000)` | 否 | 写好的问题，等本人发送 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### 恢复对话 (`alphaino.restore-chat`)

让删除的对话连同其中的问与答回来。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.chat-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | 是 | 哪段对话 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-deleted` | 这段对话没有被删除 |

#### 示例

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### 把问题发给模型 (`alphaino.send-question`)

只由处理请求的运行自己调用：把本人确认过的问题和要读的内容交给所选模型，每次运行只发一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `workers` |
| 所属功能 | `alphaino.program` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `request` | `key(request)` | 是 | — |
| `run` | `key(run)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `over` | 请求已撤回或已过期 |

### 记下要带上的内容 (`alphaino.set-next`)

在这台设备上记下下一个问题会带上的段落和文件，以及新对话所选的模型。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.attach` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `string (<= 80)` | 是 | 哪段对话，或 new |
| `about` | `array<object> (<= 1000)` | 是 | — |
| `files` | `array<object> (<= 20)` | 是 | 从仓库外带进来的文件 |
| `model` | `string (<= 400) \| null` | 否 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80) \| null` | 否 | 思考档位，必须是这个模型提供的 |
| `after` | `string (<= 80) \| null` | 否 | 只撤销这次修改 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `back` | `object` | 是 | — |

### 撤销一个回答带来的全部修改 (`alphaino.undo-run`)

从最后一项开始，逐项撤销仍保持原样的修改，并说明哪些没有撤销、为什么；again 为 true 时重新做一遍刚撤销的修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `alphaino.undo-run` |

#### 输入

`object`

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `back` | `integer (0..10000)` | 是 | — |
| `stayed` | `array<object> (<= 10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-plan` | 这台设备上没有这组修改 |

#### 示例

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### 修改对话的标题或模型 (`alphaino.update-chat`)

改标题，或为之后的问题换模型和思考档位；null 表示按这台设备的设置。已有的回答不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `alphaino.model-choice` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | 是 | 哪段对话 |
| `title` | `string (<= 200)` | 否 | 对话的标题 |
| `model` | `string (<= 400) \| null` | 否 | 哪个模型，如 anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80) \| null` | 否 | 思考档位，必须是这个模型提供的 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 标题不能为空 |

#### 示例

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p",
    "title": "Tides of the harbour"
  }
}
```
