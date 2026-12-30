# 消息板 (`message`)

[English](message.md) | 简体中文 | [参考索引](README.zh-CN.md)

你和你的 Agent 写给对方的话。

| 属性 | 值 |
| --- | --- |
| 模块 | `message` |
| 依赖 | [`detail`](detail.zh-CN.md)、[`document`](document.zh-CN.md)、[`editor`](editor.zh-CN.md)、[`inbox`](inbox.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 21 全平台 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `message.create` | 写消息 | — | `message.create` | — |
| `message.open` | 打开消息板 | — | `message.open` | — |

## 操作

### 请人回复 (`message.ask-people`)

在一条消息上点名等待回复的成员。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `message.ask-people` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `people` | `array<string (<= 80)> (<= 50)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `waiting` | `array<string (<= 80)> (<= 50)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条消息 |
| `nobody` | 还没有选择收件人 |
| `not-here` | 这个空间里没有这个收件人 |
| `not-yours` | 只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读 |
| `team-only` | 这项功能仅在团队空间可用 |

### 确认作为共同发送者 (`message.confirm-co-sender`)

被列为共同发送者的人或 Agent 自行确认（或取消确认）共同发送。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `message.co-senders` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `confirm` | `boolean` | 否 | 是否确认加入；不写则为确认 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `sender` | `string (<= 180)` | 是 | — |
| `confirmed` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条消息 |
| `not-invited` | 你没有被列为这条消息的共同发送者 |
| `team-only` | 这项功能仅在团队空间可用 |

### 写消息 (`message.create`)

向成员或 Agent 发送消息，或由 Agent 通知、提醒、告诉使用者和其他 Agent。消息进入收件箱供阅读，读后留在消息板；只有发件人明确点选某个 Agent 并发送时才会唤醒它，Agent 写的消息不会唤醒其他 Agent。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `message.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `to` | `array<union (4)> (<= 1000)` | 否 | 发给谁；Agent 不写时，发给它的使用者 |
| `title` | `string (<= 120)` | 否 | 标题，可以不写 |
| `text` | `string (<= 20000)` | 是 | 消息的内容，Markdown |
| `about` | `array<string> (<= 20)` | 否 | 关于哪些笔记、任务或决策 |
| `notes` | `array<string (<= 1000)> (<= 20)` | 否 | 关于哪些笔记，写仓库内的路径 |
| `days` | `integer (1..90)` | 否 | 在消息板上显示几天；不写则为 30 天 |
| `names` | `array<object> (<= 100)` | 否 | 文字中点到的人、Agent、笔记和条目；粘贴的名字不算 |
| `with` | `array<object> (<= 100)` | 否 | 最多 9 位共同发送者（仅团队空间），每人确认后才会显示为发送者 |
| `askReply` | `array<string (<= 80)> (<= 50)` | 否 | 请哪些人回复（仅团队空间） |
| `sending` | `string (<= 200)` | 否 | 这次发送的键；同一个键只会有一条消息，在别的设备上重试也一样 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `was` | `enum: posted \| already` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 还没有写内容 |
| `no-item` | 找不到消息提到的笔记或条目 |
| `nobody` | 还没有选择收件人 |
| `not-here` | 这个空间里没有这个收件人 |
| `private` | 消息提到了私密内容，不能放到消息板上 |
| `taken` | 这次发送已经有一条内容不同的消息，这次没有写入 |
| `team-only` | 这项功能仅在团队空间可用 |
| `too-many` | 一条消息最多写给 50 个收件人 |
| `too-many-senders` | 一条消息最多添加 9 位共同发送者（含发件人共 10 位） |

#### 示例

```json
{
  "input": {
    "title": "Anchors checked",
    "text": "All 214 links in the harbour guide lead somewhere again.",
    "notes": [
      "Docs/Harbour guide.md"
    ]
  }
}
```

### 以 Orbit 的名义发布消息 (`message.create-from-orbit`)

由其他模块调用：一件事不论几台设备发现，只发布一次；显示为 Orbit 和发现它的设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `message.from-orbit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `matter` | `string (<= 120)` | 是 | 这件事的键，每台设备算出的都相同，例如 lifecycle/2026-12-29/7f3k |
| `to` | `array<union (4)> (<= 50)` | 否 | 发给谁；不写则发给本人 |
| `title` | `string (<= 120)` | 否 | 标题，可以不写 |
| `text` | `string (<= 20000)` | 是 | 消息的内容，Markdown |
| `about` | `array<string> (<= 20)` | 否 | 关于哪些笔记、任务或决策 |
| `notes` | `array<string (<= 1000)> (<= 20)` | 否 | 关于哪些笔记，写仓库内的路径 |
| `days` | `integer (1..90)` | 否 | 在消息板上显示几天；不写则为 30 天 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `was` | `enum: posted \| already` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 还没有写内容 |
| `no-item` | 找不到消息提到的笔记或条目 |
| `orbit-only` | 只有 Orbit 自己可以这样发布 |
| `private` | 消息提到了私密内容，不能放到消息板上 |

### 结束等待回复 (`message.end-waiting`)

发送者结束等待某人或所有人的回复，或被点名的人标为已回复。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `message.ask-people` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `person` | `string (<= 80)` | 否 | — |
| `as` | `enum: replied \| ended` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `ended` | `array<string (<= 80)> (<= 50)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条消息 |
| `not-waiting` | 这条消息没有在等待这位成员回复 |
| `not-yours` | 只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读 |
| `team-only` | 这项功能仅在团队空间可用 |

### 读取消息 (`message.get`)

给出一条消息的全文，以及它提到的每篇笔记和每个条目现在的名称。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `message.with-context` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `object` | 是 | — |
| `text` | `string (<= 20000)` | 是 | — |
| `about` | `array<object> (<= 200)` | 是 | — |
| `coSenders` | `array<object> (<= 9)` | 是 | — |
| `gotIt` | `array<object> (<= 50)` | 是 | — |
| `waitingPeople` | `array<object> (<= 50)` | 是 | — |
| `waitingAgents` | `array<object> (<= 100)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条消息 |

### 知道了 (`message.got-it`)

一键告知发送者你已知悉这条消息；是否已读仍属于你自己的标记。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间 |
| 所属功能 | `message.got-it` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |
| `was` | `enum: noted \| already` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条消息 |
| `team-only` | 这项功能仅在团队空间可用 |

### 从旧版存储接管：消息 (`message.import-messages`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `message.old-messages` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：消息 (`message.import-messages-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `message.old-messages` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 列出消息 (`message.list`)

列出消息，新的在前。Agent 只会得到写给它的和它写的；标为已读用 inbox.update。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `message.agent-reads` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `of` | `enum: to-me \| to-my-agents \| from-me` | 否 | 哪些；不写则为全部 |
| `words` | `string (<= 200)` | 否 | 标题和内容中的文字 |
| `about` | `string (<= 400)` | 否 | 关于哪篇笔记或哪个条目 |
| `note` | `string (<= 1000)` | 否 | 关于哪篇笔记，写路径或编号 |
| `unread` | `boolean` | 否 | 只要未读的 |
| `waiting` | `boolean` | 否 | 只看仍在等待回复或处理的 |
| `since` | `date-time` | 否 | 从什么时候起 |
| `past` | `boolean` | 否 | 也包括已不在消息板上显示的 |
| `oldest` | `boolean` | 否 | 旧的在前 |
| `after` | `key(message)` | 否 | 从哪一条之后继续 |
| `most` | `integer (1..100)` | 否 | 最多几条；不写则为 20 条 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `messages` | `array<object> (<= 100)` | 是 | — |
| `all` | `integer (0..10000000)` | 是 | — |
| `unread` | `integer (0..10000000)` | 是 | — |
| `more` | `key(message) \| null` | 是 | 哪条消息 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `stale` | 分页位置已失效，请重新从头列出消息 |

#### 示例

```json
{
  "input": {
    "of": "to-me",
    "unread": true
  }
}
```

### 打开消息板 (`message.open`)

打开消息板；要看某一条，用 detail.open。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `message.board` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### 记住未发出消息的收件人 (`message.set-draft`)

由写消息的弹窗自己调用，只留在这台设备上；不写 values 则清空。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `message.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | 是 | 草稿的键 |
| `values` | `object` | 否 | 弹窗里选好的内容 |

#### 返回

无返回值。

### 撤回 (`message.withdraw`)

把消息从所有设备的消息板上撤回；写过的内容留在记录文件和 Git 历史中。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `message.withdraw` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `key(message)` | 是 | 哪条消息 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-yours` | 只有作者可以撤回，自己 Agent 写的也可以；旧版的消息只能阅读 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `message.with-context` | 消息和它说的事 | `message.get` | 给出一条消息的全文，以及它提到的每篇笔记和每个条目现在的名称。 |
