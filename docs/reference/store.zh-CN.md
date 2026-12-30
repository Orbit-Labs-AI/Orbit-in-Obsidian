# 存储与记录 (`store`)

[English](store.md) | 简体中文 | [参考索引](README.zh-CN.md)

查看存储健康、容量、布局与记录集目录，维护存储说明笔记，并支持彻底抹除私密记录和获准抹除的共享任务与评论。

| 属性 | 值 |
| --- | --- |
| 模块 | `store` |
| 依赖 | `host`、`jobs`、[`runtime`](runtime.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 35 全平台 |

## 操作

### 取消待执行的彻底抹除 (`store.cancel-erase`)

在撤销期结束前取消排期的彻底抹除。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人，或经确认后的 Agent |
| 所属功能 | `store.erase-private` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ticket` | `key(erase)` | 是 | 排期编号 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-found` | 这项待执行的彻底抹除已完成或已取消。 |

#### 示例

```json
{
  "input": {
    "ticket": "erase:k7m2q9xd4p"
  }
}
```

### 查看存储记录集目录 (`store.catalog`)

列出所有已声明的存储记录集、所属功能、存放位置与保留规则。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `store.inspection` |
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

在 Orbit-Ob 文件夹中创建说明笔记，避免手动误改原始记录文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `store.inspection` |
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

### 彻底抹除 (`store.erase`)

从 Orbit 自身的日志、这台设备的映像、附件、草稿、索引与保留副本中彻底清除已核对记录的文字，且无法撤销。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `store.erase-shared` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: private \| shared` | 是 | 私密日志或共享日志 |
| `targets` | `array<object> (<= 500)` | 是 | 带精确版本的已核对记录 |
| `staying` | `array<object> (<= 10000)` | 否 | 预览时已说明保留的关联记录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `act` | `string (<= 100)` | 是 | — |
| `erased` | `integer (1..500)` | 是 | — |
| `rewrittenFiles` | `integer (0..1000000)` | 是 | — |
| `pendingRemovals` | `integer (0..1000000)` | 是 | — |
| `scrubbedCopies` | `integer (0..1000000)` | 是 | — |
| `purgedVersions` | `integer (0..1000000)` | 是 | — |
| `removedAttachments` | `integer (0..1000000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请至少选择一项要彻底抹除的内容。 |
| `erased` | 这项内容已彻底抹除，无法恢复。 |
| `mixed-scope` | 私密内容和共享内容需要分两次彻底抹除。 |
| `not-allowed` | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `stale` | 预览之后内容已有修改，请重新核对后再彻底抹除。 |
| `too-many` | 一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。 |

#### 示例

```json
{
  "input": {
    "scope": "private",
    "targets": [
      {
        "of": "memory.entries",
        "key": "memory:k7m2q9xd4p",
        "revision": "rev"
      }
    ]
  }
}
```

### 预览彻底抹除 (`store.erase-preview`)

列出将被彻底抹除的全部记录及其关联内容、精确版本，以及适用于当前环境的外部限制。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `store.erase-dialog` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `targets` | `array<object> (<= 500)` | 是 | 要检查的记录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: private \| shared` | 是 | — |
| `items` | `array<object> (<= 500)` | 是 | — |
| `attachments` | `integer (0..100000)` | 是 | — |
| `localCopies` | `integer (0..100000)` | 是 | — |
| `limits` | `array<object> (<= 4)` | 是 | — |
| `staying` | `array<object> (<= 100)` | 否 | — |
| `stayingTargets` | `array<object> (<= 10000)` | 否 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请至少选择一项要彻底抹除的内容。 |
| `mixed-scope` | 私密内容和共享内容需要分两次彻底抹除。 |
| `not-allowed` | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `too-many` | 一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。 |

#### 示例

```json
{
  "input": {
    "targets": [
      {
        "of": "memory.entries",
        "key": "memory:k7m2q9xd4p"
      }
    ]
  }
}
```

### 查看彻底抹除进度 (`store.erase-status`)

查看这台设备的旧日志文件是否仍在等待同步确认、哪些其他设备尚未改写自身文件、是否发现了恢复的旧备份，以及待执行的彻底抹除。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `store.erase-status` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `erasedRecords` | `integer (0..10000000)` | 是 | — |
| `pendingOwnRemovals` | `integer (0..100000)` | 是 | — |
| `pendingDevices` | `array<object> (<= 200)` | 是 | — |
| `restoredBackupFiles` | `integer (0..100000)` | 是 | — |
| `scheduled` | `integer (0..200)` | 是 | — |
| `says` | `object \| null` | 是 | — |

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
| 权限 | 本人或 Agent；依赖服务 `store.inspection` |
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

### 打开彻底抹除确认 (`store.open-erase`)

列出将被彻底抹除的内容以及 Orbit 无法触及的位置，再由本人确认一次。本人确认前不会写入任何内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 仅限本人 |
| 所属功能 | `store.erase-dialog` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | 是 | 哪一条记录 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请至少选择一项要彻底抹除的内容。 |
| `mixed-scope` | 私密内容和共享内容需要分两次彻底抹除。 |
| `not-allowed` | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `too-many` | 一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。 |

#### 示例

```json
{
  "input": {
    "item": "task:it12bhwxblp5xmmv"
  },
  "output": {
    "shown": "here"
  }
}
```

### 撤销期后彻底抹除 (`store.schedule-erase`)

在这台设备上排期，于撤销期结束后彻底抹除已核对的软删除记录；若期间撤销则自动取消。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `store.erase-private` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scope` | `enum: private \| shared` | 是 | — |
| `targets` | `array<object> (<= 500)` | 是 | — |
| `deleteActs` | `array<string (<= 100)> (<= 500)` | 是 | — |
| `delayMs` | `integer (0..2592000000)` | 是 | — |
| `onNextStart` | `boolean` | 否 | — |
| `label` | `string (<= 200)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ticket` | `key(erase)` | 是 | — |
| `eraseAt` | `date-time` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请至少选择一项要彻底抹除的内容。 |
| `mixed-scope` | 私密内容和共享内容需要分两次彻底抹除。 |
| `not-allowed` | 只有作者本人或经核实的维护者可以彻底抹除共享内容。 |
| `stale` | 预览之后内容已有修改，请重新核对后再彻底抹除。 |

#### 示例

```json
{
  "input": {
    "scope": "private",
    "targets": [
      {
        "of": "memory.entries",
        "key": "memory:k7m2q9xd4p",
        "revision": "rev"
      }
    ],
    "deleteActs": [
      "aaaaaaaaaaaa.1"
    ],
    "delayMs": 3600000,
    "label": "Lin is away until 4 January"
  }
}
```

### 查看存储状态 (`store.status`)

查看暂不可读记录、等待中的修改、暂无法同步的文件、容量预警与未就绪记录集。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `store.inspection` |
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
| 权限 | 本人，或经确认后的 Agent |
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
