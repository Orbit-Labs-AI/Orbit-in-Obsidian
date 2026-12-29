# 编辑器 (`editor`)

[English](editor.md) | 简体中文 | [参考索引](README.zh-CN.md)

为笔记、弹窗、评论、任务和对话提供统一富文本编辑框与本机草稿。

| 属性 | 值 |
| --- | --- |
| 模块 | `editor` |
| 依赖 | `component`、[`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 10 未声明 |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `editor.list-drafts` | 列出未发送草稿 | — | — | — |

## 操作

### 删除未发送草稿 (`editor.delete-draft`)

删除保存在这台设备上的指定未发送草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人，或经确认后的智能体 |
| 所属功能 | `editor.find-drafts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | 是 | 要删除的草稿键 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `missing` | 这条草稿已不存在。 |

#### 示例

```json
{
  "input": {
    "draft": "comment:thread-1"
  }
}
```

### 列出未发送草稿 (`editor.list-drafts`)

列出这台设备上尚未发送的草稿摘要，可按模块筛选。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `editor.find-drafts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `module` | `string (<= 60)` | 否 | 按所属模块筛选 |
| `limit` | `integer (1..200)` | 否 | 最多返回的条数 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `drafts` | `array<object> (<= 200)` | 是 | 草稿列表 |

#### 示例

```json
{
  "input": {
    "limit": 20
  }
}
```

### 保存草稿 (`editor.set-draft`)

把撰写框中的未发送文字、主动选取和基准状态保存到这台设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或智能体 |
| 所属功能 | `editor.composer` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | 是 | 草稿键 |
| `replace` | `string (<= 240)` | 否 | 仅在已满时替换的最久未编辑且已关闭的草稿键 |
| `module` | `string (<= 60)` | 是 | 所属模块 |
| `parts` | `array<string (<= 500)> (<= 16)` | 否 | — |
| `preview` | `string (<= 240)` | 是 | 草稿摘要 |
| `text` | `string (<= 200000)` | 是 | 草稿正文 |
| `picks` | `array<object> (<= 200)` | 否 | 主动选取列表 |
| `lapsed` | `array<object> (<= 200)` | 否 | 已失效的主动选取列表 |
| `base` | `object \| null` | 否 | 编辑基准 |
| `sending` | `string (<= 120) \| null` | 否 | 发送幂等键 |
| `question` | `enum: none \| agreed \| skipped \| null` | 否 | 发送前确认结果 |
| `at` | `date-time` | 否 | 最后编辑时间 |

#### 返回

无返回值。

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `full` | 这台设备上的草稿已经存满。 |

#### 示例

```json
{
  "input": {
    "draft": "comment:thread-1",
    "module": "comment",
    "preview": "Looks good",
    "text": "Looks good to me."
  }
}
```

### 查看编辑器状态 (`editor.status`)

说明当前使用的是实时预览编辑框还是退回的纯文本编辑框，以及缺失的内部能力。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或智能体 |
| 所属功能 | `editor.live-field-fallback` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `enum: native \| plain` | 是 | 当前编辑框模式 |
| `missing` | `array<string (<= 120)> (<= 40)` | 是 | — |
| `openFields` | `integer (0..500)` | 是 | 当前打开的编辑框数量 |
| `drafts` | `integer (0..200)` | 是 | 本机未发送草稿数 |
| `triggers` | `array<string (<= 80)> (<= 100)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

## 无需单独说明的功能

| 功能 | 名称 | 声明项 | 说明 |
| --- | --- | --- | --- |
| `editor.find-drafts` | 找回未发送的草稿 | `editor.delete-draft`、`editor.list-drafts` | 删除保存在这台设备上的指定未发送草稿。 列出这台设备上尚未发送的草稿摘要，可按模块筛选。 |
| `editor.live-field-fallback` | 输入框的退回方案 | `editor.status` | 说明当前使用的是实时预览编辑框还是退回的纯文本编辑框，以及缺失的内部能力。 |
