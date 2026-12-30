# 收件箱 (`inbox`)

[English](inbox.md) | 简体中文 | [参考索引](README.zh-CN.md)

列出等你处理的事，记住你看过、收起和设为稍后提醒的条目。

| 属性 | 值 |
| --- | --- |
| 模块 | `inbox` |
| 依赖 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) |
| 适用范围 | 可开关 |
| 平台 | 33 全平台 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `inbox.mark-read` | 把收件箱全部标为已读 | — | — | — |
| `inbox.open` | 打开收件箱 | — | `inbox.open` | — |

## 操作

### 按分类统计收件箱 (`inbox.count-panels`)

按任务、决策、审阅、提及、讨论和消息统计等待处理与未读条目，与看板使用同一规则。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.board-counts` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `task` | `object` | 是 | — |
| `decision` | `object` | 是 | — |
| `review` | `object` | 是 | — |
| `mentions` | `object` | 是 | — |
| `discussions` | `object` | 是 | — |
| `notices` | `object` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 有多少事等处理 (`inbox.count-waiting`)

数出等你处理里现在的全部条目；已收起、稍后提醒、已完成或看不到的不算，功能区、收件箱和看板按钮都用这个数。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.badge` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `count` | `integer (0..10000000)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 查看收件箱 (`inbox.list`)

列出等使用者处理的事；已收起和稍后提醒的另外列出。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.agent-list` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mentions` | `boolean` | 否 | 只列出提及和待决定的事 |
| `includeAll` | `boolean` | 否 | 提及中也列出通知所有人的条目 |
| `of` | `enum: waiting \| progress \| away` | 否 | 不写就是正在等的 |
| `search` | `string (<= 200)` | 否 | 标题、内容、位置或名字里的文字 |
| `limit` | `integer (1..10000)` | 否 | 最多几条 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 10000)` | 是 | — |
| `all` | `integer (0..10000000)` | 是 | 一共有多少条符合 |
| `counts` | `object` | 是 | — |
| `missing` | `array<object> (<= 50)` | 是 | 没能读取的来源；列表因此不完整 |
| `settled` | `array<object> (<= 100)` | 否 | — |

#### 示例

```json
{
  "input": {
    "limit": 20
  }
}
```

### 打开收件箱 (`inbox.open`)

在右侧边栏打开收件箱。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.open` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 示例

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### 提交本地汇总报告 (`inbox.report`)

向这台设备的收件箱提交去重的 Agent 完成汇总，附带关联笔记和任务链接，不需要团队名单。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.agent-report` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `summary` | `string (<= 200)` | 是 | 本次完成工作的摘要 |
| `paths` | `array<string (<= 1024)> (<= 20)` | 否 | 相关笔记路径 |
| `tasks` | `array<string (<= 256)> (<= 20)` | 否 | 相关任务编号 |
| `key` | `string (<= 200)` | 否 | 可选去重键 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `report` | `key(report)` | 是 | — |
| `status` | `enum: created \| duplicate` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `empty` | 请写明汇总内容 |

#### 示例

```json
{
  "input": {
    "summary": "Updated harbour fee table",
    "paths": [
      "Harbour guide.md"
    ]
  }
}
```

### 收件箱到点 (`inbox.ring`)

稍后提醒的条目到点或新的一天开始时，在这台设备上重新读取收件箱。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.snooze` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `at` | `date-time` | 是 | 到点的时间 |

#### 返回

无返回值。

### 保存收件箱缓存 (`inbox.save-snapshot`)

在这台设备上保存最近一次读取的收件箱列表，以便下次打开时立即显示。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.cached-view` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `of` | `enum: waiting \| progress \| away` | 是 | — |
| `entries` | `array<object> (<= 100)` | 是 | — |
| `all` | `integer (0..10000000)` | 是 | — |
| `counts` | `object` | 是 | — |
| `settled` | `array<object> (<= 100)` | 否 | — |

#### 返回

无返回值。

### 清理已抹除记录的完成报告 (`inbox.scrub-reports`)

由 Orbit 在彻底抹除记录时移除这台设备上引用已抹除条目的 Agent 完成报告。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `inbox.agent-report` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `reports` | `array<key(report)> (<= 10000)` | 是 | — |
| `targets` | `array<object> (<= 500)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scrubbed` | `integer (0..10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以清理完成报告。 |

### 清理已抹除记录的收件箱缓存 (`inbox.scrub-snapshots`)

由 Orbit 在彻底抹除记录时清理这台设备上缓存的收件箱条目，并保持计数与总数一致。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `inbox.cached-view` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `snapshots` | `array<key(snapshot)> (<= 10000)` | 是 | — |
| `targets` | `array<object> (<= 500)` | 是 | — |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `scrubbed` | `integer (0..10000)` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `not-allowed` | 只有 Orbit 程序本身可以清理收件箱缓存。 |

### 接管旧版的收件箱标记 (`inbox.take-over`)

这台设备切换时读一次旧版的已读、收起和稍后提醒标记，只写给现在还在的条目。旧文件保持原样，读不出的会说出在哪里。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `transfer.old-version`、`transfer.old-device` |
| 所属功能 | `inbox.reminder-import` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | 是 | — |
| `left` | `array<object> (<= 500)` | 是 | — |

### 整理收件箱 (`inbox.update`)

把条目标为已读或未读、收起、放回或设为稍后提醒。事情本身不变；有新的一轮时会再次出现。Agent 的已读与使用者的分开。

| 属性 | 值 |
| --- | --- |
| 类型 | 写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `inbox.todo-read` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 500)` | 是 | 哪些条目 |
| `set` | `object` | 是 | — |
| `private` | `boolean` | 否 | 只允许写入私密日志。私密条目始终写入私密日志。 |
| `ifUnmarked` | `boolean` | 否 | 仅在所有条目都没有标记时写入 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `changed` | 收件箱已变化，请刷新后再试。 |
| `private` | 请分开整理私密条目和共享条目。 |
| `wrong-time` | 稍后提醒时间不能超过 30 天后 |

#### 示例

```json
{
  "input": {
    "entries": [
      {
        "entry": "accept/task:it12bhwxblp5xmmv",
        "round": "1"
      }
    ],
    "set": {
      "read": true
    }
  }
}
```
