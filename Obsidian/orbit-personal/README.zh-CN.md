# Orbit Personal

[English](README.md) | 简体中文

Orbit Personal 是给个人 Obsidian 库用的 Orbit 套件：任务、带到期横幅的待办、库内改动的动态，以及把你自己的笔记和 Agent 的文件分开显示的文件列表。它由 [Orbit 协作套件](../orbit-collab-core/README.zh-CN.md)（Orbit Collab）构建，去掉了只有团队才需要的部分。不需要设置账号，库不必是 Git 仓库，同步继续用你现有的方案，例如 Obsidian Sync。

**当前版本：0.0.1**，基于 Orbit Collab 0.1.0-dev.6 构建。需要 Obsidian 桌面版 1.14 或更新版本；已在 macOS 的 Obsidian 1.15.0 上检查。

| 插件 | 在 Obsidian 列表中的名称 | 功能 |
| --- | --- | --- |
| `orbit-identity` | Orbit Personal | 其他插件背后的记录服务：把任务、提醒和审阅保存在库里。在这里没有身份功能。状态栏的正文宽度滑块也由它提供。 |
| `orbit-board` | Orbit Board | 以列表、表格、看板和白板布局显示你的任务，支持子任务、截止日期、优先级、项目和任务关系；你笔记里的复选框；对 Agent 所写页面的审阅。 |
| `orbit-notify` | Orbit Notify | 即将到期或已逾期的任务、等待你审阅的页面的待办，并弹出系统横幅；Agent 发来的通知；**个人动态**，列出库内的改动。 |
| `orbit-split-explorer` | Orbit Split View | 文件列表在同一批文件夹上分成 Human 和 Agent 两部分，一行图标对应你的顶层文件夹，支持拖放移动、归档和可撤销的历史。 |

插件 ID 和版本号沿用上游插件（插件之间按 ID 互相查找，版本号指明上游代码），所以一个库要么运行 Orbit Personal，要么运行 Orbit Collab，不能同时运行。

## 去掉了什么

| Orbit Collab 有 | Orbit Personal |
| --- | --- |
| 从库的 Git 仓库读取的 GitHub 身份、成员、别名、提及 | 一个固定的本地账号 `me`，显示为「我」。不读取 Git，也不询问名字。笔记里的 `@名字` 只是普通文字，输入 `@` 不弹出选择器。 |
| Orbit Sync：Git 提交、合并和推送，团队设置，团队布局 | 不包含。没有插件会提交、拉取、推送或启动任何进程。 |
| 在每篇笔记的属性里记录作者、文档优先级和权限、文件夹负责人 | 不包含。插件不会给你的笔记添加作者属性。 |
| Orbit Decisions（投票）、Orbit Comments（讨论）、Orbit Projects（GitHub）、Orbit Cards、Diagrams | 不包含。看板只有「任务」和「审阅」两个标签页。 |
| Git 动态和团队动态看板 | **个人动态**：同一个视图，数据来自 Orbit Notify 在这台设备上保存的改动日志。 |
| 新成员入门指南、版本更新通知、团队维护 | 不包含。 |

## 要求

- Obsidian 桌面版 1.14 或更新版本（插件仅支持桌面端）。本版本在 macOS 的 Obsidian 1.15.0 上检查过；Windows 和 Linux 未检查。
- Node.js 22.19 或更新版本，用于从本仓库构建和安装。没有其他依赖，不访问网络。
- 一个没有运行 Orbit 协作套件的库。库里如果有 Orbit Sync、Orbit Decisions、Orbit Comments 或 Orbit Projects，安装脚本会拒绝安装。

## 安装

从本仓库的克隆安装：

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

或者解压[发布页](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-personal-v0.0.1)的 `orbit-personal-0.0.1.zip`，同样运行里面的 `install.mjs`；没有 Node.js 时，自己把四个插件文件夹复制到 `<库>/.obsidian/plugins/` 并启用。

安装脚本把每个插件的 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<库>/.obsidian/plugins/<id>/`。它保留所有 `data.json`，不改任何笔记。选项如下：

| 选项 | 作用 | 默认值 |
| --- | --- | --- |
| `--enable` | 把四个插件加入 `community-plugins.json`；重启 Obsidian 后加载。不加这个选项时，在 **设置 → 第三方插件** 里启用，先启用 Orbit Personal。 | 关 |
| `--tasks <文件夹>` | Orbit 在这个文件夹里创建你的任务文件夹（见[任务](#任务)）。 | `Orbit` |
| `--projects <文件夹>` | 它的子文件夹是看板里任务可选的项目。 | `项目` |
| `--exclude <文件夹>` | Orbit 不在这个文件夹里读取任务；多个文件夹就重复这个选项。 | 无 |
| `--from <文件夹>` | 构建好的插件所在位置。 | `dist/` |
| `--config <名称>` | 库的配置文件夹。 | `.obsidian` |

在还没有 Orbit 记录库的库里，安装脚本还会创建 `Collaboration/store.json`，让 `Collaboration/` 成为 Orbit 保存记录的位置（记录服务首次启动时也会这样做）。已经运行过 Split Explorer 的库保留原有设置；它的改动历史从 `.split-explorer-history/` 移到 `Collaboration/log/explorer/`。

更新时，构建或解压新版本，再运行一次 `install.mjs`，然后重启 Obsidian。

## 功能

### 任务

- 从左侧功能区或用命令 **打开看板** 打开 Board。**新建任务** 创建一个任务，可填写标题、说明、状态、截止日期、优先级、标签、项目、重复周期、父任务和关联任务。
- 你的任务保存在 Orbit 维护的一篇笔记 `任务与待办.md` 里，位于你的任务文件夹 `<任务文件夹的位置>/我 (@me)/`（首次启动时界面是英文则为 `Me (@me)`）。旁边的 `个人看板.md` 链接到看板。请在看板里编辑任务，不要直接改这篇笔记。已关闭的任务会转存到 `已完成任务 <年> Q<n>.md`。你可以在 Obsidian 里移动任务文件夹，Orbit 能重新找到它。
- 你笔记里的每个复选框（`- [ ]`）也会列出，在 **全部** 下。看板默认显示 **与我相关**，也就是你任务清单里的任务。
- 审阅：属性里有 `origin: agent`、`orbit_reviewers: [me]` 和 `status: review` 的页面在等待你审阅。看板的「审阅」标签页、Split View 的审阅开关和 Notify 的待办都会显示它；批准或要求修改只需点一下。

### 待办与横幅

- Orbit Notify 的面板（功能区的铃铛）有两个标签页。**待办** 列出任务清单里三天内到期或已逾期的任务，以及等待你审阅的页面。**动态** 列出 Agent 发来的通知。
- 新的待办会弹出一条系统横幅；点击横幅打开对应的任务或页面。任务未完成期间，到期横幅每天重复一次。可以在插件设置里关闭横幅，横幅测试和 macOS 权限也在那里。
- 没有截止日期的任务不产生待办。

### 个人动态

**打开个人动态**（一个命令，也是 Notify 面板里的喇叭按钮）打开一个标签页，列出库内的改动：新建、修改、重命名、移动和删除的笔记，新增的附件，以及你的任务和审阅。可以选择范围（自上次查看、今天、7 天或 30 天），按天、来源或文件夹分组，按类型筛选，搜索标题，并全部标为已看。

视图里有两种来源：

- **我**：在这台设备的 Obsidian 里做的改动。30 秒内你在那篇笔记里输入过，这次修改就算你的；新笔记创建后立即打开，算你的；你操作后 3 秒内新增、重命名或删除的文件，算你的；紧跟在你的点击或你自己的文件操作之后一两秒内的保存也算你的（在看板里勾选任务、你重命名笔记后 Obsidian 改写的链接）。
- **外部**：其余所有改动。Agent 或其他程序写入的文件、Obsidian Sync 带来的其他设备的改动，以及 Obsidian 关闭期间发生的改动（下次启动时把库和上次记录的状态比较后得出）。

这个划分是根据时间做的最佳推测，不是谁写了什么的记录。日志只保存路径、时间和改动类型，不保存文字，保留 120 天。它按设备保存：`log.jsonl` 和 `snapshot.json` 位于 `<库>/.obsidian/plugins/orbit-notify/activity/<设备>/`，Obsidian Sync 不同步这个文件夹（同步整个库文件夹的工具会同步它；每台设备仍然只写自己的文件）。视图列出所有文件夹里的改动，包括你从任务扫描里排除的文件夹。「自上次查看」从你上次把视图标为已看的时间算起，在你的任何设备上都一样。点击一行会打开笔记；没有「查看改动」，因为不保存笔记的旧版本。只有在 Notify 设置里打开 **启动时显示个人动态**，这个视图才会在启动时自动打开。

### Split View

Orbit Split View 的用法见[它自己的说明](../split-explorer/README.zh-CN.md)，区别如下：窗格一开始显示它的全部文件夹，和它所替代的文件列表一样；改动历史保留 24 个月而不是 3 个月，因为背后没有 Git 历史；文件菜单没有「负责人与权限」。Orbit 的 `Collaboration/` 文件夹始终在 Agent 部分。

### Agent

Agent 通过请求桥 `agent.mjs`（在构建文件夹和发布包里）访问插件。它需要 PATH 里有 `obsidian` 命令行工具，并且 Obsidian 正在运行并打开了这个库：

```sh
node agent.mjs --vault "<库名>" --path "/path/to/your vault" --input request.json
```

一个请求是一个 JSON 对象，例如 `{"operation":"task.create","values":{"title":"Read the paper","due":"2026-11-20"}}`。常用操作：`task.create`、`task.update`、`task.toggle`、`workspace.query`、`reminders.list`、`review.request`、`notify.review`、`notify.list`、`diagnostics.recent`。每个操作的说明见[上游协议](../orbit-collab-core/CONTRACT.md)（英文）。Agent 以你的身份操作：只有一个账号。

## 它在你的库里写入什么

- **`Collaboration/`**，Orbit 的记录库：任务事件和历史、提醒的状态、设备记录、审阅记录和插件的诊断信息（错误、警告和慢操作，不含笔记文字）。它是库里的普通文件，所以你的同步会把它带到你的其他设备。
- **你的任务文件夹**（见[任务](#任务)），里面有 Orbit 创建的 `周报` 文件夹，其中只有一个标记文件。
- **你的笔记，仅在你通过 Orbit 操作它们时**：在看板里修改或勾选复选框任务会改写那一行并添加块 ID（`^orbit-…`）；审阅操作会改写被审阅页面的属性和第一行；把笔记移到另一部分时 Split View 写入 `workspace` 属性，并改写你移动的笔记里的链接。你只是在里面打字的笔记不会被写入任何东西。
- **`.obsidian/`**：每个插件的 `data.json`、插件文件夹里的本机缓存，以及 Split View 安排的侧边栏布局。

插件不发起网络请求，也无法启动进程：构建会拒绝含有 Node `child_process` 模块名的包。

## 设置

- **Orbit Personal**：语言（默认简体中文，可选英文）、本机提醒、正文宽度滑块、任务文件夹的位置，以及 Orbit 不读取任务的文件夹。
- **Orbit Board**：视图选项按设备保存；看板「更多」菜单里的 **扫描范围…** 选择读取复选框的文件夹。
- **Orbit Notify**：系统横幅、横幅测试、点击通知时打开的位置、**启动时显示个人动态**、横幅里的内容预览，以及 Agent 页面审阅和 Agent 通知两类通知。
- **Orbit Split View**：与上游相同，包括窗格的文件夹和图标。

## 限制

- 一次扫描最多读取 5,000 篇笔记、列出 10,000 个条目；超过后扫描报错停止，任务无法编辑。请缩小扫描范围或排除文件夹。库根目录的 `Templates`、`Attachments`、`Tools`、`Memory`、`Guides`、`Collaboration`，以及名为 `archive` 或 `private` 的文件夹里的笔记不会被读取。
- 账号始终是 `me`。这些记录不用于和团队库的记录合并。
- 任务文件夹沿用上游的命名形式 `<名称> (@me)`，界面里还有几处写着「成员」或「团队」（例如 **与我相关** 筛选；任务清单的文件名在任何语言下都是中文）。
- 改动日志按设备保存：其他设备的改动由你的同步带来时显示为 **外部**。在 Obsidian 之外做的重命名，只有文件大小和修改时间都没变时才被识别为重命名；否则显示为删除加新建。
- 第二台设备：先让同步完成，再在那台设备上启用插件，这样记录库和你的任务文件夹是同步过来的，而不是被创建两次。库设置了 Obsidian Sync 时，记录服务会自己等待：一台设备首次启动时最多等一分钟，直到 Sync 没有待下载的文件；使用其他同步工具时它无从得知。
- 没有 Git 时，Obsidian 关闭期间被重命名的笔记无法跟踪：指向它的审阅记录或任务链接保留旧路径。
- 仅支持桌面端。移动设备会同步这些文件，但不运行插件。

## 构建方式

`upstream/` 保存四个插件需要的上游源码，从本仓库 `orbit-collab` 分支的一个提交逐字节复制而来（`upstream.json` 记录了提交和每个文件的 SHA-256）。`patches.mjs` 把本版本对它们的每一处改动列为带原因的精确文本补丁；`src/` 是本版本自己的模块（账号、记录库的启动、改动日志、Git 动态的替身、用词）。`build.mjs` 在打包时应用补丁，补丁不再匹配就停止，所以上游的改动不会让某个补丁悄悄失效。如何更新上游快照、如何发布，见 [docs/development.md](docs/development.md)（英文）。

## 检查

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
npm run check
```

`npm run check` 对照记录的哈希验证上游快照，检查本版本模块的语法，并在内存中构建：每个补丁都能应用，每个包都能解析，没有包能启动进程，每条用词替换仍然对应一条上游文本。它不需要 Obsidian，也不访问网络。`npm test` 运行同样的检查；本版本没有自己的单元测试，上游的测试留在 `orbit-collab` 分支的上游源码旁。

0.0.1 的构建产物还在一个隔离的 Obsidian 1.15.0 里运行过一次（独立的配置目录和一个不含 Git 的合成库）：首次启动、一次正常启动、一次外部修改后的启动。在那里检查过：四个插件加载无错误；记录库和任务文件夹出现；带截止日期的任务产生待办；键入的修改、外部修改和 Obsidian 关闭期间的修改以正确的来源出现在个人动态里；`@名字` 和 `#decision` 标签不产生记录；除上面列出的操作外没有笔记被改动；旧的 Split Explorer 0.0.5 设置能升级，历史移入记录库。未检查：Windows 和 Linux、移动端、接近扫描上限的库，以及同一个人的多台设备同时同步。

## 卸载

停用四个插件并删除 `<库>/.obsidian/plugins/` 里它们的文件夹。如果不再需要这些记录，删除 `Collaboration/` 和你的任务文件夹。笔记里会留下看板添加的块 ID，它们没有影响。库根目录的 Split View 规则文件 `.split-explorer` 也可以删除。

## 许可

[MIT](../../LICENSE) © 2026 Orbit Labs。
