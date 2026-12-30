# 窗口布局 (`layout`)

[English](layout.md) | 简体中文 | [参考索引](README.zh-CN.md)

设置正文宽度、默认标签页和团队布局，调整功能区和状态栏。

| 属性 | 值 |
| --- | --- |
| 模块 | `layout` |
| 依赖 | [`ui`](ui.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 4 全平台，4 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `layout.narrow-text` | 收窄正文 | — | `layout.set-text-width` | 打开笔记时 |
| `layout.open-offers` | 打开窗口布局和标签页 | — | `layout.open-offers` | — |
| `layout.reset-text-width` | 恢复默认正文宽度 | — | `layout.reset-text-width` | 打开笔记时 |
| `layout.widen-text` | 加宽正文 | — | `layout.set-text-width` | 打开笔记时 |

## 设置

### 状态栏条目 (`layout.status-bar-entries`)

选择在窗口底部的状态栏中显示哪些 Orbit 条目。仅影响这台设备的显示，隐藏后对应功能仍可通过命令面板使用。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 64)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 这台设备的状态栏显示 Orbit 的全部条目。 |
| 1 项 | 这台设备的状态栏不显示“A”。 |
| 多项 | 这台设备的状态栏不显示“A”等 3 项。 |

### 正文默认宽度 (`layout.text-width-default`)

设置笔记正文的最大宽度，范围为 700 至 1700 像素。窗口较窄时，正文随窗口收窄；单独设置过宽度的笔记不受影响。

| 属性 | 值 |
| --- | --- |
| 默认值 | `700` |
| 类型与范围 | `integer (700..1700)` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `700` | 这台设备上，笔记正文最宽 700 像素，窗口变窄时跟着变窄。 |

## 操作

### 应用团队推荐侧边栏布局 (`layout.apply-team-layout`)

先备份当前侧边栏并保存编辑器，再应用所选团队推荐侧边栏布局（保留本机栏宽、收起状态和已重开的核心标签页）。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；团队空间；仅电脑 |
| 所属功能 | `layout.team-sidebars` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `templateId` | `string (<= 120)` | 否 | — |
| `preserveOwnSizes` | `boolean` | 否 | — |
| `preserveKeptCoreTabs` | `boolean` | 否 | — |
| `openTeamStartup` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `applied` | `boolean` | 是 | — |
| `templateId` | `string (<= 120) \| null` | 是 | — |
| `backupSaved` | `boolean` | 是 | — |
| `startupOpened` | `integer (0..20)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `drag-in-progress` | 正在拖放中，请松手后再切换布局。 |
| `no-template` | 团队尚未发布推荐侧边栏布局。 |
| `phone-unsupported` | 桌面侧边栏模板不应用于手机端。 |
| `save-failed` | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `unsaved-draft` | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |

### 删除团队推荐布局方案 (`layout.delete-team-layout`)

核对要删除的团队布局内容摘要无误后再删除，防止误删他人同时修改的方案。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间；维护者 |
| 所属功能 | `layout.team-sidebars` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 120)` | 是 | — |
| `expectedDigest` | `string (<= 120)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `deleted` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed-since-seen` | 该团队布局方案已变化，与预期删除的内容不一致。 |
| `missing-template` | 找不到要删除的团队布局方案。 |

### 保留当前个人侧边栏布局 (`layout.dismiss-team-layout`)

记下已看过该团队布局方案，保持本机侧边栏不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `layout.team-sidebars` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `templateId` | `string (<= 120)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `acknowledged` | `boolean` | 是 | — |

### 列出其他设备打开的标签页 (`layout.list-device-tabs`)

列出本人在其他设备离开时私密保存的较新标签页列表。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.account-tabs` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `snapshots` | `array<object> (<= 32)` | 是 | — |

### 列出团队推荐布局方案 (`layout.list-team-layouts`)

并排列出所有待选团队推荐布局方案，不把其中某一个标为最新。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；团队空间 |
| 所属功能 | `layout.team-sidebars` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `offers` | `array<object> (<= 32)` | 是 | — |
| `dismissedIds` | `array<string (<= 120)> (<= 64)` | 是 | — |
| `canRestorePrevious` | `boolean` | 是 | — |

### 打开其他设备的标签页 (`layout.open-device-tabs`)

按追加（默认）或替换方式打开其他设备的非私有现有笔记；替换前检查拖放与未保存草稿并先保存编辑器。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；个人空间 |
| 所属功能 | `layout.account-tabs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `snapshotKey` | `string (<= 180)` | 是 | — |
| `mode` | `enum: append \| replace` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `opened` | `integer (0..40)` | 是 | — |
| `skippedMissing` | `integer (0..40)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `drag-in-progress` | 正在拖放中，请松手后再切换布局。 |
| `missing-snapshot` | 找不到该设备的标签页记录。 |
| `open-failed` | 未能打开所选笔记，请稍后重试。 |
| `save-failed` | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `unsaved-draft` | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |

### 打开窗口布局和标签页 (`layout.open-offers`)

打开团队布局方案、撤销条与其他设备接续标签页对话框。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.team-sidebars` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `opened` | `boolean` | 是 | — |

### 打开启动视图与笔记 (`layout.open-startup-views`)

按需打开个人或团队配置的启动视图与笔记（跳过已打开或不存在的条目）。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.startup-views` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: person \| team` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `opened` | `array<string (<= 400)> (<= 20)` | 是 | — |

### 发布当前侧边栏为团队推荐布局 (`layout.publish-team-layout`)

由维护者显式发布一份独立的团队推荐侧边栏方案，与同时发布的其他方案并列提供，永不自动静默覆盖成员窗口。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；团队空间；仅电脑；维护者 |
| 所属功能 | `layout.team-sidebars` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string (<= 120)` | 否 | — |
| `sidebars` | `object` | 是 | — |
| `startupViews` | `array<object> (<= 20)` | 否 | — |
| `note` | `string (<= 240)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `published` | `boolean` | 是 | — |
| `id` | `string (<= 120)` | 是 | — |
| `digest` | `string (<= 120)` | 是 | — |
| `leftOut` | `array<integer (1..20)> (<= 20)` | 是 | 没有放进去的启动条目，按给出的顺序从 1 数起：Orbit 还无法确认团队能看到它们 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `ghost-leaf` | 侧边栏包含未加载完成的占位标签页，请稍后再发布。 |

### 恢复右侧边栏默认标签页 (`layout.reset-sidebar-defaults`)

重置本机右侧边栏默认标签页记录并重新放入已启用的 Orbit 标签页。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.sidebar-defaults` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `closedCoreTabs` | `integer (0..32)` | 是 | — |
| `addedOrbitTabs` | `integer (0..32)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `drag-in-progress` | 正在拖放中，请松手后再切换布局。 |
| `save-failed` | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `unsaved-draft` | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |

### 恢复默认正文宽度 (`layout.reset-text-width`)

通过 config.update 清除本机或个人层覆盖，回落到下一层默认值。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.text-width` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: device \| person` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `value` | `integer (0..100)` | 是 | — |
| `pixels` | `integer (700..1700)` | 是 | — |
| `source` | `enum: note \| device \| person \| team \| normal` | 是 | — |
| `noteOverride` | `integer (0..100) \| null` | 是 | — |
| `fallbackValue` | `integer (0..100)` | 是 | — |
| `fallbackSource` | `enum: device \| person \| team \| normal` | 是 | — |

### 恢复之前的侧边栏布局 (`layout.restore-previous-sidebars`)

一键撤销团队布局应用，原样恢复应用前自动保存的本机侧边栏布置。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；仅电脑 |
| 所属功能 | `layout.team-sidebars` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `restored` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `drag-in-progress` | 正在拖放中，请松手后再切换布局。 |
| `no-backup` | 没有可恢复的旧侧边栏备份。 |
| `save-failed` | 未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。 |
| `unsaved-draft` | 笔记之外存在未保存的草稿，请先保存或关闭后再继续。 |

### 更新本机窗口布局状态 (`layout.save-device-state`)

静默更新这台设备的侧边栏、标签页或备份状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.sidebar-defaults` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `seededRightTabs` | `array<string (<= 120)> (<= 64)` | 否 | — |
| `keptCoreTabs` | `array<string (<= 120)> (<= 64)` | 否 | — |
| `startupSeeded` | `boolean` | 否 | — |
| `hasStoredWorkspace` | `boolean` | 否 | — |
| `customizedByPerson` | `boolean` | 否 | — |
| `dismissedTeamTemplates` | `array<string (<= 120)> (<= 64)` | 否 | — |
| `priorSidebars` | `object \| null` | 否 | — |
| `openTabs` | `array<string (<= 1000)> (<= 40)` | 否 | — |
| `activeTab` | `string (<= 1000) \| null` | 否 | 仓库内的相对路径 |
| `lastAppliedTabsAt` | `date-time \| null` | 否 | — |
| `ribbonOrder` | `array<string (<= 120)> (<= 64)` | 否 | — |
| `ribbonHidden` | `record<string, boolean>` | 否 | — |
| `statusBarOrder` | `array<string (<= 120)> (<= 64)` | 否 | — |
| `migratedLegacyWidth` | `boolean` | 否 | — |
| `lastOfferShown` | `string (<= 200)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `saved` | `boolean` | 是 | — |

### 记录离开时的标签页 (`layout.save-tab-handoff`)

独自使用时，把打开的标签页存入自己的私密记录，供自己的其他设备接续；团队仓库里只保留在本机。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；个人空间 |
| 所属功能 | `layout.account-tabs` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `deviceName` | `string (<= 120)` | 是 | — |
| `form` | `enum: computer \| phone` | 是 | — |
| `paths` | `array<string (<= 1000)> (<= 40)` | 是 | — |
| `active` | `string (<= 1000) \| null` | 否 | 仓库内的相对路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `saved` | `boolean` | 是 | — |

### 调整功能区入口顺序与显示 (`layout.set-ribbon-prefs`)

排序并隐藏外壳绘制的功能区图标，不新增图标也不强行打开功能区。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.ribbon` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `order` | `array<string (<= 120)> (<= 64)` | 是 | — |
| `hidden` | `record<string, boolean>` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `visibleCount` | `integer (0..64)` | 是 | — |

### 设置启动时打开的视图与笔记 (`layout.set-startup-views`)

保存个人每次启动都会打开的列表，在团队仓库里只留在这台设备上；或由维护者保存团队推荐列表。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.startup-views` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: person \| team` | 是 | — |
| `entries` | `array<object> (<= 20)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `count` | `integer (0..20)` | 是 | — |
| `leftOut` | `array<integer (1..20)> (<= 20)` | 是 | 没有放进去的启动条目，按给出的顺序从 1 数起：Orbit 还无法确认团队能看到它们 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `invalid-entry` | 启动列表包含无效的视图名或路径。 |
| `maintainer-only` | 只有团队维护者可以修改团队推荐启动列表。 |
| `not-shared` | Orbit 还无法确认团队能看到这些笔记，所以没有保存团队的启动列表。 |

### 调整正文宽度 (`layout.set-text-width`)

按像素（700–1700）、刻度（0–100）或步进（±5）调用 config.update 写入对应层级，并同步更新所有窗口的正文宽度样式。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.text-width` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pixels` | `integer (700..1700)` | 否 | — |
| `value` | `integer (0..100)` | 否 | — |
| `delta` | `integer (-100..100)` | 否 | — |
| `scope` | `enum: device \| person \| team` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `value` | `integer (0..100)` | 是 | — |
| `pixels` | `integer (700..1700)` | 是 | — |
| `source` | `enum: note \| device \| person \| team \| normal` | 是 | — |
| `noteOverride` | `integer (0..100) \| null` | 是 | — |
| `fallbackValue` | `integer (0..100)` | 是 | — |
| `fallbackSource` | `enum: device \| person \| team \| normal` | 是 | — |

### 查看窗口布局状态 (`layout.status`)

返回正文宽度、可用的团队布局方案数、跨设备标签页数、功能区与状态栏当前状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `layout.status-bar` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `textWidth` | `object` | 是 | — |
| `pendingTeamOfferCount` | `integer (0..32)` | 是 | — |
| `canRestorePreviousSidebars` | `boolean` | 是 | — |
| `pendingTabCount` | `integer (0..32)` | 是 | — |
| `ribbonCount` | `integer (0..64)` | 是 | — |
| `statusVisibleCount` | `integer (0..16)` | 是 | — |
| `statusOverflowCount` | `integer (0..64)` | 是 | — |
| `statusHiddenCount` | `integer (0..64)` | 是 | — |
| `visibleIds` | `array<string (<= 120)> (<= 16)` | 是 | — |
| `overflowIds` | `array<string (<= 120)> (<= 64)` | 是 | — |
