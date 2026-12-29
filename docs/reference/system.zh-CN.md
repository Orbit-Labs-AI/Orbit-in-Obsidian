# 诊断与维护 (`system`)

[English](system.md) | 简体中文 | [参考索引](README.zh-CN.md)

有事需要你处理时，告诉你原因和下一步。

| 属性 | 值 |
| --- | --- |
| 模块 | `system` |
| 依赖 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 12 全平台，19 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `system.clean-device` | 重建本机缓存 | — | `system.clean-device` | — |
| `system.open-guide` | 打开指南 | — | `system.open-guide` | — |

## 设置

### 指南笔记 (`system.guide-note`)

指定仓库中团队自建的完整协作指南笔记路径，Orbit 内置指南中将提供直达链接。留空则仅展示内置指南。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 512)` |
| 适用层级 | 团队（维护者） |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 团队没有自己的指南，只用内置指南。 |
| 文本 | 团队自己的指南是…。 |

### 首次进入模块时的操作引导 (`system.module-guides`)

第一次打开每个模块时，浮动卡片逐步指出主要按钮及其操作。已查看引导的模块记录在这台设备上；可随时在指南中重看单个模块的引导，或重置全部模块引导记录。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 在这台设备上第一次打开模块时，自动显示操作引导。 |
| `false` | 在这台设备上打开模块时，不自动显示操作引导。 |

## 操作

### 检查更新 (`system.check-build`)

只从 Orbit 官方发布页获取版本清单和校验值，核对本机文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `system.builds`、`net` |
| 所属功能 | `system.verified-build-delivery` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `phase` | `enum (11)` | 是 | 更新状态 |
| `version` | `string (<= 40)` | 否 | — |
| `reason` | `enum: work \| draft \| export \| answer \| tour \| recording` | 否 | — |

#### 示例

```json
{
  "input": {}
}
```

### 重建本机缓存 (`system.clean-device`)

从记录重建本机索引，保留笔记、草稿、设置和未同步的修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `system.device-indexes` |
| 所属功能 | `system.clean-device-and-rebuild` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `read` | `integer (>= 0)` | 是 | — |
| `ms` | `integer (>= 0)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `failed` | 无法重建索引，请检查本机记录和可用空间。 |
| `stale` | 记录有变或不完整，已停止重建。 |

#### 示例

```json
{
  "input": {}
}
```

### 一次提交清理共享文件 (`system.clean-shared`)

只移除刚刚确认的过期文件。保留笔记、记录、设置和未同步的修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；团队空间；仅电脑；Git；维护者；依赖服务 `system.shared-files` |
| 所属功能 | `system.clean-shared` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `preview` | `string (<= 160)` | 是 | 本次预览编号 |
| `confirm` | `boolean` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `integer (0..2000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请先完成迁移和同步，并检查设备版本。 |
| `failed` | 无法核实清理结果。请检查同步状态，再重新预览。 |
| `stale` | 预览已失效。请重新查看文件。 |

### 复制以便反馈 (`system.copy-report`)

复制最近的诊断记录，不含笔记内容和个人信息。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `clipboard` |
| 所属功能 | `system.diagnostics-query` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 复制更新提示词 (`system.copy-update`)

复制已核实版本的更新说明，供 Agent 使用。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `clipboard` |
| 所属功能 | `system.release-announcements` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 立即保存日志 (`system.flush`)

把尚未保存的诊断记录写入这台设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.diagnostics-query` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 过期共享文件 (`system.inspect-shared`)

查看旧版索引和长期不用的设备标记，不改动任何文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；团队空间；仅电脑；Git；维护者；依赖服务 `system.shared-files` |
| 所属功能 | `system.clean-shared` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `preview` | `string (<= 160) \| null` | 是 | 本次预览编号 |
| `files` | `array<object> (<= 2000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `busy` | 请先完成迁移和同步，并检查设备版本。 |
| `failed` | 无法核实清理结果。请检查同步状态，再重新预览。 |
| `stale` | 预览已失效。请重新查看文件。 |

### 记下看过的一站 (`system.note-seen`)

只记在这台设备上，导览下次从停下的地方继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.interface-tour` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `seen` | `string (<= 40)` | 是 | 哪一步或哪一站 |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {
    "seen": "board"
  }
}
```

### 打开指南 (`system.open-guide`)

离线打开 Orbit 指南，或直接跳到指定页面和章节。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.guide-reader` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 80)` | 否 | 指南页面 |
| `section` | `string (<= 80)` | 否 | 章节 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 80)` | 否 | — |
| `section` | `string (<= 80)` | 否 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看本机日志 (`system.recent`)

按功能、步骤、类型和时间筛选，最近的记录排在前面。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.diagnostics-query` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `module` | `enum: store \| card \| diagram \| project \| sync \| system` | 否 | 哪项功能 |
| `step` | `enum (13)` | 否 | 哪一步 |
| `level` | `enum: error \| warning \| refused \| slow \| info \| resolved` | 否 | 记录类型 |
| `since` | `date-time` | 否 | 从何时起 |
| `limit` | `integer (1..500)` | 否 | 最多返回几条 |

#### 返回

`array<object> (<= 500)`

#### 示例

```json
{
  "input": {
    "level": "warning"
  }
}
```

### 版本说明 (`system.release-notes`)

在浏览器中打开 Orbit 的官方页面。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `system.builds` |
| 所属功能 | `system.release-announcements` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 重置模块操作引导 (`system.reset-module-guides`)

清除这台设备上已看过模块引导的记录，下次进入模块时会再次自动显示。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.module-onboarding` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `cleared` | `integer (0..80)` | 是 | 已清除几个模块的记录 |

#### 示例

```json
{
  "input": {},
  "output": {
    "cleared": 2
  }
}
```

### 空闲时重启 (`system.restart`)

等正在进行的工作完成，保存标签页并再次核对文件后重启 Obsidian。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `system.builds` |
| 所属功能 | `system.deferred-reload` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `enum: cancel` | 否 | — |

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

### 开始模块操作引导 (`system.start-module-guide`)

打开或重看指定模块的交互引导，逐步指出它的主要按钮和操作。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.module-onboarding` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `module` | `string (<= 40)` | 是 | 模块 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `active` | `boolean` | 是 | 引导是否正在进行 |
| `module` | `string (<= 40)` | 是 | 哪个模块 |
| `steps` | `integer (0..20)` | 是 | 共有几步 |
| `seen` | `boolean` | 是 | 这台设备是否已看过 |

#### 示例

```json
{
  "input": {
    "module": "board"
  },
  "output": {
    "active": true,
    "module": "board",
    "steps": 3,
    "seen": false
  }
}
```

### 开始界面导览 (`system.start-tour`)

逐站介绍界面，每一站都可以试一试；从上次停下的地方继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.interface-tour` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `active` | `boolean` | 是 | 导览是否正在进行 |
| `seen` | `integer (0..80)` | 是 | 看过几站 |
| `total` | `integer (0..80)` | 是 | 这里共有几站 |

#### 示例

```json
{
  "input": {},
  "output": {
    "active": true,
    "seen": 1,
    "total": 4
  }
}
```

### 统计本机日志 (`system.stats`)

查看保留、待保存和因写满而跳过的条数。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `system.diagnostics-query` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `retained` | `integer (0..500)` | 是 | — |
| `pending` | `integer (0..500)` | 是 | — |
| `dropped` | `integer (>= 0)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 更新指南 (`system.update-guide`)

在浏览器中打开 Orbit 的官方页面。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `system.builds` |
| 所属功能 | `system.release-announcements` |

#### 输入

无输入参数。

#### 返回

无返回值。

#### 示例

```json
{
  "input": {}
}
```

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `system.verified-build-delivery` | 校验随仓库分发的完整构建并提示待重启 | `system.check-build` | 只从 Orbit 官方发布页获取版本清单和校验值，核对本机文件。 |
