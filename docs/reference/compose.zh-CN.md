# 块复用 (`compose`)

[English](compose.md) | 简体中文 | [参考索引](README.zh-CN.md)

在笔记之间移动、拆分、合并和复用内容，脚注、链接、讨论和任务跟着走。

| 属性 | 值 |
| --- | --- |
| 模块 | `compose` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md)、[`document`](document.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 10 全平台，3 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `compose.join-notes` | 合并笔记… | — | `compose.open` | 打开笔记时 |
| `compose.move-blocks` | 把所选内容移到另一篇笔记… | — | `compose.open` | 打开笔记时 |
| `compose.split-note` | 按小标题拆分… | — | `compose.open` | 打开笔记时 |

## 设置

### 取出内容后原处保留 (`compose.leave`)

决定将一段内容提取为新笔记或移走后，原位置保留链接、保留嵌入原文还是不留内容。可在单次操作中按需调整。

| 属性 | 值 |
| --- | --- |
| 默认值 | `link` (一个链接) |
| 类型与范围 | `nothing` (什么也不留)、`link` (一个链接)、`live` (原文照样显示) |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `nothing` (什么也不留) | 取出内容后，原处什么也不留。 |
| `link` (一个链接) | 取出内容后，原处留下一个链接。 |
| `live` (原文照样显示) | 取出内容后，原处照样显示原文。 |

## 操作

### 在引用处修改原文 (`compose.edit-through`)

通过独占一段的实时嵌入修改原文，保留块编号。副本和私密原笔记不适用。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.edit-through` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 从哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `at` | `string (<= 2000)` | 是 | 引用的位置 |
| `since` | `string (<= 40)` | 是 | 引用所在笔记的版本 |
| `source` | `string (<= 1100)` | 否 | 打开原文时的笔记路径 |
| `sourceKey` | `key(file)` | 否 | 打开原文时已有的文件编号 |
| `sourceSince` | `string (<= 40)` | 否 | 读这些块时笔记的版本，照抄 docmodel.get 的 version |
| `text` | `string (<= 200000)` | 是 | 新的原文，不含块编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `since` | `string (<= 40)` | 是 | 写入后的版本 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请等这次移动结束。 |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请选择要移动的块。 |
| `gone` | 这些块已经不在笔记里，什么也没有动。 |
| `managed` | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 所选内容有重叠。 |
| `private` | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `same` | 它们已经在那里了。 |
| `unsure` | 分不清是哪个块，什么也没有动。 |

#### 示例

```json
{
  "input": {
    "file": "Report.md",
    "at": "/7mq2c1xd",
    "since": "k3f9x2ab01",
    "text": "High water."
  }
}
```

### 合并笔记 (`compose.join`)

依次合并笔记并更新链接。被并入的笔记移至回收站，可撤销。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.join` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `files` | `array<string (<= 1100)> (<= 100)` | 是 | 哪些笔记，按合并后的顺序 |
| `into` | `string (<= 1100)` | 否 | 并入哪一篇；不写就是第一篇 |
| `headings` | `boolean` | 否 | 每篇的标题是否成为一个小标题；不写就是 |
| `keep` | `boolean` | 否 | 是否留下被并入的笔记 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `along` | `object` | 是 | 什么跟着一起走了 |
| `stayed` | `array<string (<= 500)> (<= 50)` | 是 | 什么没有跟着走，为什么 |
| `twice` | `boolean` | 是 | 原笔记同时被别人改过，这些块现在两边都有 |
| `path` | `string (<= 1100)` | 是 | 合并后的笔记 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `broken` | 有一篇笔记的格式无法原样恢复。请修正后再合并，或保留原笔记。 |
| `busy` | 请等这次移动结束。 |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请选择要移动的块。 |
| `few` | 至少要两篇笔记。 |
| `gone` | 这些块已经不在笔记里，什么也没有动。 |
| `managed` | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 所选内容有重叠。 |
| `private` | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `same` | 它们已经在那里了。 |
| `unsure` | 分不清是哪个块，什么也没有动。 |

#### 示例

```json
{
  "input": {
    "files": [
      "Projects/Delta.md",
      "Projects/Estuary.md"
    ]
  }
}
```

### 列出最近的重组 (`compose.list`)

列出这台设备上最近的移动、拆分与合并，以及哪些没有做完。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `compose.recover` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `open` | `boolean` | 否 | 只看没有做完的 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `works` | `array<object> (<= 200)` | 是 | — |

#### 示例

```json
{
  "input": {
    "open": true
  }
}
```

### 把块移到另一篇笔记 (`compose.move`)

跨笔记移动块及其脚注、链接、讨论和任务。先写后删，中断也不丢失内容。每篇笔记各撤销一次即可还原。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.move` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 从哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 读这些块时笔记的版本，照抄 docmodel.get 的 version |
| `blocks` | `array<string (<= 2000)> (<= 500)` | 是 | 哪些块，按原来的顺序放在一起 |
| `to` | `string (<= 1100)` | 是 | 到哪篇笔记 |
| `at` | `string (<= 2000)` | 否 | 放在这篇笔记的哪个块旁边；不写就在末尾 |
| `where` | `enum: before \| after \| end` | 否 | — |
| `toSince` | `string (<= 40)` | 否 | 读 at 时那篇笔记的版本 |
| `leave` | `enum: nothing \| link \| live` | 否 | 原处留下什么；不写就按设置。别处有改不了的链接时总会留下一个链接 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `along` | `object` | 是 | 什么跟着一起走了 |
| `stayed` | `array<string (<= 500)> (<= 50)` | 是 | 什么没有跟着走，为什么 |
| `twice` | `boolean` | 是 | 原笔记同时被别人改过，这些块现在两边都有 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请等这次移动结束。 |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请选择要移动的块。 |
| `gone` | 这些块已经不在笔记里，什么也没有动。 |
| `managed` | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 所选内容有重叠。 |
| `private` | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `same` | 它们已经在那里了。 |
| `unsure` | 分不清是哪个块，什么也没有动。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "blocks": [
      "/7mq2c1xd"
    ],
    "to": "Projects/Estuary.md"
  }
}
```

### 重组笔记 (`compose.open`)

打开选择：移到哪里、拆成哪几篇，或合并哪几篇。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `compose.choose` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `as` | `enum: move \| split \| join \| show` | 是 | — |
| `path` | `string (<= 1100)` | 否 | 哪篇笔记 |
| `paths` | `array<string (<= 1100)> (<= 100)` | 否 | 哪些笔记 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请先选中内容，或把光标放进那一段。 |
| `no-headings` | 这篇笔记没有小标题，无法拆分。 |
| `no-note` | 没有这篇笔记。 |
| `one-block` | 一次只能显示一段，请只选一段。 |

### 检查中断的重组 (`compose.recover`)

由 Orbit 在启动时检查两篇笔记，只有原文没有变化时才继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.recover` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |

#### 返回

无返回值。

### 记下重组的进度 (`compose.set-work`)

模块在每篇笔记写入前后记录进度，中断后继续或报告状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `compose.recover` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `does` | `enum: edit \| move \| take-out \| split \| join \| show` | 是 | — |
| `title` | `string (<= 500)` | 是 | 一句话说明 |
| `state` | `enum: begun \| undoing \| twice \| done \| undone \| stopped` | 是 | — |
| `steps` | `array<object> (<= 400)` | 是 | — |
| `routes` | `array<object> (<= 200)` | 否 | — |
| `release` | `integer (0..50000000)` | 否 | — |
| `at` | `date-time` | 否 | 开始的时间 |
| `version` | `string (<= 80)` | 是 | — |
| `selection` | `array<string (<= 2000)> (<= 500)` | 是 | 哪些块，按原来的顺序放在一起 |
| `leave` | `enum: nothing \| link \| live` | 是 | — |
| `pairs` | `array<object> (<= 500)` | 是 | — |
| `along` | `object` | 是 | 什么跟着一起走了 |
| `stayed` | `array<string (<= 500)> (<= 50)` | 是 | 什么没有跟着走，为什么 |
| `tracked` | `array<object> (<= 400)` | 否 | — |
| `agent` | `boolean` | 是 | — |
| `receipt` | `string (<= 40)` | 是 | — |
| `shared` | `boolean` | 是 | — |
| `asked` | `string (<= 1200000)` | 是 | — |
| `anchors` | `array<string (<= 2000)> (<= 500)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-prepared` | 只能记录正在进行的重组。 |

### 在另一篇笔记里显示这个块 (`compose.show`)

在另一篇笔记中显示块：live 随原文更新，copy 保留副本、出处和日期。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.show` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 从哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 读这些块时笔记的版本，照抄 docmodel.get 的 version |
| `block` | `string (<= 2000)` | 是 | 哪个块 |
| `to` | `string (<= 1100)` | 是 | 到哪篇笔记 |
| `at` | `string (<= 2000)` | 否 | 放在这篇笔记的哪个块旁边；不写就在末尾 |
| `where` | `enum: before \| after \| end` | 否 | — |
| `toSince` | `string (<= 40)` | 否 | 读 at 时那篇笔记的版本 |
| `as` | `enum: live \| copy` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `since` | `string (<= 40)` | 是 | 写入后的版本 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请等这次移动结束。 |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请选择要移动的块。 |
| `gone` | 这些块已经不在笔记里，什么也没有动。 |
| `managed` | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 所选内容有重叠。 |
| `private` | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `same` | 它们已经在那里了。 |
| `unsure` | 分不清是哪个块，什么也没有动。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "block": "/7mq2c1xd",
    "to": "Projects/Estuary.md"
  }
}
```

### 拆分笔记 (`compose.split`)

按小标题把一篇笔记拆成几篇，原笔记留下开头和指向各篇的链接。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.split` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 从哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 读这些块时笔记的版本，照抄 docmodel.get 的 version |
| `level` | `integer (1..6)` | 否 | 按第几级小标题拆；不写就用出现两次以上的最高一级 |
| `only` | `array<string (<= 2000)> (<= 200)` | 否 | — |
| `folder` | `string (<= 1000)` | 否 | 新笔记放在哪个文件夹；不写就和原笔记在一起 |
| `leave` | `enum: nothing \| link \| live` | 否 | 原处留下什么；不写就按设置。别处有改不了的链接时总会留下一个链接 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `along` | `object` | 是 | 什么跟着一起走了 |
| `stayed` | `array<string (<= 500)> (<= 50)` | 是 | 什么没有跟着走，为什么 |
| `twice` | `boolean` | 是 | 原笔记同时被别人改过，这些块现在两边都有 |
| `made` | `array<object> (<= 200)` | 是 | 新建的笔记 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请等这次移动结束。 |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请选择要移动的块。 |
| `gone` | 这些块已经不在笔记里，什么也没有动。 |
| `managed` | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `no-headings` | 这篇笔记没有可以拆分的小标题。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 所选内容有重叠。 |
| `private` | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `same` | 它们已经在那里了。 |
| `unsure` | 分不清是哪个块，什么也没有动。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "level": 2
  }
}
```

### 把块变成新笔记 (`compose.take-out`)

把块移入新笔记，按设置在原处留链接。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.take-out` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 从哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 否 | 读这些块时笔记的版本，照抄 docmodel.get 的 version |
| `blocks` | `array<string (<= 2000)> (<= 500)` | 是 | 哪些块，按原来的顺序放在一起 |
| `title` | `string (<= 500)` | 否 | 新笔记的标题；不写就用第一个小标题或开头几个字 |
| `folder` | `string (<= 1000)` | 否 | 新笔记放在哪个文件夹；不写就和原笔记在一起 |
| `leave` | `enum: nothing \| link \| live` | 否 | 原处留下什么；不写就按设置。别处有改不了的链接时总会留下一个链接 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |
| `along` | `object` | 是 | 什么跟着一起走了 |
| `stayed` | `array<string (<= 500)> (<= 50)` | 是 | 什么没有跟着走，为什么 |
| `twice` | `boolean` | 是 | 原笔记同时被别人改过，这些块现在两边都有 |
| `made` | `array<object> (<= 200)` | 是 | 新建的笔记 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请等这次移动结束。 |
| `changed` | 这些块刚被改过，什么也没有动。 |
| `empty` | 请选择要移动的块。 |
| `gone` | 这些块已经不在笔记里，什么也没有动。 |
| `managed` | 其中有 Orbit 自己维护的内容，请在它自己的页面里移动。 |
| `no-note` | 没有这篇笔记。 |
| `overlap` | 所选内容有重叠。 |
| `private` | 本次运行读过私密内容，不能写入他人可见的笔记。 |
| `same` | 它们已经在那里了。 |
| `unsure` | 分不清是哪个块，什么也没有动。 |

#### 示例

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "blocks": [
      "/7mq2c1xd"
    ],
    "title": "Sediment cores"
  }
}
```

### 说明块移到了哪里 (`compose.tell-moved`)

由模块自己在两篇笔记都写好之后调用，让讨论、任务和链接跟过去。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `compose.follow` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(move)` | 是 | — |
| `from` | `key(file)` | 是 | 原来的笔记 |
| `to` | `key(file)` | 是 | 现在的笔记 |
| `version` | `string (<= 80)` | 是 | — |
| `blocks` | `array<object> (<= 500)` | 是 | — |
| `back` | `boolean` | 否 | 已经撤回 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-prepared` | 只有两篇笔记中的改动都已核实才能记录移动。 |

### 撤回重组 (`compose.undo`)

撤销移动、拆分或合并，还原内容、讨论、任务和链接。保留并列出后续改动。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `compose.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `work` | `key(work)` | 是 | 这一次重组的编号，用来撤回 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `stayed` | `array<string (<= 500)> (<= 50)` | 是 | 什么没有跟着走，为什么 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-work` | 这台设备上没有这一次的记录。 |
