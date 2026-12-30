# 导出 (`export`)

[English](export.md) | 简体中文 | [参考索引](README.zh-CN.md)

把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。

| 属性 | 值 |
| --- | --- |
| 模块 | `export` |
| 依赖 | [`component`](component.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) |
| 适用范围 | 始终启用 |
| 平台 | 7 全平台，10 有差异（[详情](platforms.zh-CN.md)） |

## 命令

| 标识 | 名称 | 快捷键 | 对应操作 | 条件 |
| --- | --- | --- | --- | --- |
| `export.copy-markdown` | 复制为 Markdown | — | `export.copy-markdown` | 打开笔记时 |
| `export.open` | 导出这篇笔记 | — | `export.open` | 打开笔记时 |
| `export.run` | 按上次的选项导出这篇笔记 | — | `export.open` | 打开笔记时；仅电脑 |
| `export.run-markdown` | 将这篇笔记导出为 Markdown | — | `export.open` | 打开笔记时 |
| `export.run-word` | 将这篇笔记导出为 Word | — | `export.open` | 打开笔记时 |

## 设置

### PDF 导出附加样式 (`export.pdf-custom-css`)

添加仅在导出 PDF 时生效的自定义 CSS 规则，加载顺序位于 Orbit 默认打印样式之后。不影响 Obsidian 编辑器内的界面或笔记显示。

| 属性 | 值 |
| --- | --- |
| 默认值 | `""` |
| 类型与范围 | `string (<= 20000)` |
| 适用层级 | 个人（所有设备） |
| 层级 | 高级 |

| 取值 | 说明句 |
| --- | --- |
| `""` | 导出的 PDF 不加自己写的 CSS。 |
| 文本 | 导出的 PDF 加上你写的 CSS。 |

### Orbit 的 PDF 导出 (`export.replace-builtin-pdf`)

让这台设备上的“导出为 PDF”命令打开 Orbit 的导出弹窗，以支持纸张版式、字体、页眉页脚与书签设置。停用后恢复使用 Obsidian 自带的 PDF 导出。

| 属性 | 值 |
| --- | --- |
| 默认值 | `true` |
| 类型与范围 | `boolean` |
| 适用层级 | 仅这台设备 |
| 层级 | 主要 |

| 取值 | 说明句 |
| --- | --- |
| `true` | 在这台设备上，“导出为 PDF”打开 Orbit 的导出。 |
| `false` | 在这台设备上，“导出为 PDF”打开 Obsidian 自带的导出。 |

## 操作

### 复制为 Markdown (`export.copy-markdown`)

把选中的文字或整篇笔记复制成可以贴到邮件、聊天或 GitHub 里的 Markdown，不带私有内容。

| 属性 | 值 |
| --- | --- |
| 类型 | 外部操作 |
| 权限 | 仅限本人；依赖服务 `clipboard`、`files`、`vault.links` |
| 所属功能 | `export.markdown-copy` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | 是 | 哪篇笔记 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `copied` | `enum: note \| selection` | 是 | — |
| `left` | `array<string (<= 40)> (<= 40)` | 是 | 哪几类内容没有带上 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 笔记中已没有这个位置。 |
| `no-note` | 没有这篇笔记。 |
| `unsafe` | 无法确认导出内容可以分享，已停止导出。 |

#### 示例

```json
{
  "input": {
    "path": "Guide/Harbour.md"
  }
}
```

### 取得可交给别人的 Markdown (`export.get-markdown`)

把一篇笔记或其中一部分写成在 GitHub、其他编辑器或邮件里也好读的 Markdown，并列出哪些内容没有带上、哪些会一起带走。不写入文件，也不发送。

| 属性 | 值 |
| --- | --- |
| 类型 | 读取 |
| 权限 | 本人或 Agent；依赖服务 `files`、`vault.links` |
| 所属功能 | `export.markdown` |

#### 输入

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | 是 | 哪篇笔记：在仓库中的路径或持久编号（file:…） |
| `at` | `string (<= 2000)` | 否 | 只要这个块或章节，照抄 docmodel.get 或 docmodel.get-outline 给出的位置 |
| `reader` | `enum: github \| plain` | 否 | 给谁看；不写就是 GitHub 和同类程序 |
| `properties` | `array<string (<= 200)> (<= 200)` | 否 | 要带上的笔记属性；不写就都不带 |

#### 返回

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string (<= 5000000)` | 是 | 可以交给别人的 Markdown |
| `stays` | `array<object> (<= 40)` | 是 | 没有带上的内容 |
| `files` | `array<object> (<= 5000)` | 是 | 要一起交出去的图片和附件 |
| `notes` | `array<string (<= 1100)> (<= 5000)` | 是 | 文字被一起带上的其他笔记 |
| `addresses` | `array<string (<= 4000)> (<= 10000)` | 是 | 文中出现的网址 |

#### 拒绝情况

| 错误码 | 说明 |
| --- | --- |
| `gone` | 笔记中已没有这个位置。 |
| `no-note` | 没有这篇笔记。 |
| `unsafe` | 无法确认导出内容可以分享，已停止导出。 |

#### 示例

```json
{
  "input": {
    "file": "Guide/Harbour.md",
    "reader": "github"
  }
}
```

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
| `format` | `enum: pdf \| docx \| md` | 否 | 打开时选中的格式 |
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
