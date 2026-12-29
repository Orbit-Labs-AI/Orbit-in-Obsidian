# 同步与备份 (`sync`)

[English](sync.md) | 简体中文 | [参考索引](README.zh-CN.md)

让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。

| 属性 | 值 |
| --- | --- |
| 模块 | `sync` |
| 依赖 | `host`、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 32 未声明 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `sync.open` | 查看同步状态 | — | `sync.open` | — |
| `sync.pause` | 暂停同步 | — | — | — |
| `sync.resume` | 继续同步 | — | — | — |
| `sync.run` | 立即同步 | — | `sync.now` | 仅电脑 |

## 设置

### 用 Git 同步仓库 (`sync.git`)

在这台电脑上，把修改发到仓库的 Git 远端，并收取别处的修改。

| 属性 | 值 |
| --- | --- |
| 默认值 | `false` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 这台电脑通过 Git 收发修改。 |
| `false` | 这台电脑不用 Git 收发修改。 |

### 同步方式 (`sync.method`)

这台设备怎样同步；电脑上也可以用 Git 保留历史版本。

| 属性 | 值 |
| --- | --- |
| 默认值 | `obsidian-sync` (Obsidian Sync) |
| 类型与范围 | `obsidian-sync` (Obsidian Sync)、`git` (Git)、`both` (Obsidian Sync，Git 备份)、`none` (不同步) |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |
| 需重启 | 是 |

| 取值 | 说明句 |
| --- | --- |
| `obsidian-sync` (Obsidian Sync) | 这台设备用 Obsidian Sync 同步。 |
| `git` (Git) | 这台设备用 Git 同步。 |
| `both` (Obsidian Sync，Git 备份) | 这台设备用 Obsidian Sync 同步，用 Git 备份。 |
| `none` (不同步) | 这台设备不与其他设备同步。 |

## 操作

### 选择保留哪个版本 (`sync.choose`)

对一个没有同步的文件，发出这里的版本，或采用另一个版本。只对刚看过的版本生效。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人，或经确认后的智能体；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.skipped-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 是 | 仓库内的文件路径 |
| `version` | `string (<= 200)` | 是 | 刚看过的版本 |
| `action` | `enum: send \| take` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `accepted` | `boolean` | 是 | — |

#### 示例

```json
{
  "input": {
    "path": "Plan.md",
    "version": "reviewed",
    "action": "send"
  }
}
```

### 列出没有同步的文件 (`sync.held`)

列出留在这台设备上的文件、各自的原因和可以做的选择，每次最多 100 个。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.skipped-files` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | 否 | 跳过前面多少个文件 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `total` | `integer (>= 0)` | 是 | — |
| `files` | `array<object> (<= 100)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 立即收发修改 (`sync.now`)

收取别处的修改，发出这里等待的修改，完成后说明结果。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或智能体；仅电脑；依赖服务 `transport` |
| 所属功能 | `sync.control-commands` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `phase` | `enum (7)` | 是 | — |
| `waiting` | `integer (>= 0)` | 是 | — |
| `held` | `integer (>= 0)` | 是 | — |
| `says` | `object \| null` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看同步状态 (`sync.open`)

打开同步页，查看修改是否已发出、哪些文件没有同步，以及现在可以做什么。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `surroundings` |
| 所属功能 | `sync.panel` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

### 了解同步进度 (`sync.status`)

说明这台设备用什么同步、修改是否已发出、为什么停下、有几项等人决定；也可以只问一个文件到了哪里。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `sync.delivery-status` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 4000)` | 否 | 仓库内的文件路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `by` | `array<enum: git \| obsidian-sync> (<= 2)` | 是 | — |
| `phase` | `enum (7)` | 是 | — |
| `waiting` | `integer (>= 0)` | 是 | — |
| `since` | `date-time \| null` | 是 | — |
| `says` | `object \| null` | 是 | — |
| `cause` | `enum (39) \| null` | 是 | — |
| `file` | `object \| null` | 是 | — |
| `held` | `integer (>= 0)` | 是 | — |
| `asks` | `integer (>= 0)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 找不到这个文件 |

#### 示例

```json
{
  "input": {
    "file": "Plan.md"
  }
}
```
