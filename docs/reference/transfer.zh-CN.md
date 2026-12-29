# 迁移 (`transfer`)

[English](transfer.md) | 简体中文 | [参考索引](README.zh-CN.md)

检查旧版插件并在重新加载后切换到新版。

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

### 检查格式升级条件 (`transfer.check-format`)

决策格式 2 要求每人至少有一台兼容设备。升级存储格式还要求近期使用的设备均兼容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `transfer.host` |
| 所属功能 | `transfer.decision-format-readiness` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `format` | `enum: decision \| store` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ready` | `boolean` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-ready` | 设备尚未就绪。请在迁移详情中检查版本和无法读取的文件。 |
| `solo` | 个人仓库没有团队决策格式。 |

### 检查旧版插件和同步状态 (`transfer.inspect`)

列出已安装的旧版插件，检查新版同步是否运行。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `transfer.host` |
| 所属功能 | `transfer.plugin-takeover` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `installed` | `array<string (<= 80)> (<= 32)` | 是 | — |
| `carrierRunning` | `boolean` | 是 | — |

### 检查设备版本与迁移条件 (`transfer.list-devices`)

查看每台设备的版本和兼容性、尚未迁移的成员及团队决策设置。个人仓库只检查这台设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `transfer.host` |
| 所属功能 | `transfer.device-readiness` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `devices` | `array<object> (<= 1000)` | 是 | — |
| `waiting` | `array<string (<= 200)> (<= 1000)` | 是 | — |
| `storeWaiting` | `array<string (<= 200)> (<= 1000)` | 是 | — |
| `team` | `object \| null` | 是 | — |
| `problems` | `array<string (<= 4096)> (<= 1000)` | 是 | — |

### 查看旧版插件 (`transfer.open`)

打开旧版插件接管状态与预览窗口。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `transfer.host` |
| 所属功能 | `transfer.plugin-takeover` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `boolean` | 是 | — |

### 记下这台设备的版本 (`transfer.set-device`)

记录这台设备的 Orbit 版本、支持的决策格式和旧版编号。没有变化时不写。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent；依赖服务 `transfer.host` |
| 所属功能 | `transfer.announce-build` |

#### 输入

无输入参数。

#### 返回

无返回值。
