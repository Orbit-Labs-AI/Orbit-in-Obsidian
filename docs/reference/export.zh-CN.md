# 导出 (`export`)

[English](export.md) | 简体中文 | [参考索引](README.zh-CN.md)

把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。

| 属性 | 值 |
| --- | --- |
| 模块 | `export` |
| 依赖 | [`component`](component.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 3 全平台，14 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `export.open` | 导出这篇笔记 | — | `export.open` | 打开笔记时 |
| `export.run` | 按上次的选项导出这篇笔记 | — | `export.open` | 打开笔记时；仅电脑 |
| `export.run-word` | 将这篇笔记导出为 Word | — | `export.open` | 打开笔记时 |

## 设置

### PDF 导出附加样式 (`export.pdf-custom-css`)

排在 Orbit 自己的样式之后，只影响导出的文件。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 20000)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 导出的 PDF 不加自己写的 CSS。 |
| 文本 | 导出的 PDF 加上你写的 CSS。 |

### 替换自带 PDF 导出 (`export.replace-builtin-pdf`)

Orbit 的导出可以选择版式、字体、页眉和页脚。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |
| 条件 | 仅电脑 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 在这台设备上，“导出为 PDF”打开 Orbit 的导出。 |
| `false` | 在这台设备上，“导出为 PDF”打开 Obsidian 自带的导出。 |

## 操作

### 导出这篇笔记 (`export.open`)

打开导出弹窗，选择格式、页面和纸张；这时还没有写入任何文件。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent |
| 所属功能 | `export.pdf-dialog` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | 否 | 一篇笔记或一个文件夹 |
| `paths` | `array<string (<= 4000)> (<= 20000)` | 否 | 多篇笔记或多个文件夹 |
| `format` | `enum: pdf \| docx` | 否 | 打开时选中的格式 |
| `quick` | `boolean` | 否 | 不打开弹窗，按上次的选项导出 PDF |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | 是 | — |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `no-notes` | 没有可导出的笔记。 |

#### 示例

```json
{
  "input": {
    "path": "Guide/Harbour.md",
    "format": "pdf"
  }
}
```

### 记住导出选项 (`export.remember`)

在这台设备上记住上次的导出选项和文件夹。

| 属性 | 值 |
| --- | --- |
| 类型 | 静默本机写入 |
| 权限 | 本人或 Agent |
| 所属功能 | `export.pdf-replace` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `options` | `json` | 是 | 这次的选项和文件夹 |

#### 返回

无返回值。
