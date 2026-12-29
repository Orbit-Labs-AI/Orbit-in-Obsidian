# 编辑器 (`editor`)

[English](editor.md) | 简体中文 | [参考索引](README.zh-CN.md)

为笔记、弹窗、评论、任务和对话提供统一富文本编辑框与设备本地草稿。

| 属性 | 值 |
| --- | --- |
| 模块 | `editor` |
| 依赖 | [`component`](component.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 8 全平台，2 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `editor.focus-panel` | 聚焦笔记面板 | — | `editor.focus-panel` | 打开笔记时 |
| `editor.open-drafts` | 打开未发送草稿 | — | `editor.open-drafts` | — |

## 操作

### 清理长期未修改的草稿 (`editor.age-drafts`)

每个使用日为已关闭的草稿计一天，并删除 90 天未修改的草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 仅限本人 |
| 所属功能 | `editor.composer` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `removed` | `array<object> (<= 200)` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 删除未发送草稿 (`editor.delete-draft`)

删除保存在这台设备上的指定未发送草稿。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人，或经确认后的 Agent |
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

### 聚焦笔记面板 (`editor.focus-panel`)

将键盘焦点移到当前笔记段落下方打开的面板（如停止或撤销按钮），按 Escape 返回光标原处。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人 |
| 所属功能 | `editor.submit-keys` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `focused` | `boolean` | 是 | 是否已聚焦到面板 |

#### 示例

```json
{
  "input": {}
}
```

### 列出未发送草稿 (`editor.list-drafts`)

列出这台设备上尚未发送的草稿摘要，可按模块筛选。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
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

### 打开未发送草稿 (`editor.open-drafts`)

打开这台设备的未发送草稿弹窗，查看草稿内容、回到原处继续写，或直接删除并支持撤销。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `editor.find-drafts` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `module` | `string (<= 60)` | 否 | 按所属模块筛选 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered \| headless` | 是 | — |

#### 示例

```json
{
  "input": {}
}
```

### 保存草稿 (`editor.set-draft`)

把撰写框中的未发送文字、主动选取和基准状态保存到这台设备。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `editor.composer` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | 是 | 草稿键 |
| `onlyNew` | `boolean` | 否 | 仅在不存在草稿时保存 |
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
| 权限 | 本人或 Agent |
| 所属功能 | `editor.live-field-fallback` |

#### 输入

无输入参数。

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `enum: native \| plain` | 是 | 当前编辑框模式 |
| `missing` | `array<string (<= 120)> (<= 40)` | 是 | — |
| `openFields` | `integer (0..500)` | 是 | 当前打开的编辑框数量 |
| `drafts` | `integer (0..200)` | 是 | 这台设备的未发送草稿数 |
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
| `editor.find-drafts` | 找回未发送的草稿 | `editor.delete-draft`、`editor.list-drafts`、`editor.open-drafts` | 删除保存在这台设备上的指定未发送草稿。 列出这台设备上尚未发送的草稿摘要，可按模块筛选。 打开这台设备的未发送草稿弹窗，查看草稿内容、回到原处继续写，或直接删除并支持撤销。 |
| `editor.live-field-fallback` | 输入框的退回方案 | `editor.status` | 说明当前使用的是实时预览编辑框还是退回的纯文本编辑框，以及缺失的内部能力。 |
