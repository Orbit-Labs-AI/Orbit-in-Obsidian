# 迁移 (`transfer`)

[English](transfer.md) | 简体中文 | [参考索引](README.zh-CN.md)

检查旧版插件，或在重新加载后切回旧版。

| 属性 | 值 |
| --- | --- |
| 模块 | `transfer` |
| 依赖 | [`config`](config.zh-CN.md)、`host`、[`store`](store.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 4 全平台，9 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `transfer.open` | 查看旧版插件 | — | `transfer.open` | — |

## 操作

### 切回旧版插件 (`transfer.handback`)

还原这台设备原来的插件列表并重新加载 Obsidian。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `transfer.host` |
| 所属功能 | `transfer.handoff-journal` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 检查旧版插件和同步状态 (`transfer.inspect`)

列出已安装的旧版插件，检查新版同步是否运行。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `transfer.host` |
| 所属功能 | `transfer.plugin-takeover` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `installed` | `array<string (<= 80)> (<= 32)` | 是 | — |
| `carrierRunning` | `boolean` | 是 | — |

### 查看旧版插件 (`transfer.open`)

打开旧版插件接管状态与预览窗口。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `transfer.host` |
| 所属功能 | `transfer.plugin-takeover` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `boolean` | 是 | — |
