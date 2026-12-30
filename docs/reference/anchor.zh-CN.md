# 锚点 (`anchor`)

[English](anchor.md) | 简体中文 | [参考索引](README.zh-CN.md)

正文修改后重新找到评论所指的原文。

| 属性 | 值 |
| --- | --- |
| 模块 | `anchor` |
| 依赖 | [`docmodel`](docmodel.zh-CN.md)、[`history`](history.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 11 全平台，1 有差异（[详情](platforms.zh-CN.md)） |

## 操作

### 记下所指的原文 (`anchor.create`)

由评论和任务在自己的操作里调用；原文由 anchors.read 读出，笔记不会被修改。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `anchor.find` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `key(file)` | 是 | 哪篇笔记 |
| `read` | `object` | 是 | — |
| `anchor` | `key(anchor)` | 否 | 指定原文编号；不写则自动生成 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | 是 | 哪一处原文 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `other-note` | 原文证据与目标笔记不一致 |
| `private` | 无法确认笔记的共享范围，未保存原文位置 |
| `taken` | 这个编号下已有另一处原文 |

#### 示例

```json
{
  "input": {
    "file": "file:k7m2q9xd4p",
    "read": {
      "version": "a1b2c3d4e5",
      "place": "file:k7m2q9xd4p/p/k3f9x2ab",
      "around": null,
      "span": {
        "from": 0,
        "to": 18
      },
      "words": "The fee is 40 crowns",
      "end": "",
      "length": 20,
      "before": "",
      "after": "",
      "headings": [
        "Harbour"
      ],
      "sum": "0123456789abcdef",
      "rest": ""
    }
  }
}
```

### 随原文移动锚点 (`anchor.follow-move`)

仅按已核实的笔记移动更新位置，不发通知。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `anchor.share-step` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `move` | `key(move)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `count` | `integer (0..100000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-prepared` | 没有可核实的移动记录。 |

### 读取所指的原文 (`anchor.get-passage`)

给出评论者当时读到的文字、现在的文字和是否能确定位置；最多一次一百处。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `anchor.agent-read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 100)` | 是 | 哪些原文 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `passages` | `array<object> (<= 100)` | 是 | — |

#### 示例

```json
{
  "input": {
    "anchors": [
      "anchor:k7m2q9xd4p"
    ]
  }
}
```

### 从旧版存储接管：所指的原文 (`anchor.import-passages`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `anchor.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 接管到此个人仓库：所指的原文 (`anchor.import-passages-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `anchor.legacy-records` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | 是 | — |
| `private` | `boolean` | 否 | — |
| `hold` | `boolean` | 否 | — |
| `sum` | `string (<= 20)` | 否 | — |
| `record` | `object` | 是 | — |

#### 返回

`enum (9) | object`

### 重新选择原文 (`anchor.move`)

让评论或任务指向同一篇笔记里的另一处；最初的原文和每次选择都留在记录中。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `anchor.choose-again` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | 是 | 哪一处原文 |
| `to` | `object \| null` | 否 | 所选原文的位置、读取时的版本和确切的起止字符 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `other-note` | 只能选择同一篇笔记里的原文 |
| `private` | 无法确认笔记的共享范围，未保存原文位置 |
| `stale` | 笔记已变，请重新读取 |
| `unproven` | 这个位置已不能确定，请重新选择 |

#### 示例

```json
{
  "input": {
    "anchor": "anchor:k7m2q9xd4p"
  }
}
```

### 去掉原文 (`anchor.remove`)

撤销同一步里新建的原文时由核心调用；原文的记录仍留在日志里。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人 |
| 所属功能 | `anchor.find` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | 是 | 哪一处原文 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | 是 | 哪一处原文 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `private` | 无法确认笔记的共享范围，未保存原文位置 |
| `stale` | 笔记已变，请重新读取 |
| `unproven` | 这个位置已不能确定，请重新选择 |

#### 示例

```json
{
  "input": {
    "anchor": "anchor:k7m2q9xd4p"
  }
}
```

### 清理已抹除原文的本地位置 (`anchor.scrub-seen`)

由 Orbit 在彻底抹除原文记录时清理这台设备上记住的位置。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `anchor.restart` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20000)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `integer (0..20000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以清理本地原文位置。 |

### 记住这台设备找到的位置 (`anchor.set-seen`)

由 Orbit 自动调用，只留在这台设备上。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `anchor.restart` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20000)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-seen` | 这台设备没有看到这处修改 |

#### 示例

```json
{
  "input": {
    "anchors": [
      "anchor:k7m2q9xd4p"
    ]
  }
}
```

### 共享看到的移动 (`anchor.set-step`)

由 Orbit 自动调用：仅当这台设备观察到文字修改且其他设备无法自行定位时写入。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `anchor.share-step` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20000)` | 是 | — |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-seen` | 这台设备没有看到这处修改 |
| `private` | 无法确认笔记的共享范围，未保存原文位置 |

#### 示例

```json
{
  "input": {
    "anchors": [
      "anchor:k7m2q9xd4p"
    ]
  }
}
```
