# 模板 (`template`)

[English](template.md) | 简体中文 | [参考索引](README.zh-CN.md)

用模板新建笔记或插入内容，要填的先问你，任务一起创建，一步就能撤回。

| 属性 | 值 |
| --- | --- |
| 模块 | `template` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 13 全平台 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `template.insert-here` | 插入模板… | — | `template.open` | 打开笔记时 |
| `template.new-note` | 从模板新建笔记… | — | `template.open` | — |
| `template.save-note` | 将当前笔记存为模板… | — | `template.open` | 打开笔记时 |

## 设置

### 模板文件夹 (`template.folder`)

指定模板所在的文件夹，其中的每篇笔记都可以用作模板。留空时沿用 Obsidian 或 Templater 中设置的模板文件夹。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 1000)` |
| 适用层级 | 团队（维护者） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 模板放在 Obsidian 或 Templater 设置的文件夹里。 |
| 文本 | 模板放在你选的文件夹里。 |

### 文件夹的默认模板 (`template.for-folders`)

在这些文件夹里新建的空白笔记，会自动用上对应的模板；有空要填时先问你。

| 属性 | 值 |
| --- | --- |
| 默认值 | `{}` |
| 类型与范围 | `json` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

## 操作

### 新建模板 (`template.create`)

把一篇笔记存为模板，或放入一个现成的模板。原来的笔记不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `template.save` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `from` | `object` | 是 | — |
| `name` | `string (<= 300)` | 否 | 模板的名称 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | 是 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 暂时无法写入这篇笔记。 |
| `exists` | 已有同名模板。 |
| `no-note` | 没有这篇笔记。 |
| `private` | 无法确认这篇笔记可共享。请选择私密模板文件夹。 |

#### 示例

```json
{
  "input": {
    "from": {
      "example": "meeting"
    }
  }
}
```

### 从模板新建笔记 (`template.create-note`)

用模板新建一篇笔记，并创建模板里标明的任务。中途中断时再次调用会接着完成，不会重复。template.undo 一步撤回全部。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；可用于笔记按钮；依赖服务 `files`、`template.host` |
| 所属功能 | `template.note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | 是 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |
| `answers` | `record<string, string (<= 20000)>` | 否 | 每个空填什么，按名称 |
| `title` | `string (<= 300)` | 否 | 新笔记的标题；不写就按模板 |
| `folder` | `string (<= 1100)` | 否 | 新笔记放在哪个文件夹；不写就按模板 |
| `tasks` | `array<integer (1..1000000)> (<= 100)` | 否 | 只创建这些行的任务；不写就是全部 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 新笔记的路径 |
| `run` | `string (<= 80)` | 是 | 哪一次套用 |
| `version` | `string (<= 40)` | 是 | 写入后的版本 |
| `saved` | `boolean` | 是 | 是否已存入文件；false 表示随打开的笔记一起保存 |
| `tasks` | `array<key(task)> (<= 100)` | 是 | 创建的任务 |
| `left` | `array<object> (<= 200)` | 是 | 没有处理的部分，原样留在笔记外 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `blanks` | 还有必须填写的空。 |
| `busy` | 暂时无法写入这篇笔记。 |
| `exists` | 已有同名笔记。 |
| `no-template` | 没有这个模板。 |
| `private` | 模板或引用的笔记不是共享内容。请选择私密笔记，并取消勾选要创建的团队任务。 |
| `several` | 有几个同名模板，请写路径。 |
| `tasks` | 笔记已写好，任务没有创建。再试一次只补上任务。 |
| `title` | 请给新笔记写标题。 |

#### 示例

```json
{
  "input": {
    "template": "Meeting notes",
    "title": "Harbour survey",
    "folder": "Meetings",
    "answers": {
      "Topic": "Harbour survey"
    }
  }
}
```

### 查看模板 (`template.get`)

说明一个模板要填什么、会创建哪些任务、哪些部分不会处理。带上填写的内容，就给出将要写入的全文；不写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files`、`template.host` |
| 所属功能 | `template.questions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | 是 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |
| `answers` | `record<string, string (<= 20000)>` | 否 | 每个空填什么，按名称 |
| `title` | `string (<= 300)` | 否 | 新笔记的标题 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | 是 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |
| `name` | `string (<= 300)` | 是 | — |
| `about` | `string (<= 1000)` | 否 | — |
| `version` | `string (<= 40)` | 是 | 模板的版本 |
| `folder` | `string (<= 1100)` | 否 | 新笔记放在哪个文件夹 |
| `title` | `string (<= 300)` | 否 | 新笔记的标题 |
| `blanks` | `array<object> (<= 60)` | 是 | 要填的空，按出现的顺序 |
| `tasks` | `array<object> (<= 100)` | 是 | — |
| `left` | `array<object> (<= 200)` | 是 | 没有处理的部分，原样留在笔记外 |
| `text` | `string (<= 500000)` | 否 | 填好后的全文 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-template` | 没有这个模板。 |

#### 示例

```json
{
  "input": {
    "template": "Meeting notes",
    "answers": {
      "Topic": "Harbour survey"
    }
  }
}
```

### 插入模板 (`template.insert`)

把模板的内容写进一篇笔记，并创建模板里标明的任务。模板的属性只补上笔记里没有的。template.undo 一步撤回全部。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files`、`template.host` |
| 所属功能 | `template.insert` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | 是 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `since` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `at` | `string (<= 2000)` | 否 | 写在哪个块后面，照抄 docmodel.get 给出的位置；不写就是笔记末尾 |
| `answers` | `record<string, string (<= 20000)>` | 否 | 每个空填什么，按名称 |
| `tasks` | `array<integer (1..1000000)> (<= 100)` | 否 | 只创建这些行的任务；不写就是全部 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 写到了哪篇笔记 |
| `run` | `string (<= 80)` | 是 | 哪一次套用 |
| `version` | `string (<= 40)` | 是 | 写入后的版本 |
| `saved` | `boolean` | 是 | 是否已存入文件；false 表示随打开的笔记一起保存 |
| `tasks` | `array<key(task)> (<= 100)` | 是 | 创建的任务 |
| `left` | `array<object> (<= 200)` | 是 | 没有处理的部分，原样留在笔记外 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `blanks` | 还有必须填写的空。 |
| `busy` | 暂时无法写入这篇笔记。 |
| `changed` | 笔记在读取之后有修改，什么也没有写。 |
| `no-note` | 没有这篇笔记。 |
| `no-template` | 没有这个模板。 |
| `private` | 模板或引用的笔记不是共享内容。请选择私密笔记，并取消勾选要创建的团队任务。 |
| `several` | 有几个同名模板，请写路径。 |
| `tasks` | 笔记已写好，任务没有创建。再试一次只补上任务。 |

#### 示例

```json
{
  "input": {
    "template": "Meeting notes",
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "at": "/7mq2c1xd",
    "answers": {
      "Topic": "Harbour survey"
    }
  }
}
```

### 记住这次套用 (`template.keep-run`)

在这台设备上记下写到哪一步，中断后接着完成，也用来撤回。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `template.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次套用 |
| `template` | `string (<= 1100)` | 是 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |
| `path` | `string (<= 1100)` | 是 | 写到了哪篇笔记 |
| `isNew` | `boolean` | 是 | — |
| `was` | `string (<= 40)` | 否 | 读到的笔记版本 |
| `version` | `string (<= 40)` | 是 | 读到的笔记版本 |
| `beforeMarks` | `string (<= 80)` | 否 | — |
| `back` | `array<object> (<= 100)` | 是 | — |
| `acts` | `array<string (<= 200)> (<= 100)` | 是 | — |
| `tasks` | `array<key(task)> (<= 100)` | 是 | — |
| `state` | `enum: meant \| noted \| done \| back` | 是 | — |
| `at` | `date-time` | 是 | — |

#### 返回

无返回值。

### 列出模板 (`template.list`)

列出模板文件夹里的模板，以及各有几处要填、会创建几个任务。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files`、`template.host` |
| 所属功能 | `template.choose` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `words` | `string (<= 300)` | 否 | 要找的文字，支持拼音 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100) \| null` | 是 | 模板文件夹；没有时为空 |
| `templates` | `array<object> (<= 2000)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 打开模板 (`template.open`)

打开选择模板的弹窗；此时还没有写入任何内容。使用者正在看别的内容时只给出提示。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `template.choose` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `as` | `enum: note \| insert \| save` | 是 | 要做什么 |
| `path` | `string (<= 1100)` | 否 | 写进哪篇笔记，或新笔记放在哪个文件夹 |
| `template` | `string (<= 1100)` | 否 | 哪个模板：名称，如“会议纪要”，或在仓库中的路径 |
| `answers` | `record<string, string (<= 20000)>` | 否 | 每个空填什么，按名称 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {
    "as": "note"
  }
}
```

### 撤回套用的模板 (`template.undo`)

一步撤回一次套用：新建的笔记移到回收站，写入的内容取出，创建的任务撤销。之后有人改过的笔记或任务不动，并会说明。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；依赖服务 `files` |
| 所属功能 | `template.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次套用 |
| `path` | `string (<= 1100)` | 是 | 写到了哪篇笔记，照抄当时的回答 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记 |
| `note` | `enum: gone \| kept` | 是 | — |
| `tasks` | `integer (0..100)` | 是 | 撤销了几个任务 |
| `kept` | `array<key(task)> (<= 100)` | 是 | 之后有人改过、保留的任务 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 暂时无法写入这篇笔记。 |
| `no-run` | 这台设备上没有这次套用的记录。 |

#### 示例

```json
{
  "input": {
    "run": "8f2k0c",
    "path": "Meetings/Harbour survey.md"
  }
}
```
