# 记忆 (`memory`)

[English](memory.md) | 简体中文 | [参考索引](README.zh-CN.md)

记住关于人、项目、时间和其他方面值得知道的事，每条都有来源，提问时交给你的 Agent。

| 属性 | 值 |
| --- | --- |
| 模块 | `memory` |
| 依赖 | [`detail`](detail.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 15 全平台 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `memory.create` | 新建记忆 | — | `detail.open-new` | — |
| `memory.open` | 打开记忆 | — | `memory.open` | — |
| `memory.open-new` | 记住这个 | — | `memory.open-new` | 打开笔记时 |

## 设置

### 提问时带上相关记忆 (`memory.along`)

向 Agent 提问时，带上几条相关的记忆；回答下方会列出用到了哪些。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 提问时带上相关记忆。 |
| `false` | 提问时不带记忆。 |

### 让 Agent 自动记忆 (`memory.by-itself`)

回答你的问题时，Agent 会记下以后还用得上的事，只有你能看到；回答下方会说明，随时可以撤销。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | Agent 会自动记下以后用得上的事。 |
| `false` | Agent 不自动记忆。 |

### 一次最多带上几条记忆 (`memory.most-along`)

设置一次提问最多附带的记忆条数。条数越多，内容越完整，费用也越高。

| 属性 | 值 |
| --- | --- |
| 默认值 | `12` |
| 类型与范围 | `integer (1..40)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `12` | 一次提问最多带上12 条记忆。 |

## 操作

### 查看会一起忘掉什么 (`memory.check-forget`)

列出这些记忆和由它们总结出来的全部记忆；什么都不改。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.forget` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | 是 | 哪些记忆 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `goes` | `array<object> (<= 500)` | 是 | — |
| `stays` | `array<object> (<= 500)` | 是 | 由它总结、但属于别人的：留下并加上标记 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `too-many` | 派生的记忆太多。请先选中其中一部分总结，分次忘掉。 |

#### 示例

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ]
  }
}
```

### 确认仍然成立 (`memory.confirm`)

来源改过或不在了，但内容仍然对时使用：记下那里现在的原话，标记随之消失。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.sources` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | 是 | 哪些记忆 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `forgotten` | 本人撤销过它，或让它被忘掉了 |
| `private-source` | 共享的记忆只能引用大家都能看到的来源。 |
| `secret` | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `two-versions` | 这条记忆有两个版本，请先选定一个 |

#### 示例

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ]
  }
}
```

### 写下一条记忆 (`memory.create`)

记下一件以后还用得上的事，只有本人能看到；同一句话不会记两遍。Agent 必须写明来源并照抄那里的原话；本人撤销或忘掉过的不再记，一次回答最多 5 条，一天最多 20 条。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string (<= 300)` | 是 | 一件事，用一两句完整的话写清楚 |
| `details` | `string (<= 4000)` | 否 | 更多说明，Markdown；总结写在这里 |
| `about` | `array<string (<= 120)> (<= 8)` | 否 | 归在哪里 |
| `since` | `date` | 否 | 从哪天起成立；不知道就不写 |
| `until` | `date` | 否 | 到哪天为止，含当天 |
| `sources` | `array<object> (<= 20)` | 否 | 来源 |
| `always` | `boolean` | 否 | 只要问到它所归的人或事就一定带上；没有归类的，每次提问都带上 |
| `shared` | `boolean` | 否 | 让这个工作空间里的每个人都能看到；不写就只有本人 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | — |
| `already` | `boolean` | 是 | 之前已经记下，这次什么都没改 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `alone` | 这个工作空间里只有你一个人，没有人可以共享 |
| `backwards` | 结束的日子不能早于开始的日子 |
| `empty` | 请写下要记住的事 |
| `enough` | 这次回答或者今天已经记下够多了 |
| `forgotten` | 本人撤销过它，或让它被忘掉了 |
| `no-name` | 请写下归在哪里 |
| `no-person` | 找不到这个人。没有账号的人写成 people/名字 |
| `no-project` | 找不到这个项目 |
| `no-source` | 请写明来源，并照抄那里的原话 |
| `no-time` | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `not-asked` | 这是别人提的问题，不往本人的记忆里写 |
| `not-there` | 来源那里没有这些原话 |
| `not-wanted` | 本人关闭了 Agent 自动记忆。可以把这句话告诉他，由他自己记下 |
| `own-act` | 共享由本人来做 |
| `private-source` | 共享的记忆只能引用大家都能看到的来源。 |
| `secret` | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |

#### 示例

```json
{
  "input": {
    "text": "Lin is away until 4 January.",
    "about": [
      "people/Lin"
    ],
    "until": "2027-01-04",
    "sources": [
      {
        "at": "comment:72a294ccff2e740bb22a",
        "title": "Comment on Harbour plan",
        "words": "I'm away until the 4th"
      }
    ]
  }
}
```

### 移走已换地方的一份 (`memory.end-copy`)

由共享和收回自己调用：另一份确实已经写好，才移走这一份。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `memory.share` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | 哪一条记忆 |
| `copy` | `key(memory)` | 是 | 已经写好的另一份 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-moved` | 另一份还没有写好，这一份先留着 |

#### 示例

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "copy": "memory:t4w8zc2n6h"
  }
}
```

### 忘掉 (`memory.forget`)

移走 memory.check-forget 的 goes 列出的全部记忆，调用时带上每一条的 revision；Agent 以后不会再记下它们。做不到的地方（Git 历史、离线的设备、备份）由界面说明。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `memory.forget` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | 是 | 哪些记忆 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `more` | 又有记忆是由它总结出来的，请重新看过再忘掉 |
| `not-author` | 只有作者本人可以忘掉、合并或收回共享记忆。 |
| `not-several` | 请选两条以上，并且都是只给自己的，或都是共享的 |
| `too-many` | 派生的记忆太多。请先选中其中一部分总结，分次忘掉。 |

#### 示例

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ]
  }
}
```

### 读取一条记忆 (`memory.get`)

给出一条记忆的全部内容和说明、之前与之后的情况，以及由它总结出来的记忆。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.look-up` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | 哪一条记忆 |
| `on` | `date` | 否 | 按哪一天算是否成立；不写就是今天 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | — |
| `revision` | `string (<= 20000)` | 是 | — |
| `text` | `string (<= 300)` | 是 | 一件事，用一两句完整的话写清楚 |
| `about` | `array<object> (<= 8)` | 是 | — |
| `since` | `date \| null` | 是 | 从哪天起成立；不知道就不写 |
| `until` | `date \| null` | 是 | 到哪天为止，含当天 |
| `holds` | `boolean` | 是 | 这一天成立 |
| `always` | `boolean` | 是 | 只要问到它所归的人或事就一定带上；没有归类的，每次提问都带上 |
| `shared` | `boolean` | 是 | 工作空间里的人都能看到 |
| `lent` | `boolean` | 是 | 也可以用在别人能看到的回答里 |
| `by` | `string (<= 80) \| null` | 是 | 谁记下的 |
| `agent` | `boolean` | 是 | 由 Agent 记下，不是本人写的 |
| `at` | `string (<= 40) \| null` | 是 | 什么时候记下的 |
| `sources` | `array<object> (<= 20)` | 是 | — |
| `look` | `boolean` | 是 | 来源改过或不在了，需要看一眼 |
| `more` | `boolean` | 是 | 还有说明没有放在这里；要读或要替换它，先用 memory.get |
| `details` | `string (<= 4000)` | 是 | 更多说明，Markdown；总结写在这里 |
| `detailsDigest` | `string (<= 40)` | 是 | memory.get 给出的 detailsDigest，说明全文已经读过 |
| `before` | `array<object> (<= 20)` | 是 | — |
| `next` | `array<key(memory)> (<= 20)` | 是 | 之后的情况 |
| `after` | `array<key(memory)> (<= 500)` | 是 | 由它总结出来的 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这条记忆 |

#### 示例

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p"
  }
}
```

### 允许用在别人能看到的回答里 (`memory.lend`)

记忆仍然只有本人能看到，但在共享的笔记和评论里提问时，Agent 也可以用它；随时可以收回。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间 |
| 所属功能 | `memory.lend` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | 是 | 哪些记忆 |
| `lent` | `boolean` | 是 | 也可以用在别人能看到的回答里 |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ],
    "lent": true
  }
}
```

### 查阅记忆 (`memory.list`)

按文字、归类和日期查找记忆，每条带有来源、起止日期和记下它的人；先是总结，再是一定带上的，然后新的在前。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.look-up` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | 否 | 内容、归类或来源里的文字 |
| `about` | `string (<= 120)` | 否 | 归在哪里：person:编号 是成员，person:me 是本人；project:编号 是项目；people/名字 是没有账号的人；time/2026-12、time/2026-W52 或 time/2026-12-29 是一段时间；其余是自己的维度，如 供应商 或 供应商/北方印刷 |
| `on` | `date` | 否 | 按哪一天算是否成立；不写就是今天 |
| `only` | `enum: holds \| ended \| coming \| look \| agents \| all` | 否 | 不写就是当天成立的 |
| `scope` | `enum: mine \| shared` | 否 | — |
| `limit` | `integer (1..200)` | 否 | 最多几条，默认 50 |
| `after` | `string (<= 400)` | 否 | 上一次回答中的 more |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | 是 | — |
| `more` | `string (<= 400) \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "about": "people/Lin"
  }
}
```

### 找出与提问相关的记忆 (`memory.list-fitting`)

只在本机按规则挑选，不调用模型：先是一定带上的，再是同一项目、同一个人、同一位置的，最后是文字相近的。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.along` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 20000)` | 是 | 提问的文字 |
| `chosen` | `array<string> (<= 1000)` | 否 | 只按指定的顺序取这些记忆，不再自动匹配 |
| `near` | `array<string (<= 2000)> (<= 200)` | 是 | 为它读取的位置和条目，以及提到的人，如 project:编号、person:编号 |
| `on` | `date` | 否 | 按哪一天算是否成立；不写就是今天 |
| `most` | `integer (1..40)` | 否 | 最多几条，默认 12 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 40)` | 是 | — |
| `left` | `integer (0..1000000)` | 是 | 也相关、但没有放下的有几条 |

#### 示例

```json
{
  "input": {
    "words": "Who prints the labels for Atlas?",
    "near": [
      "project:p4h8rs2k"
    ]
  }
}
```

### 查看记忆涉及哪些方面 (`memory.list-subjects`)

列出所有维度和其中的名字，以及各有几条；维度本身算上其中的全部，月份算上在那时开始或结束的。查阅之前先看这里，新的内容尽量归到已有的名字下。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.look-up` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `on` | `date` | 否 | 按哪一天算是否成立；不写就是今天 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `subjects` | `array<object> (<= 20000)` | 是 | — |
| `holds` | `integer (0..1000000)` | 是 | — |
| `ended` | `integer (0..1000000)` | 是 | — |
| `coming` | `integer (0..1000000)` | 是 | — |
| `look` | `integer (0..1000000)` | 是 | 来源有变化的有几条 |

#### 示例

```json
{
  "input": {}
}
```

### 合并记忆 (`memory.merge`)

把几条合成一条，留下第一条：归类、来源和说明都保留，原来的几条移走；可以撤销。调用时带上每一条看到的 revision。要另写说明，须先用 memory.get 读完每一条的说明，并交回各自的 detailsDigest。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.merge` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | 是 | 哪些记忆 |
| `text` | `string (<= 300)` | 是 | 一件事，用一两句完整的话写清楚 |
| `details` | `string (<= 4000)` | 否 | 更多说明，Markdown；总结写在这里 |
| `detailsDigests` | `array<string (<= 40)> (<= 500)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `details-changed` | 说明在读过之后又改了，请重新读一遍 |
| `empty` | 请写下要记住的事 |
| `forgotten` | 本人撤销过它，或让它被忘掉了 |
| `not-author` | 只有作者本人可以忘掉、合并或收回共享记忆。 |
| `not-several` | 请选两条以上，并且都是只给自己的，或都是共享的 |
| `secret` | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `too-much` | 合起来超过了一条记忆能放下的归类、来源或说明，请少合几条，或先用 memory.get 读完再把说明写短 |
| `two-versions` | 这条记忆有两个版本，请先选定一个 |
| `unread` | 这里有还没读过的说明。请先用 memory.get 读完，再交回它的 detailsDigest |

#### 示例

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p",
      "memory:t4w8zc2n6h"
    ],
    "text": "Lin reviews on Mondays and answers by phone."
  }
}
```

### 打开记忆 (`memory.open`)

打开记忆页面，可以停在一个人、一个项目、一段时间或自己的维度上。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.browse` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `about` | `string (<= 120)` | 否 | 归在哪里：person:编号 是成员，person:me 是本人；project:编号 是项目；people/名字 是没有账号的人；time/2026-12、time/2026-W52 或 time/2026-12-29 是一段时间；其余是自己的维度，如 供应商 或 供应商/北方印刷 |
| `only` | `enum: ended \| look \| agents` | 否 | 已经结束的、来源有变化的，或 Agent 记下的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "about": "project:p4h8rs2k"
  }
}
```

### 记住这个 (`memory.open-new`)

打开一条空白记忆，填好选中的文字和它的来源；本人看过并按下之前什么都不写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.write` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 否 | 哪篇笔记；选中了文字就取选中的 |
| `item` | `string (<= 400)` | 否 | 或哪条评论、任务、决策、消息、回答 |
| `about` | `array<string (<= 120)> (<= 8)` | 否 | 归在哪里 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `nothing` | 这里没有可以记住的文字 |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### 改维度或名字 (`memory.rename-subject`)

一次改掉所有归在这里的记忆；新名字已经存在时两处合在一起。Agent 须带上每一条看到的 revision。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.dimensions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `from` | `string (<= 120)` | 是 | 归在哪里：person:编号 是成员，person:me 是本人；project:编号 是项目；people/名字 是没有账号的人；time/2026-12、time/2026-W52 或 time/2026-12-29 是一段时间；其余是自己的维度，如 供应商 或 供应商/北方印刷 |
| `to` | `string (<= 120)` | 是 | 归在哪里：person:编号 是成员，person:me 是本人；project:编号 是项目；people/名字 是没有账号的人；time/2026-12、time/2026-W52 或 time/2026-12-29 是一段时间；其余是自己的维度，如 供应商 或 供应商/北方印刷 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `integer (0..1000000)` | 是 | 改了几条 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `names-inside` | 这个维度里还有名字，只能整个换成另一个维度 |
| `no-name` | 请写下归在哪里 |
| `no-person` | 找不到这个人。没有账号的人写成 people/名字 |
| `no-project` | 找不到这个项目 |
| `no-time` | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `own-name` | 人员、项目和时间这三个维度不能改名 |
| `own-page` | 成员和项目请在各自的页面改名 |
| `secret` | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |

#### 示例

```json
{
  "input": {
    "from": "Suppliers",
    "to": "Printers"
  }
}
```

### 记下现在的情况 (`memory.replace`)

事情变了时使用：原来的一条到前一天为止，新的一条从这一天起，不写日子就是今天；归类不写就沿用，前后都还看得到。原来就记错了用 memory.update。Agent 必须写明来源并照抄原话。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.now` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | 哪一条记忆 |
| `text` | `string (<= 300)` | 是 | 一件事，用一两句完整的话写清楚 |
| `details` | `string (<= 4000)` | 否 | 更多说明，Markdown；总结写在这里 |
| `about` | `array<string (<= 120)> (<= 8)` | 否 | 归在哪里 |
| `since` | `date` | 否 | 从哪天起成立；不知道就不写 |
| `until` | `date` | 否 | 到哪天为止，含当天 |
| `sources` | `array<object> (<= 20)` | 否 | 来源 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `backwards` | 结束的日子不能早于开始的日子 |
| `empty` | 请写下要记住的事 |
| `enough` | 这次回答或者今天已经记下够多了 |
| `forgotten` | 本人撤销过它，或让它被忘掉了 |
| `no-name` | 请写下归在哪里 |
| `no-person` | 找不到这个人。没有账号的人写成 people/名字 |
| `no-project` | 找不到这个项目 |
| `no-source` | 请写明来源，并照抄那里的原话 |
| `no-time` | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `not-asked` | 这是别人提的问题，不往本人的记忆里写 |
| `not-before` | 原来的一条在这一天或之后才开始，没有更早的情况可留。请用更正 |
| `not-there` | 来源那里没有这些原话 |
| `not-wanted` | 本人关闭了 Agent 自动记忆。可以把这句话告诉他，由他自己记下 |
| `private-source` | 共享的记忆只能引用大家都能看到的来源。 |
| `secret` | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `two-versions` | 这条记忆有两个版本，请先选定一个 |

#### 示例

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "text": "Ann leads Atlas.",
    "since": "2027-01-01"
  }
}
```

### 记下来源的状态 (`memory.set-look`)

由 Orbit 自己调用，只留在这台设备：来源的文件改过之后重新核对一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.sources` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `looks` | `array<object> (<= 500)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只能由本机核对来源 |

### 共享给团队空间 (`memory.share`)

按本人看过的文字写一条大家都能看到的记忆，再移走只给自己的那条。私密的来源不会写进去。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；团队空间 |
| 所属功能 | `memory.share` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | 哪一条记忆 |
| `text` | `string (<= 300)` | 是 | 一件事，用一两句完整的话写清楚 |
| `details` | `string (<= 4000)` | 否 | 更多说明，Markdown；总结写在这里 |
| `about` | `array<string (<= 120)> (<= 8)` | 是 | 归在哪里 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `alone` | 这个工作空间里只有你一个人，没有人可以共享 |
| `empty` | 请写下要记住的事 |
| `not-moved` | 另一份还没有写好，这一份先留着 |
| `own-act` | 共享由本人来做 |
| `two-versions` | 这条记忆有两个版本，请先选定一个 |

#### 示例

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "text": "Lin reviews on Mondays.",
    "about": [
      "person:gh-lin"
    ]
  }
}
```

### 收回，只留给自己 (`memory.unshare`)

写一条只有本人能看到的记忆，再移走共享的那条。别人已经读过的收不回。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；团队空间 |
| 所属功能 | `memory.share` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | 哪一条记忆 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-author` | 只有作者本人可以忘掉、合并或收回共享记忆。 |
| `not-moved` | 另一份还没有写好，这一份先留着 |
| `own-act` | 共享由本人来做 |
| `two-versions` | 这条记忆有两个版本，请先选定一个 |

#### 示例

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p"
  }
}
```

### 更正记忆 (`memory.update`)

改写内容、归类、起止日期或来源；以前的写法留在历史里。more 为真时，要替换说明须先用 memory.get 读完，并交回 detailsDigest；改其他几项不需要，说明也会留着。事情本身变了用 memory.replace。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `memory.correct` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | 是 | 哪一条记忆 |
| `set` | `object` | 是 | — |
| `detailsDigest` | `string (<= 40)` | 否 | memory.get 给出的 detailsDigest，说明全文已经读过 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `backwards` | 结束的日子不能早于开始的日子 |
| `details-changed` | 说明在读过之后又改了，请重新读一遍 |
| `empty` | 请写下要记住的事 |
| `forgotten` | 本人撤销过它，或让它被忘掉了 |
| `no-name` | 请写下归在哪里 |
| `no-person` | 找不到这个人。没有账号的人写成 people/名字 |
| `no-project` | 找不到这个项目 |
| `no-time` | 时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29 |
| `private-source` | 共享的记忆只能引用大家都能看到的来源。 |
| `secret` | 这像是密码或密钥。记忆会随提问发给模型，所以没有记下 |
| `two-versions` | 这条记忆有两个版本，请先选定一个 |
| `unread` | 这里有还没读过的说明。请先用 memory.get 读完，再交回它的 detailsDigest |

#### 示例

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "set": {
      "until": "2027-01-04"
    }
  }
}
```
