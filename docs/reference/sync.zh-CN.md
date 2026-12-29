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
| `sync.open` | 查看同步状态 | — | — | — |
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

### 查看同步状态 (`sync.status`)

说明整个仓库或一个文件是仅在这里、正在路上、已在别处，还是因故留下。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `transport` |
| 所属功能 | `sync.delivery-status` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 4000)` | 否 | 仓库内的文件路径 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `phase` | `enum (7)` | 是 | — |
| `waiting` | `integer (>= 0)` | 是 | — |
| `since` | `date-time \| null` | 是 | — |
| `says` | `object \| null` | 是 | — |
| `file` | `object \| null` | 是 | — |
| `held` | `integer (>= 0)` | 是 | — |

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
