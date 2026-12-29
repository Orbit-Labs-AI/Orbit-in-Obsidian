# 历史 (`history`)

[English](history.md) | 简体中文 | [参考索引](README.zh-CN.md)

看清一篇笔记怎样变成现在的样子，并取回旧的内容。

| 属性 | 值 |
| --- | --- |
| 模块 | `history` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 7 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `history.open` | 查看修改记录 | — | `history.open` | 打开笔记时 |

## 操作

### 查看各行由谁写下 (`history.get-authors`)

一次为多处原文给出作者。只有 Git 知道作者；尚未提交的行为 null，从不猜测。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.note-versions` |
| 所属功能 | `history.git-source` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `requests` | `array<object> (<= 50)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `answers` | `array<object> (<= 50)` | 是 | — |

#### 示例

```json
{
  "input": {
    "requests": [
      {
        "file": "Projects/Delta.md",
        "version": "k3f9x2ab01",
        "from": 3,
        "to": 5
      }
    ]
  }
}
```

### 读取一个历史版本 (`history.get-version`)

给出笔记在那个版本的全文，不修改现在的笔记。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.note-versions` |
| 所属功能 | `history.note-timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `version` | `string (<= 300)` | 是 | 版本编号，照抄 history.list-versions 的 id |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string (<= 1048576)` | 是 | — |
| `version` | `string (<= 80)` | 是 | 笔记正文的版本，照抄 docmodel.get 的 version |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 这个版本已不在来源中，请刷新列表。 |
| `no-note` | 没有这篇笔记。 |
| `too-large` | 这篇笔记超过 1 MB，无法显示或恢复这个版本。 |
| `unreadable` | 暂时无法读取这个版本，请重试。 |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md",
    "version": "git:4f2c0d9b7a615e38c1d4a0b6f8e92d3c5a7b1e60"
  }
}
```

### 读取两个版本之间的正文 (`history.get-versions`)

一次为多篇笔记给出两个版本之间的正文，旧的在前，均匀取至多 most 份，首尾必在其中。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.note-versions` |
| 所属功能 | `history.note-timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `requests` | `array<object> (<= 50)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `answers` | `array<object> (<= 50)` | 是 | — |

#### 示例

```json
{
  "input": {
    "requests": [
      {
        "file": "Projects/Delta.md",
        "from": "k3f9x2ab01",
        "to": "p0s8wz4e77",
        "most": 8
      }
    ]
  }
}
```

### 记下看到的版本 (`history.keep-look`)

本人看过修改记录后，由页面记下各来源当时的最新版本，只留在这台设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `history.since-last-look` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `marks` | `array<object> (<= 4)` | 是 | — |

#### 返回

无返回值。

### 列出笔记的历史版本 (`history.list-versions`)

把 Git、Obsidian Sync、文件恢复和这台设备保留的版本排成一列，新的在前，包括改名之前的。没有版本的来源会说明原因。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `host.note-versions` |
| 所属功能 | `history.note-timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `from` | `array<enum: git \| obsidian-sync \| recovery \| kept> (<= 4)` | 否 | 只看这些来源 |
| `most` | `integer (1..200)` | 否 | 最多几个，默认 50 |
| `after` | `string (<= 4000)` | 否 | 上一次回答的 next |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `versions` | `array<object> (<= 200)` | 是 | — |
| `sources` | `array<object> (<= 4)` | 是 | — |
| `next` | `string (<= 4000) \| null` | 是 | 还有更早的版本时，作为 after 传回 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### 查看修改记录 (`history.open`)

打开一篇笔记的修改记录，可以直接停在某个版本。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `history.note-timeline` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `version` | `string (<= 300)` | 否 | 版本编号，照抄 history.list-versions 的 id |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记。 |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md"
  },
  "output": {
    "shown": "here"
  }
}
```

### 恢复历史版本 (`history.restore`)

用旧版本替换整篇笔记或其中一段。现在的内容会先保留 30 天，打开的笔记可以直接撤销。确认之后笔记又有修改时不写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；可用于笔记按钮；依赖服务 `files`、`host.note-versions` |
| 所属功能 | `history.restore` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `version` | `string (<= 300)` | 是 | 版本编号，照抄 history.list-versions 的 id |
| `since` | `string (<= 80)` | 是 | 笔记正文的版本，照抄 docmodel.get 的 version |
| `passage` | `object` | 否 | 只恢复一段：现在正文中的位置和旧版本中的位置 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `version` | `string (<= 80)` | 是 | 笔记正文的版本，照抄 docmodel.get 的 version |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 笔记刚有修改，没有恢复。请核对新的对比后重试。 |
| `gone` | 这个版本已不在来源中，请刷新列表。 |
| `no-note` | 没有这篇笔记。 |
| `too-large` | 这篇笔记超过 1 MB，无法显示或恢复这个版本。 |
| `unreadable` | 暂时无法读取这个版本，请重试。 |
