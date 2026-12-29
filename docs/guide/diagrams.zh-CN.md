# 绘制示意图、热力图和文件夹图

[English](diagrams.md) | 简体中文

Orbit 会让 Mermaid 示意图跟随当前主题配色，也能用简短文本绘制热力图和实时更新的文件夹图，并支持放大查看或复制为 PNG，原笔记不会被修改。

## 画一张示意图

需要随 Obsidian 深浅主题自动变色的流程图或时序图时，使用 `mermaid` 代码块。

```mermaid
flowchart LR
  A[Draft]:::accent --> B[Review]:::warn --> C[Done]:::ok
  B --> D[Blocked]:::crit --> E[Later]:::muted
```

样式类按含义着色：`accent` 为主题强调色，`ok` 为绿色，`warn` 为黄色，`crit` 为红色，`muted` 为灰色虚线框，序列使用八色配色。在设置的**写作与导出**中展开**高级**里的**示意图**，可开关**示意图使用 Orbit 主题**、**示意图自动适应宽度**和**示意图全尺寸查看按钮**，或点**移除我的选择**恢复默认；切换主题或修改设置后会自动重绘。

## 画热力图

想比较行和列的数值时，在 `mermaid` 代码块里画热力图（单独的 `heatmap` 代码块写法相同）。缺失值写 `-` 或留空，会以较淡的 `–` 显示；指针移到格子上可看到行、列和数值。可选行包括 `title`、`unit`、`scale`（例如 `scale 0 --> 10`）、`colors`（`sequential`、`diverging`（可配合 `center`），或 `risk`）和 `values`（`on` 或 `off`）。

```mermaid
heatmap
  columns [Mon, Tue, Wed]
  row Writing [3, 5, 0]
  row Reading [1, -, 4]
```

## 显示文件夹图

想在笔记里放一棵随文件夹变化自动更新的树形图时，使用 `orbit-folders` 代码块。留空会画出整个仓库；可用 `root`、`depth`（`1`–`20` 或 `all`）、`title` 和 `agent`（`top`、`all` 或 `none`；`store: false` 也会隐藏 Agent 文件夹）。文件、以 `.` 开头的隐藏文件夹，以及顶层的 `Archive` 和 `私有` 始终不会出现。

```orbit-folders
root: Projects
depth: 2
```

## 放大和复制

文字太小时可放大查看，也可以把示意图或图片复制为 PNG。把指针移到示意图上，右上角会出现**复制图片**和**全尺寸查看**。在**全尺寸查看**里，可用底部按钮、滚轮、拖动、双击（切换**适应窗口**与**原尺寸**），或按 `+`、`-` 和 `0` 缩放和平移。通过 Obsidian 图片菜单复制嵌入的 SVG、WebP、GIF、AVIF、BMP 或 TIFF 时，Orbit 会先转成 PNG。

## 没有画出来时

出错时，提示会显示在示意图的位置，原笔记不受影响；热力图会直接给出行号和列号（例如 `L3:1: ...`）。脚本和 Agent 也可以对笔记或片段运行**检查示意图语法**，拿到每处错误（包括文件夹图）的行号和列号。
