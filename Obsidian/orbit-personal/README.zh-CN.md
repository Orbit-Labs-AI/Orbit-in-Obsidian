# Orbit in Obsidian 个人效率版

[English](./README.md) | 简体中文

Orbit in Obsidian 个人效率版是给一个人的库用的八个 Obsidian 插件。它保存你的任务、选择记录和评论，显示笔记的历史，把等你处理的事集中到一处，也让你的 Agent 能使用这些内容。其中六个插件离线工作；另外两个要读取网络，只有你要求时才会安装。

里面的每一项任务、选择记录、审阅和通知都是你自己的，所以任何地方都不出现人名：没有账号，没有负责人，也没有作者；笔记里的 `@名字` 只是普通文字。库不必是 Git 仓库。同步继续用你现在的方式，例如 Obsidian Sync。

**当前版本：0.0.12。** 每个版本改了什么，见[更新日志](CHANGELOG.zh-CN.md)。

| 插件 | 在 Obsidian 列表中的名称 | 使用网络 | 功能 |
| --- | --- | --- | --- |
| `orbit-personal` | Orbit in Obsidian 个人效率版 | 否 | 保存其他插件背后的记录：任务、选择记录、审阅、提醒、评论、笔记的历史、归档、笔记的属性，以及 Agent 的请求 |
| `orbit-board` | Orbit Board | 否 | 用列表、表格、看板或白板显示你的任务，也能列出笔记中的复选框，另有选择记录、审阅和评论标签页 |
| `orbit-notify` | Orbit Notify | 否 | 带系统横幅的待办、Agent 发来的通知和评论、库里发生的改动，以及统计 |
| `orbit-split-explorer` | Orbit Split View | 否 | 把文件列表分成你的笔记和 Agent 的文件两个区 |
| `orbit-diagrams` | Orbit Diagrams | 否 | 用主题配色绘制 Mermaid 图表、热力图和文件夹图 |
| `orbit-pdf` | Orbit PDF | 否 | 把笔记导出为 PDF，外观与屏幕上一致 |
| `orbit-projects` | Orbit Projects | 是，可选 | 把库里的文件夹连接到 GitHub 仓库 |
| `orbit-tweet-card` | Orbit Cards | 是，可选 | 把 X 帖子、GitHub 和网页的链接显示成卡片 |

## 要求

- Obsidian 桌面版 1.14 或更新版本。
- 构建和安装需要 Node.js 22.19 或更新版本。没有其他依赖。
- 库里没有安装团队协作版（Orbit in Obsidian Team）。库里装有 Orbit Sync、Orbit Decisions、Orbit Comments 或 Orbit Identity 时，安装程序会拒绝安装。卸载过这些插件的库可以使用，留有它们的设置也没关系。
- 库的顶层没有你自己的、名为 `Orbit` 的文件夹：插件把文件放在那里。
- Git：只有想在笔记的历史里看到提交时才需要。
- Orbit Projects 需要 GitHub 登录，可以来自 GitHub CLI（`gh auth login`），也可以来自 Git。

本版本在 macOS 的 Obsidian 1.16.2 上测试过。没有在 Windows、Linux 或手机上测试，也没有用真实的 Obsidian Sync 账号测试。

## 安装

从[发布页](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases/tag/orbit-personal-v0.0.12)下载 `orbit-personal-0.0.12.zip`，解压，然后在解压出的文件夹里运行安装程序：

```sh
node install.mjs "/path/to/your vault" --enable
```

也可以在本仓库的克隆里自己构建：

```sh
cd "Orbit-in-Obsidian/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

然后重启 Obsidian。安装程序的选项：

| 选项 | 作用 | 不加时 |
| --- | --- | --- |
| `--enable` | 下次启动 Obsidian 时启用已安装的插件 | 在 **设置 → 第三方插件** 里启用，先启用 Orbit in Obsidian 个人效率版 |
| `--with-network` | 同时安装 Orbit Projects 和 Orbit Cards | 只安装六个离线插件；这两个插件如果已经安装，仍会更新 |
| `--projects <文件夹>` | 看板把这个文件夹的子文件夹列为任务的可选项目 | 看板列出库顶层的文件夹 |
| `--exclude <文件夹>` | 不读取这个文件夹里笔记的复选框；多个文件夹就重复使用 | 不排除任何文件夹 |
| `--from <文件夹>` | 构建好的插件在哪里 | `dist/` |
| `--config <名称>` | 库的配置文件夹的名称 | `.obsidian` |

安装程序为每个插件复制三个文件（`main.js`、`manifest.json`、`styles.css`）到 `<库>/.obsidian/plugins/<id>/`。它保留你的设置，不改动任何笔记。

所有改动一次完成：只要有一步失败，库就保持原样。如果某个文件恢复不了，安装程序会写明是哪个文件，并保留原件；关闭 Obsidian 再运行一次，它会先把这个文件恢复。中途被打断的安装也这样撤回，然后重做。

没有 Node.js 时，把 `dist/` 里的插件文件夹自己复制到 `<库>/.obsidian/plugins/`，再启用它们。

### 更新

对同一个库运行新版本的安装程序，然后重启 Obsidian。已经安装的 Orbit Projects 和 Orbit Cards 会一起更新，不需要 `--with-network`；更新不会启用它们。使用 Obsidian Sync 时，先更新一台设备，等它同步完，再启动其他设备。

- **从 0.0.2 到 0.0.9 更新**：第一次启动时，会把 `Orbit/任务.md` 和它的季度页里的任务移到 `Orbit/data/tasks/`。你自己写在这些页面里的文字留在原处。
- **从 0.0.1 更新**：安装程序不会改动任何内容，只告诉你该怎么做：先安装 0.0.9（[所有版本](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)），启动一次 Obsidian，再安装本版本。只有 0.0.9 及更早的版本会移动 0.0.1 的记录。

## 功能

### 新手指南

第一次在一个库里启动时，会显示一份简短的指南：装好了哪些插件，你的第一步是什么，每一步都有直达的按钮。它只自动打开一次，更新之后不会打开。想再看时，用命令 **打开新手指南**，或在 Orbit in Obsidian 个人效率版的设置里打开。

### 任务

点左侧功能区的图标，或用命令 **打开看板**。

- **新建任务** 只要求填标题，还可以填说明、状态、优先级、截止日期、项目、标签和周期。任务建好以后，在详情里还可以添加子任务、前置任务、关联任务和关联文档。
- 任务有六种状态：待规划、待处理、进行中、待验收、已完成、已取消。任务也可以归档。
- 任务可以显示成列表、表格、看板或白板，也可以分组、排序、筛选和搜索。这些选择保存在当前设备上。
- 点一个任务，会在列表旁边打开详情。**保存** 只写入你改过的字段。如果同一个字段在此期间也在别处改了，看板会先显示较新的内容，再按一次 **保存** 就以你的为准。带着没保存的文字关闭详情时，十秒内可以用 **撤销** 找回。
- 详情里的 **删除任务** 会立即删除，不会再问，也不能撤销。
- 两台设备分别改了同一个任务的不同字段时，两处改动都会保留。
- 在 Obsidian 里重命名或移动文档后，任务的关联会跟着更新。
- ⋯ 菜单里的 **将可见条目导出为白板** 会把最多 200 个任务写入 `Orbit/画布/` 里的一个画布文件。

打开 **笔记中的复选框**，笔记里的复选框（`- [ ]`）会和任务一起列出。复选框有标题和三种状态：未完成、已完成、已取消。在看板里勾选或改名，只改动笔记里的那一行，并保留它的块 ID。代码、公式和隐藏文字里的复选框不会列出。超过 300 个字符的复选框可以在看板里勾选，但只能在笔记里改名。启用 Tasks 插件时，勾选重复的复选框会生成下一次；没有启用时，请在笔记里勾选。点一个复选框会打开它所在的笔记。

### 审阅

页面属性里有 `status: review` 时，它在等待你审阅。Agent 会通过请求设置它，你也可以自己设置。

| `status` | `orbit_review` | 含义 |
| --- | --- | --- |
| `review` | 没有、`pending`，或上一轮留下的 `approved` | 等待你审阅 |
| `review` | `changes-requested` | 你要求修改；页面在等写它的一方 |
| `review` | `revised` | 已修改；再次等待你审阅 |
| 没有 | `approved` | 已通过，日期记在 `orbit_reviewed` |

看板的 **审阅** 标签页、Orbit Notify 的待办和 Split View 的审阅列表都会显示这些页面。**通过** 和 **需修改** 只需点一下。它们只改这几个属性，不动正文。写入的是 Obsidian 自己，所以 `tags: [a, b]` 这样的列表可能会改成每行一项，和你在 Obsidian 里编辑属性时一样。归档的页面不参与审阅。

### 笔记的属性

Orbit 让你的笔记使用同一套属性，在哪里都是同一个意思：

| 属性 | 内容 | 示例 |
| --- | --- | --- |
| `added` | 笔记写成或进入库的日期 | `2026-12-13` |
| `updated` | 内容最后一次变化的日期 | `2026-12-23` |
| `Agent` | 写这篇笔记的 Agent，写成“程序 · 模型”；你自己写的笔记没有这一项 | `Pi · Opus 5.6` |
| `Types` | 这是哪一类页面：`Guide`、`Plan`、`Design`、`Meeting`、`Report`、`Content`、`Board`、`Note`、`Changelog`、`Log`、`Research` 或 `Summary` | `Research` |

`Types` 还决定 Split View 把页面列在哪里：`Log` 和 `Changelog` 列入日志，`Research` 和 `Summary` 列入 Agent 文档，其他类型都是普通页面。

你不要求，就什么都不会改：

- **规范文档属性** 整理当前打开的笔记，并告诉你改了什么。
- **规范全部文档属性** 检查整个库，先列出每一处改动，再由你决定。在 Orbit in Obsidian 个人效率版的设置里，**文档属性** 下面的按钮打开的是同一个窗口。点 **应用** 才会改动笔记。
- **撤销上次文档属性规范** 撤回最近一次整理，再用一次就撤回更早的一次。Orbit 保留最近 50 次整理的记录，重启之后也可以撤回。笔记在此期间移到了别的文件夹，也能按名称找到。如果某篇笔记的属性在那之后又变了，或者文件正被占用，它会保持现状，并列出名称。

一次整理会对笔记的属性做这些事：

- **其他名称改成上面的名称**，不分大小写，内容一起带过来：

  | 改成 | 原来的名称 |
  | --- | --- |
  | `added` | `created`、`captured`、`created_at`、`created at`、`date created`、`date_created`、`creation date`、`creation_date`、`date added`、`date_added`、`创建`、`创建日期`、`创建时间`、`添加日期`、`添加时间` |
  | `updated` | `modified`、`updated_at`、`updated at`、`modified_at`、`date modified`、`date_modified`、`last modified`、`last_modified`、`lastmod`、`last updated`、`last_updated`、`更新`、`更新日期`、`更新时间`、`修改日期`、`修改时间` |
  | `Agent` | `agents`，以及 `agent`，条件是内容写明了程序和模型，中间用 `·` 隔开 |
  | `Types` | `type`，条件是每个值都在上面的类型之内 |
  | `aliases`、`tags`、`cssclasses` | `alias`；`tag` 和 `标签`；`cssclass` |

- **日期改成 `YYYY-MM-DD`**，列表改成每行一项，属性按同一个顺序排列。没有 `updated` 时，用 `added` 的日期补上。
- **标签 `orbit/log` 和 `orbit/agent`** 改成 `Types: Log` 和 `Types: Research`。
- **没有说出新内容的标签会去掉。** 也就是说，在每一篇带有它的笔记里，这个标签都只是重复标题、文件夹、Agent 或类型里的词，而且库里没有任何正文、查询或数据库文件用到它。窗口里这些标签的开关已经打开；想保留哪个，就关掉它的开关。同一篇笔记里已经有 `codex/start` 时，`codex` 也会去掉。

你自己的属性和其他标签都会保留，除非你在窗口里打开它们的开关来去掉。Orbit 不能确定意思的内容，例如日期 `13.12.2026`，会照你写的样子保留。

Orbit 从不改动笔记的正文、模板（Templater 和 Obsidian 自带的模板插件所用的文件夹）、已归档的笔记、你在 Obsidian 里排除的文件、隐藏文件夹、它自己的 `Orbit/` 文件夹，以及 Excalidraw 绘图。属性读不准的笔记也保持原样：同一属性出现了两次，属性之间有注释，或者 Obsidian 自己也读不出来。窗口会列出这些笔记。没有任何属性的笔记，也不会加上属性。

### 笔记的历史

**查看这篇笔记的历史** 在笔记的菜单和命令里，它把一篇笔记的各个版本排成一条时间线，最新的在前。你能看到增加和删除的文字、改动的属性，可以单栏显示或并排显示；**在笔记中高亮** 会在笔记里标出这些改动。版本来自已经保存它们的地方：

- **Git**：改动过这篇笔记的每次提交，包括它用旧名称时的提交；**未提交** 是上次提交以来的改动。库可以就是 Git 仓库，也可以是仓库里的一个文件夹。Orbit 只读取 Git，从不写入仓库。
- **Obsidian Sync**：同步服务保存的版本，也包括旧名称下的版本。
- **文件恢复**：Obsidian 的这个核心插件在本设备上保存的快照。

每个版本都标明来源，也可以只看一个来源。没有任何版本的笔记，会说明怎样才能有历史。页面列出最近 300 个版本，更多时会说明。超过 1 MiB 的笔记不做对比。评论会标在写下它时的那个版本上。

### 评论

你和你的 Agent 都可以评论一段内容：一句话、几个段落、一个标题和它下面的内容、作为整体的一张图片、一个公式或一个代码块，或者整篇笔记。每条评论开始一组评论，双方都可以回复、解决和重新打开。Agent 的评论带有标签 `@<程序>/<模型>` 和 `@Agent`；你的评论显示 **你**。

- 选中文字，点旁边的按钮，或使用 **评论选中的文字**（Mod+Shift+M）。使用 **评论一个结构**（Mod+Shift+K）时，用方向键选中整个段落、列表、表格、图片、公式或代码块，再按 Enter。**评论当前文档** 针对整篇笔记。
- 笔记右侧的页边把评论显示在对应的内容旁边。顶部的两个按钮分别打开评论和历史。窗格较窄时，只留下这两个按钮。
- **在侧栏中查看评论** 列出这篇笔记的评论：**未解决**、**已解决** 或 **全部**，还可以只看 **我的**、**智能体** 或 **已脱离** 的评论。
- 删除评论后，八秒内可以在页边、侧栏和评论组里用 **撤销** 找回。过了这段时间，没有回复的评论会从列表里消失。**复制评论** 把整条评论复制为 Markdown。
- Orbit Notify 的 **评论** 标签页列出你的 Agent 最近的评论，最多 100 条。可以在那里回复、解决，或点一条评论跳到原文。
- 在 Obsidian 里重命名或移动笔记时，它的评论会跟着走。从回收站、Git 或同步服务回来的笔记，评论也会回来。
- 原文被改写后，Orbit 会在笔记的历史里查找它去了哪里。确定不了时，这条评论显示为 **已脱离**，仍留在列表里。
- 两台设备改动了同一条评论时，两边的改动都有效。只有正文不同，或者一台设备删除、另一台设备编辑时，Orbit 才会列出两个版本让你选。

一条评论最多 20,000 个字符。归档的笔记和私人文件夹里的笔记也可以评论。Orbit 自己的文件不能评论；路径里有 `\ : * ? " < > | #` 中任何一个字符，或者名称以点开头或结尾的笔记，也不能评论。

### 选择记录

选择记录写下你要决定的事：有哪些方案，各自的优势和顾虑，你选了哪个，为什么，以及什么时候再回头看。

- **新建选择** 在看板的 **选择记录** 标签页里新建一条。**插入选择记录** 在当前笔记里新建一条：如果选中了一个列表，列表项就成为方案。笔记里会留下一个小代码块，显示成一张卡片。
- 选择记录的状态是 **待定**、**已选定** 或 **已归档**。一条记录有 2 到 20 个方案。
- 设了复盘日期的选择记录，会在那天之前三天出现在待办里。
- 笔记改名后，选择记录的关联会跟着更新。

### 归档

**安全归档此笔记** 在笔记的菜单和命令里，它把笔记移到 `Archive/<YYYY-MM>/`。在 Split View 里，**安全归档…** 对文件夹和选中的多个文件做同样的事。

- 文件夹保持完整，归档后的笔记里，相对链接和图片照常可用。
- 一项任务或选择记录，会随它的最后一篇笔记一起归档，随第一篇恢复的笔记一起回来。
- 要恢复一个页面，把它移出归档，或者让 Agent 恢复。两种方式都会带回任务和选择记录。
- 其他程序把页面移回原来的位置，或者 Agent 删除的页面从回收站回来时，只要文件没有变过，它们也会一起回来。

Split View 还有另一个入口 **归档（保留原目录结构）**。它在归档里保留文件原来的目录，可以撤销，但不改动任务和选择记录。

Orbit 还在 `Orbit/data/attachments.json` 里维护一份清单，记下库里的附件，以及哪些笔记和画布用到了它们。Agent 可以用它找出没有用到的附件。

### 待办和横幅

点功能区的铃铛，会打开 Orbit Notify 的面板。它有三个标签页：

- **待办**：三天内到期或已逾期的任务、等待你审阅的页面，以及该复盘的选择记录。没有截止日期的任务不列出。
- **通知**：你的 Agent 发来的内容。通知保存 30 天，留在收到它的设备上。
- **评论**：你的 Agent 写的评论和回复。

有新内容时会弹出一条系统横幅，点它会打开对应的任务或页面。到期的任务在完成之前，每天会再弹一次。**明天提醒** 会在你的所有设备上把这条待办推迟一天，**归档** 把它从列表里收起。在 Orbit Notify 的设置里，可以关闭横幅、发送测试横幅，以及选择点击后在哪里打开。

### 个人动态

**打开个人动态** 会打开一个标签页，列出库里发生的改动：新建、编辑和删除的笔记，添加的附件，以及你的任务和审阅。只是改了名或换了位置的笔记不会列出。可以选择时间（自上次查看、今天、7 天或 30 天），按日期、来源或文件夹分组，只看一个来源，或者搜索标题。点一行会打开笔记。

列表区分两种来源：

- **我**：你在这台设备的 Obsidian 里做的改动。以下情况算作你的改动：最近 30 秒内你在这篇笔记里打过字；新笔记在 5 秒内被打开；你刚按过键或点过鼠标，随后就添加、重命名或删除了文件；或者保存紧跟在你用鼠标或键盘按下按钮之后，例如在看板里勾选任务。你整理过属性的笔记，也算作你的改动。
- **外部**：其他所有改动，包括 Agent 和其他程序、你的同步工具，以及 Obsidian 关闭期间发生的改动。

这是根据改动的时间做出的推断，不是“谁写了什么”的记录。日志只保存路径、时间和改动的类型，从不保存你的文字，最多保留 120 天。每台设备各有一份。

### 统计

**统计** 是个人动态的另一半，显示近 7 天、30 天、90 天或 1 年的情况。在图表或表格里点一天，就只看这一天。

- **数字**：你写的字数、改动的页面、笔记改动、外部字数、完成的任务和审阅，每项都与上一期比较。
- **图表**：过去一年的热力图、趋势、关联文件夹、活跃文件夹、关键词、活跃时段、写作来源、仓库概览、活跃度算法，以及按天列出的表格，可以用 **复制为 CSV** 复制。
- **编辑布局** 可以移动、缩放和移除组件，**添加组件** 把组件加回来，**恢复默认** 回到最初的面板。

**活跃度** 从 0 到 100，由五个部分组成。达到每周参考值的四分之一得一半分数，达到参考值得全部分数：

| 部分 | 分数 | 计入什么 | 每周参考值 | 每天最多 |
| --- | --- | --- | --- | --- |
| 写作 | 40 | 你写下的字数 | 5,000 | 3,000 |
| 外部 | 10 | 外部写入的字数 | 30,000 | 10,000 |
| 审阅 | 15 | 通过和要求修改 | 5 | – |
| 任务 | 20 | 完成的任务，加上新建任务的一半 | 8 | – |
| 节奏 | 15 | 活跃的天数 | 5 | – |

活跃的一天，是你改动过笔记、新建或完成过任务，或者做过一步审阅的一天。活跃度反映你投入了多少，不代表做得好不好。

字数这样计算：

- 打开着的笔记，以及最近打开或改动过的 64 篇笔记，计入改变的字。其他笔记计入改动前后的字数差。
- 移动的段落不计入。属性、隐藏文字和链接的目标从不计入。Excalidraw 绘图没有字数。
- **关键词** 按页面计数，而不是按一个词写了多少次。至少有三个页面写到它，或者某个页面的名称里有它，这个词才会显示。

每台设备各算各的，几台设备的数字不会相加。第一次运行之前的日子来自动态日志，没有字数。Orbit 保留大约 400 天的数据。

### Split View

Orbit Split View 把文件列表分成几栏，文件夹还是原来的文件夹：**人工** 区放你的笔记，分上栏和中栏；**智能体** 区放 Agent 的文件。不需要为此移动任何文件。

- 符合以下条件之一的文件属于智能体区：它是 `AGENTS.md`；有规则写到它或它的文件夹；它的属性 `workspace` 是 `agent`。写成 `workspace: human` 的笔记会回到人工区。`Orbit/` 始终在智能体区。
- 把文件从一个区拖到另一个区，或使用它的菜单。笔记会写入属性 `workspace`；文件夹和其他文件会写成规则。
- 一排图标显示库顶层的文件夹。在设置里可以选择显示哪些文件夹、用什么图标。隐藏文件显示在智能体区，这也可以在设置里更改。
- **日志** 和 **Agent 文档** 各有自己的列表。属性 `Types` 或一条规则会把页面放进去。菜单里的 **设为日志** 和 **设为Agent 文档** 写入 `Types`。旧标签 `orbit/log` 和 `orbit/agent` 仍然能识别。
- **显示待我审阅的页面** 会用这些页面代替文件列表，每个页面旁边都有 **通过** 和 **需修改**。
- **撤销最近一次分区更改** 和 **查看分区更改历史** 可以撤回移动。历史保留 24 个月。

### PDF 导出

笔记菜单、“文件”菜单和命令里的 **导出为 PDF** 会打开 Orbit PDF，代替 Obsidian 自带的导出。在文件列表里，可以对一篇笔记、多篇笔记或一个文件夹使用它。

- **外观一致。** PDF 使用你的主题、CSS 片段和字体，版式与阅读视图相同。主题专为打印准备的样式默认不用，可以自己打开。
- **预览就是结果。** 窗口显示做好的 PDF，每次修改后重新生成。点某一页从那里开始，按住 Shift 点某一页到那里结束，也可以输入 `2-5, 8` 这样的范围。
- **纸张。** A3 到 A5、B5、Letter、Legal、Tabloid、自定义大小，或一张长页；页边距；缩放比例，或 **与笔记逐行一致**。
- **页眉和页脚。** 各有三个位置，可以放标题、日期、页码或你自己的文字。
- **链接。** 标题成为书签。指向标题和脚注的链接在文件内有效，指向其他笔记的链接在 Obsidian 中打开，网页链接保持不变。
- **分页。** 标题不与正文分开。图片、表格和代码在放得下时留在同一页。过宽的表格和公式会缩小到页面之内。
- **中文、日文和韩文。** 文字保存在文件里，可以搜索和复制你写的那些字。
- **多篇笔记** 可以合并为一个 PDF，也可以每篇一个。每篇一个时总是导出整篇，不能选页码范围，也从不覆盖已有的文件：新文件会加上序号。
- 嵌入的数据库视图（Base）打印时不带按钮。

脚本可以不打开窗口直接导出：`app.plugins.plugins["orbit-pdf"].exportFile("Folder/Note.md", "/path/note.pdf", { pageSize: "A5", pageRange: "2-5" })`。

Orbit PDF 不在你的笔记里写任何内容，不装其他插件也能单独使用。

### 图表

- Mermaid 图表使用主题的配色和字体，并适应笔记的宽度。在阅读视图里，每个图表都有 **复制图片** 和 **全尺寸查看** 按钮。
- `heatmap` 代码块把一张数字表画成颜色：

  ````md
  ```heatmap
  title 阅读时长
  columns [周一, 周二, 周三]
  row 上午 [1, 2, 0]
  row 晚上 [2, 1, 3]
  ```
  ````

- `orbit-folders` 代码块显示库顶层的文件夹和其中的文件数。
- **重新绘制图表** 会把所有图表重画一遍。

### Orbit Projects

Orbit Projects 列出所连接的 GitHub 仓库里最近更新的拉取请求和议题，以及它们的评论、变更文件、检查和提交。

- **绑定文件夹** 把库里的一个文件夹连接到一个仓库。文件夹改名后，连接会跟着更新。
- 在列表里可以评论、通过、要求修改、添加标签、关闭、重新打开、新建议题，以及在看板上创建任务。
- **发布当前笔记** 用笔记的正文新建一个议题，之后都更新这个议题。隐藏的注释、属性、查询（例如 Dataview、Bases 和 Tasks 的查询）、指向笔记的链接和库里的图片不会带出去，指向电脑上其他程序的链接只保留文字。名为 `Private`、`私有` 或 `私人` 的文件夹里的笔记不会发布，除非你连接的就是这个文件夹。有默认仓库接收其他所有笔记时，也是这样。
- Orbit Notify 会显示等待审阅的拉取请求，个人动态会显示最近的消息。

登录时，Orbit Projects 先问 GitHub CLI（`gh auth token`），再问 Git（`git credential fill`），最后查看 Obsidian 的密钥存储（`orbit-projects-token`）。

### Orbit Cards

- 粘贴到空行的网址会变成卡片，粘贴到一行文字里的网址会变成短链接。独占一行的 X 帖子网址总是显示成卡片。
- **切换卡片 / 链接** 在两种形式之间切换。拖动卡片的右边缘可以设置宽度，范围是 280 到 900 像素。
- 在笔记里，卡片就是一个普通链接：`[名称|520](https://example.com "card")`。Orbit Cards 只改动独占一行的链接，从不改动代码、公式、注释和属性里的例子，也不改动你自己写的标题。
- 卡片保存在这台设备上：最近的 300 张，超过 12 小时会重新读取。**刷新当前笔记卡片** 会立即重新读取。**切换卡片离线模式** 会停止所有请求；这时已保存的卡片不显示图片。
- 从不打开你自己网络里的地址。

## 命令

命令面板会在每条命令前面显示插件的名称。

| 插件 | 命令 |
| --- | --- |
| Orbit in Obsidian 个人效率版 | **查看这篇笔记的历史**、**插入选择记录**、**安全归档此笔记**、**规范文档属性**、**规范全部文档属性**、**撤销上次文档属性规范**、**评论选中的文字**、**评论一个结构**、**评论当前文档**、**在侧栏中查看评论**、**展开或收起页边评论**、**查看我的提醒**、**加宽正文**、**收窄正文**、**恢复默认正文宽度**、**打开新手指南**、**重建缓存** |
| Orbit Board | **打开看板**、**新建任务**、**新建选择**、**刷新看板** |
| Orbit Notify | **打开通知**、**打开个人动态**、**将全部通知标为已读**、**发送测试通知** |
| Orbit Split View | **显示智能体区**、**把当前文件移到智能体区**、**把当前文件移到人工区**、**把当前文件移动到…**、**显示日志**、**显示Agent 文档**、**显示待我审阅的页面**、**在分栏视图与统一视图之间切换**、**收起或展开上栏**、**收起或展开中栏**、**收起或展开智能体栏**、**撤销最近一次分区更改**、**查看分区更改历史**、**保存当前分区** |
| Orbit Diagrams | **重新绘制图表** |
| Orbit PDF | **将当前笔记导出为 PDF**、**按上次的选项将当前笔记导出为 PDF** |
| Orbit Projects | **打开 Orbit 项目**、**绑定文件夹**、**发布当前笔记** |
| Orbit Cards | **切换卡片 / 链接**、**刷新当前笔记卡片**、**切换卡片离线模式** |

## 设置

- **Orbit in Obsidian 个人效率版**：所有插件的语言（简体中文或英文）、新手指南、提醒、整理全部笔记属性的窗口，以及正文的宽度。调宽度的滑块在状态栏里，每台设备各自保存宽度。笔记可以用属性 `editor-width`（0 到 100）设定自己的宽度。滑块的灵感来自 MugishoMp 的 [Editor Width Slider](https://github.com/MugishoMp/obsidian-editor-width-slider)（MIT）。
- **Orbit Board** 没有设置页。⋯ 菜单里的 **扫描范围…** 用来选择读取哪些文件夹里的复选框。它的 `data.json` 里的 `projectRoot` 就是安装选项 `--projects` 指定的文件夹。
- **Orbit Notify**：**弹出系统横幅**、**横幅显示内容预览**、**页面审阅** 和 **Agent 通知** 各一个开关、**横幅测试**，以及 **点击通知时**。
- **Orbit Split View**：布局、各栏的文件夹和图标、隐藏的文件类型和隐藏项、智能体区所用的属性和规则、归档文件夹，以及历史。
- **Orbit Diagrams**：**Orbit 主题**、**适应空间** 和 **全尺寸按钮**。
- **Orbit PDF**：**替换 Obsidian 自带的导出** 和 **PDF 的附加 CSS**。其他选项都在导出窗口里，窗口会记住你上次的选择。

## Agent

Agent 通过 `agent.mjs` 使用这些插件，它在发布包的 `dist/` 里。它需要 Obsidian 的命令行工具 `obsidian`，并且 Obsidian 正开着这个库：

```sh
node agent.mjs --vault "<库名>" --path "/path/to/your vault" --input request.json
```

一个请求是一个 JSON 对象，最大 1 MiB；请求的名称写在 `operation` 里，其他字段与它并列。结果以 JSON 输出。请求被拒绝时，程序会输出代码和原因，并以 1 结束。没有任何请求需要填写人名。

### 任务和提醒

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `workspace.query` | `status`、`priority`、`archived`、`path`、`text`，都可以不填 | `items`（每项有 `id`、`nativeKind`、`source`、`heads`、`values`）、`total`、`revision` |
| `workspace.scan` | – | 重新读取任务和笔记：`items`、`diagnostics`、`quarantined` |
| `task.create` | `values`，至少要有 `title` | 任务 |
| `task.update` | `id`、`patch`、`expectedHeads`（你读到这个任务时的 `heads`） | 任务 |
| `task.toggle` | `id`、`expectedHeads`（可不填） | 任务，变为完成或重新待处理 |
| `task.link`、`task.unlink` | `taskId`、笔记的 `path`、`expectedHeads`（可不填） | 任务 |
| `history.query` | `id`、`limit`（50） | 一个任务的改动，最新的在前 |
| `reminders.list` | – | 待办 |
| `scope.get`、`scope.set` | `watchedFolders`、`excludedFolders` | 读取哪些文件夹里的复选框 |
| `workspace.canvas` | `ids`（1 到 200 个任务）、`title` | 画布的 `path`、`count` |
| `workspace.migrate` | 0.0.2 到 0.0.9 的任务清单的 `path`、`dryRun` | `tasks`、`keptText`、`stats`、`applied` |
| `board.layout.get`、`board.layout.set` | `nodes` | 白板上的位置 |

任务的字段有 `title`（最多 300 个字符）、`description`、`status`（`backlog`、`todo`、`in-progress`、`in-review`、`done`、`canceled`）、`priority`（`none`、`low`、`medium`、`high`、`urgent`）、`due`（`YYYY-MM-DD`）、`labels`、`project`、`cycle`、`parentId`、`related`、`blockedBy`、`links`、`note`、`rank` 和 `archived`。任务没有的字段会被拒绝。例如：

```json
{"operation":"task.create","values":{"title":"读论文","due":"2026-12-28"}}
```

### 审阅和通知

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `review.request` | `path` | 把页面送审；如果之前要求过修改，则报告已修改 |
| `review.revised` | `path` | 报告页面已修改 |
| `review.approve`、`review.changes` | `path`、`expected`（你看到的状态，可不填） | 这一步之后的页面 |
| `review.list`、`review.get` | –，或 `path` | `path`、`title`、`state`、`reviewed`、`updated`、`waiting`、`next` |
| `notify.review` | `summary`（最多 200 个字符）、`paths` 和 `tasks`（各最多 20 个）、`key` | `id`、`status`；`key` 相同或内容相同时为 `duplicate` |
| `notify.list` | – | `todo`、`notices` |
| `notify.read` | `ids`、`read`（`true`） | `updated` |
| `notify.stats` | `days`（7、30、90 或 365）、`keywords`（`false` 时不返回） | 统计，与面板显示的相同 |

### 选择记录的请求

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `choice.list` | `status`（`open`、`settled`、`archived`）、`note`、`task`、`includeDeleted` | `items`、`revision` |
| `choice.get` | `id` | `item` |
| `choice.create` | `title`、`options`（2 到 20 个，写成文字或 `{label, pros, cons}`）、`context`、`chosenId`、`rationale`、`priority`、`revisitAt`、`links`（`notes`、`tasks`、`choices`） | 选择记录 |
| `choice.update` | `id`、`patch`，字段同上 | 选择记录 |
| `choice.conclude` | `id`、`optionId`、`rationale` | 选择记录，已选定 |
| `choice.archive` | `id`、`archived`（`false` 表示取消归档） | 选择记录 |
| `choice.delete`、`choice.restore` | `id` | `deleted`，或 `item` |

### 归档和附件

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `lifecycle.impact` | `path` 或 `paths` | 归档会涉及什么：`targets`、`backlinks`、`tasks`、`choices`、`comments`、`exclusiveAttachments` |
| `lifecycle.archive` | `path` 或 `paths`、`to`（归档里的一个文件夹）、`dryRun` | 同上，另有 `applied`、`operationId`、`moves`，留在原处的列在 `failed` 里 |
| `lifecycle.restore` | `path`（这个页面或文件夹）或 `operationId`（整次归档）、`dryRun` | `operationId`、`restored`、`applied`、`failed` |
| `document.delete` | `path` 或 `paths`、`dryRun` | 同 `lifecycle.archive`；文件进入你在 Obsidian 里选定的回收站 |
| `lifecycle.scan` | – | 附件清单：`assets`、`updatedAt` |
| `lifecycle.health` | – | `attachments`、`orphans`、`operations`、`updatedAt` |
| `lifecycle.collect` | `dryRun`（`true`） | `orphans`；填 `false` 时，把没有用到的附件移到 `Archive/Attachments/<YYYY-MM>/` |

`document.archive`、`document.restore`、`document.attachments` 和 `document.health` 是 `lifecycle.archive`、`lifecycle.restore`、`lifecycle.scan` 和 `lifecycle.health` 的另一个名称。

### 给 Agent 的属性说明

**新建笔记时**，把 `added` 和 `updated` 写成今天的日期，在 `Agent` 里写你的程序和模型，再从[上面的列表](#笔记的属性)里选一个 `Types`。不要自己加标签：标题、文件夹和 `Types` 已经说明了页面讲什么。

```yaml
---
added: 2026-12-23
updated: 2026-12-23
Agent:
  - Pi · Opus 5.6
Types:
  - Research
---
```

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `document.normalize` | `path`、`dryRun`（`false`）、`set`（`added`、`updated`、`Agent`、`Types`）、`removeTags`、`removeFields` | `path`、`dryRun`、`changed`、`written`、`changes`、`kept`（意思不明确的内容）、`others`（用户自己的属性） |
| `document.normalizeAll` | `folder`（默认整个库）、`dryRun`（`true`）、`removeTags`、`removeFields` | `dryRun`、`notes`、`changed`、`written`、`names`、`tags`、`fields`、`rows` |
| `document.undoNormalize` | – | `restored`（多少篇）、`skipped`（它们的路径） |

- `document.normalizeAll` 默认只查看，填写 `"dryRun": false` 才会改动。`rows` 列出每一篇会改动的笔记，以及因为属性读不出来（`refused`）或意思不明确（`kept`）而保持原样的笔记。
- 不填 `removeTags` 时，没有说出新内容的标签会去掉；填 `[]` 则全部保留。`removeFields` 会去掉用户自己的属性，所以要先问用户。Orbit 或 Obsidian 使用的属性不能去掉，名称以 `orbit_` 开头的属性也不能。
- `set` 也可以给没有属性的笔记加上属性。

```json
{"operation":"document.normalize","path":"Notes/Plan.md","set":{"updated":"2026-12-23","Types":["Plan"]}}
```

### 给 Agent 的评论说明

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `comment.threads` | `path`、`state`（`open`、`resolved`、`all`）、`writer`（`agent`、`human`、`any`）、`document`（`live`、`deleted`、`any`）、`since`、`limit`（50，最多 100）、`cursor` | `threads`、`next`、`total`、`revision` |
| `comment.thread` | `id` | `thread` |
| `comment.select` | `path`、`selector` | 找到的内容，不写入：`quote`、`startLine`、`endLine`、`documentHash` |
| `comment.post` | `path`、`selector`、`text`、`agent` | 新的一组评论 |
| `comment.reply` | `threadId`、`parentId`、`text`、`agent`、`expectedHeads` | 这组评论 |
| `comment.state` | `id`、`resolved` 或 `deleted`、`agent`、`expectedHeads` | 这组评论 |

每个写入的请求都要写明 Agent：`"agent": {"harness": "Claude Code", "model": "Opus 5.5"}`，Orbit 会把评论记为这个 Agent 所写。`expectedHeads` 是你要回复或修改的那条评论的 `heads`，取自 `comment.thread` 的结果。如果评论在那之后变了，请求会以 `CONFLICT` 失败：请重新读取这组评论。整组都已删除的评论，`comment.threads` 不再列出，`comment.thread` 仍会返回。

选择器用来指定一段内容：

| 选择器 | 内容 |
| --- | --- |
| `{"quote", "prefix", "suffix", "occurrence"}` | 一段原文 |
| `{"start": {"quote"}, "end": {"quote"}}` | 从一段原文到另一段原文，可以跨段落和标题 |
| `{"lines": {"from", "to"}}` | 整行 |
| `{"heading": [标题]}` | 一个标题和它下面的内容 |
| `{"block": {"kind", "heading", "occurrence"}}` | 作为整体的图片、公式、代码块或其他结构 |
| `{"document": true}` | 整篇笔记 |

选择器对上多处时，以 `ORBIT_COMMENT_SELECTOR_AMBIGUOUS` 失败并列出这些位置；一处也没对上时，以 `ORBIT_COMMENT_SELECTOR_NOT_FOUND` 失败。例如：

```json
{"operation":"comment.post","path":"Notes/Plan.md","selector":{"start":{"quote":"First paragraph"},"end":{"quote":"Late delivery"}},"text":"Is the budget final?","agent":{"harness":"Claude Code","model":"Opus 5.5"}}
```

这六个请求的字段和结果与 Orbit in Obsidian 团队协作版相同，所以同一个 Agent 在两个版本里都能用。`comment.query`、`comment.capture`、`comment.add`、`comment.edit`、`comment.resolve`、`comment.reattach` 和 `comment.open` 是界面自己使用的请求，它们写入的内容算作你写的，所以 Agent 不要使用。

**重复发送一条回复。** Agent 可能需要重发回复，例如超时之后。这时在 `comment.reply` 里加上三个字段：`requestId`，一个新的小写 UUIDv4；`expectedTopicHeads`，这组评论第一条的 `heads`；`expectedSourceHash`，`comment.select` 返回的 `documentHash`。在同一台设备上，用相同的 ID、评论组、被回复的评论、文字和 Agent 再次发送时，即使笔记之后变过，也不会写入第二次。ID 属于另一条回复时，以 `CONFLICT` 拒绝。第一次发送时，如果笔记或这两条评论中的一条变了、这组评论已经解决、评论文件还没有同步到或读不出来，也会这样拒绝。只有个人效率版认识这三个字段。

### 项目、卡片和维护

| 请求 | 字段 | 结果 |
| --- | --- | --- |
| `projects.list` | – | `projects`、`connected` |
| `projects.set` | `repo`、`folder`、`name`、`branch`、`isDefault`；`remove` 表示断开 | `projects` |
| `projects.status` | – | `connected`、`source`、`projectsCount`、`publicationsCount`、`lastSync` |
| `cards.switch` | `path`、`line` 或 `url`、`mode`（`card`、`link`） | `path`、`line`、`url`、`mode` |
| `cards.resize` | `path`、`line` 或 `url`、`width` | `path`、`line`、`url`、`width` |
| `cards.refresh` | `url`，或 `path`；都不填时针对打开的笔记 | `refreshed` |
| `diagnostics.recent` | `limit`（100，最多 500）、`level`、`plugin`、`event`、`since` | 最近的诊断记录 |
| `diagnostics.stats`、`diagnostics.flush` | – | 诊断记录的状态和文件；`written` |
| `maintenance.rebuild` | – | 全部重新读取：`rebuilt` |

## 在库里写入的内容

Orbit 把文件放在库顶层的一个文件夹里。你可能会打开的文件在这个文件夹的顶层，只给插件读的数据在 `Orbit/data/`。

```text
Orbit/
  store.json                               标明这个文件夹属于 Orbit
  README.md                                说明这个文件夹里有什么
  projects.json                            连接到 GitHub 的文件夹
  画布/                                     从看板导出的画布
  data/
    tasks/<YYYY-MM>/local--<设备>.jsonl     你的任务
    history/<YYYY-MM>/<设备>.jsonl          任务的改动
    choices/<id>.json                      你的选择记录
    comments/<YYYY-MM>/<id>.json           每条评论和它的每次改动各一个文件
    attachments.json                       附件，以及用到它们的笔记
    publications/<id>.json                 哪篇笔记对应哪个 GitHub 议题
    scope.json                             读取复选框的文件夹，你选过之后才有
    explorer/<YYYY-MM>/<设备>.jsonl         Split View 的历史
    state/<名称>--<设备>.json               已读标记、提醒、归档记录
    state/whiteboard--<设备>.jsonl          白板上的位置
```

- **两台设备。** 任务、历史和状态写入带有设备 ID 的文件，评论的每次改动都是一个新文件。所以两台设备不会写同一个文件，同步工具也没有需要合并的内容。选择记录、`scope.json`、`projects.json`、`publications/` 和 `attachments.json` 是单个文件，每台设备都可能写入。
- **你的笔记** 只有在你或 Agent 通过 Orbit 操作时才会改动：在看板里勾选或改名的复选框、审阅的一步、由 Orbit 规范的属性、Split View 写入的 `workspace` 和 `Types`、你粘贴成卡片的网址、切换或调整宽度的卡片、你插入的选择记录代码块，以及归档或在 Split View 里移动的笔记里的相对链接。笔记移动时，更新指向它的链接的是 Obsidian 自己。你只是打字的笔记，Orbit 不会写入任何内容。
- **`.split-explorer`** 在库的顶层，保存智能体区的规则。它是 Orbit 唯一放在 `Orbit/` 之外的文件。
- **`.obsidian/plugins/`** 里有每个插件的设置（`data.json`），以及只属于这台设备的内容：诊断记录、保存的卡片和 GitHub 列表、动态日志和统计、Agent 发来的通知，以及撤回上次属性整理所需的记录。设置文件读不出来时，会先另存为 `data.unreadable-….json`，然后才会被替换。
- 任务和 Split View 的历史保留 24 个月。

没有任何文件保存人名或账号。Agent 的评论会记下它的程序和模型。

六个离线插件不向外发送任何内容。Orbit in Obsidian 个人效率版只会启动一个别的程序，即 `git`，而且只用来读取。Orbit Projects 会启动 `gh` 和 `git` 来获取 GitHub 登录。

## 限制

- Obsidian 的索引显示含有复选框的笔记，看板都会读取。索引还没有读到的笔记里，读取最近改动的 5,000 篇。超过 2 MiB 的笔记会跳过。有内容没读取时，状态栏会说明。
- `Orbit/`、隐藏文件夹、归档文件夹（`Archive`、`Archives`、`Archived`、`归档`），以及你在 Obsidian 里排除的文件（**设置 → 文件与链接 → 排除文件**），都不会读取复选框。
- Obsidian 关闭期间发生的事，任务、选择记录和评论无法跟上：笔记在这时改了名，指向它的关联仍是旧路径。只有文件的大小和时间都没变时，动态日志才能认出这样的改名。
- 在第二台设备上，先等同步完成，再启用插件。使用 Obsidian Sync 时，第一次启动会自动等待，最多一分钟。
- 只要还有一台设备在运行 0.0.11，两台设备同时改动同一个任务时，它就可能丢掉其中一处改动。
- 文件恢复按笔记当时的名称保存快照，所以快照不会跟着改名走。
- Obsidian Sync 的版本、文件恢复的快照和 PDF 导出，用到了 Obsidian 没有公开的部分，新版本的 Obsidian 可能会改变它们。Orbit PDF 支持 1.15.0 到 1.16.2。页眉、页脚和页面底色需要带有 Electron 33 或更新版本的 Obsidian 安装包。
- 在 macOS 上，苹方字体在 PDF 里保存为轮廓。需要常规字体时，请改选其他字体，例如 Songti SC（宋体）。
- 这些插件是为桌面版制作的。在手机上，Obsidian 会同步这些文件，但没有在那里测试过 Orbit。

## 开发

[设计](docs/design.zh-CN.md)写明产品的规则和各种文件的格式。[开发指南](docs/development.zh-CN.md)说明怎样修改、检查和发布。

## 卸载

停用这些插件，并删除 `<库>/.obsidian/plugins/` 里它们的文件夹。不再需要任务和记录时，删除 `Orbit/` 和文件 `.split-explorer`。你的笔记保持原样；其中的属性、带 `"card"` 的链接和选择记录的代码块都没有害处。

## 许可

[MIT](../../LICENSE) © 2026 Orbit Labs。
