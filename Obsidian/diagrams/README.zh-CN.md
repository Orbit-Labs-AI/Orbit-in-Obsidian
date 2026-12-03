# Diagrams

[English](README.md) | 简体中文 · [产品指南](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md) · [智能体规范（英文）](../../docs/agent/orbit-collab/README.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.14.0-7C3AED?logo=obsidian&logoColor=white)](#环境要求)

**用当前主题的颜色安静地绘制 Mermaid 图表，并让每张图适应它所在的空间。**

Diagrams 是一个 Obsidian 插件。每个 ` ```mermaid ` 代码块都由 Obsidian 自己绘制：1.14 及以前用自带的 Mermaid（Obsidian 1.14.5 中为 Mermaid 11.13.0），从 1.15 起用 Obsidian 自己的 Mermaid 语法渲染器 Pele（Obsidian 1.15.0 中为 Pele 1.8.0，Obsidian 1.15.1 中为 Pele 1.13.0）。Diagrams 保留这个渲染器，只改变它周围的部分：颜色、每张图的尺寸、全尺寸查看，以及 Mermaid 没有的一种图表类型——热力图。插件由 `Obsidian/orbit-collab-core/build.mjs` 从 `src/` 打包成 `main.js`；`styles.css` 只含插件自己的规则。Obsidian 启动时不加载渲染器：Diagrams 等到打开第一篇含图表的笔记，或检查需要时才加载。从套件 0.0.5（Diagrams 0.0.2）起，它属于 Orbit in Obsidian 团队协作版 [Orbit in Obsidian 团队协作版](../orbit-collab-core/README.zh-CN.md)；也可以单独使用。

- [功能](#功能)
- [在 Obsidian 1.15 和 Pele 中](#在-obsidian-115-和-pele-中)
- [环境要求](#环境要求)
- [安装](#安装)
- [使用](#使用)
- [热力图](#热力图)
- [文件夹图](#文件夹图)
- [设置与命令](#设置与命令)
- [数据与隐私](#数据与隐私)
- [开发与测试](#开发与测试)
- [限制](#限制)
- [卸载](#卸载)

## 功能

下面描述的是 Diagrams 配合 Mermaid（Obsidian 1.14）时的功能。[在 Obsidian 1.15 和 Pele 中](#在-obsidian-115-和-pele-中)一节说明哪些保持不变、哪些有所不同。

- **颜色取自你的主题。** 配色实时读取 Obsidian 当前主题：背景、正文、次要文字、淡色文字、强调色，以及正文字体和等宽字体。图表在浅色和深色模式下各自原生绘制，而不是使用 Obsidian 的反色处理；每张图外有一个安静的边框。切换主题或明暗模式时，屏幕上的图表会立即就地重新绘制，其余的图表在你滚动到它们时再重新绘制。
- **五个样式类，无需 `classDef`。** `accent`、`ok`、`warn`、`crit` 和 `muted` 可用于流程图节点、状态、类、实体、块、思维导图节点和需求（见[使用](#使用)）。
- **图表使用色盲友好的固定颜色顺序。** 饼图、XY 图、桑基图、雷达图、韦恩图、Git 图、用户旅程图和象限图按固定顺序使用八种系列颜色：蓝、橙、青、黄、品红、绿、紫、红。架构图图标、C4 方框、甘特图网格和桑基图节点也会改用主题颜色。
- **作者自己设置的颜色保留。** 用 `style` 或 `classDef` 设置的颜色优先，因为 Mermaid 会以 `!important` 把它们写成内联样式。
- **适应空间。** 每张图都会裁到实际绘制的内容，并按可用宽度缩放：
  - 小图会放大，最多到**最大放大比例**（默认 115 %）；绘制尺寸固定的图表不会放大；
  - 高图会缩小到可见高度的**最大高度**比例（默认 85 %）；
  - 文字不会小于**最小字号**（默认 11 px）。为了避免滚动，可以再低 10 %；标签较少的饼图、象限图、雷达图和韦恩图最多可以缩小到一半；
  - 在阅读视图中，超出行宽的图可以伸入窗格两侧的空白（**宽图使用整个窗格**）；
  - 需要滚动的从左到右流程图会改为从上到下绘制，空间够了再转回来（**宽流程图自动转向**）；
  - 实在放不下时，图会在边框内横向滚动，两侧边缘渐隐。
- **按宽度绘制的图表。** 甘特图、XY 图、桑基图、数据包图和热力图按它们占据的宽度绘制；可用空间变化超过 6 % 时会重新绘制。较窄的甘特图每隔一个日期标注一次。
- **全尺寸查看。** 每张图右上角有一个按钮（悬停时显示；触屏设备上始终显示），点击后以全尺寸打开。用滚轮或双指捏合缩放，拖动平移。几个按钮分别是缩小、适应窗口、实际大小和放大；按 `+` 或 `=` 放大，按 `-` 缩小，按 `0` 适应窗口；双击在适应窗口和实际大小之间切换。
- **热力图类型。** `heatmap` 代码块把一张数字表格画成彩色单元格，带数值、悬停详情和图例。见[热力图](#热力图)。

## 在 Obsidian 1.15 和 Pele 中

Obsidian 1.15 用 Pele 取代了 Mermaid。Pele 读取 Mermaid 语法（Mermaid 12.1 的语法），自己排布图表，并用 CSS 变量着色。Diagrams 会识别当前运行的是哪个渲染器，在两者下保持同样的外观：

- **同样的配色，改用 CSS 实现。** 节点、分组、连线和标签的颜色像 Mermaid 版本一样由主题的正文色和背景色混合而成；五个样式类、边框和时序图细节（虚线生命线、强调色的激活条、警示色的注释）也是如此。图表使用同样的系列颜色；时间线图、树状图和象限图使用这些颜色的浅色调。切换明暗模式或主题会立即生效，无需重新绘制。
- **同样的比例。** 图表仍以 14 px 的文字绘制，时序图的参与者只在顶部出现一次。图表自己的 front matter 仍可覆盖这两项。
- **Pele 自己适应空间。** 比可用空间宽的图会按该宽度重新排布（标签换行；宽度小于 640 px 时，从左到右的流程图改为从上到下），并缩小以放下。缩小了的图可以缩放：按住 Ctrl 或 ⌘ 滚动滚轮、双指捏合、双击或使用缩放按钮；放大后可以拖动。因此 Mermaid 版本的尺寸设置不再适用，会被隐藏；它们的值会保留，供仍在运行 Obsidian 1.14 的设备使用。
- **按钮只在需要时出现。** Pele 的缩放按钮和全尺寸按钮在图的右上角组成一个小按钮组。只有指针停在图上或键盘焦点在图内时它才出现，因此不会挡住正在阅读的图。在触屏上它一直显示，但颜色很淡。
- **滚动到时才绘制。** 在笔记中，Pele 只在图表进入可见区域 300 像素以内时才绘制它，因此长笔记打开得更快；悬停预览、白板和打印仍立即绘制。同时进入视野的多张图表从最近的一张开始，每帧绘制几张；一张出错只显示它自己的错误，不会挡住其他图表。切换主题、修改 Diagrams 的设置或运行**重新绘制图表**后，屏幕上的图表立即重绘，其他图表在滚动到附近时才重绘。
- **全尺寸查看和热力图照旧。** 全尺寸查看显示整张图，即使它在笔记中处于放大状态。Pele 不认识热力图，因此热力图代码块由 Diagrams 自己按宽度、用主题颜色绘制。

## 环境要求

- Obsidian 1.14.0 或更高版本。Obsidian 1.14 自带 Mermaid 11；Obsidian 1.15 用 Pele 绘制。插件没有限定只用于桌面端，但只在桌面端检查过。
- Obsidian 1.14 在渲染 Mermaid 图表前会要求你信任该库。Diagrams 不改变这一点：未被信任的库中不会绘制任何图表。Obsidian 1.15 不再询问。

## 安装

在运行 Orbit in Obsidian 团队协作版的团队仓库（例如 TeamHub）中，Diagrams 由套件安装：它随其他套件插件一起安装和更新（[构建、安装与分发](../orbit-collab-core/README.zh-CN.md#构建安装与分发)），Orbit Sync 把它的构建文件共享给每位成员。在其他仓库中，可以单独安装：

在仓库根目录构建并把 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<库>/.obsidian/plugins/orbit-diagrams/`，或者用脚本完成：

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools
node Obsidian/orbit-collab-core/build.mjs
./Obsidian/diagrams/install.sh /path/to/vault
```

然后在 Obsidian 中打开**设置 → 第三方插件**，重新加载已安装插件列表（或重启 Obsidian），再开启 **Diagrams**。已打开的笔记会立即重新绘制。更新的方式相同；脚本从不改动库中的 `data.json`。重启 Obsidian，或关闭再开启插件，即可加载新版本。Mermaid 会一直保留它最先加载的热力图类型，直到 Obsidian 退出；从 0.0.1 起，这个类型总是交给正在运行的插件绘制，但从早于 0.0.1 的版本更新后，热力图要在重启 Obsidian 后才会使用新代码。

## 使用

照常编写 Mermaid。阅读视图和实时预览中的每个 ` ```mermaid ` 代码块都会使用主题和自适应尺寸；笔记内容不会改变。

用样式类标记节点，无需编写 `classDef`：

````markdown
```mermaid
flowchart LR
  A[Request]:::accent --> B{Review}
  B -->|approved| C[Merge]
  B -->|changes| D[Revise]
  class C ok
  class D warn
```
````

| 图表 | 如何使用样式类 |
| --- | --- |
| 流程图 | `A:::accent` 或 `class A accent` |
| 状态图 | `A:::accent` 或 `class A accent` |
| 类图 | `cssClass "A" accent` 或 `class A:::accent` |
| 实体关系图 | `E:::accent` |
| 块图 | `class a accent` |
| 思维导图 | 在节点的下一行写 `:::accent` |
| 需求图 | `class r accent` |

`accent` 使用主题的强调色，`ok` 为绿色，`warn` 为黄色，`crit` 为红色，`muted` 为虚线边框加次要文字颜色。

## 热力图

Mermaid 没有热力图，Diagrams 补上了这一类型：

````markdown
```mermaid
heatmap
  title Review load (hours)
  columns [Mon, Tue, Wed, Thu, Fri]
  row yhyfhgs [3, 5, 0, 2, 8]
  row "Second row" [1, -, 4, 6, 2]
  scale 0 --> 8
  colors sequential
  unit h
```
````

| 行 | 含义 | 默认 |
| --- | --- | --- |
| `heatmap` | 代码块的第一行 | 必填 |
| `title …` | 网格上方的标题 | 无 |
| `columns [a, b, …]` | 列标签；含逗号的标签需加引号 | 必填 |
| `row 标签 [1, 2, …]` | 一行数据：一个标签（含空格时加引号），每列一个数值；`-` 或留空表示缺失值 | 至少一行 |
| `scale 下限 --> 上限` | 颜色刻度两端对应的数值 | 数据的范围；所有数值都为正时，`sequential` 和 `risk` 刻度从 0 开始 |
| `colors sequential` / `diverging` / `risk` | 单色渐变；以中心为界的双色渐变；从绿到红 | `sequential` |
| `center x` | `diverging` 刻度的中心 | 数据跨越 0 时为 0，否则为刻度的中点 |
| `values on` / `off` | 是否在单元格中写出数值 | 单元格足够宽且不超过 16 列时开启 |
| `unit …` | 悬停详情和图例中数值的单位后缀 | 无 |
| `accTitle: …`、`accDescr: …` | 无障碍标题和描述 | 无 |

每个单元格显示自己的数值，缺失值显示一条短横线。悬停在单元格上会显示所在行、列和数值。比标签列更长的行标签会以省略号截短，悬停时显示完整标签。网格下方的图例显示颜色刻度。以 `%%` 开头的行是注释；无法识别的行，或数值个数不对的行，会显示说明问题所在的错误。

只有装了本插件的 Obsidian 才能绘制热力图。GitHub 和其他 Mermaid 渲染器会显示错误，因此热力图只适合用在留在库中的笔记里。插件关闭期间，热力图代码块会显示一条说明原因的错误。

## 文件夹图

语言为 `orbit-folders` 的代码块会把仓库的文件夹画成一棵从左到右的树；笔记打开期间，每当有文件夹新建、删除或重命名（汇总 0.4 秒），以及 Orbit Split View 的各栏变化时，都会重新绘制：

````md
```orbit-folders
root: 团队
depth: 3
agent: top
```
````

- **选项**：每行一个 `键: 值`，都可省略；空代码块绘制整个仓库：
  - `root: <文件夹>`：只画这个文件夹及其下方的内容。默认：仓库根目录。
  - `depth: <n>` 或 `depth: all`：根目录下画几层。默认：全部。
  - `agent: top`、`none` 或 `all`：智能体区画多少：只画它的一级文件夹（默认）、不画，或画出它们下面的全部。
- **只画文件夹。** 在任何设备上都不会画出文件，也不会画出以点开头的文件夹，以及仓库根目录下的 `Archive/` 和 `私有/`。`root` 位于以点开头的文件夹、`Archive/` 或 `私有/` 之中（或就是它们）时，只画出“未找到”节点。
- **以智能体区域中的文件夹为根时**，`agent: all` 画出所有层级，`agent: top` 画一层，`agent: none` 只画根目录本身；使用 `all` 时 `depth` 生效。
- **分栏。** [Orbit Split View](../split-explorer/README.zh-CN.md) 以三栏布局运行时，整个仓库的图会按栏把一级文件夹分组：**上层**、**中层** 和 **下层（智能体）**，分组取自 Split View 的 `api.paneFolders()`；人工区下方完全属于智能体区的文件夹不画。没有 Split View 或使用其他布局时，所有一级文件夹为一组。
- **记录和审计**（Split View 的 `record:` 和 `audit:` 行）以虚线边框绘制。
- **绘制。** 文件夹图是一张 Mermaid 流程图（`flowchart LR`，人工生成的节点 ID，带引号的标签），由绘制 ` ```mermaid ` 代码块的同一渲染器绘制：Obsidian 1.15 上是 Pele，1.14 上是 Mermaid，因此带有 Orbit 外观、适应空间、全尺寸查看和深色模式。新的绘制先在旧图上方排好，绘制完成后才替换旧图，所以不会闪烁；旧图的缩放不会保留。

## 设置与命令

在**设置 → Diagrams** 中做的每项修改都会立即应用到已打开的笔记。

| 设置 | 作用 | 默认 |
| --- | --- | --- |
| **外观** | | |
| Orbit 主题 | 按当前主题的颜色绘制图表，浅色和深色模式各自绘制，外加一个安静的边框。关闭后恢复 Obsidian 自己的颜色 | 开 |
| 全尺寸按钮 | 显示用来放大查看图表的按钮，可以缩放和拖动 | 开 |
| **尺寸**（仅 Mermaid；Obsidian 用 Pele 绘制时隐藏） | | |
| 适应空间 | 把每张图裁到绘制内容，并按可用的宽度和高度缩放。关闭后恢复 Obsidian 自己的尺寸处理 | 开 |
| 宽图使用整个窗格 | 在阅读视图中，超出行宽的图可以伸入窗格两侧的空白 | 开 |
| 宽流程图自动转向 | 从左到右的流程图需要滚动时改为从上到下绘制；空间够了再转回来 | 开 |
| 最大放大比例 | 小图最多放大到的比例，100–160 % | 115 % |
| 最大高度 | 图表最多占可见高度的比例，40–100 %；更高的图会缩小，但不小于最小字号 | 85 % |
| 最小字号 | 8–14 px；再缩小就会低于它时，图保持大小，边框内可以滚动 | 11 px |
| **其他** | | |
| 语言 | 设置页和按钮上的文字：跟随 Obsidian、English 或简体中文。Orbit Identity 运行时跟随它的语言设置 | 简体中文 |
| 恢复默认 → **恢复** | 把所有设置恢复为默认值 | — |

命令：**重新绘制图表**会把所有已打开的图表重新绘制一遍，例如在修改 CSS 片段之后。无论使用 Mermaid 还是 Pele，屏幕上的图表都立即重新绘制，其余的在你滚动到它们时再重新绘制。

**在 Orbit in Obsidian 团队协作版中。** Diagrams 可以单独使用，其他 Orbit 插件运行时会自动适配：语言跟随 Orbit Identity（修改后立即生效）；当 Orbit Sync 与团队共享本插件的设置时（例如在 TeamHub 中），全部设置都是团队设置（团队配置也可以只共享其中一部分，或让某些设置留在各自的设备上）。设置页说明由谁管理，并用 **团队** 标出每项设置；在成员的设备上不能在这里修改，新的团队设置无需重新加载插件即可立即生效：主题或适应空间的修改会重新绘制图表，其他修改会重新排布图表。

### 检查图表

脚本和 Agent 无需打开笔记即可检查图表能否渲染。`app.plugins.plugins['orbit-diagrams'].api.check(pathOrText)` 接受库中的路径时，渲染该笔记中的每个 ` ```mermaid ` 代码块；接受 Mermaid 源码时，渲染这一张图。渲染方式与笔记中的完全相同，结果为：

```js
{ path, engine, blocks, failed, results: [{ line, ok, type } | { line, ok: false, error, errorLine, errorColumn }] }
```

`engine` 为 `pele`（Obsidian 1.15 及以后）或 `mermaid`。检查在需要时自行加载渲染器；无法完成的检查（例如读不到笔记）以一条失败记录结束，不会让报告一直挂起。对文件夹图，它还会把以点开头的文件夹、`Archive` 或 `私有` 为根（或位于其中）的 `root`，以及智能体根目录下的 `agent: none` 报告为错误。`line` 是代码块开始的行号；传入源码时 `path` 为 `null`。标注（callout）和引用中的代码块也会检查。路径找不到笔记或指向文件夹时，结果是一条 `line` 为 0 的失败记录，并说明原因。使用 Pele 时，`error` 说明出错位置和期望的内容；语法错误还会给出 `errorLine`，即错误在笔记（或传入的源码）中的行号，Pele 知道列号时还会给出 `errorColumn`。与 Obsidian 1.14 一样，在这台设备尚未信任的库中，检查不绘制任何图，并说明原因。检查不会挤掉为重新绘制而保留的图表源码。由于 `obsidian eval` 不等待 Promise，最近一次的结果还会保存在 `window.orbitDiagramsCheck` 中。使用 Obsidian CLI 时，先启动检查，几秒钟后再读取结果：

```sh
obsidian vault=<name> eval code="app.plugins.plugins['orbit-diagrams'].api.check('folder/note.md')"
obsidian vault=<name> eval code="JSON.stringify(window.orbitDiagramsCheck)"
```

## 数据与隐私

- Diagrams 不发送任何网络请求，数据不会离开本机。
- 设置保存在 `.obsidian/plugins/orbit-diagrams/data.json`。由 Orbit Sync 共享时，它把这个文件中的值与团队同步。Diagrams 不写入任何 Orbit 协作记录。
- 图表源码只保存在内存中，用于在主题或宽度变化后重新绘制。笔记永远不会被修改。

## 开发与测试

Diagrams 由 `node Obsidian/orbit-collab-core/build.mjs` 从 `src/` 打包生成 `main.js` 和 `styles.css`。检查需要 Node.js 22.19 或更高版本：

```sh
cd Obsidian/diagrams
npm test
```

`npm test` 检查 `main.js` 的语法（`node --check`）和安装脚本的语法（`bash -n install.sh`），并运行 `test/` 中的 Node 测试（0.1.0-dev.12 结束时共 46 项）。这些测试在模拟的宿主上加载 `src/` 中的模块，覆盖渲染器的延迟加载、延后挂载、文件夹图、检查 API、热力图文字和诊断记录。没有自动化的渲染测试。渲染效果通过两种方式人工检查：一是无界面的渲染环境，它加载 Obsidian 1.14.5 自己的应用 CSS、Things 主题和 Obsidian 的 Mermaid 11.13.0 包，覆盖全部 28 种图表类型、浅色和深色模式、390、900 和 1,500 px 宽的窗格，以及阅读视图和实时预览的版式；二是桌面端一个隔离的 Obsidian 测试库。在这个测试库中检查了：阅读视图和实时预览；在浅色和深色模式间切换后，每张图都重新绘制，包括 Obsidian 复用的旧绘图；侧栏收起的 480 px 窗口中，宽流程图转为从上到下，按宽度绘制的图表重新绘制，其余的图滚动显示；全尺寸查看（在第一轮检查中打开过，其副本的时序图箭头随后在渲染环境中验证）；以及检查 API。首次发布前的一次独立代码审查发现：在窄窗格中或关闭主题时，按宽度绘制的图表会无休止地重新绘制，另外还有其他问题；这些问题都已修复，并在第二轮隔离检查中复查：关闭主题的 480 px 窗口和 180 px 宽的行中，按宽度绘制的图表停在所在行的宽度（或最小 200 px）；关闭**适应空间**后不留下滚动容器或外边距；流程图节点中的笔记链接在重新绘制后仍然有效；全尺寸查看的副本使用自己的 ID；插件关闭再开启后，热力图由正在运行的插件绘制，关闭期间显示错误；检查 API 会报告不存在的笔记、文件夹以及标注中的代码块。未在移动端 Obsidian 上测试；全尺寸查看中的双指缩放未在触摸屏上测试。[开发指南](docs/development.md)（英文）介绍代码结构、插件如何接入 Obsidian 的 Mermaid 和 Pele，以及如何检查改动。

Pele 版本（Obsidian 1.15）同样用两种方式检查过。一是无界面的渲染环境：它加载 Obsidian 1.15.0 的应用 CSS、Things 主题、TeamHub 的 CSS 片段和 Obsidian 的 Pele 1.8.0 包，并通过一个简化的 `obsidian` 模块替身运行 `main.js` 本身，像 Obsidian 一样挂载每张图。检查覆盖了团队语法参考中的每种类型（24 种 Mermaid 类型和热力图）的浅色和深色模式、悬停时的按钮组、缩放、放大状态下打开全尺寸查看、同一代码块在热力图和流程图之间切换、使用错误源码的检查 API、主题开关以及插件卸载。二是桌面端一个隔离的 Obsidian 1.15.0 测试库：插件包装了 Pele；阅读视图中的六张图都经由插件挂载，文字为 14 px，参与者只显示一次，热力图正常绘制；全尺寸查看可以打开；检查 API 报告了全部六个代码块；在实时预览中，全尺寸按钮和缩放按钮位于代码块编辑按钮左侧，互不重叠；深色模式生效，热力图重新绘制；关闭插件后恢复 Obsidian 自己的绘图（16 px 文字，参与者显示两次，热力图显示错误），再次开启后恢复插件的绘图。由于一个全尺寸查看窗口一直开着、挡住了画面，该测试库中没有截取实时预览和深色模式的截图；这两项在渲染环境中查看过。

从套件 0.0.5 起，Diagrams 在 `orbit-collab` 分支上开发，随 Orbit in Obsidian 团队协作版一起发布，标签为 `orbit-collab-v<套件版本>`，遵循套件的[开发规范（英文）](../orbit-collab-core/docs/development.md)和[发布流程（英文）](../../docs/releases.md)。`diagrams` 分支承载了到 `diagrams-v0.0.1` 为止的版本，已于 2026-10-29 删除；详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。

## 限制

- 其他插件用自带的 Mermaid 副本绘制的图表，不会使用本插件的主题和尺寸处理。
- 样式表依赖 Mermaid 11.13 和 Pele 1.8 的类名。Obsidian 1.15.1 自带 Pele 1.13.0，尚未在屏幕上检查；更新的渲染器可能改变这些类名，部分元素可能因此失去主题颜色。
- Diagrams 不再给图表设置 `orbit-diagrams-pending` 和 `orbit-diagrams-scroll` 类，针对这两个类的 CSS 片段不再生效。
- 使用 Pele 时，布局由 Pele 决定：同一段源码的排布可能与 Obsidian 1.14 中的 Mermaid 或 GitHub 不同。
- 使用 Pele 时，如果图表的 front matter 设置了 `sequence` 一节，它会替换本插件的时序图默认值，参与者会重新出现在底部；Pele 按节合并 front matter 与默认值。
- 使用 Pele 时，C4 图保留 Pele 的中性外观；使用 Mermaid 时只做了粗略的主题处理：人员和系统使用加深的强调色，外部元素使用灰色。
- 桑基图的节点名称必须是 ASCII 字符，这是 Mermaid 11.13 的限制。
- 作者用 `style` 或 `classDef` 设置的颜色总是优先于主题。
- 热力图只能在装了本插件的 Obsidian 中渲染。
- 使用 Mermaid 时，实时预览中的宽图不会伸入窗格两侧的空白，而是缩小或滚动。使用 Pele 时，所有图都不会伸入两侧空白。
- 修改语言后，命令名称要在重启 Obsidian 后才会改变。
- 使用 Pele 时，笔记中仍有图表尚未绘制就导出 PDF 的情况未经检查。使用 Mermaid 时，复用绘制结果依赖 Obsidian 1.14 的渲染 ID，本构建未在 Obsidian 1.14 上实际检查。
- 未在移动端 Obsidian 上测试。

## 卸载

在**设置 → 第三方插件**中关闭插件，然后删除 `<库>/.obsidian/plugins/orbit-diagrams/`。Obsidian 的默认渲染会立即恢复；笔记不会被修改。

## 许可证

[MIT](../../LICENSE)
