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

### 列出需要查看的内容 (`transfer.list-remarks`)

接管时读不出来、相互冲突或需要决定的旧内容，附原文、位置和原因。Agent 看不到私人内容，只会知道有几条。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `transfer.quarantine-unreadable-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `settled` | `boolean` | 否 | 也列出已经处理的 |
| `after` | `key(remark)` | 否 | 哪一条说明 |
| `most` | `integer (1..200)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `remarks` | `array<object> (<= 200)` | 是 | — |
| `private` | `integer (0..5000)` | 是 | — |
| `next` | `key(remark) \| null` | 是 | 哪一条说明 |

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

### 保留草稿导入记录 (`transfer.remember-drafts`)

在本机记录已导入的草稿编号，删除后不会再次导入。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `transfer.plugin-takeover` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `keys` | `array<string (<= 120)> (<= 200)` | 是 | — |
| `report` | `object` | 是 | — |

#### 返回

无返回值。

### 导入本机旧草稿 (`transfer.retry`)

只导入当前账号尚未接管的本机草稿，不发送、不覆盖已有草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `transfer.old-version`、`transfer.old-device` |
| 所属功能 | `transfer.plugin-takeover` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `things` | `array<object> (<= 50)` | 是 | — |

### 保留未能导入的原文 (`transfer.save-remarks`)

在本机保留未能读取或有冲突的原文和位置，不将其同步。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `transfer.quarantine-unreadable-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `batch` | `string (<= 80)` | 是 | — |

#### 返回

无返回值。

### 记录本机迁移进度 (`transfer.save-run`)

记录开始和完成时间、各类记录的数量，便于中断后核对。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `transfer.import-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `store` | `enum: team \| personal \| mixed` | 是 | — |
| `run` | `key(run)` | 否 | 哪一次接管 |
| `counts` | `array<object> (<= 100)` | 是 | — |
| `complete` | `boolean` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run)` | 是 | 哪一次接管 |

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

### 从旧版接管全部内容 (`transfer.start`)

把旧版里的任务、项目、讨论、决策、消息等连同作者和时间写进新版。旧文件一个字都不改；中断后再按一次就接着做，不会重复。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `transfer.old-version` |
| 所属功能 | `transfer.import-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `trial` | `boolean` | 否 | 只数一遍，什么都不写 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `run` | `key(run) \| null` | 是 | 哪一次接管 |
| `whole` | `boolean` | 是 | 全部读完，没有中断 |
| `counts` | `array<object> (<= 100)` | 是 | — |
| `looks` | `integer (0..5000)` | 是 | 有几条需要查看 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `maintainer-first` | 团队的旧记录由一位维护者接管一次，其他人不需要再做。 |
| `nothing-old` | 这个仓库里没有旧版 Orbit 的记录。 |
| `running` | 接管正在进行。 |
| `sync-pending` | 旧版的文件还没有同步完，完成后再试。 |

### 查看迁移进度 (`transfer.status`)

检查导入进度、每类记录的数量和需要核对的问题。旧文件不会被改写。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `transfer.old-version` |
| 所属功能 | `transfer.import-records` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `is` | `enum: nothing \| waits \| running \| stopped \| done` | 是 | — |
| `store` | `enum: team \| personal \| mixed \| null` | 是 | — |
| `waits` | `object \| null` | 是 | 在等什么 |
| `now` | `object \| null` | 是 | — |
| `first` | `object \| null` | 是 | — |
| `later` | `array<object> (<= 50)` | 是 | 后续导入，最近的在前 |
| `looks` | `integer (0..5000)` | 是 | — |
| `things` | `array<object> (<= 50)` | 是 | — |
| `stays` | `array<object> (<= 100)` | 是 | 留在旧位置、不接管的内容和原因 |

### 停止接管 (`transfer.stop`)

停止本次接管。已导入的记录保留，稍后可以继续。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `transfer.old-version` |
| 所属功能 | `transfer.import-records` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 标记为已处理 (`transfer.update-remark`)

看过了，不需要再提醒；旧文件不变。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `transfer.quarantine-unreadable-note` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `remark` | `key(remark)` | 是 | 哪一条说明 |

#### 返回

无返回值。
