# 属性 (`property`)

[English](property.md) | 简体中文 | [参考索引](README.zh-CN.md)

按工作空间自己的方案读写和整理笔记开头的属性。

| 属性 | 值 |
| --- | --- |
| 模块 | `property` |
| 依赖 | [`document`](document.zh-CN.md)、[`identity`](identity.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 12 未声明 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `property.tidy` | 整理这篇笔记的属性 | — | `property.tidy` | 打开笔记时 |

## 设置

### 自动记录笔记作者 (`property.auto-author`)

撤销编辑时，这些信息也一起撤销。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 新建或修改笔记时，Orbit 在属性里记下作者和日期。 |
| `false` | 新建或修改笔记时，Orbit 不记作者和日期。 |

### 笔记的属性 (`property.own-scheme`)

不写属性时，Orbit 的其他功能不受影响。

| 属性 | 值 |
| --- | --- |
| 默认值 | `four` (日期、Agent 和类型) |
| 类型与范围 | `four` (日期、Agent 和类型)、`none` (不写属性) |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |
| 条件 | 个人空间 |

| 取值 | 说明句 |
| --- | --- |
| `four` (日期、Agent 和类型) | Orbit 维护笔记的日期、Agent 和类型。 |
| `none` (不写属性) | Orbit 不在笔记里写属性。 |

### 共享笔记的属性 (`property.team-scheme`)

对整个团队生效；不写属性时，Orbit 的其他功能不受影响。

| 属性 | 值 |
| --- | --- |
| 默认值 | `seven` (日期、人员、Agent 和类型) |
| 类型与范围 | `seven` (日期、人员、Agent 和类型)、`four` (日期、Agent 和类型)、`none` (不写属性) |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `seven` (日期、人员、Agent 和类型) | Orbit 维护笔记的日期、作者、所有者、审阅人、Agent 和类型。 |
| `four` (日期、Agent 和类型) | Orbit 维护笔记的日期、Agent 和类型。 |
| `none` (不写属性) | Orbit 不在笔记里写属性。 |

## 操作

### 继续整理 (`property.continue-tidy`)

接着做中途停下的整理；已改的不再改。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次整理，如 run:… |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次整理，如 run:… |
| `written` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |
| `more` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `look-again` | 这次查看已失效，请重新查看 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `running` | 正在整理，请稍候 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 去掉一次整理的记录 (`property.delete-run`)

由 Orbit 自己调用。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次整理，如 run:… |

#### 返回

无返回值。

### 查看笔记属性 (`property.get`)

给出 Orbit 维护的属性；null 表示没有或读不懂。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.model` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `added` | `date \| null` | 是 | — |
| `updated` | `date \| null` | 是 | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | 是 | — |
| `types` | `array<enum (12)> (<= 12) \| null` | 是 | — |
| `authors` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |
| `owner` | `string (<= 80) \| null` | 是 | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-note` | 没有这篇笔记 |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### 转交笔记 (`property.hand-over`)

把笔记交给另一位成员。只有所有者或维护者可以转交；没有所有者时，作者也可以。Agent 不能成为所有者。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的 Agent；团队空间 |
| 所属功能 | `property.transfer-owner` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `to` | `string (<= 80)` | 是 | — |
| `from` | `string (<= 80) \| null` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `added` | `date \| null` | 是 | — |
| `updated` | `date \| null` | 是 | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | 是 | — |
| `types` | `array<enum (12)> (<= 12) \| null` | 是 | — |
| `authors` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |
| `owner` | `string (<= 80) \| null` | 是 | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-person` | 找不到这个人，请选择一位成员 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `not-yours` | 只有所有者或维护者可以转交这篇笔记 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 查看整理会改什么 (`property.list-changes`)

看一遍笔记的属性，列出整理会带来的修改，以及可以去掉的标签和自设属性。什么都不写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100)` | 否 | 只看这个文件夹；不写就是整个仓库 |
| `removeTags` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些标签；不写就用建议的，空列表表示都保留 |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些自设属性；不写就都保留 |
| `look` | `string (<= 40)` | 否 | 沿用上次查看，不再重读笔记 |
| `after` | `integer (0..1000000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `look` | `string (<= 40)` | 是 | 这次查看的编号，整理时原样传入 |
| `notes` | `integer (0..1000000)` | 是 | — |
| `changing` | `integer (0..1000000)` | 是 | — |
| `tags` | `array<object> (<= 5000)` | 是 | — |
| `properties` | `array<object> (<= 5000)` | 是 | — |
| `rows` | `array<object> (<= 500)` | 是 | — |
| `next` | `integer (0..1000000) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `look-again` | 这次查看已失效，请重新查看 |

#### 示例

```json
{
  "input": {
    "folder": "Projects"
  }
}
```

### 整理笔记属性… (`property.open`)

打开整理窗口：先查看，再选择，然后修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 记下一次整理 (`property.save-run`)

由 Orbit 自己调用。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次整理，如 run:… |
| `state` | `enum: writing \| done \| undoing \| undone` | 是 | — |
| `notes` | `integer (0..1000000)` | 是 | — |
| `parts` | `array<object> (<= 1000)` | 是 | — |

#### 返回

无返回值。

### 整理这篇笔记的属性 (`property.tidy`)

把旧名称、顺序和写法改成 Orbit 的方案。不猜测缺少的值，看不明白的保持原样。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `removeTags` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些标签；不写就用建议的，空列表表示都保留 |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些自设属性；不写就都保留 |
| `dryRun` | `boolean` | 否 | 只检查，不写入 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `changes` | `array<object> (<= 500)` | 是 | — |
| `kept` | `array<string (<= 200)> (<= 500)` | 是 | 值不明确而保留的属性 |
| `refused` | `enum: duplicate \| unclear \| unreadable \| locked \| changed \| right \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 整理所有笔记的属性 (`property.tidy-all`)

按 property.list-changes 的结果整理。之后有修改的笔记保持原样并列出；可以用 property.undo-tidy 撤销。团队中由维护者进行。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100)` | 否 | 只看这个文件夹；不写就是整个仓库 |
| `removeTags` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些标签；不写就用建议的，空列表表示都保留 |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些自设属性；不写就都保留 |
| `look` | `string (<= 40)` | 是 | property.list-changes 给出的编号 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次整理，如 run:… |
| `written` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |
| `more` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `look-again` | 这次查看已失效，请重新查看 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `running` | 正在整理，请稍候 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 撤销整理 (`property.undo-tidy`)

恢复一次整理之前的属性，最多可追溯最近 50 次；之后又改过属性的笔记保持原样并列出。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 否 | 哪一次整理，如 run:… |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | 是 | 哪一次整理，如 run:… |
| `written` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |
| `more` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `look-again` | 这次查看已失效，请重新查看 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `nothing-to-undo` | 没有可以撤销的整理 |
| `running` | 正在整理，请稍候 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 修改笔记属性 (`property.update`)

修改日期、参与的 Agent 和笔记类型。只写要改的；其余各行和正文保持不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.safe-edit` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `added` | `date` | 否 | — |
| `updated` | `date` | 否 | — |
| `agents` | `object` | 否 | — |
| `types` | `array<enum (12)> (<= 12)` | 否 | — |
| `dryRun` | `boolean` | 否 | 只检查，不写入 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `added` | `date \| null` | 是 | — |
| `updated` | `date \| null` | 是 | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | 是 | — |
| `types` | `array<enum (12)> (<= 12) \| null` | 是 | — |
| `authors` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |
| `owner` | `string (<= 80) \| null` | 是 | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

#### 示例

```json
{
  "input": {
    "path": "Projects/Delta.md",
    "types": [
      "Plan"
    ]
  }
}
```

### 修改作者和审阅人 (`property.update-people`)

加入或去掉作者、审阅人，以笔记当时的名单为准。Agent 可以是作者，不能是审阅人。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `property.change-reviewers` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…） |
| `authors` | `object` | 否 | — |
| `reviewers` | `object` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `added` | `date \| null` | 是 | — |
| `updated` | `date \| null` | 是 | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | 是 | — |
| `types` | `array<enum (12)> (<= 12) \| null` | 是 | — |
| `authors` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |
| `owner` | `string (<= 80) \| null` | 是 | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-person` | 找不到这个人，请选择一位成员 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `property.safe-edit` | 安全修改单项属性不破坏原文格式 | `property.update` | 修改日期、参与的 Agent 和笔记类型。只写要改的；其余各行和正文保持不变。 |
