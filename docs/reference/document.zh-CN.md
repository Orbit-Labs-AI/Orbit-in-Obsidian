# 笔记与文件 (`document`)

[English](document.md) | 简体中文 | [参考索引](README.zh-CN.md)

为共享范围已知的文件分配持久编号。私密路径不会写入共享编号。

| 属性 | 值 |
| --- | --- |
| 模块 | `document` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 9 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `document.create` | 新建笔记 | — | `document.create` | — |

## 设置

### 不扫描的文件夹 (`document.excluded-folders`)

指定 Orbit 跳过扫描的文件夹（例如模板与附件目录）。这些目录中的笔记不会提取任务、提及或审阅，也不会自动写入作者属性；你仍可自己编辑或在私密对话中请 Agent 修改。

| 属性 | 值 |
| --- | --- |
| 默认值 | `["Templates","Attachments","Tools","Memory","Guides","Collaboration"]` |
| 类型与范围 | `array<string> (<= 100)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | Orbit 不额外排除文件夹。 |
| 1 项 | Orbit 不会自动修改A里的笔记。 |
| 多项 | Orbit 不会自动修改… 等 … 个文件夹里的笔记。 |

### 扫描的文件夹 (`document.watched-folders`)

限定 Orbit 扫描任务、提及与审阅的文件夹范围；留空则扫描整个仓库。未列入文件夹中的笔记不会被纳入看板或提醒。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 100)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | Orbit 读取整个仓库里的笔记。 |
| 1 项 | Orbit 只读取A里的笔记。 |
| 多项 | Orbit 只读取… 等 … 个文件夹里的笔记。 |

### 在属性中写入文件编号 (`document.write-page-id`)

在每篇笔记的属性中写入稳定的文件编号。即使停用此项，Orbit 也能自动识别重命名后的笔记；仅在外部脚本或程序需要读取编号时启用。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | Orbit 在每篇笔记的属性里写入文件编号。 |
| `false` | Orbit 不把文件编号写进笔记。 |

## 操作

### 检查这篇笔记是否会被扫描 (`document.check`)

说明 Orbit 是否在这篇笔记里寻找任务和提及；如果不会，说明原因和该改的设置。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `document.scan-scope` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 以斜杠分隔的仓库内相对路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reads` | `boolean` | 是 | — |
| `why` | `enum: hidden \| archive \| excluded \| outside \| null` | 是 | — |
| `setting` | `string (<= 80) \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 检查新笔记的标题和位置 (`document.check-name`)

说明笔记会建在哪里，或标题和文件夹有什么问题。适用于所有系统的规则都会检查。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `document.create-attributed` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | `string (<= 300)` | 是 | 标题，也是文件名，不带 .md |
| `path` | `string (<= 1000)` | 否 | 放在哪个文件夹；给出笔记时用它所在的文件夹，空白表示仓库根目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000) \| null` | 是 | 以斜杠分隔的仓库内相对路径 |
| `problem` | `enum (8) \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "title": "Harbour plan",
    "path": "Projects"
  }
}
```

### 新建笔记 (`document.create`)

在一个文件夹里新建笔记，从不覆盖已有文件。团队中可以同时写上合著者。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；可用于笔记按钮；依赖服务 `files` |
| 所属功能 | `document.agent-create-update` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | `string (<= 300)` | 是 | 标题，也是文件名，不带 .md |
| `path` | `string (<= 1000)` | 否 | 放在哪个文件夹；给出笔记时用它所在的文件夹，空白表示仓库根目录 |
| `text` | `string (<= 1000000)` | 否 | 正文 Markdown；不写就是空笔记 |
| `authors` | `array<string (<= 80)> (<= 50)` | 否 | 团队笔记的合著者，不含本人 |
| `creditMe` | `boolean` | 否 | 仅限本人在新建窗口中为这一篇共享笔记署名，不改变团队设置 |
| `key` | `string (<= 200)` | 否 | 这次新建的名称；重复请求时只建一次 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 以斜杠分隔的仓库内相对路径 |
| `version` | `string (<= 80)` | 是 | 正文版本，供 docmodel.patch 使用 |
| `missed` | `array<string (<= 80)> (<= 50)` | 是 | 没能写入属性的合著者 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `character` | 标题里不能有 \ / : * ? " < > \|，它们在部分设备上无法用于文件名。 |
| `empty` | 请输入标题。 |
| `ending` | 标题不能以句点或空格结尾，Windows 不支持。 |
| `left-alone` | Orbit 不在这个文件夹里创建笔记。可以在设置中更改排除的文件夹。 |
| `long` | 标题太长，请缩短。 |
| `no-folder` | 没有这个文件夹。 |
| `reserved` | Windows 保留了这个名称，请换一个标题。 |
| `taken` | 这个文件夹里已有同名笔记。 |

#### 示例

```json
{
  "input": {
    "title": "Harbour plan",
    "path": "Projects",
    "text": "First thoughts."
  }
}
```

### 获取或分配文件编号 (`document.ensure-key`)

返回仓库文件的持久编号；首次需要时在存储中分配，文件回到原处时恢复原编号。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `document.move-tracking` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 以斜杠分隔的仓库内相对路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `key(file)` | 是 | 持久文件编号（file:…） |
| `created` | `boolean` | 是 | 新建编号时为真 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `private` | 无法安全登记此文件，请检查文件位置和共享范围。 |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 查询文件编号或路径 (`document.get-key`)

根据文件编号查询当前路径与状态，或按路径查找已有编号而不新建。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `document.move-tracking` |

#### 输入

`object`

#### 返回

`union (4)`

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 从旧版存储接管：已登记的文件 (`document.import-files`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `document.move-tracking` |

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

### 接管到此个人仓库：已登记的文件 (`document.import-files-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `document.move-tracking` |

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

### 保存本机文件快照 (`document.save-snapshot`)

仅在本机保存已登记文件的大小与修改时间，以便下次启动时识别离线移动。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `document.move-tracking` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `string (<= 5000000)` | 是 | — |

#### 返回

无返回值。

### 修改文件登记 (`document.update-register`)

在一次操作中记录文件改名、文件夹移动、删除、恢复或重复编号合并。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `document.move-tracking` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `privateMoves` | `array<object> (<= 5000)` | 否 | — |
| `moved` | `array<object> (<= 5000)` | 否 | — |
| `deleted` | `array<string (<= 1000)> (<= 5000)` | 否 | — |
| `missing` | `array<string (<= 1000)> (<= 5000)` | 否 | — |
| `restored` | `array<string (<= 1000)> (<= 5000)` | 否 | — |
| `merged` | `array<object> (<= 5000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `moved` | `integer (0..5000)` | 是 | — |
| `deleted` | `integer (0..5000)` | 是 | — |
| `restored` | `integer (0..5000)` | 是 | — |
| `merged` | `integer (0..5000)` | 是 | — |
