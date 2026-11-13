# Orbit Personal

[English](README.md) | 简体中文

Orbit Personal 是给个人笔记库用的四个 Obsidian 插件：任务、对 Agent 所写页面的审阅、带到期横幅的待办、库内改动的动态，以及把你自己的笔记和 Agent 的文件分开显示的文件列表。

里面的每一项任务、审阅和通知都是你自己的，所以任何地方都不出现人名：没有账号，没有负责人或作者，笔记里的 `@名字` 只是普通文字。库不必是 Git 仓库，同步继续用你现有的方案，例如 Obsidian Sync。

**当前版本：0.0.2。** 需要 Obsidian 桌面版 1.14 或更新版本；已在 macOS 的 Obsidian 1.15.0 上检查。

| 插件 | 在 Obsidian 列表中的名称 | 功能 |
| --- | --- | --- |
| `orbit-personal` | Orbit Personal | 其他插件背后的记录服务：把你的任务、提醒和审阅保存在库里，并应答 Agent 的请求。状态栏的正文宽度滑块也由它提供。 |
| `orbit-board` | Orbit Board | 以列表、表格、看板和白板布局显示你的任务，支持子任务、截止日期、优先级、项目和任务关系；你笔记里的复选框；等待你审阅的页面。 |
| `orbit-notify` | Orbit Notify | 为即将到期或已逾期的任务、等待你审阅的页面生成待办，并弹出系统横幅；Agent 发来的通知；**个人动态**，列出库里发生的改动。 |
| `orbit-split-explorer` | Orbit Split View | 把文件列表分成 Human 和 Agent 两部分（文件夹不变），提供顶层文件夹图标栏、拖放移动、归档和可撤销的改动历史。 |

## 要求

- Obsidian 桌面版 1.14 或更新版本（插件只支持桌面版）。本版本在 macOS 的 Obsidian 1.15.0 上检查过；Windows 和 Linux 未检查。
- 从本仓库构建和安装需要 Node.js 22.19 或更新版本。没有其他依赖，不访问网络。
- 库里不能运行面向多人共用笔记库的 Orbit 套件（Orbit Collab）。库里有 Orbit Sync、Orbit Decisions、Orbit Comments、Orbit Projects 或 Orbit Identity 时，安装脚本会拒绝安装。
- 库的顶层不能有名为 `Orbit` 的文件夹，除非它是 Orbit Personal 创建的：插件把自己的文件放在那里。

## 安装

在本仓库的克隆里：

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

也可以从[发布页](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-personal-v0.0.2)下载 `orbit-personal-0.0.2.zip`，解压后用同样的方式运行其中的 `install.mjs`；没有 Node.js 时，把四个插件文件夹手动复制到 `<库>/.obsidian/plugins/` 再启用即可。

安装脚本把每个插件的 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<库>/.obsidian/plugins/<id>/`。它保留所有 `data.json`，不改动任何笔记。选项如下：

| 选项 | 作用 | 默认值 |
| --- | --- | --- |
| `--enable` | 把四个插件加入 `community-plugins.json`；重启 Obsidian 后加载。不加这个选项时，请在 **设置 → 第三方插件** 里启用，先启用 Orbit Personal。 | 关 |
| `--projects <文件夹>` | Board 把这个文件夹的子文件夹作为任务的可选项目。 | 所有顶层文件夹都可选 |
| `--exclude <文件夹>` | 不读取这个文件夹里笔记的复选框；可重复使用。之后可以在 Board 的 **扫描范围…** 里修改。 | 无 |
| `--from <文件夹>` | 已构建插件的位置。 | `dist/` |
| `--config <名称>` | 库的配置文件夹。 | `.obsidian` |

更新时，构建或解压新版本，再运行一次 `install.mjs`，然后重启 Obsidian。

### 从 0.0.1 升级

0.0.1 把记录放在 `Collaboration/` 文件夹里，把任务清单放在名为 `我 (@me)` 或 `Me (@me)` 的文件夹里，它的记录服务插件 ID 是 `orbit-identity`。对这个库运行本版本的安装脚本，再重启 Obsidian：

- 安装脚本用 `orbit-personal` 替换插件文件夹 `orbit-identity`，并带上你的语言、提醒、正文宽度设置和已排除的文件夹。
- 插件第一次启动时，把你的任务移到 `Orbit/任务.md`（已关闭的移到 `Orbit/已完成任务 <年份> Q<n>.md`），把 Split View 的历史移到 `Orbit/data/explorer/`，把从 Board 导出的画布移到 `Orbit/画布/`。记录人名的字段不会带过来。旧任务清单按它自己的属性查找，你移动过它也能找到。
- 使用 Obsidian Sync 时，先升级一台设备并等它同步完，再启动其他设备：每台设备在移动任何内容之前最多等 Sync 一分钟，这样它收到的是第一台设备的结果，而不是再移动一遍。
- `Collaboration/` 和旧任务文件夹里由 Orbit 创建的文件移到库里的 `.trash` 文件夹；无论你在 **设置 → 文件与链接** 里为已删除文件选了什么，都是如此，所以不会被彻底删除。只含 Orbit 文件的文件夹整个移走；你自己放进这些文件夹的文件留在原处。确认不再需要后，可以从 `.trash` 里删除它们。
- 第一次启动时已经存在的待办视为已知：升级本身不会弹出横幅。
- 0.0.1 的已读标记和稍后提醒不会带过来：仍未完成的待办会再显示一次。

## 功能

### 任务

- 从左侧功能区或用命令 **打开看板** 打开 Board。**新建任务** 可以填写标题、描述、状态、截止日期、优先级、标签、项目、重复周期、父任务、相关任务和前置任务。
- 你的任务保存在 Orbit 维护的一篇笔记里：`Orbit/任务.md`。请在 Board 里编辑任务，不要直接改这篇笔记。已关闭的任务会转到 `Orbit/已完成任务 <年份> Q<n>.md`。任务清单可以移动或改名，Orbit 按它的属性 `orbit_kind: tasks` 找到它。
- Board 有四种布局（列表、表格、看板、白板），支持分组、排序、筛选和搜索。你的视图选择保存在当前设备上。
- 打开 **笔记中的复选框** 开关后，扫描范围内笔记里的每个复选框（`- [ ]`）也会列出。复选框只有标题和状态；在 Board 里勾选，笔记里也随之勾选。在 Board 里改名会替换那一行的文字；超过 300 个字符的复选框只能在笔记里改，这样不会截掉任何内容。

### 审阅

页面属性里有 `status: review` 时，它在等待你审阅。Agent 通过请求 `review.request` 设置它，你也可以自己设置。

| `status` | `orbit_review` | 含义 |
| --- | --- | --- |
| `review` | 没有，或 `pending` | 等待你审阅 |
| `review` | `changes-requested` | 你要求修改；页面在等写它的一方 |
| `review` | `revised` | 已修改；再次等待你审阅 |
| 没有 | `approved` | 已通过，日期记在 `orbit_reviewed` |

Board 的 **审阅** 标签页、Notify 的待办和 Split View 的审阅列表都会显示这些页面；**批准** 和 **需修改** 只需点一下。每一步只改这几个属性，不改页面正文。写入用的是 Obsidian 自己的属性写入方式，它可能把 `tags: [a, b]` 这样的列表改写成多行形式，和你在 Obsidian 里编辑属性时一样。

### 待办和横幅

- Orbit Notify 的面板（功能区的铃铛）有两个标签页。**待办** 列出任务清单里三天内到期或已逾期的任务，以及等待你审阅的页面。**通知** 列出 Agent 发来的内容。
- 新的待办或通知会弹出一条系统横幅，点击横幅打开对应的任务或页面。任务未完成时，到期横幅每天重复一次。可以在插件设置里关闭横幅，横幅测试和 macOS 通知权限也在那里。
- 没有截止日期的任务不会生成待办。

### 个人动态

**打开个人动态**（命令，或 Notify 面板里的喇叭）打开一个标签页，列出库里发生的改动：笔记的创建、编辑、改名、移动和删除，新增的附件，以及你的任务和审阅。可以选择范围（上次查看以来、今天、7 天、30 天），按日期、来源或文件夹分组，按类型筛选，搜索标题，并把全部标为已看。

动态分两种来源：

- **我**：在这台设备的 Obsidian 里做的改动。满足以下条件之一时算作你的改动：编辑前 30 秒内你在这篇笔记里打过字；新建的笔记随即被打开；新增、改名或删除发生在你自己的输入之后 3 秒内；保存发生在你的点击或你自己的文件操作之后一两秒内（在 Board 里勾选任务、改名后 Obsidian 自动改写的链接）。
- **外部**：其他所有改动。Agent 或其他程序写入的文件、同步带来的其他设备上的工作，以及 Obsidian 关闭期间发生的改动（下次启动时把库和上次已知的状态比较得出）。

这种划分是按时间做的推断，不是“谁写了什么”的记录。日志只保存路径、时间和改动类型，不保存正文，保留 120 天。日志按设备保存：`<库>/.obsidian/plugins/orbit-notify/activity/<设备>/` 里的 `log.jsonl` 和 `snapshot.json`，Obsidian Sync 不同步这个文件夹。“上次查看以来”从你上次（在任意一台设备上）标为已看的时间算起。点击一行会打开笔记；没有“查看改动”，因为不保存笔记的旧版本。

### Split View

Orbit Split View 把文件列表分成两部分显示，文件夹本身不变：**Human** 是你的笔记，**Agent** 是 Agent 的文件（`AGENTS.md`、你在规则里指定的文件夹、带 `workspace: agent` 属性的笔记）。它还提供顶层文件夹图标栏、在两部分之间拖放移动文件、归档到你选定的文件夹、等待你审阅的页面列表，以及可撤销的改动历史（保留 24 个月，存放在 `Orbit/data/explorer/`）。`Orbit/` 始终显示在 Agent 部分。

### Agent

Agent 通过请求桥 `agent.mjs`（在构建文件夹和发布压缩包里）访问插件。它需要 PATH 里有 `obsidian` 命令行工具，并且 Obsidian 正在运行这个库：

```sh
node agent.mjs --vault "<库名>" --path "/path/to/your vault" --input request.json
```

一个请求是一个 JSON 对象，例如 `{"operation":"task.create","values":{"title":"读论文","due":"2026-11-20"}}`。可用操作：

| 操作 | 用途 |
| --- | --- |
| `workspace.query`、`workspace.scan` | 读取任务和复选框；重新扫描库 |
| `task.create`、`task.update`、`task.toggle`、`task.link`、`task.unlink` | 任务及其关联文档 |
| `scope.get`、`scope.set` | 读取复选框的文件夹 |
| `reminders.list` | 待办 |
| `review.list`、`review.get`、`review.request`、`review.revised`、`review.approve`、`review.changes` | 审阅：Agent 用 `review.request` 送审，用 `review.revised` 报告已修改 |
| `notify.review`、`notify.list`、`notify.read` | 通知：Agent 告诉你它做了什么，以及要看哪些页面或任务 |
| `diagnostics.recent`、`diagnostics.stats`、`diagnostics.flush`、`maintenance.rebuild` | 诊断和修复 |

请求里不带任何人名：没有别人可以指名。

## 在库里写入的内容

Orbit 在库里保存的内容都在顶层的一个文件夹里：`Orbit/`。你会打开的文件在这个文件夹的顶层，只给插件读的数据在 `Orbit/data/`。

```text
Orbit/
  store.json                          标明这个文件夹属于 Orbit
  README.md                           说明这个文件夹里有什么
  任务.md                              你的任务清单
  已完成任务 <年份> Q<n>.md             一个季度里关闭的任务
  画布/                                从 Board 导出的画布（第一次导出时创建）
  data/
    scope.json                        读取复选框的文件夹（改过默认设置后才有）
    history/<YYYY-MM>/<设备>.jsonl     任务的改动记录
    explorer/<YYYY-MM>/<设备>.jsonl    Split View 的改动历史
    state/<名称>--<设备>.json          在你的其他设备上也要用到的状态：提醒回执、已读标记、稍后提醒、
                                      上次查看动态的时间、白板位置
```

- 每台设备只写带有自己设备 ID 的文件，所以你的两台设备不会写同一个文件，同步工具也就没有需要合并的内容。
- **只有当你通过 Orbit 操作笔记时，笔记才会被改动**：在 Board 里勾选复选框或改它的标题，会改写那一行并加上块 ID（`^orbit-…`）；审阅操作只改页面的审阅属性；在 Split View 里把笔记移到另一部分时写入 `workspace` 属性，移动笔记后 Obsidian 会改写指向它的链接。你只是打字的笔记不会被写入任何内容。
- **`.obsidian/`**：每个插件的 `data.json`（只保存你的设置），以及插件文件夹里只在本设备使用的文件（诊断、缓存、动态日志、已发送横幅的记录和 Agent 发来的通知）。Split View 会调整侧边栏布局。
- 库根目录下的 **`.split-explorer`**：你为 Agent 部分设置的规则，保存分区时写入。它是 Orbit 唯一放在 `Orbit/` 之外的文件，这样每台设备显示相同的分区。
- 任务改动记录和 Split View 的历史保留 24 个月；每台设备只删除自己的旧文件。

插件写入的任何文件都不含人名或账号。插件不发起网络请求，也无法启动进程：构建时会拒绝任何提到 Node `child_process` 模块的插件包。

## 设置

- **Orbit Personal**：语言（默认简体中文，可选英文）、本地提醒、正文宽度滑块。
- **Orbit Board**：没有设置页。视图选择（布局、分组、排序、字段、筛选）按设备保存；Board 的“更多”菜单里的 **扫描范围…** 用来选择读取复选框的文件夹。插件 `data.json` 里的 `projectRoot`（即安装脚本的 `--projects`）指定哪个文件夹的子文件夹作为可选项目。
- **Orbit Notify**：系统横幅、横幅测试、点击后打开什么、**启动时显示个人动态**、横幅里的预览，以及“页面审阅横幅”和“Agent 通知横幅”各一个开关。
- **Orbit Split View**：各窗格的文件夹和图标、Agent 规则、归档文件夹和历史。

## 限制

- 一次扫描最多读取 5,000 篇笔记、列出 10,000 个条目；超过时扫描报错停止，任务无法编辑。请在 Board 里缩小扫描范围（**更多 → 扫描范围…**），这种状态下也能设置。`Orbit/`、隐藏文件夹和你在 Obsidian 里排除的文件（**设置 → 文件与链接 → 排除文件**）始终不读取。
- 动态日志按设备保存：其他设备上的改动由同步带来时显示为 **外部**。在 Obsidian 之外改名的文件，只有大小和修改时间都没变时才识别为改名，否则显示为删除加新建。
- 第二台设备：先等同步完成，再在那台设备上启用插件，这样 `Orbit/` 是同步过来的，而不是被重复创建。库设置了 Obsidian Sync 时，记录服务会在一台设备第一次启动时自动等待（最多一分钟），直到 Sync 没有待下载的内容；使用其他同步工具时它无法判断。
- 如果你的两台设备在同一时刻把已关闭的任务转到季度页，同一个任务可能在那里出现两次。删掉其中一份即可。
- Obsidian 关闭期间改名的笔记无法跟踪：指向它的任务链接仍是旧路径。
- 只支持桌面版。移动设备会同步这些文件，但不运行插件。

## 构建方式

`core/` 放各插件共用的模块，`plugins/<id>/` 放各个插件。`build.mjs` 把它们打包，并拒绝能启动进程的插件包，以及提到人或多人功能的界面文字。Orbit Personal 源自 Orbit Collab 0.1.0-dev.6，从 0.0.2 起有自己的源码，两者不再互相跟随。[docs/design.md](docs/design.md)（英文）记录产品和存储的规则，[docs/development.md](docs/development.md)（英文）说明如何修改、检查和发布。

## 检查

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
npm run check
```

`npm run check` 检查每个源文件的语法，并在内存里构建：每个模块都能找到，每个插件包都能解析，任何插件包都不能启动进程，每个清单的版本都与 `suite.json` 一致，界面文字里没有禁用词。它不需要 Obsidian，也不需要网络。`npm test` 运行同一项检查；没有单元测试。

0.0.2 的构建还在隔离的 Obsidian 1.15.0 里运行过（独立的配置，不含 Git 的合成库）：先运行已发布的 0.0.1，再用安装脚本升级，然后是本版本的首次启动和重启，共两遍；另有一次只检查设置页的短启动。检查结果：0.0.1 的任务进入 `Orbit/任务.md`，不带记录人名的字段；旧文件夹和导出的画布去了本说明所写的位置；`Orbit/` 下的文件和设置文件里都没有人名；中文和英文界面的每个页面、对话框、设置页和命令都没有禁用词；待审阅的页面一步就能批准；到期任务生成一条待办和一条横幅，升级本身不弹横幅；键入的修改在个人动态里显示为「我」，其他程序的修改和 Obsidian 关闭期间的修改显示为「外部」；超过标题长度的复选框不会被截断；重启时不会重复移动。未检查：Windows 和 Linux、移动端、在运行中的 Obsidian 里接近扫描上限的库，以及多台设备配合真实同步服务的情况。

## 卸载

停用四个插件，并删除 `<库>/.obsidian/plugins/` 里它们的文件夹。不再需要任务和记录时，删除 `Orbit/`。笔记里会留下 Board 加的块 ID 和审阅属性，两者都无害。库根目录下 Split View 的规则文件 `.split-explorer` 也可以删除。

## 许可

[MIT](../../LICENSE) © 2026 Orbit Labs。
