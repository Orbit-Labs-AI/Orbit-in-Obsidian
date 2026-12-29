# 属性 (`property`)

[English](property.md) | 简体中文 | [参考索引](README.zh-CN.md)

按工作空间自己的方案读写和整理笔记开头的属性。

| 属性 | 值 |
| --- | --- |
| 模块 | `property` |
| 依赖 | [`access`](access.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md)、[`document`](document.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 11 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `property.open` | 撤销笔记属性整理… | — | `property.open` | — |
| `property.tidy` | 整理这篇笔记的属性 | — | `property.tidy` | 打开笔记时 |

## 设置

### 自动记录笔记作者 (`property.auto-author`)

新建或修改笔记时，自动在笔记属性中记录作者姓名与更新日期。执行撤销操作时，自动写入的作者与日期信息也会一并撤销。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 修改正文后，Orbit 在停笔后记下作者和日期。 |
| `false` | 修改正文后，Orbit 不记作者和日期。 |

### 笔记的属性 (`property.own-scheme`)

选择 Orbit 自动在笔记属性中维护日期、Agent 与类型信息，或完全不写入属性。停用后，Orbit 的其他功能仍正常使用。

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

对整个团队生效，决定 Orbit 自动在共享笔记属性中维护人员、日期、Agent 与类型等字段，或不写入属性。不写入属性时，其他功能不受影响。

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
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |
| `name` | `string (<= 1130)` | 是 | 何时、在哪里，如 2026-12-29 10:31 · 项目 |
| `at` | `date-time` | 是 | 开始时间 |
| `state` | `enum: writing \| done \| undoing \| undone` | 是 | — |
| `notes` | `integer (0..1000000)` | 是 | 涉及几篇笔记 |
| `left` | `integer (0..1000000)` | 是 | 其中几篇保持原样 |
| `rows` | `array<object> (<= 500)` | 是 | 保持原样的笔记和原因 |
| `next` | `integer (0..1000000) \| null` | 是 | 还有更多：作为 after 传给 property.get-run |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-run` | 这台设备上没有这次整理的记录 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `not-yours` | 只有维护者可以整理所有笔记 |
| `running` | 正在整理，请稍候 |

### 记下作者和日期 (`property.credit`)

本人停笔后由 Orbit 自己调用：按他刚写下的内容更新作者和日期；改动已撤回时恢复原样。没有这样的改动就什么都不写。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.edit-credit` |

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
| `people` | `object \| null` | 是 | 作者、所有者和审阅人；工作空间不在笔记里记录人员时为 null |
| `unclear` | `array<string (<= 200)> (<= 500)` | 是 | 写了但读不懂的属性 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `nothing` | 没有说明要改什么 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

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
| `people` | `object \| null` | 是 | 作者、所有者和审阅人；工作空间不在笔记里记录人员时为 null |
| `unclear` | `array<string (<= 200)> (<= 500)` | 是 | 写了但读不懂的属性 |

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

### 查看一次整理 (`property.get-run`)

说明一次整理到了哪一步，以及哪些笔记保持原样、为什么。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |
| `after` | `integer (0..1000000)` | 否 | 上一次回答里的 next |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |
| `name` | `string (<= 1130)` | 是 | 何时、在哪里，如 2026-12-29 10:31 · 项目 |
| `at` | `date-time` | 是 | 开始时间 |
| `state` | `enum: writing \| done \| undoing \| undone` | 是 | — |
| `notes` | `integer (0..1000000)` | 是 | 涉及几篇笔记 |
| `left` | `integer (0..1000000)` | 是 | 其中几篇保持原样 |
| `rows` | `array<object> (<= 500)` | 是 | 保持原样的笔记和原因 |
| `next` | `integer (0..1000000) \| null` | 是 | 还有更多：作为 after 传给 property.get-run |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-run` | 这台设备上没有这次整理的记录 |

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
| `from` | `string (<= 80) \| null` | 是 | 读到的所有者；null 表示没有。读不懂时不要写 null，会被拒绝并说明 unclear |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `added` | `date \| null` | 是 | — |
| `updated` | `date \| null` | 是 | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | 是 | — |
| `types` | `array<enum (12)> (<= 12) \| null` | 是 | — |
| `people` | `object \| null` | 是 | 作者、所有者和审阅人；工作空间不在笔记里记录人员时为 null |
| `unclear` | `array<string (<= 200)> (<= 500)` | 是 | 写了但读不懂的属性 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-person` | 找不到这个人，请选择一位成员 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `not-yours` | 只有所有者或维护者可以转交这篇笔记 |
| `nothing` | 没有说明要改什么 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 查看整理会改什么 (`property.list-changes`)

看一遍笔记的属性，列出整理会带来的修改，以及可以去掉的标签和自设属性。什么都不写入。整理时把回答里的 choice 原样传给 property.tidy-all。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100)` | 否 | 只限这个文件夹；不写就是整个仓库 |
| `removeTags` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些标签；不写就用建议的 |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些自设属性；空列表表示都保留 |
| `look` | `string (<= 40)` | 否 | 沿用这次查看，不再重读笔记；换了选择，回答就是另一次查看 |
| `after` | `integer (0..1000000)` | 否 | 上一次回答里的 next |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `choice` | `object` | 是 | — |
| `notes` | `integer (0..1000000)` | 是 | 看了几篇笔记 |
| `tags` | `array<object> (<= 5000)` | 是 | — |
| `properties` | `array<object> (<= 5000)` | 是 | — |
| `rows` | `array<object> (<= 500)` | 是 | — |
| `next` | `integer (0..1000000) \| null` | 是 | 继续查看时作为 after 传入 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `look-again` | 这次查看已失效，或传入的选择与它不同，请重新查看 |

#### 示例

```json
{
  "input": {
    "folder": "Projects"
  }
}
```

### 列出整理记录 (`property.list-runs`)

列出这台设备上最近 50 次属性整理，最新的在前。继续或撤销时从这里取编号。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.undo` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `runs` | `array<object> (<= 50)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 撤销笔记属性整理… (`property.open`)

打开整理窗口。将 history 设为 true 可查看之前的整理并选择撤销。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `history` | `boolean` | 否 | 从最近一次整理开始 |

#### 返回

无返回值。

### 记下一次转交 (`property.save-handover`)

转交笔记时由 Orbit 自己调用，只说是哪一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `property.transfer-owner` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `handover` | `key(handover)` | 是 | 哪一次转交 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-prepared` | 只能由 Orbit 自己调用 |

### 记下一次整理 (`property.save-run`)

由 Orbit 自己调用。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `property.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |
| `name` | `string (<= 1130)` | 是 | 何时、在哪里，如 2026-12-29 10:31 · 项目 |
| `original` | `date-time` | 否 | 个人版的整理时间 |
| `state` | `enum: writing \| done \| undoing \| undone` | 是 | — |
| `steps` | `array<object> (<= 1000000)` | 是 | — |
| `stopped` | `boolean` | 是 | 由人停下，或自动继续过一次：不再自己继续 |
| `single` | `boolean` | 否 | 只整理当前笔记 |

#### 返回

无返回值。

### 接管旧版的整理记录 (`property.take-over`)

切换之后由 Orbit 调用一次：个人版最近的整理仍可撤销。之后改过的笔记会列出。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `transfer.old-device` |
| 所属功能 | `property.undo` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |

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
| `dryRun` | `boolean` | 否 | 只检查，不写入 |
| `removeTags` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些标签；不写就都保留 |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | 否 | 去掉哪些自设属性；不写就都保留 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | — |
| `changes` | `array<object> (<= 500)` | 是 | — |
| `kept` | `array<string (<= 200)> (<= 500)` | 是 | 值不明确而保留的属性 |
| `missing` | `array<string (<= 200)> (<= 500)` | 是 | 方案里有而笔记里没有的属性；只说明，不猜测 |
| `refused` | `enum (10) \| null` | 是 | — |
| `stands` | `object` | 否 | 具体是什么写法、在笔记的第几行 |
| `run` | `key(run)` | 否 | 撤销时传给 property.undo-tidy；没有修改时不给出 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `not-yours` | 整理会改变笔记的转交权限，请让维护者亲自整理。 |
| `nothing` | 没有说明要改什么 |
| `running` | 正在整理，请稍候 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

### 整理所有笔记的属性 (`property.tidy-all`)

按 property.list-changes 给出的 choice 整理，不多也不少。之后有修改的笔记保持原样并列出；可以用 property.undo-tidy 撤销。同一次查看只整理一次，再次调用就接着做完。团队中由维护者进行。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.normalize-all` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `look` | `string (<= 40)` | 是 | 哪一次查看 |
| `notes` | `integer (0..1000000)` | 是 | 会修改几篇笔记 |
| `folder` | `string (<= 1100)` | 否 | 只限这个文件夹；不写就是整个仓库 |
| `removeTags` | `array<string (<= 200)> (<= 500)` | 是 | 去掉哪些标签；空列表表示都保留 |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | 是 | 去掉哪些自设属性；空列表表示都保留 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |
| `name` | `string (<= 1130)` | 是 | 何时、在哪里，如 2026-12-29 10:31 · 项目 |
| `at` | `date-time` | 是 | 开始时间 |
| `state` | `enum: writing \| done \| undoing \| undone` | 是 | — |
| `notes` | `integer (0..1000000)` | 是 | 涉及几篇笔记 |
| `left` | `integer (0..1000000)` | 是 | 其中几篇保持原样 |
| `rows` | `array<object> (<= 500)` | 是 | 保持原样的笔记和原因 |
| `next` | `integer (0..1000000) \| null` | 是 | 还有更多：作为 after 传给 property.get-run |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `look-again` | 这次查看已失效，或传入的选择与它不同，请重新查看 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `not-yours` | 只有维护者可以整理所有笔记 |
| `running` | 正在整理，请稍候 |

### 撤销整理 (`property.undo-tidy`)

恢复一次整理之前的属性，最多可追溯最近 50 次。每次都要说明是哪一次；之后又有修改的笔记保持原样并列出。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `property.undo` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次整理，取自当时的回答或 property.list-runs |
| `name` | `string (<= 1130)` | 是 | 何时、在哪里，如 2026-12-29 10:31 · 项目 |
| `at` | `date-time` | 是 | 开始时间 |
| `state` | `enum: writing \| done \| undoing \| undone` | 是 | — |
| `notes` | `integer (0..1000000)` | 是 | 涉及几篇笔记 |
| `left` | `integer (0..1000000)` | 是 | 其中几篇保持原样 |
| `rows` | `array<object> (<= 500)` | 是 | 保持原样的笔记和原因 |
| `next` | `integer (0..1000000) \| null` | 是 | 还有更多：作为 after 传给 property.get-run |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `no-run` | 这台设备上没有这次整理的记录 |
| `no-way-back` | 没能保存撤销所需的内容，因此没有修改任何笔记 |
| `not-yours` | 只有维护者可以整理所有笔记 |
| `running` | 正在整理，请稍候 |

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
| `people` | `object \| null` | 是 | 作者、所有者和审阅人；工作空间不在笔记里记录人员时为 null |
| `unclear` | `array<string (<= 200)> (<= 500)` | 是 | 写了但读不懂的属性 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `nothing` | 没有说明要改什么 |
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

加入或去掉作者、审阅人，或改成指定的名单。Agent 可以是作者，写作 agent；不能是审阅人。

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
| `people` | `object \| null` | 是 | 作者、所有者和审阅人；工作空间不在笔记里记录人员时为 null |
| `unclear` | `array<string (<= 200)> (<= 500)` | 是 | 写了但读不懂的属性 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 这篇笔记刚有修改，请再试一次 |
| `left` | Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记 |
| `no-note` | 没有这篇笔记 |
| `no-person` | 找不到这个人，请选择一位成员 |
| `no-properties` | 这个工作空间设为不写笔记属性 |
| `not-yours` | 这篇笔记没有所有者，不能把自己加为作者并获得转交权限 |
| `nothing` | 没有说明要改什么 |
| `unclear` | 这篇笔记的属性有写法无法确定，已保持原样 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `property.safe-edit` | 安全修改单项属性不破坏原文格式 | `property.update` | 修改日期、参与的 Agent 和笔记类型。只写要改的；其余各行和正文保持不变。 |
