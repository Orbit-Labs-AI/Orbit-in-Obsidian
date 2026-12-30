# 分栏视图 (`split`)

[English](split.md) | 简体中文 | [参考索引](README.zh-CN.md)

把文件分栏列出，人和 Agent 的分开。

| 属性 | 值 |
| --- | --- |
| 模块 | `split` |
| 依赖 | [`ui`](ui.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 22 全平台，4 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `split.create-snapshot` | 保存本机分区快照 | — | `split.create-snapshot` | — |
| `split.move-to-agent` | 把这个文件换到 Agent 分区 | — | `split.switch-section` | 打开笔记时 |
| `split.move-to-human` | 把这个文件换到人工分区 | — | `split.switch-section` | 打开笔记时 |
| `split.open-agent` | 打开 Agent 栏 | — | `split.open-agent` | — |
| `split.open-folder-picker` | 移动到文件夹… | — | `split.open-folder-picker` | 打开笔记时 |
| `split.open-history` | 打开分区操作历史 | — | `split.open-history` | — |
| `split.toggle-agent` | 收起或展开 Agent 栏 | — | `split.toggle-pane` | — |
| `split.toggle-agent-notes` | 显示或收起 Agent 笔记 | — | `split.toggle-kind-visibility` | — |
| `split.toggle-logs` | 显示或收起 Agent 日志 | — | `split.toggle-kind-visibility` | — |
| `split.toggle-middle` | 收起或展开中栏 | — | `split.toggle-pane` | — |
| `split.toggle-unified` | 切换分栏和单个列表 | — | `split.toggle-unified` | — |
| `split.toggle-upper` | 收起或展开上栏 | — | `split.toggle-pane` | — |
| `split.undo-last-change` | 撤销文件列表中的上次操作 | — | `split.undo-last` | — |

## 设置

### 分区移动保存位置 (`split.default-move-scope`)

更改分区不会移动文件，未确认可共享的路径只保存在本机。

| 属性 | 值 |
| --- | --- |
| 默认值 | `vault` (仓库共享规则) |
| 类型与范围 | `vault` (仓库共享规则)、`device` (仅这台设备) |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `vault` (仓库共享规则) | 在这台设备上给可以共享的文件换分区，所有设备都跟着换。 |
| `device` (仅这台设备) | 在这台设备上给文件换分区，其他设备不变。 |

### 这台设备的分区规则 (`split.device-rules`)

匹配的文件归入 Agent 分区，前面加 ! 则归入人工分区。

| 属性 | 值 |
| --- | --- |
| 默认值 | `["AGENTS.md"]` |
| 类型与范围 | `array<string> (<= 100)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 这台设备没有自己的分区规则。 |
| 1 项 | 这台设备自己的分区规则只有一条：A。 |
| 多项 | 这台设备自己的分区规则有 3 条。 |

### 隐藏项例外规则 (`split.hidden-exceptions`)

名字前加 ! 表示隐藏，不加表示显示，例如 !node_modules。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 100)` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 这台设备上，以点开头的文件没有例外。 |
| 1 项 | 这台设备上，以点开头的文件有一个例外：A。 |
| 多项 | 这台设备上，以点开头的文件有 3 个例外。 |

### 隐藏的文件后缀 (`split.hidden-extensions`)

在文件列表中隐藏这些后缀的文件。文件本身保留，仍可通过搜索和链接打开。

| 属性 | 值 |
| --- | --- |
| 默认值 | `[]` |
| 类型与范围 | `array<string> (<= 50)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `[]` | 文件列表显示所有类型的文件。 |
| 1 项 | 文件列表不显示 A 文件。 |
| 多项 | 文件列表不显示 … 等 … 种文件。 |

### 隐藏项归属分区 (`split.hidden-section`)

设置以点开头的文件归入哪个分区。这类文件通常由程序写入，默认归入 Agent 分区。

| 属性 | 值 |
| --- | --- |
| 默认值 | `agent` (Agent 分区) |
| 类型与范围 | `agent` (Agent 分区)、`human` (人工分区) |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `agent` (Agent 分区) | 在这台设备上，以点开头的文件归入 Agent 分区。 |
| `human` (人工分区) | 在这台设备上，以点开头的文件归入人工分区。 |

### 分区修改记录 (`split.keep-history`)

记录对文件分区的每次修改，以便撤销。记录只保存在这台设备上。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 文件换分区时，这台设备留下记录，可以撤销。 |
| `false` | 文件换分区时，这台设备不留记录，不能撤销。 |

### 文件列表的样式 (`split.layout`)

分栏把常用文件夹、自己的文件和 Agent 的文件分开列出，文件本身不移动。

| 属性 | 值 |
| --- | --- |
| 默认值 | `panes` (分成三栏) |
| 类型与范围 | `panes` (分成三栏)、`lists` (上下两个列表)、`single` (不分栏) |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `panes` (分成三栏) | 这台设备的文件列表分成三栏。 |
| `lists` (上下两个列表) | 这台设备的文件列表分成上下两个列表。 |
| `single` (不分栏) | 这台设备的文件列表不分栏，用 Obsidian 自己的。 |

### 展开自己的成员文件夹 (`split.member-folders`)

打开文件列表时展开你自己的成员文件夹，并收起其他成员的。文件夹属于谁，在“成员”设置中指定。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 文件列表打开时，展开你的成员文件夹，收起其他成员的。 |
| `false` | 文件列表打开时，成员文件夹保持原样。 |

### 日期倒序 (`split.newest-first`)

名称以日期开头的文件和文件夹（例如 2026-12-29）按最新的在前排列，其他条目的顺序不变。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 个人（所有设备） |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 名称以日期开头的文件，最新的排在前面。 |
| `false` | 名称以日期开头的文件，和其他文件一样排序。 |

### 分区识别属性名 (`split.section-property`)

Orbit 从笔记的这个属性读取它所在的分区。改用其他名称后，不再读取原来的属性。

| 属性 | 值 |
| --- | --- |
| 默认值 | `"workspace"` |
| 类型与范围 | `string (<= 60)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 分区不看笔记的属性。 |
| `"workspace"` | 笔记放在哪个分区，也看它的属性 workspace。 |

### 显示点开头隐藏项 (`split.show-hidden`)

在文件列表中显示以点开头的文件和文件夹，例如 .claude 文件夹中的说明和记录。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备的文件列表显示以点开头的文件和文件夹。 |
| `false` | 这台设备的文件列表不显示以点开头的文件和文件夹。 |

### 显示 Orbit 记录文件夹 (`split.show-records`)

任务、评论、决策和设置保存在 Orbit-Ob 文件夹中，由 Orbit 读写，请勿手动修改。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台设备的文件列表显示 Orbit 的记录文件夹。 |
| `false` | 这台设备的文件列表不显示 Orbit 的记录文件夹。 |

## 操作

### 保存本机私有分区规则 (`split.apply-local-rules`)

将未确认可共享的分区、通配符、隐藏例外和栏文件夹保存到这台设备的规则中。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-rules` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 处理中断的移动 (`split.continue-move`)

移动中断后，继续移动其余文件、把已移动的移回，或保持现状。Orbit 自己不会做这个选择。动手之前检查全部步骤，包括文件夹里的每一项，每一步再查一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `split.move-host`、`split.link-host` |
| 所属功能 | `split.drag-drop` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | 是 | — |
| `how` | `enum: rest \| back \| leave` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move) \| null` | 是 | — |
| `moved` | `array<object> (<= 10000)` | 是 | — |
| `left` | `array<object> (<= 10000)` | 是 | — |
| `repaired` | `integer (0..1000000)` | 是 | — |
| `lost` | `array<object> (<= 10000)` | 是 | 没能修复的链接 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `another-waits` | 正在检查上次中断的移动，请稍候再试。 |
| `not-allowed-here` | 其中有你无权移动的文件，所以全部留在原处。 |
| `nothing-to-move` | 没有可以移动的文件。 |
| `rights-unknown` | 还不知道你能修改哪些文件夹，请稍候再试。 |

### 复制文件或文件夹 (`split.copy`)

把文件和文件夹复制进一个文件夹。同名时加上编号，从不覆盖；有一项不能复制时，一项也不复制。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `split.move-host`、`split.link-host` |
| 所属功能 | `split.paste-and-import` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | 是 | 要处理的文件和文件夹 |
| `into` | `string (<= 1000)` | 是 | 放进哪个文件夹，空白表示仓库根目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `copied` | `array<object> (<= 10000)` | 是 | — |
| `left` | `array<object> (<= 10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `another-waits` | 正在检查上次中断的移动，请稍候再试。 |
| `not-allowed-here` | 其中有你无权移动的文件，所以全部留在原处。 |
| `nothing-to-move` | 没有可以移动的文件。 |
| `rights-unknown` | 还不知道你能修改哪些文件夹，请稍候再试。 |

#### 示例

```json
{
  "input": {
    "paths": [
      "Notes/Plan.md"
    ],
    "into": "Archive drafts"
  }
}
```

### 在当前栏新建笔记或文件夹 (`split.create-in-pane`)

在当前栏的活动文件夹中新建笔记或文件夹，跳过归档与受保护路径。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.new-item-routing` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 否 | 栏编号 |
| `kind` | `enum: note \| folder` | 是 | — |
| `folder` | `string (<= 1000)` | 否 | 仓库内的相对路径，空白表示仓库根目录 |
| `name` | `string (<= 200)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 仓库内的相对路径，空白表示仓库根目录 |
| `pane` | `string (<= 80)` | 是 | 栏编号 |

### 保存本机分区快照 (`split.create-snapshot`)

在本机保存当前分栏配置与分区规则的命名快照，便于日后回退。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string (<= 120)` | 否 | 快照名称 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `snapshot` | `key(split-snapshot)` | 是 | — |

### 展开或收起一栏的所有文件夹 (`split.expand-all`)

展开或收起一栏里的所有文件夹。文件很多时分批展开，期间仍可滚动和点击。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.pane-options` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 是 | 栏编号 |
| `open` | `boolean` | 是 | 展开还是收起 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folders` | `integer (0..500000)` | 是 | — |

### 跟随文件改名 (`split.follow-paths`)

改名或共享范围变化时保留分区、标记和分栏文件夹。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-rules` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: vault \| device \| state \| snapshots` | 是 | — |
| `moves` | `array<object> (<= 10000)` | 是 | — |

#### 返回

无返回值。

### 读取旧版分区规则 (`split.import-rules`)

在接管时读取一次旧版文件中的规则。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-rules` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: vault \| device` | 是 | 保存位置 |
| `patterns` | `array<object> (<= 10000)` | 是 | — |

#### 返回

无返回值。

### 检查路径分区归属 (`split.inspect-path`)

查看文件或文件夹的分区、类别、分栏和可见性，了解分区是由直接指定、匹配规则、属性、文件夹还是默认设置决定的。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.inspect-path` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 仓库内的相对路径，空白表示仓库根目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 仓库内的相对路径，空白表示仓库根目录 |
| `exists` | `boolean` | 是 | — |
| `section` | `enum: human \| agent` | 是 | 目标分区 |
| `kind` | `enum: record \| audit \| null` | 是 | 标记类型 |
| `pane` | `string (<= 80)` | 是 | 栏编号 |
| `visible` | `boolean` | 是 | — |
| `hiddenBy` | `enum (7)` | 是 | — |
| `summary` | `string (<= 1200)` | 是 | — |

### 记下一次移动 (`split.keep-move`)

在这台设备上保存移动计划、链接和结果，以便中断后恢复。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `split.drag-drop` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | 否 | — |
| `value` | `object` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | 是 | — |

### 保存接管的分栏记录 (`split.keep-previous`)

将旧设备上的一组记录保存在本机。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `part` | `enum: folders \| snapshots \| moves \| state` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `imported` | `integer (0..50)` | 是 | — |
| `omitted` | `integer (0..1000000)` | 是 | — |

### 列出分区操作历史 (`split.list-history`)

按时间合并列出本机规则修改记录与本机快照；仓库记录撤销会保留他人同时修改的项并予以说明。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `before` | `string (<= 120)` | 否 | — |
| `limit` | `integer (1..200)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | 是 | — |
| `hasMore` | `boolean` | 是 | — |

### 列出分栏配置 (`split.list-panes`)

返回所有分栏、所属文件夹、兜底标记、收起状态和当前范围。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.api` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `includeHidden` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `panes` | `array<object> (<= 16)` | 是 | — |
| `catchAll` | `string (<= 80)` | 是 | 栏编号 |
| `hasAgentPane` | `boolean` | 是 | — |

### 设为或取消 Agent 日志与笔记 (`split.mark-kind`)

标记或取消标记 Agent 日志或 Agent 笔记。确认可共享的路径写入共享记录，其余路径保存在本机规则。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.mark-logs-and-agent-notes` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | 是 | — |
| `kind` | `enum: record \| audit \| ordinary \| inherit` | 是 | — |
| `marked` | `boolean` | 否 | — |
| `scope` | `enum: vault \| device` | 否 | 保存位置 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `updated` | `array<string (<= 1000)> (<= 10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-agent-pane` | 当前没有可见的 Agent 栏，无法标记为 Agent 日志或笔记。 |

### 移动文件或文件夹 (`split.move`)

把文件和文件夹移进一个文件夹，指向它们和它们里面的链接保持有效。有一项不能移动时，全部留在原处。同名文件会加上编号，从不覆盖。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `split.move-host`、`split.link-host` |
| 所属功能 | `split.drag-drop` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | 是 | 要处理的文件和文件夹 |
| `into` | `string (<= 1000)` | 是 | 放进哪个文件夹，空白表示仓库根目录 |
| `section` | `enum: human \| agent` | 否 | 目标分区 |
| `links` | `enum: update \| leave` | 否 | 默认更新其他笔记中的链接 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move) \| null` | 是 | — |
| `moved` | `array<object> (<= 10000)` | 是 | — |
| `left` | `array<object> (<= 10000)` | 是 | — |
| `repaired` | `integer (0..1000000)` | 是 | — |
| `lost` | `array<object> (<= 10000)` | 是 | 没能修复的链接 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `another-waits` | 正在检查上次中断的移动，请稍候再试。 |
| `not-allowed-here` | 其中有你无权移动的文件，所以全部留在原处。 |
| `nothing-to-move` | 没有可以移动的文件。 |
| `rights-unknown` | 还不知道你能修改哪些文件夹，请稍候再试。 |

#### 示例

```json
{
  "input": {
    "paths": [
      "Notes/Plan.md",
      "Notes/Pictures"
    ],
    "into": "Projects/Harbour"
  }
}
```

### 将本机分区规则移入仓库规则 (`split.move-device-rules-to-vault`)

将这台设备中已确认可共享的分区、通配符、隐藏例外和栏文件夹移入仓库共享规则，其余规则保留在本机。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-rules` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `patterns` | `integer (0..500)` | 是 | — |
| `places` | `integer (0..10000)` | 是 | — |

### 打开 Agent 栏 (`split.open-agent`)

打开、展开并聚焦 Agent 栏，无需指定文件路径。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.sections` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `boolean` | 是 | — |

### 打开文件列表 (`split.open-files`)

从旧分栏标签页打开 Obsidian 的文件列表。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.three-panes` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `enum: agent \| middle` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `boolean` | 是 | — |

### 移动到文件夹… (`split.open-folder-picker`)

打开文件夹选择器，将所选文件或文件夹移到目标文件夹。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.move-to-folder` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 否 | 仓库内的相对路径，空白表示仓库根目录 |
| `paths` | `array<string (<= 1000)> (<= 10000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `opened` | `boolean` | 是 | — |

### 打开分区操作历史 (`split.open-history`)

打开分区操作历史与本机快照弹窗。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `opened` | `boolean` | 是 | — |

### 为什么在这个分区？ (`split.open-reason`)

打开一个窗口，说明文件或文件夹所在的分区由直接指定、匹配规则、属性、文件夹还是默认设置决定。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.inspect-path` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 仓库内的相对路径，空白表示仓库根目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `opened` | `boolean` | 是 | — |

### 恢复本机分区快照 (`split.restore-snapshot`)

恢复指定的本机分区快照中的仓库配置与本机规则；与其他设备同时发布的分栏配置并列显示为冲突，不会静默覆盖。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `snapshot` | `key(split-snapshot)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `restored` | `boolean` | 是 | — |
| `notRestored` | `array<string (<= 80)> (<= 10)` | 是 | — |

### 继续恢复分区快照 (`split.restore-step`)

每次恢复一个存储位置，最后清除本机恢复标记。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `snapshot` | `key(split-snapshot)` | 是 | — |
| `stage` | `enum: begin \| vault \| rules \| finish` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `token` | `key(restore)` | 是 | — |

### 在文件列表中显示 (`split.reveal`)

在文件所属的栏中找到它：展开这一栏，切换到它的文件夹，必要时显示收起的 Agent 日志或笔记。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.reveal-in-pane` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | 仓库内的相对路径，空白表示仓库根目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80) \| null` | 是 | 栏编号 |
| `why` | `enum: hidden \| records \| extension \| missing \| null` | 是 | — |

#### 示例

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### 切换栏的根文件夹 (`split.scope-pane`)

在本机将指定栏限定到某个一级文件夹，或显示该栏全部文件夹。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.folder-switcher` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 是 | 栏编号 |
| `folder` | `string (<= 1000) \| null` | 是 | 仓库内的相对路径，空白表示仓库根目录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 是 | 栏编号 |
| `folder` | `string (<= 1000) \| null` | 是 | 仓库内的相对路径，空白表示仓库根目录 |

### 更改一栏的排序 (`split.set-sort`)

更改一栏在这台设备上的排序方式，其他栏不变。不写排序方式时，跟随 Obsidian 文件列表的排序；不写栏时，对所有栏生效。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.pane-options` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 否 | 栏编号 |
| `order` | `enum: alphabetical \| alphabeticalReverse \| byModifiedTime \| byModifiedTimeReverse \| byCreatedTime \| byCreatedTimeReverse` | 否 | 排序方式 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `sorted` | `array<string (<= 80)> (<= 32)` | 是 | — |

### 查看分栏视图状态 (`split.status`)

返回分栏设置与文件统计。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.api` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `active` | `boolean` | 是 | — |
| `unified` | `boolean` | 是 | — |
| `paneCount` | `integer (0..16)` | 是 | — |
| `humanCount` | `integer (0..500000)` | 是 | — |
| `agentCount` | `integer (0..500000)` | 是 | — |
| `logCount` | `integer (0..500000)` | 是 | — |
| `agentNoteCount` | `integer (0..500000)` | 是 | — |
| `hiddenCount` | `integer (0..500000)` | 是 | — |

### 切换文件所属分区 (`split.switch-section`)

切换文件所属分区而不移动文件。确认可共享的路径写入共享记录，其余路径保存在本机规则。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.move-section` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | 是 | — |
| `section` | `enum: human \| agent` | 是 | 目标分区 |
| `scope` | `enum: vault \| device` | 否 | 保存位置 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `updated` | `array<string (<= 1000)> (<= 10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-agent-pane` | 当前没有可见的 Agent 栏，不能将文件切入不可见分区。 |

### 接管旧版的分栏状态 (`split.take-over`)

读取旧版在这台设备上留下的分栏文件夹、范围、栏高、命名快照、历史和中断的移动。只读取，不删除，可以重复运行。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `split.section-history` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |

### 切换 Agent 日志与笔记显示 (`split.toggle-kind-visibility`)

在本机展开或收起指定栏或文件夹中的 Agent 日志或 Agent 笔记。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.logs-and-agent-notes` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | `enum: record \| audit` | 是 | 标记类型 |
| `pane` | `string (<= 80)` | 否 | 栏编号 |
| `folder` | `string (<= 1000)` | 否 | 仓库内的相对路径，空白表示仓库根目录 |
| `visible` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `visible` | `boolean` | 是 | — |

### 收起或展开分栏 (`split.toggle-pane`)

在本机收起、展开或调整指定分栏的高度占比。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.collapse-panes` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 是 | 栏编号 |
| `collapsed` | `boolean` | 否 | — |
| `weight` | `number (0..100)` | 否 | — |
| `weights` | `record<string, number (0..100)>` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | 是 | 栏编号 |
| `collapsed` | `boolean` | 是 | — |

### 切换分栏和单个列表 (`split.toggle-unified`)

在本机切换分栏视图与单树统一视图，保留已记忆的栏高。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.unified-view` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `unified` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `unified` | `boolean` | 是 | — |

### 撤销本机分区规则修改 (`split.undo-device-change`)

撤销这台设备上最近一次或指定的本机分区规则修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entryId` | `string (<= 80)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `undone` | `boolean` | 是 | — |
| `entryId` | `string (<= 80) \| null` | 是 | — |

### 撤销文件列表中的上一步 (`split.undo-last`)

撤销你在这台设备的文件列表中最近做的一步，无论是移动文件、更换分区、标记还是修改本机规则。给出历史中的一条时，从最近的一步开始，一直撤销到这一条为止。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `to` | `string (<= 200)` | 否 | 历史中的一条，来自 split.list-history |
| `dryRun` | `boolean` | 否 | 只说明会发生什么，不做更改 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `undid` | `array<object> (<= 200)` | 是 | — |
| `moved` | `array<object> (<= 10000)` | 是 | — |
| `left` | `array<object> (<= 10000)` | 是 | — |
| `lost` | `array<object> (<= 10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `another-waits` | 正在检查上次中断的移动，请稍候再试。 |
| `not-allowed-here` | 其中有你无权移动的文件，所以全部留在原处。 |
| `nothing-to-move` | 没有可以移动的文件。 |
| `nothing-to-undo` | 这台设备上没有可以撤销的步骤。 |
| `rights-unknown` | 还不知道你能修改哪些文件夹，请稍候再试。 |

### 撤销上次分区修改 (`split.undo-last-change`)

撤销这台设备上最近一次分区修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-history` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `undone` | `boolean` | 是 | — |

### 撤销一次移动 (`split.undo-move`)

把一次移动的文件移回原来的文件夹，链接恢复原文，分区也一起恢复。之后又被移动的文件留在现在的位置，并逐一说明。动手之前检查全部步骤，包括文件夹里的每一项，每一步再查一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `split.move-host`、`split.link-host` |
| 所属功能 | `split.section-history` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | 是 | — |
| `dryRun` | `boolean` | 否 | 只说明会发生什么，不做更改 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(split-move) \| null` | 是 | — |
| `moved` | `array<object> (<= 10000)` | 是 | — |
| `left` | `array<object> (<= 10000)` | 是 | — |
| `repaired` | `integer (0..1000000)` | 是 | — |
| `lost` | `array<object> (<= 10000)` | 是 | 没能修复的链接 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `another-waits` | 正在检查上次中断的移动，请稍候再试。 |
| `not-allowed-here` | 其中有你无权移动的文件，所以全部留在原处。 |
| `nothing-to-move` | 没有可以移动的文件。 |
| `rights-unknown` | 还不知道你能修改哪些文件夹，请稍候再试。 |

### 管理分栏名称与顺序 (`split.update-pane`)

可视化创建、重命名、排序、分配文件夹、指定兜底栏、隐藏或删除分栏；读取时始终保证恰好一个可见人工栏接收其余所有文件，并发发布的布局作为冲突呈现。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.manage-panes` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `enum (7)` | 是 | — |
| `pane` | `string (<= 80)` | 否 | 栏编号 |
| `name` | `object` | 否 | — |
| `section` | `enum: human \| agent` | 否 | 目标分区 |
| `folders` | `array<object> (<= 64)` | 否 | — |
| `order` | `array<string (<= 80)> (<= 8)` | 否 | — |
| `scope` | `enum: vault \| device` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `panes` | `array<object> (<= 8)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `last-catch-all` | 至少保留一个可见人工栏接收未分配的文件夹与文件。 |

### 保存分区通配符规则 (`split.update-rules`)

保存仓库或本机的通配符规则与精确路径归属（不支持正则表达式）。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `split.section-rules` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: vault \| device` | 是 | 保存位置 |
| `patterns` | `array<object> (<= 500)` | 是 | — |
| `hiddenExceptions` | `array<string (<= 1000)> (<= 500)` | 否 | — |
| `places` | `record<string, object>` | 否 | — |
| `paneFolders` | `record<string, array<object> (<= 64)>` | 否 | — |
| `clearPlaces` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `count` | `integer (0..500)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `regex-unsupported` | 分区规则仅支持通配符，不支持正则表达式。 |

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `split.member-folders` | 自动展开当前成员的文件夹 | `split.member-folders` | 打开文件列表时展开你自己的成员文件夹，并收起其他成员的。文件夹属于谁，在“成员”设置中指定。 |
