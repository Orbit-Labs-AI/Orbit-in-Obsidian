# 评论 (`comment`)

[English](comment.md) | 简体中文 | [参考索引](README.zh-CN.md)

保存对笔记、块、原文或多篇笔记的讨论。

| 属性 | 值 |
| --- | --- |
| 模块 | `comment` |
| 依赖 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 24 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `comment.create-on-block` | 评论一个段落、表格或图片 | — | — | — |
| `comment.open` | 在侧边栏中打开评论 | — | — | — |
| `comment.open-new` | 评论选中的文字或整篇笔记 | `Mod+Shift+M` | `comment.open-new` | 打开笔记时 |
| `comment.toggle-margin` | 显示或收起正文旁边的评论 | — | — | — |

## 设置

### 不用时自动收起评论 (`comment.auto-collapse-margin`)

收起后留下细小的标记，按一下就展开。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 正文旁边的评论不用时自动收起。 |
| `false` | 正文旁边的评论一直展开。 |

### 在页边显示评论 (`comment.show-in-margin`)

侧边栏里始终能看到全部评论。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 评论显示在正文旁边。 |
| `false` | 评论只显示在侧边栏里。 |

### 也显示已解决的讨论 (`comment.show-resolved`)

正文里的标记和页边都包括已解决的讨论。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 正文里和页边也显示已解决的讨论。 |
| `false` | 正文里和页边不显示已解决的讨论。 |

## 操作

### 补充原文 (`comment.add-passage`)

让讨论再指向同一篇笔记里的一处或几处原文；已有的原文不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |
| `on` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-passage` | 所选的原文已不在这台设备上，请重新选择 |
| `other-note` | 一段讨论里的原文都要在同一篇笔记里 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `stale` | 笔记已变，请重新读取 |
| `too-many` | 一段讨论最多指向 20 处原文 |
| `unproven` | 这个位置已不能确定，请重新选择 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p",
    "on": {
      "passages": [
        {
          "at": "file:k7m2q9xd4p/p/k3f9x2ab",
          "since": "a1b2c3d4e5"
        }
      ]
    }
  }
}
```

### 写评论 (`comment.create`)

对一处或几处原文、整篇笔记或一个条目开始一段讨论。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `on` | `object` | 是 | — |
| `text` | `string (<= 20000)` | 是 | 评论的内容，Markdown |
| `names` | `array<object> (<= 100)` | 否 | 文字中点到的人、Agent、笔记和条目；粘贴的名字不算 |
| `comment` | `key(comment)` | 否 | 新评论的编号：sourceOf("comment", 发送的键或 <请求>/reply)；不写则自动生成 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |
| `comment` | `key(comment)` | 是 | 哪条评论 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 还没有写内容 |
| `no-passage` | 所选的原文已不在这台设备上，请重新选择 |
| `other-note` | 一段讨论里的原文都要在同一篇笔记里 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `stale` | 笔记已变，请重新读取 |
| `taken` | 这个编号下已有另一条评论，这次没有写入；你的文字还在 |
| `too-many` | 一段讨论最多指向 20 处原文 |
| `unproven` | 这个位置已不能确定，请重新选择 |

#### 示例

```json
{
  "input": {
    "on": {
      "item": "file:k7m2q9xd4p"
    },
    "text": "Check the fee table before Friday."
  }
}
```

### 删除评论 (`comment.delete`)

所有设备上都会隐藏，文字仍保留在记录中。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | 是 | 哪条评论 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-yours` | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `old-record` | 旧版本的评论记录目前还不能删除或恢复 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `unknown-author` | 作者不明的评论目前还不能删除或恢复 |

#### 示例

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p"
  }
}
```

### 删除整段讨论 (`comment.delete-thread`)

所有设备上都会隐藏，文字仍保留在记录中。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-yours` | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `old-record` | 旧版本的评论记录目前还不能删除或恢复 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `unknown-author` | 作者不明的评论目前还不能删除或恢复 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### 随原文移动讨论 (`comment.follow-move`)

仅按已核实的笔记移动更新位置，不发通知。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(move)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `count` | `integer (0..100000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-prepared` | 没有可核实的移动记录。 |

### 放下未使用的选区 (`comment.forget-selection`)

只移除本机上没有草稿的选区。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.drafts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `selection` | `key(selection)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `person-only` | 窗口中的选择只由人来定 |

### 读取讨论 (`comment.get`)

给出所指的原文（评论时读到的和现在的）和全部评论：作者、回复了哪一条、说的是哪处原文、revision。读不到的评论会注明原因，不会显示为空。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.agent-read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |
| `after` | `string (<= 400)` | 否 | 上一次回答的 more |
| `most` | `integer (1..200)` | 否 | 最多几条评论；不写则为 100 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |
| `on` | `string (<= 400)` | 是 | 笔记或条目的编号 |
| `title` | `string (<= 1000)` | 是 | 它现在的名称 |
| `path` | `string (<= 1100) \| null` | 是 | 笔记现在的路径 |
| `is` | `enum: here \| deleted \| on-its-way \| unknown` | 是 | — |
| `state` | `enum: open \| resolved \| resolved-unseen` | 是 | — |
| `resolved` | `object \| null` | 是 | — |
| `passages` | `array<object> (<= 20)` | 是 | 所指的原文；整篇笔记或条目没有 |
| `revision` | `string (<= 400)` | 是 | 写入时作为 expect 传回 |
| `comments` | `array<object> (<= 200)` | 是 | — |
| `all` | `integer (0..100000)` | 是 | — |
| `more` | `string (<= 400) \| null` | 是 | 还有时，作为 after 再次调用 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `deleted` | 已删除 |
| `missing` | 找不到这段讨论 |
| `stale` | 翻页位置已失效，请不带 after 从头重新获取。 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### 从旧版存储接管：评论 (`comment.import-comments`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `comment.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：评论 (`comment.import-comments-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `comment.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 从旧版存储接管：讨论 (`comment.import-threads`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `comment.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：讨论 (`comment.import-threads-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `comment.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 列出讨论 (`comment.list`)

按笔记或条目、状态、参与者和文字列出讨论，最近有评论的在前；不包括已删除的。每段给出第一条、最后一条和 revision，全文用 comment.get 读取。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.agent-read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `on` | `array<string (<= 1100)> (<= 100)` | 否 | 哪些笔记或条目：笔记的路径或持久编号（file:…），或条目，例如 task:…；改名前的路径也认。不写则为全部 |
| `state` | `enum: open \| resolved \| all` | 否 | 哪种状态；不写则为未解决 |
| `with` | `enum: me \| agents` | 否 | 有谁参与 |
| `person` | `string (<= 80)` | 否 | 有哪位成员参与；个人空间里不用 |
| `words` | `string (<= 200)` | 否 | 评论、原文或名称里的文字 |
| `lost` | `boolean` | 否 | 只列没有找到原文的 |
| `since` | `date-time` | 否 | 从什么时候起有新的评论 |
| `after` | `string (<= 400)` | 否 | 上一次回答的 more |
| `most` | `integer (1..100)` | 否 | 最多几段；不写则为 50 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `threads` | `array<object> (<= 100)` | 是 | — |
| `all` | `integer (0..10000000)` | 是 | 一共多少段 |
| `more` | `string (<= 400) \| null` | 是 | 还有时，作为 after 再次调用 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `stale` | 翻页位置已失效，请不带 after 从头重新获取。 |

#### 示例

```json
{
  "input": {
    "on": [
      "Projects/Delta.md"
    ],
    "state": "open"
  }
}
```

### 打开讨论 (`comment.open`)

打开讨论所在的笔记或条目，停在这段讨论或其中一条评论。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.jump` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |
| `comment` | `key(comment)` | 否 | 哪条评论 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `other-thread` | 这条评论不在这段讨论里 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### 评论选中的文字或整篇笔记 (`comment.open-new`)

打开撰写框：选中了文字就评论它，否则评论整篇笔记；此时还没有写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `on` | `string (<= 400)` | 否 | 整篇笔记或条目；不写则用当前的选择 |
| `selection` | `key(selection)` | 否 | 已有选段草稿的编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `needs-key` | 请先以 Agent 自己的身份登记笔记，再打开评论。 |
| `no-note` | 先打开一篇笔记 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |

#### 示例

```json
{
  "input": {
    "on": "file:k7m2q9xd4p"
  }
}
```

### 重新打开讨论 (`comment.reopen`)

让已解决的讨论继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.resolve` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### 回复 (`comment.reply`)

在讨论中作答；已解决的讨论会重新打开。要避免漏看新回复，把 comment.get 给出的 revision 作为 expect 传入。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.reply` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |
| `after` | `key(comment)` | 否 | 回复哪一条；不写则接在讨论后面 |
| `about` | `key(anchor)` | 否 | 说的是讨论中的哪处原文；不写则是整段讨论 |
| `text` | `string (<= 20000)` | 是 | 评论的内容，Markdown |
| `names` | `array<object> (<= 100)` | 否 | 文字中点到的人、Agent、笔记和条目；粘贴的名字不算 |
| `comment` | `key(comment)` | 否 | 新评论的编号：sourceOf("comment", 发送的键或 <请求>/reply)；不写则自动生成 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | 是 | 哪条评论 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 还没有写内容 |
| `other-passage` | 这段讨论没有指向这处原文 |
| `other-thread` | 这条评论不在这段讨论里 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `taken` | 这个编号下已有另一条评论，这次没有写入；你的文字还在 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p",
    "text": "Confirmed against the latest sheet."
  }
}
```

### 解决讨论 (`comment.resolve`)

把读过的讨论关上；你没看到的回复会让它重新打开。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.resolve` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### 恢复评论 (`comment.restore`)

让删除的评论回到原来的位置。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | 是 | 哪条评论 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-yours` | 只有写评论的人或其 Agent 的主人可以删除或恢复 |
| `old-record` | 旧版本的评论记录目前还不能删除或恢复 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |
| `unknown-author` | 作者不明的评论目前还不能删除或恢复 |

#### 示例

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p"
  }
}
```

### 恢复整段讨论 (`comment.restore-thread`)

让删除的讨论和其中的回复回来。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.delete` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | 是 | 哪段讨论 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |

#### 示例

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### 记住所选的原文 (`comment.set-selection`)

由 Orbit 自己调用，只留在本机，重启后草稿仍指向当时读到的文字。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `comment.drafts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `selection` | `key(selection)` | 否 | — |
| `file` | `key(file)` | 是 | — |
| `reads` | `array<object> (<= 20)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `selection` | `key(selection)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-passage` | 所选的原文已不在这台设备上，请重新选择 |
| `other-note` | 一段讨论里的原文都要在同一篇笔记里 |
| `person-only` | 窗口中的选择只由人来定 |
| `private` | 无法确认这段讨论的共享范围。请检查笔记和共享设置，再试一次。 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `comment.agent-read` | 让 Agent 读取讨论 | `comment.get`、`comment.list` | 给出所指的原文（评论时读到的和现在的）和全部评论：作者、回复了哪一条、说的是哪处原文、revision。读不到的评论会注明原因，不会显示为空。 按笔记或条目、状态、参与者和文字列出讨论，最近有评论的在前；不包括已删除的。每段给出第一条、最后一条和 revision，全文用 comment.get 读取。 |
