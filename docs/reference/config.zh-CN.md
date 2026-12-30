# 设置 (`config`)

[English](config.md) | 简体中文 | [参考索引](README.zh-CN.md)

一个入口，一页一类，用自己的话就能找到。

| 属性 | 值 |
| --- | --- |
| 模块 | `config` |
| 依赖 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 14 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `config.open` | 在设置中查找 | — | `config.open` | — |

## 设置

### 保留这台设备的外观 (`config.keep-own-appearance`)

启用后，这台设备的主题、配色、字体与 CSS 片段不再跟随团队统一配置。停用后将恢复跟随团队外观设置。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 高级 |
| 条件 | 团队空间 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 团队更换外观时，这台设备保留自己的外观。 |
| `false` | 团队更换外观时，这台设备跟着换。 |

## 操作

### 开始首次启动 (`config.begin-start`)

判断这台设备是首次启动还是还有未在首页说过的设置；没关掉就退出时，只再显示一次。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `config.first-start` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `settings` | `array<string (<= 160)> (<= 200)` | 是 | — |
| `welcome` | `boolean` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `show` | `boolean` | 是 | — |
| `again` | `boolean` | 是 | — |
| `settings` | `array<string (<= 160)> (<= 200)` | 是 | — |

### 完成首次启动 (`config.finish-start`)

记下关闭首页时上面有哪些设置；说过使用数据之后才会发送。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `config.first-start` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `settings` | `array<string (<= 160)> (<= 200)` | 是 | — |

#### 返回

无返回值。

### 在设置中查找 (`config.open`)

打开 Obsidian 设置里的 Orbit in Obsidian，可以直接到某一页或某一项设置。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `config.unified-settings` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `page` | `string (<= 40)` | 否 | — |
| `setting` | `string (<= 160)` | 否 | — |

#### 返回

无返回值。

### 恢复为团队外观 (`config.revert-appearance`)

清除本机的个人外观覆盖，恢复跟随团队共享外观。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `config.own-appearance` |

#### 输入

无输入参数。

#### 返回

无返回值。

### 保存本机外观差异 (`config.save-appearance-state`)

记录这台设备相对团队外观保留的个人调整。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `config.own-appearance` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `overrides` | `json` | 否 | — |
| `base` | `json` | 否 | — |
| `saved` | `json` | 否 | — |
| `hotkeysBase` | `json` | 否 | — |

#### 返回

无返回值。

### 共享 Obsidian 设置文件 (`config.share-obsidian`)

由维护者把已清理敏感信息的 Obsidian 设置、主题或代码片段共享给团队。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent；团队空间；维护者 |
| 所属功能 | `config.obsidian-shared` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 240)` | 是 | — |
| `content` | `string (<= 500000)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 240)` | 是 | — |
| `removed` | `array<string (<= 200)> (<= 1000)` | 是 | — |

### 修改设置 (`config.update`)

修改设置

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `config.unified-settings` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `set` | `record<string, json>` | 是 | — |
| `for` | `enum: team \| person \| device` | 是 | — |
| `lock` | `boolean` | 否 | — |

#### 返回

无返回值。
