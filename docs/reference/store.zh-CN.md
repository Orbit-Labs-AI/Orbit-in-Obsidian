# 存储与记录 (`store`)

[English](store.md) | 简体中文 | [参考索引](README.zh-CN.md)

查看存储健康、容量、布局与记录集目录，并维护存储说明笔记。

| 属性 | 值 |
| --- | --- |
| 模块 | `store` |
| 依赖 | `host`、`jobs`、[`runtime`](runtime.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 30 全平台 |

## 操作

### 查看存储记录集目录 (`store.catalog`)

列出所有已声明的存储记录集、所属功能、存放位置与保留规则。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `store.inspection` |
| 所属功能 | `store.catalog` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `collections` | `array<object> (<= 500)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 生成存储文件夹说明 (`store.ensure-readme`)

在 Orbit 文件夹中创建说明笔记，避免手动误改原始记录文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或智能体；依赖服务 `store.inspection` |
| 所属功能 | `store.readme` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 200)` | 是 | — |
| `created` | `boolean` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看存储布局状态 (`store.layout`)

报告当前存储文件夹、统一布局版本、旧版遗留目录与记录集就绪状态。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `store.inspection` |
| 所属功能 | `store.layout-status` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `folder` | `string (<= 100)` | 是 | — |
| `layout` | `string (<= 100)` | 是 | — |
| `workspace` | `enum: solo \| team` | 是 | — |
| `legacyFolders` | `array<string (<= 200)> (<= 50)` | 是 | — |
| `readiness` | `object` | 是 | — |
| `catalog` | `array<object> (<= 500)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看存储状态 (`store.status`)

查看暂不可读记录、等待中的修改、暂无法同步的文件、容量预警与未就绪记录集。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体；依赖服务 `store.inspection` |
| 所属功能 | `store.held-records` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `aside` | `array<object> (<= 500)` | 是 | — |
| `missing` | `array<object> (<= 500)` | 是 | — |
| `held` | `array<object> (<= 500)` | 是 | — |
| `unwritten` | `integer (0..10000000)` | 是 | — |
| `tooMany` | `integer (0..10000000)` | 是 | — |
| `capacity` | `object` | 是 | — |
| `unopenedCollections` | `array<object> (<= 500)` | 是 | — |
| `healthy` | `boolean` | 是 | — |
| `summary` | `object` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 不再等待缺失的修改 (`store.stop-waiting`)

不再等待缺失的修改

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的智能体 |
| 所属功能 | `store.stop-waiting` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `of` | `string (<= 160)` | 是 | — |
| `key` | `string (<= 200)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `without` | `array<string (<= 100)> (<= 100000)` | 是 | — |
