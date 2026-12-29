# 关联 (`graph`)

[English](graph.md) | 简体中文 | [参考索引](README.zh-CN.md)

知道谁属于谁、谁要等谁，并从头到尾画出来。

| 属性 | 值 |
| --- | --- |
| 模块 | `graph` |
| 依赖 | [`board`](board.zh-CN.md)、[`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 13 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `graph.open` | 打开依赖图 | — | `board.open` | — |

## 操作

### 检查任务之间的矛盾 (`graph.check`)

找出互相等待、日期前后颠倒、前置已删除或不在这里、记录重复的任务，并说明去掉哪条关联能解决。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `graph.contradictions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 否 | 只看这个项目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `faults` | `array<object> (<= 500)` | 是 | — |
| `all` | `integer (0..1000000)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 导出为白板 (`graph.create-canvas`)

把选中的任务和其他条目连同笔记和前置关系写成一个新的 Obsidian 白板。从不覆盖已有文件，之后的修改也不会回到任务里。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 本人或 Agent；依赖服务 `files` |
| 所属功能 | `graph.canvas-export` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `items` | `array<string (<= 400)> (<= 200)` | 是 | 看板上的哪些条目，最多 200 项 |
| `name` | `string (<= 160)` | 是 | 白板的名称 |
| `folder` | `string (<= 400)` | 否 | 放在哪个文件夹；不写就用新笔记的位置 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | 是 | — |
| `left` | `array<string (<= 400)> (<= 200)` | 是 | 仅自己可见，没有写进去的 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-written` | 没有写成，请再试一次 |
| `nothing` | 请至少选一项 |
| `private` | 这些内容仅自己可见，不能写进别人能读到的文件 |
| `unnamed` | 请写名称 |

### 说明任务的前因后果 (`graph.explain`)

说明一项任务能不能开始、在等什么、根源在哪里、完成后放开哪些任务、通向哪个终点，以及有什么矛盾。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `graph.explain` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `task` | `key(task)` | 是 | 哪一项任务 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `task` | `key(task)` | 是 | — |
| `ready` | `boolean` | 是 | — |
| `steps` | `object \| null` | 是 | 在第几步做；1 是现在 |
| `waits` | `array<object> (<= 200)` | 是 | — |
| `until` | `date \| null` | 是 | 这一天起才能做 |
| `roots` | `array<object> (<= 200)` | 是 | 最先要做的是这些 |
| `dependents` | `array<object> (<= 200)` | 是 | 直接等它的 |
| `frees` | `array<object> (<= 200)` | 是 | 它一完成就能开始的 |
| `affects` | `integer (0..1000000)` | 是 | 迟早受它影响的未完成任务数 |
| `goals` | `array<object> (<= 200)` | 是 | 最后通向哪里 |
| `chain` | `enum: critical-path \| longest-chain \| null` | 是 | 它在决定某个终点的链上 |
| `faults` | `array<object> (<= 200)` | 是 | — |
| `partial` | `boolean` | 是 | 还有没列出的，或有内容不在这台设备上 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 这项任务已不在这里 |

#### 示例

```json
{
  "input": {
    "task": "task:it12bhwxblp5xmmv"
  }
}
```

### 从旧版存储接管：卡片的位置 (`graph.import-places`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；团队空间；维护者 |
| 所属功能 | `graph.positions` |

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

### 接管到此个人仓库：卡片的位置 (`graph.import-places-solo`)

保留旧记录的来源、作者和日期，不修改原文。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 仅限本人；个人空间 |
| 所属功能 | `graph.positions` |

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

### 接下来做什么 (`graph.list-next`)

列出现在就能做的任务，包括已经在做的和等人验收的，最值得先做的在前，并说明原因。与依赖图的“现在”一列相同；验收只能由人来做。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `graph.next` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `key(project)` | 否 | 只看这个项目 |
| `mine` | `boolean` | 否 | 只看交给我和我的 Agent 的 |
| `limit` | `integer (1..100)` | 否 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tasks` | `array<object> (<= 100)` | 是 | — |
| `all` | `integer (0..1000000)` | 是 | — |

#### 示例

```json
{
  "input": {
    "limit": 5
  }
}
```

### 读取卡片的位置 (`graph.list-places`)

给出“自由摆放”里由人摆过的卡片在哪里；没有摆过的不列出。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `graph.positions` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `cards` | `array<object> (<= 10000)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 列出通向终点的步骤 (`graph.list-steps`)

给出决定某个终点的那条链，从现在能做的到最后一步；不指定终点时，给出最长的一条。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `graph.deciding-chain` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `to` | `key(task)` | 否 | 哪一个终点 |
| `project` | `key(project)` | 否 | 只看这个项目 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `chain` | `enum: critical-path \| longest-chain` | 是 | — |
| `goal` | `object \| null` | 是 | — |
| `due` | `date \| null` | 是 | — |
| `days` | `number (0..1000000) \| null` | 是 | 工作日之和；只有每一步都有预计用时才给出，不是预测 |
| `steps` | `array<object> (<= 1000)` | 是 | — |
| `held` | `object \| null` | 是 | 这一项的开始日期比前面全部做完还晚，所以是它决定何时完成 |
| `lacks` | `array<enum: estimate \| unread \| loop \| holidays> (<= 4)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 移动自由摆放卡片 (`graph.move-card`)

把卡片放到“自由摆放”里的新位置，团队都看得到。写明看到的位置，期间被别人移动过的卡片就留在对方放的地方。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `graph.positions` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `cards` | `array<object> (<= 10000)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `moved` | `integer (0..10000)` | 是 | — |
| `kept` | `array<key(task)> (<= 10000)` | 是 | 期间被别人移动过，没有动的 |
