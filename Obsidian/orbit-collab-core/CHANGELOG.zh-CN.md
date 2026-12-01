# 更新日志

[English](CHANGELOG.md) | 简体中文

## Unreleased
面向 Orbit Collab 0.1.0（尚未发布；以下改动属于它的开发版，最新为 0.1.0-dev.14）。管理员无需等待成员更新即可使用全部管理权限；Orbit Identity 增加正文宽度滑块。开发版 0.1.0-dev.4 增加智能体可读的诊断记录和存储目录，空闲时做更少的工作，并保护只由维护者修改的文件夹。开发版 0.1.0-dev.5 新增 Orbit Projects（把项目文件夹绑定到 GitHub 仓库），把 Tweet Card 改名为 Orbit Cards 并纳入套件构建，并带来文件夹负责人与权限、新手指南、团队动态、任务关系与白板、无法索引的笔记单独搁置，以及每次同步、扫描和重绘更少的工作。开发版 0.1.0-dev.6 带来套件控件共用的界面组件库、带列表、表格、看板和白板布局并可就地编辑的紧凑看板、一句话说清发生了什么的团队动态流、在标签页中查看笔记的改动、Orbit Sync 在成员设备提交时执行的编辑规则、像图片一样调整宽度的卡片，以及列出等你审阅的页面的“待审阅”列表。开发版 0.1.0-dev.7 为团队动态加入统计面板：依据 Git 历史和 Identity 的记录，按成员和整个仓库逐日计算的数字、公开透明的活跃度评分、一年的热力图、趋势、成员排行和协作关系图等，放在每位成员可以自行排列的组件面板上，并为智能体提供请求 `notify.stats`；界面组件库加入小组件和图表。开发版 0.1.0-dev.8 在协作与个人套件之间抽取共享基础层 `Obsidian/orbit-core/` 与三模式 `app.orbit` 能力注册表，完善基于全 DAG 历史、SSH 签名与清单 SHA-256 校验的本地 `.obsidian/` 回滚及安全 Markdown / SSRF 防护，将日常 `perf` 日志分流至本地 `.git/orbit-sync/diagnostics/`，彻底退役 `tasks.base` 与 `bases-view.js`，并为全部十个插件带来独立运行隔离与性能/渲染修复。开发版 0.1.0-dev.9 围绕成员各自的 Git 同步身份重构升级 Orbit Projects（支持 `source: "auto"` 一键关联、文件夹绑定弹窗以及 GitHub REST `User-Agent` 与 403 细分诊断），移除分栏视图失效的内联筛选按钮，完成全套件 4.8 倍至 348 倍热路径性能提速（稳态同步 Git 子进程降至零），修复 Obsidian 1.15 Pele 包装、待审阅单文件刷新与启动竞态等缺陷，并在 `docs/` 下建立中英文双语产品与智能体文档库。开发版 0.1.0-dev.10 把分栏视图的文件浏览核心、统计面板、任务关系图以及界面组件库的图表和小组件只在 `Obsidian/orbit-core/` 中保留一份，与 Orbit Personal 逐字节共用，只重新构建 Identity、Board、Notify 和分栏视图，并让分栏视图在移动笔记后修复链接时正确读取使用 CRLF 换行符的笔记。开发版 0.1.0-dev.11 只重新构建 Identity：设备在库实际使用的存储中记录自己的构建，存储布局切换后也会重新记录。开发版 0.1.0-dev.12（Feature 16）让每个加载提示都会结束、每个视图先显示再读取，插件加载时只做注册，记录写入约 0.4 秒后就提交，团队设置的信任按每个提交当时有效的维护者判断且从不删除文件或关闭插件，重绘 Orbit Projects 并把审阅请求送进 Orbit 通知、加入一步操作，并为套件带来每个文档一份的组件库样式表、变更总线和启动调度器。开发版 0.1.0-dev.13 让成员任务列表和个人看板改用相对链接，并支持维护者自动修复移动后的成员文件夹记录。开发版 0.1.0-dev.14 用选择器优先级替换全部插件样式表中的 `!important`（Diagrams 的 `decorate` 清除 Pele 缩放按钮行内样式），为每处 `-webkit-line-clamp` 补齐标准 `line-clamp`，并消除 Diagrams、Cards 和 Identity 中的动态 `RegExp` 与动态属性遍历告警。

### 已发布开发构建的来源

下方已有的 dev.6–dev.10 与 dev.12 条目对应这些来自 `orbit-collab` 的已发布预发布版本，不是合入 `main` 的正式版本发布 PR。这些构建保留包版本号 0.0.9，另用构建标识区分；0.1.0 尚未正式发布。上一个正式版仍是 [0.0.9（PR #91）](https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/91)。此处日期采用标签的 +08:00 日历日期，而非 UTC 发布日期。各链接的发布说明均包含验证记录；这些构建都没有发布 PR。

- [0.1.0-dev.12 — 2026-11-22](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.12)，标签提交 `189b218baea0b33b19fabf5573392be57080983d`。
- [0.1.0-dev.10 — 2026-11-16](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.10)，标签提交 `f8817c8f44cd217faf7929188fe0c981d46678b0`。
- [0.1.0-dev.9 — 2026-11-15](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.9)，标签提交 `ba5a2b305a7301c7330bda8936647185f4369a97`。
- [0.1.0-dev.8 — 2026-11-14](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.8)，标签提交 `34591a5b04deae5f3efdc1686e6678d5f7a1a8e1`。
- [0.1.0-dev.7 — 2026-11-14](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.7)，标签提交 `de4b279e924bb4e084e61903cf16ccf938dedd04`。
- [0.1.0-dev.6 — 2026-11-11](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.6)，标签提交 `7f999be5cc8cf3a64783e6848a74156ba2ca2475`。

### 开发版 0.1.0-dev.12

Feature 16（2026-11-22）：每个加载提示都会结束，视图首次显示前不再等待读取，`onload` 只做注册，记录写入约 0.4 秒后就提交，Orbit Projects 重绘并新增功能。十个插件全部重新构建。套件构建 `0.0.9+2026.11.22-dev.12`（Identity 的 `BUILD` 为 `2026.11.22-dev.12`），每个插件包和组件库样式表都以它为标记。成员能注意到的变化列在各插件的更新日志中：[Identity](../orbit-identity/CHANGELOG.zh-CN.md)、[Board](../orbit-board/CHANGELOG.zh-CN.md)、[Decisions](../orbit-decisions/CHANGELOG.zh-CN.md)、[Comments](../orbit-comments/CHANGELOG.zh-CN.md)、[Notify](../orbit-notify/CHANGELOG.zh-CN.md)、[Sync](../orbit-sync/CHANGELOG.zh-CN.md)、[Orbit Split View](../split-explorer/CHANGELOG.zh-CN.md)、[Orbit Projects](../orbit-projects/CHANGELOG.zh-CN.md)、[Diagrams](../diagrams/CHANGELOG.zh-CN.md) 和 [Orbit Cards](../tweet-card/CHANGELOG.zh-CN.md)。之后本构建第一次在隔离的端到端测试环境中以真实的 Obsidian 运行；这次运行发现的问题已在本构建中修复，下方的**端到端证据**说明了哪些场景通过。

#### 共享核心

- **每个文档一份组件库样式表。** `Obsidian/orbit-core/styles/` 中组件库的样式层通过 `ui/kit-styles.js` 进入页面：每个样式层在每个文档中一个 `<style data-orbit-kit>`，放在 `<head>` 开头，以最新构建的内容为准；插件的 `styles.css` 只含自己的规则，每个使用组件库的插件包都带有组件库，因此没有 Identity 时插件的外观也完整。每个插件在卸载时释放这些样式。
- **加载提示总会结束。** 加载统一经过一个带空闲时限的加载状态（`ui/load-state.js`）：停止报告进度的加载在 15 秒后以错误和**重试**结束，不再一直转圈。视图首次加载时显示占位骨架；刷新时保留内容，顶部显示一条细进度线（从不变暗）；按下的按钮显示忙碌，但不改变位置、不移走焦点（`runBusy`）。
- **浮层随插件一起关闭。** 弹出面板、菜单、确认框和提示都是带所属插件的组件库浮层；插件更新或停用时，它打开的浮层随之关闭，不再留下失效的按钮。在弹出面板里的搜索框中按 Esc 先清空文字；用输入法输入时按 Esc 不再关闭日期选择器；从弹出面板里打开的日期选择器或菜单不再关闭该面板；在对话框关闭后才失败的选择会显示提示。
- **组件库的新部件。** 控件（标签、计数、菜单按钮、提示条、错误状态、更新状态、自动更新的时间）、结构（卡片、能加载内容的对话框、属性、字段、折叠区、分区面板、分栏视图）、带草稿保存的时间线与输入框、差异视图、按键更新并可用键盘导航的列表、虚拟行，以及被拒绝时会撤回的乐观更新。
- **启动时什么都不等。** 启动调度器安排 Obsidian 布局完成之后的工作（里程碑 `identity:actor`、`identity:journal`、`identity:workspace`、`identity:reminders`、`sync:first-cycle`、`idle`）；每个插件在 `onload` 中最多等待一批读取，视图、对话框和统计在第一次使用时才加载。窗口在后台时积压的重绘在它回到前台时立即完成；在弹出窗口中操作时，主窗口最小化也不会让更新晚一秒。在隔离测试环境中用 120 篇笔记的测试库测得：Orbit Notify 的面板可见时重新加载，到工作区可以操作的时间从已安装构建的 10,204 毫秒降到 355 毫秒（本构建在端到端修复之前的状态）；同一次对比中，打开收件箱的时间从 11 毫秒增加到 89 毫秒。
- **按变化的内容传播变化。** 变更总线（`vault.content`、`vault.metadata`、`store.records`、`git.head`、`sync.state`、`sync.delivery`、`identity.actor`、`settings`）每帧分发一次；工作区事件现在带有载荷，指明变化的记录和路径，因此视图只重新计算受影响的部分。
- **协作日志只读取变化的内容。** 库事件或拉取之后只读取指定的存储文件；视图请求的较早决策和讨论每帧一起加载；写入时立即把预计的记录交给视图（`onPending`）。启动 Obsidian 时，旧决策不再导致协作日志反复重新载入。
- **工作区从本设备的数据开始。** 重启后，上次的任务列表立即从本机的解析缓存显示，只重新读取期间改过的笔记；文档的移动和删除来自本机的索引，只从 Git 读取更新的提交。在没有任务的笔记里打字不再重新计算任务。
- **拉取之后的任务历史。** 历史查询会重用最多 10 分钟内的历史文件夹清单；那里的库事件、指明其中路径的 `orbit-sync:pulled`，或清单里的记录已经不在，都会让查询重新列出文件夹。因此拉取一完成，看板的任务活动和 `history.query` 就列出完整的历史，维护者压缩历史之后、另一台设备打包旧历史之后，以及在 Obsidian 之外用 Git 拉取之后也是如此。
- **长列表一次画一页。** 按键更新的列表把绘制交给 `windowed-list.js` 的末尾标记，标记等上方的行画完才开始观察视口：看板的任务分组和列、Notify 收件箱的各分区先画 30 行（末尾已在 600 像素以内时画 60 行），滚到末尾附近才画下面 30 行；按键更新的列表分批绘制各行时也是如此。
- **提醒不再每分钟轮询。** 投票结束、任务到期等时刻一到，提醒立即更新：由一个在下一个时间点触发的定时器负责，至少每 15 分钟复查一次；在任一设备上确认过的提醒，启动后不再短暂显示为待办；回执存储读取失败时会重试。
- **审阅。** 完成审阅步骤后，各视图立即显示新的状态、轮次和等待对象；大型库中审阅列表只读取待审阅的页面。
- **按 Obsidian 的显示方式读取文字。** @ 提及只在 Obsidian 显示为文字的地方生效（代码、公式和 `%%` 注释中不算，带空格的 `@{ 名字 }` 能识别）；结束 `$$` 写在文字后面的公式之后的任务不再消失；`%%` 注释里的任务不再被收进索引；用正好七个 `=` 作下划线的标题不再让笔记被当作 Git 冲突而隔离。很长的笔记扫描任务快 8 到 30 倍。新建成员任务文件和季度页面的分区标题始终是中文，不同语言的设备之间不再产生 Git 冲突。属性超过 2,000 行的笔记保持原样。
- **渲染的 Markdown。** 缩进代码块和公式中的 `<` 正常显示，`\<` 显示为 `<`，远程图片显示为替代文字而不从网络加载；纯文字的评论和预览不经过渲染器，立即显示。
- **改动视图。** 打开时先显示占位骨架；切换到另一次修改时保留当前内容并在顶部显示进度条；Git 读取失败时显示原因和**重试**；笔记移动或所在文件夹改名后仍能找到笔记；范围超过 64 次修改时仍能认出最新修改的作者；未知编辑者显示为“?”，属性变化以组件库的标签显示。
- **诊断。** 每条记录都标注套件构建号，插件自己的版本另记在 `version` 中；类似正文的字段会被隐去；本月诊断文件写到 4 MiB 后错误和警告仍会写入；例行记录可以只留在本设备上；在 Identity 确定仓库位置之前记下的记录不再包含仓库所在文件夹的名称。所有插件共用一个睡眠检测器。
- **界面语言与无障碍。** 中文以外的 Obsidian 界面语言一律显示英文；菜单按菜单向读屏软件报告，弹出面板带有名称，状态图标可以朗读；在窄于 440 像素的工具栏中，分段控件只显示图标和数量；图标只解析一次，日期字段使用缓存的格式。
- **macOS 上的 Git。** Orbit 的 Git 调用直接使用 Xcode 的 Git 程序，每个进程快约 7 毫秒；空闲时检查 `.git` 的频率从每 2 秒降到每 16 秒。
- **安装与 Agent 桥接。** 用构建文件夹安装时会一并安装 Orbit Split View；缺少插件、插件名错误或 `community-plugins.json` 损坏时，安装器在写入任何文件之前停止，安装失败后不再留下插件副本目录。Agent 桥接脚本经由符号链接路径（如 macOS 的 `/tmp`）调用时也能运行，并把 `cards.*` 请求交给 Orbit Cards。

#### 面向开发者与 Agent

- **代码中不写注释。** 协作套件的源文件中已经没有注释：从 416 个文件中删去了 12,451 条注释，每个文件都证明代码不变（词法单元相同；JavaScript 还要 V8 能接受结果、acorn 得到相同的语法树），注释检查的待清理清单已经为空。构建会去掉每个打包模块的注释并证明结果不变；`Obsidian/orbit-core/build/comments.mjs --check` 和 `--fix` 执行这条规则，`test/comment-policy.test.mjs` 在所有文件上检查它。
- **规则即测试。** 原先写在注释里的规则变成以规则原文为标题的测试（`test/rule-*.test.mjs`）；字节数、启动时加载的模块数、`onload` 中等待的读取以及卸载后留下的内容都有预算，每个插件都有只降不升的允许清单。合并后用 `node Obsidian/orbit-collab-core/test/run-suites.mjs --lower-ratchets` 把它们降下来；必须增加的数字用 `measure-budgets.mjs --rebase <插件>` 提高，并写明原因。
- **一个测试命令。** `pnpm --dir Obsidian/orbit-collab-core test` 运行全部 Collab 测试文件夹，包括此前没有任何套件运行的看板、决策和评论测试；每个测试都有 60 秒时限，测试文件结束后仍挂着的计时器会让该文件失败。
- **端到端测试环境。** 新增带 `--compare <ref>` 和 `perf-budget.json` 的启动性能场景 `startup`；新增 `stats` 和 `host-probes` 场景；场景用 `ctx.defer` 登记善后步骤；组件库展示场景记录计算后的样式；GitHub 替身支持分页、弱 ETag、GraphQL、搜索和审阅请求；`startup` 场景的传播部分按接收设备的三种状态（正在使用、放着没动、在后台）测量每种更改，可用 `ORBIT_E2E_STARTUP_PARTS` 和 `ORBIT_E2E_PROPAGATION_TRIALS` 调整（[测试指南（英文）](./docs/testing.md)）。
- **端到端证据。** 本构建在隔离测试环境中以真实的 Obsidian 运行过。这次运行发现的本轮改动引入的问题已在本构建中修复（成员能注意到的变化见各插件的更新日志）；每个失败过的场景在修复后单独运行都已通过，只有 `startup` 场景例外：冷启动和热启动之后记录器挂上得太晚；缺少启动的各行，也缺少团队动态在前台时重新加载的可操作时间；另有三项预算仍未达标：重新加载后 Markdown 后处理器造成的改动（1，预算 0）、空闲一分钟里 maint 的渲染进程忙碌时间（387 毫秒，预算 300；已安装的构建为 335 毫秒）和 bob1 的 Git 进程数（8，预算 6）。从 0.1.0-dev.11 升级的 `upgrade` 场景在本构建端到端修复之前的状态上通过：成员的设备空闲后自己加载了新构建，不需要重启。
- **契约。** [契约（英文）](CONTRACT.md) 说明协作日志的指定读取和批量加载、工作区事件与快照、Orbit Sync 的事件、投递状态、提交类别、信任规则和团队布局、Notify 的提供者与设备状态、Projects 的数据层与 `remoteHead`、Agent 请求 `cards.switch`、`cards.resize` 和 `cards.refresh`，并为每个新的组件库模块写一行；代码所依赖的 Obsidian、Electron 和 Git 的事实记录在[平台说明（英文）](../../docs/agent/orbit-collab/platform-notes.md)中。

### 开发版 0.1.0-dev.11

套件构建 `0.0.9+2026.11.22-dev.11`（只重新构建一个插件：Identity 0.0.9\*；Board、Decisions、Comments、Notify、Sync、Orbit Split View、Orbit Projects、Diagrams 和 Orbit Cards 与 0.1.0-dev.10 逐字节相同）。

#### Identity 修复
- **设备在库实际使用的存储中记录自己的构建**：启动时，如果某次刷新在 Identity 从磁盘读出存储布局之前就结束，设备会按加载时 Obsidian 索引给出的布局记录。在使用存储布局 2 的库里，这次写入指向 `Agent/collaboration/devices/`，以 ENOENT 失败；记录每个会话、登录名和构建只尝试一次，所以状态栏的提示整个会话都不消失。现在设备记录和诊断写入都等从磁盘读出布局之后再进行，布局切换后在新位置重新记录，失败的记录五分钟后重试。

### 开发版 0.1.0-dev.10

套件构建 `0.0.9+2026.11.16-dev.10`（只重新构建四个插件：Identity 0.0.9\*、Board 0.0.9\*、Notify 0.0.8\*、Split View 0.0.7\*；Decisions、Comments、Sync、Orbit Projects、Diagrams 和 Orbit Cards 与 0.1.0-dev.9 逐字节相同）。

#### 单一来源的共享核心
- **分栏视图的文件浏览核心、统计面板、任务关系图以及界面组件库的图表、小组件和长列表只在 `Obsidian/orbit-core/` 中保留一份**：`split-explorer/` 及 `styles/split-explorer.css`、`stats/stats-view.js` 与 `stats-widgets.js`、`tasks/task-graph.js`（工厂函数 `createTaskGraph`），以及 `ui/ui-charts.js`、`ui-widgets.js` 与 `windowed-list.js`。`orbit-collab-core/` 和 `orbit-notify/src/` 中的对应文件只转出这些模块，`orbit-collab-core/task-graph.js` 创建团队使用的任务关系图（提及和请求不算正式任务），`scripts/sync-orbit-core.mjs` 让这个目录与 `orbit-personal` 分支逐字节一致，因此这里的一次修复或提速会同时惠及两个版本。Identity、Board 和 Notify 的表现与 0.1.0-dev.9 相同：随附的样式逐字节一致，任务关系图和统计面板给出相同的结果。

#### 分栏视图修复
- **移动使用 CRLF 换行符的笔记时，与其他笔记一样修复链接**：以前的构建认不出这类笔记的前置属性和代码围栏，移动后可能改写其中以及 Orbit 成员任务文件中的相对链接。现在只修复正文中的链接，原有的换行符保持不变。带 `orbit_kind: tasks` 的笔记（Orbit Personal 的任务清单）与成员任务文件一样被跳过。

### 开发版 0.1.0-dev.9

套件构建 `0.0.9+2026.11.15-dev.9`（全部 10 个插件均已重新构建：Identity 0.0.9\*、Board 0.0.9\*、Decisions 0.0.9\*、Comments 0.0.8\*、Notify 0.0.8\*、Sync 0.0.8\*、Split View 0.0.7\*、Orbit Projects 0.0.1\*、Diagrams 0.0.2\*、Orbit Cards 0.0.5\*）。

#### Orbit Projects 全面升级与多成员 GitHub 身份隔离
- **修复 GitHub REST 403 报错并细化错误分类**：在 `createTransport` 与 `createClient` 中统一携带 `User-Agent: Orbit-Projects/0.1.0`，解决切换至 Node `https` 传输层后因缺少 `User-Agent` 被 GitHub REST API 行政拦截返回 `403 Forbidden`（误报私有仓库无权限）的问题；`GitHubError` 现可精确区分组织 SAML SSO 授权（`"sso"`）、令牌权限范围不足（`"permissions"`）、主/次级速率限制（`"rate"`）与仓库访问拒绝（`"access"`）。
- **同步身份自动关联（`source: "auto"`）与多成员凭据隔离**：新增自动身份连接模式（`auto`），依次探测当前成员专属密钥存储（`orbit-projects-github:<actor>`）、`gh auth token --hostname github.com --user <actor>`（覆盖 macOS、Linux、Windows 常见 CLI 路径）及 `git credential fill`（复用 `Orbit Sync` 的 Git 可执行文件），支持一键关联（`连接 @{actor}`）、本机凭据实时检测提示与桌面端自动恢复连接；按成员账号隔离本机偏好（`orbit-projects:device:<actor>`），并支持本机显式确认跨账号协作（`allowAccountMismatch`，顶栏展示 `TeamHub @actor · GitHub @viewer`）。
- **文件夹右键菜单、仓库绑定弹窗与工作区交互升级**：在已绑定的项目文件夹及子文件夹右键菜单中提供“打开项目工作区”，维护者可直接点击“绑定 GitHub 仓库…”或“编辑仓库绑定…”（`openBindDialog`）可视化管理 `Tools/obsidian/projects.json`；设置页支持打开、编辑、解除与新增绑定，工作区新增绑定目录徽章、按范围统计的页签计数（拉取请求、议题、已发布）与“新建议题”快捷入口。

#### 分栏视图精简与十个插件功能缺陷修复
- **移除分栏视图失效的内联筛选按钮**：移除 `[data-action="filter"]` 搜索图标、`.split-explorer-filter` 输入栏及向 Obsidian 1.15 `Tree.setSearchFilter` 传入字符串导致 `TypeError: t is not a function` 报错并泄漏隐藏 `record`/`audit` 文件的旧代码，保留原生函数谓词透传与全局快速切换体验。
- **Split View、Identity 与 Sync 修复**：为 `.split-explorer-switch` 栏顶目录图标补齐右键文件夹菜单（`folderMenu`），修复 `CollabSuite` 丢弃单文件 `orbit-reviews:changed` 事件导致“待审阅”数字不实时更新的问题，修复拖放至 `Archive/` 图标时的目标路径校验；确保 `ConfigSync.verifyPulledObsidian` 在新克隆成员设备首次拉取校验前先读取 `sync.json` 维护者列表，防止 `.obsidian/appearance.json` 被误移出工作树；在 `Orbit Sync` 中将 `Collaboration/state/anchors/*.json` 归入派生状态以消除误报删除冲突，在 `Orbit Identity` 与 `Orbit Notify` 中增加 `remindersReady` 就绪门控消除启动“本机提醒尚未就绪”误告警，并支持 `sync.access` 多路径批量处理。
- **Board、Decisions、Comments、Diagrams 与 Cards 修复**：修复 Obsidian 1.15 下 `globalThis.pele` 不可配置属性描述符导致 `Diagrams` 包装与 `api.check` 失效的问题；修复 `Orbit Cards` 已合并 PR 状态显示、`orbit-projects:changed` 卡片刷新、X 账号与双向控制符清洗及连续拖拽宽度摘要同步；修复 `Board` 复用分组折叠状态与拖放监听泄漏、`Decisions` 选票查找与 2 分钟计票宽限期卡片刷新，以及 `Comments` 阅读模式缩短文档后的批注轨道越界。

#### 全套件 4.8 倍至 348 倍性能与延迟深度优化
- **稳态零 Git 子进程的 `Orbit Sync` 与索引化 `Orbit Identity`（`20.5x` / `21.5x`）**：修复 `ConfigSync.authorship(path, context)` 绕过信任缓存导致每分钟派生约 307 个 Git 子进程的风暴，引入 `syncTrustHead()`、`SIGNATURE_LRU` 批量签名校验、纯 Node Git blob SHA-1 工作树比对与批量 `git log`/`checkout`（稳态同步周期 `0` 个 Git 子进程），并在 `core.js` 引入二级事件索引（`IndexedJournal`）。
- **Board、Comments 与 Decisions（`5.8x` / `348.6x` / `48.3x`）**：按修订号缓存“与我相关”集合与任务行指纹，新增精确/模糊评论锚点缓存与二分查找行号表（`348.6x`），增加词级 `diffLines` 缓存（`16.4x`）及决策计票记忆化（`48.3x`）。
- **Notify、统计面板、Split View、Projects、Diagrams 与 Cards（`4.8x`–`67.1x`）**：在 `orbit-core/stats/stats.js` 实现单遍 ASCII 字符码与连续中文分词缓存（`4.8x`），在 `stats-widgets.js` 池化 `scopedChart` 实例并就地差分更新行与表格（热力图单日点击 `0.16 ms` 提速 `67.1x`，成员切换 `0.38 ms` 提速 `27.9x`），缓存 `ReminderView` / `BulletinView` 摘要（`10.4x` / `8.2x`），记忆化 `Split View` 目录排序与行 DOM 状态（`5.5x`，稳态 DOM 写入 `27,320 -> 0`），预索引 `Orbit Projects` 条目与发布扫描（`11.9x`），并为 `Diagrams`（`6.5x`）与 `Orbit Cards` 实时预览逐行缓存（`7.3x`）提速。

#### 体系化双语文档库与同轮更新硬性规范
- **产品级与智能体文档库（`docs/`）**：新增 `docs/README.md`、`docs/human/en-US/orbit-collab/`、`docs/human/zh-CN/orbit-collab/`、`docs/agent/orbit-collab/` 及 `Obsidian/orbit-core/README*.md`，同步更新全部 12 组包级中英文 `README`，并在 `AGENTS.md` 与 `documentation-maintenance.md` 明确规定任何功能或界面变更必须在同一轮同步更新仓库文档与 TeamHub 成员指南。

### 开发版 0.1.0-dev.8

套件构建 `0.0.9+2026.11.14-dev.8`（全部 10 个插件均已重新构建：Identity 0.0.9\*、Board 0.0.9\*、Decisions 0.0.9\*、Comments 0.0.8\*、Notify 0.0.8\*、Sync 0.0.8\*、Split View 0.0.7\*、Orbit Projects 0.0.1\*、Diagrams 0.0.2\*、Orbit Cards 0.0.5\*）。

#### 共享基础层与打包构建
- **抽取共享 `Obsidian/orbit-core/` 基础层**：将协议、Markdown、存储、活跃统计、UI 组件与图表、三组语言包（`shared`、`collab`、`personal`）、CSS token 与样式层、Node Git/Agent 工具及构建安装工具统一迁入 `Obsidian/orbit-core/`，由 Orbit Collab 与 Orbit Personal 共同使用，同时保证两套插件不互相泄露专属代码。
- **三模式 `app.orbit` 能力注册表**：新增 `orbit-core/runtime/capabilities.js`，提供不可配置且只读的 `app.orbit` 句柄，覆盖 `collab`、`standalone`、`personal` 三种模式。提供方通过 `registerCapabilities` 与持有者令牌注册冻结后的能力对象；调用方通过 `orbitOf(app).capability(name)` 或 `getCapability(app, name)` 读取，未就绪时返回 `null` 而不构造不安全的替身桩对象。
- **确定性打包、CSS 层注入与动态 `t()` 翻译覆盖校验**：移除 `orbit-core/build/bundler.mjs` 中 `computeSuiteBuild` 对 `git rev-parse HEAD` 的依赖，使跨提交的 `build.mjs --check` 输出保持确定性一致；按固定顺序在 `CORE_STYLE_BEGIN` / `CORE_STYLE_END` 之间自动注入核心 CSS 层；修复 `lexicalScanRequires` 对展开语法 `require()` 的识别；在 `orbit-collab-core/build.mjs` 中强制校验 `suite.json` 与各 `manifest.json` 版本一致；并导出 `extractTranslationKeys`、`evaluateBundleTranslators`、`checkBundleCatalogCoverage`（配合 `bundle-architecture.test.mjs`）校验全部 10 个协作插件与 5 个个人插件中静态及已登记动态 `t(...)` 键 100% 覆盖。
- **统一原子化插件安装库（`install-lib.mjs`）**：在 `orbit-core/build/install-lib.mjs` 中集中实现 `installPlugin`，并为 `orbit-collab-core/install.mjs` 与各独立插件的 `install.sh` 统一加固配置目录名校验（`isSafeConfigName`）、规范化真实路径包含校验（`isContained`）、拒绝符号链接、支持自定义配置目录、保留已有 `data.json`/`device.json` 的暂存原子替换以及失败回滚。

#### 安全与信任验证
- **Orbit Sync 全 DAG 信任链、SSH 签名校验、清单 SHA-256 校验与不可信 `.obsidian/` 本地回滚（`V3-01`、`V3-02`）**：在 `orbit-sync/src/trust.js` 中清空硬编码维护者兜底（`DEFAULT_MAINTAINERS = []`）并移除 200 次提交截断上限；遍历完整提交 DAG 检查合并提交（非维护者合并触碰受保护配置一律不可信；仅当维护者合并提交的 blob 与所有父提交都不同时才记为维护者作者）；当仓库存在非空 `<Tools>/obsidian/allowed_signers` 时强制执行 `git verify-commit` 签名校验（若任意非维护者触碰过 `allowed_signers`，`loadSigners()` 直接 fail-closed 拒绝）；对照可信维护者提交中的 `collaboration-plugins.json` 和 `team-plugins.json` 校验 `.obsidian/plugins/<id>/` 产物的 SHA-256 摘要；并在 `config-sync.js` 中完成加载前同步校验与不可信配置本地回滚（`rolledBack`），同时在未与清单冲突时保留个人未追踪插件与本地配置。
- **安全 Markdown 渲染与清理（`V3-22`）**：新增 `orbit-core/markdown/safe-markdown.js`，在调用 Obsidian Markdown 渲染前先转义围栏代码块和行内代码之外的原始 `<` HTML，并在渲染后对 DOM 执行严格清洗，在 Board、Decisions、Comments 与 Notify 中拦截 `<script>` 与不安全标签、远程跟踪媒体、链接 `ping` 属性及不受信任的 `obsidian://` 动作链接（Board 同时校验本地仓库图片路径）。
- **E2E 启动参数与 `access-guard` 归位（`V3-07`）**：在 `DEFAULT_MAINTAINERS` 清空后更新 `e2e/env.mjs`，使 `BOOTSTRAP` 回退到 `MAINTAINER`（`maint`），仅在使用 `--from` 测试旧版升级时探测旧版的初始维护者；将纯 commit 阶段编辑规则保留在 `orbit-sync/src/access-guard.js`（仅引用叶级模块，不依赖 Obsidian 与 Git），配合 `engine-access.js` 执行，并与 `reviewStateMod.canStepReview` 及审阅人 `ensureDecision` 规则对齐（`V3-13`）。
- **Orbit Cards 与 Orbit Projects 的 SSRF、认证与地址隔离加固（`V3-19`、`V3-20`、`V3-21`）**：在 `tweet-card` 网页抓取中拦截私网/回环/链路本地/CGNAT/NAT64/6to4/Teredo/基准测试 IPv4 与 IPv6 地址，固定单次 DNS 解析结果防止重绑定，禁用自动跳转并在每一跳复核目标地址，限制超时与 2 MiB 响应体上限；在 Orbit Projects 中将 `apiBase` 严格隔离保存在本地存储（不写入 `data.json`），遇到 HTTP 401 自动失效当前会话，多账号 `gh` 命令显式传递 `--user`，为子进程探测加上短超时，并对自定义主机和 HTTPS 重定向执行确认与隔离校验。

#### 存储库与架构调整
- **退役 `tasks.base` 与 `bases-view.js`（`S4-04`）**：彻底移除 `bases-view.js`、`Open task Bases` 入口、对应样式与词条，不再在布局 2 存储库中生成 `records/tasks.base`（`pageText(2, "records/tasks.base")` 返回空串），同时让 `moveStore` 与 `tidyLegacy` 清理未动过的遗留 `tasks.base`。
- **本地性能日志分级目录（`V2-ARCH-08`）**：在 `orbit-identity/src/store-ops.js` 通过 `localPerfWriter` 将日常 `perf` 与 `perf.summary` 记录改写至本地 `<vault>/.git/orbit-sync/diagnostics/<YYYY-MM-DD>.jsonl`（单文件上限 2 MiB 轮转 `.1.jsonl`，保留 14 天，含符号链接与真实路径 containment 校验），让共享存储的 `<store>/log/diagnostics/` 只保存 `error`、`warn` 与保留的 `info` 记录。
- **格式 2 法定人数延期幂等落盘与非管理员审阅切换（`S4-05`、`S4-06`、`V3-15`）**：通过 `journal.persistExtension` 将格式 2 决策触发的自动延期幂等写为 `"extension"` 标记记录，配合单调计算 `extensionOf` 确保后同步的离线投票不会缩短已达成的截止时间；支持“其他（`__other__`）”选项自动结算、所有者录入结论及 2 分钟平票等待窗口（`VOTE_GRACE_MS`）；允许有权限的非所有者/非管理员成员仅改动审阅决策的 `status` 或 `outcome`。
- **独立运行隔离与分栏视图 / Orbit Projects 解耦**：按 `PERF-03` 完成各插件向 `orbit-core` 叶模块与按需词条子集的拆分；各插件在 `Orbit Identity` 未加载或缺失时仍可独立运行（Orbit Projects 在托管库未能确认 Identity 时 fail-closed 拦截）；`split-explorer/src/collab/policy.js` 移除硬编码维护者兜底并新增 `.git/config` 登录名回退；Split View 通过 `app.orbit` 的 `projects` 能力调用 `projectOf` 与 `open({ project })` 打开绑定项目，两者互不强依赖。

#### 各插件与子系统修复
- **核心存储、任务与权限**：实现分批扫描与单次 YAML/摘要复用以及防抖基线落盘（`PERF-02`、`PERF-14`）；增加跨所有者历史月份日志包压缩；在 `markdown.js` 与 `workspace.js` 为任务增加块级 `taskBlockHead` 乐观锁与串行写队列（`S4-02`）；支持原子化子任务跨期结转与重复任务修复；修复引用块和 Callout 内任务状态切换（`S4-08`）及双向 `related` 关联清理（`S4-03`）；在嵌套引用、列表与表格首列中修正结构保护标记剥离（`S4-01`）；修复远端时间戳越界导致的只读卡死（`V3-08`、`V3-37`）；在 `git-history.js` 中直接解析松散 `.git/HEAD`；为诊断摘要补全 `__ORBIT_SUITE_BUILD__` 版本标记（`V3-34`）。
- **Identity**：将单体实现拆分为 `access.js`、`dialogs.js`、`maintenance.js`、`request-router.js`、`store-ops.js`、`sync-takeover.js`、`team-admin.js`；通过 `getLiveEditorFacet()` 跳过内嵌编辑器视图并改为仅在可见区间增量扫描 `@` 提及（`PERF-04`）；`createAttributedNote` 等待 Split Explorer 分类完成并对 Agent 或未就绪路径省略 `Author`/`orbit_owner`（`V3-29`）；在 `api.mutate('task', ...)` 强制校验 `access.json`；并将 `BUILD` 更新为 `2026.11.14-dev.8`。
- **Board**：全量 7 个面板改用增量 DOM 修补以保留未变节点（`PERF-10`）；白板平移、缩放、拖拽与连线改用 `requestAnimationFrame` 合批并缓存拖放边界矩形（`PERF-12`）；优化自动排版与未来时钟偏移集群分离（`S4-11`）；在所有面板、弹窗、文档控件和关联入口执行 fail-closed 的 `api.access.can` 权限拦截（`V3-06`）。
- **Decisions**：折叠的已关闭/已归档 `<details>` 决策分组改为展开时懒渲染（`PERF-10`）；`placement.js` 增加线性扫描与 4096 字符行长限制并完整保留引用块/Callout/列表缩进（`PERF-04`、`S4-13`）；严格校验 `decision.propose` / `decision.create` / `decision.edit` 入参与双向 `taskId` 绑定（`S4-12`）；借助共享 `runtime/i18n` 叶模块移除 305.9 KB 重复旧版语言包。
- **Comments**：通过 `getLiveEditorFacet()` 排除内嵌编辑器视图；复用 `GitHistory` 连接池；掩蔽多行围栏代码块并统一 CRLF 注释摘要（`V3-17`）；移除 `SelectionToolbar.place()` 中引起布局抖动的先写后读及冗余 `keyup` 监听（`PERF-05`）；修复提交/取消/关闭时编辑器状态未释放的问题。
- **Notify 与活跃统计**：修复中文界面活跃时段表格计数列显示为 `"Times"` 的问题并带出默认无名笔记（`Untitled`、`未命名`、`Untitled Kanban`）排除及纯数字 `rankTerms` 过滤（延续 `dev.7` 后两笔增量修复）；统计计算改用纯 Git 模式而不强制依赖 `Orbit Identity`；将待办里的决策与同步冲突操作按钮严格门控在对应插件实时 API 上；修复 `todos.js` 中 `mentionEntries` 的循环引用；保护 `migrate()` 中的可选 `delivery.state.actors` 读取；合并 Git 扫描并借助 `MessageChannel` 让步与 Orbit Sync 拉取退避钩子；完善按主题归档/延后防护与 `orbit_notify_round` 提及归因；升级至 `CACHE_VERSION=3` 支持跨午夜迁移与 Agent 关系排除，并在协作统计中强制页数下限 `MIN_PAGES`；修复刷新后分段面板滚动条跳回顶部的问题（`ReminderView.restore()` 累加容器视口偏移并保护外层 `list.scrollTop` 写入），并通过收敛 `onSyncChanged` 常规同步态告警基线及移除视图对 `orbit-sync:changed` 的直接订阅消除常规同步周期下的无谓重绘与 `epoch` 递增抖动。
- **Sync**：缓存信任与配置读取结果；本地回滚时保留未追踪的个人配置；新增 `orbit-sync:pulled` 工作区钩子联动 Split View；进一步加固保护规则与私有文件归位逻辑；在 `trust.js` 中将透传拉取合并视为未改写父版本而非不可信修改，同时增加 `allowed_signers` 与配置文件的 `-s ours` 回滚拦截（`classifyMergesAndBlobs` / `hasUnsupersededBlob`）；并在 `LayoutSync.capture()` 中拦截重载期间的 `lucide-ghost`/`ghost` 占位标签与暂停状态写入（`hasGhostLeaf`）。
- **Split View**：重构为模块化 `explorer-core.js` 架构实现协作/个人共用；修复成员目录递归展开与所有者提示的继承清理、无权限建页提示翻译、`ReviewService.request` 仅审阅人拒绝语，以及文件夹右键菜单的 `project-open` 查找与 `'Related to me'` 中文译文；修复 `CollabSuite.moveHistory()` 在 Obsidian 1.15 下调用单参 `adapter.rmdir` 触发的 `ERR_INVALID_ARG_TYPE`（改为 `fsPromises.rmdir` 与显式双参 `adapter.rmdir(path, false)` 回退）；锁定顶层目录切换图标为完整 `26px` / `16px` 尺寸避免在窄侧边栏受操作按钮挤压缩小；新增窄栏下鼠标滚轮横向滚动、边缘渐隐遮罩与溢出翻页按钮（`syncSwitcherOverflow`、`+N` 隐藏数量角标与隐藏文件夹悬浮提示）；移除工具栏 `...` 按钮，将分栏选项与顶层目录切换统一收口至分栏右键上下文菜单（`populatePaneMenu` / `moreMenu` 与 `addMenuItems` 本栏子菜单）。
- **Orbit Projects**：补齐 `'Related to me'` 中文译文；实现线性 CommonMark 行内代码扫描与尖括号链接/附件解析；在 `processFrontMatter` 更新后重新计算 `orbit_published` 哈希；新增已发布页签自动刷新、25 页 GitHub Issue 筛选、零写入 304 状态检查以及孤儿远端分支清理。
- **Diagrams**：在 Obsidian 1.14+ 中移除全局 `doc.body` 监听，改用容器局部观察器（`V2-ARCH-04`）；按容器宽度隔离 `renderCache` 并串行化 `heatmapDefinition` 与 `window.orbitDiagramsCheck`；热力图完整支持引号包裹的 `%%`、带空格/括号行标签与发散刻度（`SLICE7-07`）；Agent 目录过滤与分栏视图解耦（`SLICE7-08`）。
- **Orbit Cards**：统一阅读视图与实时预览下对配对 `[方括号]` 标签、`(圆括号)` 链接、CommonMark 围栏以及 `\|` 转义宽度的解析（`PERF-11`、`SLICE7-12`）；注销已脱离文档的 `MarkdownRenderChild` 宿主并在调低 `cacheSize` 时立即裁剪磁盘缓存；无授权连接 Orbit Projects 时回退公开接口且保留作者归属信息（`V2-COMP-05`）。

### 开发版 0.1.0-dev.7

#### 2026-11-14 增量构建

修复统计面板上线第一天发现的两个问题。Identity 的 `BUILD` 仍为 `2026.11.14-dev.7`。

- **指针在卡片上时，滚轮也能滚动面板（Orbit Identity）。** 组件库的卡片内容区（`.orbit-ui-widget-body`）是一个滚动容器，它的 `overscroll-behavior: contain` 让指针停在任何一张卡片上时滚轮都滚不动面板。这条规则已经去掉：在卡片上滚动滚轮会滚动面板；卡片自身的内容比卡片长时，先滚动这些内容，再滚动面板（[共享界面模块](CONTRACT.md#shared-ui-modules)）。
- **关键词按页面计数，不再按出现次数（共享核心、Orbit Notify）。** 以前按词出现的原始次数计数，一位成员某一天的一次批量导入（约 1,400 次）就能占据一个月词云的前列。现在一个词在同一页同一天不管新写的文字里重复多少次都只算一次，页面名里有的词也为这一页计一次。一个时段或一天里某个词的数值，是这些页次在各成员、各天上的总和。只有页面名里有、或者该时段至少三个不同页面的正文里有的词才保留（`MIN_PAGES`）。批量改动和 Agent 自己文件夹里的页面不产生关键词。成员名单里的名字在生成结果时去掉。新增的停用词、像版本号的词（`v0.0.7`、`0.1.0`）和文件名里的编号也不计入。`stats.js` 去掉 `keywords()` 和 `mergeTerms()`，改为 `dayTerms`、`rankTerms`、`pathKey` 和 `MIN_PAGES`。每日记录的 `terms` 改为 `[[term, pages, named, keys]]`（词、页面数、页面名中是否有它、页面的简短标识），每位成员每天最多 60 个；对写在不到三个页面上的词，`keys` 用来分辨是同一个页面还是几个页面。本机缓存的版本升为 2（文件名仍是 `days-v1.json`），所以更新后第一次打开统计时会从 Git 重新计算各天。结果的结构不变，只是关键词的数字现在是页次。关键词组件新增说明按钮“关键词怎么算”，表格的计数列名为“页次”。在 TeamHub 最近 30 天的数据上，词云最前面的词从一次导入里的词变成了 agent、orbit、任务、记录、审阅、团队和更新（[团队统计](CONTRACT.md#team-statistics-010-dev7)）。

#### 共享核心

- **统计计算。** `stats.js` 按读者看到的内容计算字数（每个中日韩字符算一个词，一串连续的字母或数字算一个词，一个网址算一个词；链接路径、隐藏的注释、Orbit 标记和列表符号不计），一行被修改时逐词与旧版本比较（求最长公共子序列，计算量有上限），只计改动的词：同一行里的两处修改只计各自的词，格式、标点和空白不计字数，自动保存产生的多次提交加起来正好是写下的内容；跨行的隐藏块和页面改名后被 Obsidian 改写的链接不计字数。打开选项 `handles` 时（团队套件会打开），分两次保存才输完的 `@{名字}` 也能完整识别，`@` 提及也不算关键词；不打开时，`@` 只是普通文字。它还借助中英文停用词提取关键词，并计算本地日期、指标汇总、公开透明的活跃度评分（若干带权重的维度，各有每周参考值、每日上限和平方根曲线）、热力等级和关系权重。该模块是纯函数，代码中没有“人”的概念，Orbit Personal 可以原样复制（[共享界面模块](CONTRACT.md#shared-ui-modules)）。
- **从 Git 读取统计数据。** `git-history.js` 新增 `dayIndex`（某个时间窗口内涉及 Markdown 的提交及其作者时间）、`patchLog`（把这些提交的 `-U0` 补丁作为一个数据流读取，边到达边解析，内存有上限，并把工作切成很短的片段，Obsidian 界面不会长时间等待）、`addedFiles`（新增的非 Markdown 文件）、`fileEvents`（某个时间窗口内的全部新增、删除和改名及其 blob ID，分片读取）和 `ignored(path)`（Git 是否忽略某个路径，即 `git check-ignore`）。Git 只读不写。
- **界面组件库加入小组件和图表。** `ui-widgets.js` 绘制像手机主屏幕一样由等大格子组成的网格，其中的卡片有多种尺寸，可在编辑模式下拖动、调整大小和移除（Alt+←/→ 移动有焦点的卡片，Escape 撤销正在进行的拖动），以及填充卡片的各种图形：数值、变化标签、条形列表、分段条、进度条、图例、图表提示框和数据表，并统一数字格式（1.2 万、12K）。`ui-charts.js` 不依赖任何库，用 SVG 绘制迷你折线图、折线图和柱状图、仿照 GitHub 贡献图的日历热力图、打卡图、关系网络图和词云，每种图表都支持悬停和键盘操作，各用一个 ResizeObserver，并提供 `destroy()`。这两个模块的代码中都没有“人”的概念，Orbit Personal 可以复制使用（[共享界面模块](CONTRACT.md#shared-ui-modules)）。
- **为统计面板调整组件库的图表。** 图表是一个带名称的分组，里面的绘图区才是图片，因此图例的开关和词云里可点击的词对读屏软件仍然可用；数据表的表头单元格里是真正的排序按钮，按钮的文字放在单独的 span 中；图表文字只测量一次并重复使用；热力图的格子带有日期，指针能准确选中那一天，热力图还可以填满较高的卡片：格子随高度尽量放大（最大 18 像素，通过 `cell` 最大可到 32 像素），宽度能放下多少整周就显示多少周；图例可以显示系列的头像和合计；数值卡片有用于一行小数字的小号尺寸；分段条可以不进入 Tab 顺序；数据表允许调用方标记行；增长十倍及以上显示为“×36”，而不是“+3,500%”；热力等级来自 `stats.js`（数值相同时同处最高一级）。
- **统计面板的共享文件。** `orbit-notify/src/stats-view.js`（面板）和 `stats-widgets.js`（各类组件），以及语言包 `locales/stats.js` 的第一部分，代码中没有“人”的概念，与 Orbit Personal 原样共用；Orbit Collab 自己的面板模型在 `stats-team.js`，范围列表的第一行及其图标、成员排名的文字和计入平均值的系列也由它给出（[统计面板](CONTRACT.md#statistics-dashboard-010-dev7)）。
- **测试工具。** `kit` 场景的展示页用虚构数字展示这些小组件和图表，包括每种尺寸的卡片、统计面板新增功能的示例（带图标和合计的图例、由数据表的 `decorate` 标记的行、排成一行的小号数值、以倍数显示的变化）和一个处于编辑模式的网格，并检查网格能否把卡片排成列、每种图表能否绘制出来。成员指南新增截图 `team-stats`（团队动态的统计：视图切换、时间范围、成员范围、选中某一天和“编辑布局”）。

#### Orbit Identity

- **小组件和图表的样式。** Identity 的样式表加入组件库的卡片（正文颜色的淡色底，18 像素圆角，静止时没有边框和阴影，可选色调）、编辑模式、各种图形、图表提示框、数据表和图表的样式，以及相应的样式变量：为浅色和深色主题分别校验过顺序的八种数据颜色、单系列颜色、网格线和坐标轴用的细线颜色，以及单一色相的热力色阶，卡片或图表可用 `--orbit-ui-heat` 换色。网格、图表和分段条显示自己的提示框，而不是 Obsidian 的提示。为统计面板，它还加入小号数值、包着排序按钮的数据表表头单元格（比列宽更长的表头文字保留开头，以省略号结尾，排序箭头留在旁边），以及图表中的成员颜色（`--orbit-ui-hue-s`、`--orbit-ui-hue-l`），切换主题时无须重绘；卡片的说明文字会先让出位置，然后标题才会被截断。

#### Orbit Notify

- **团队动态中的统计面板。** 这个标签页可以在动态流（动态）和统计（统计）之间切换：一块由组件组成的面板，包括活跃度及其公开的计算公式、关键数字、一年的热力图、趋势、成员排行和协作关系图、活跃位置、关键词、活跃时段、写作来源、项目概览和每日明细，可以看全部成员或某一位成员，时间范围为 7、30、90 天或 1 年。点击某一天，所有按天显示的组件都会落到那一天；每张图表都能以表格显示数字，每日明细可以复制为 CSV（只有剪贴板确实收下表格时才提示“已复制”）。面板显示数字后，读取失败时这些数字仍留在屏幕上；除非是在后台进行的读取，否则会用通知说明原因。热力图的活跃天数和连续天数与活跃度的“节奏”按同样的日子计算，不论格子显示哪项指标；没有任何一天有数值时，不显示最活跃的一天。卡片较窄时，活跃度算法的表格收起两侧的列（内容移到每行的提示中）；网格的列数变化时它会重新绘制，因此面板变窄后也是如此；不超过 170 像素宽的关键数字显示变化时不带三角形。“编辑布局”可以拖动、调整大小、移除组件，也可以把组件添加回来；视图、时间范围、成员和布局都保存在本设备上。只有停留在动态流的时间才计入你的“上次查看”（[统计面板](CONTRACT.md#statistics-dashboard-010-dev7)）。
- **团队统计：数据部分。** Notify 依据 Git 历史和 Identity 的记录，按成员和整个仓库逐日计算各项数字：页面数，以及成员写入（在编辑器中输入，或小幅修改）、Agent 写入和批量写入的新增与删除字数；提交和附件；评论、决策、投票、审阅和任务；写下和收到的提及，以及收到的通知；活跃天数；由六个带权重的维度（写作、Agent 与批量产出、讨论、决策与审阅、任务、节奏）组成、带每周参考值和每日上限的公开透明的活跃度评分；关键词；活跃文件夹和活跃时段；以及成员之间的关系。每日记录保存在本机缓存中，只有某天在 Git 中的提交变化时才重新计算。智能体可用 `notify.stats` 读取最近 7、30、90 或 365 天的结果（[团队统计](CONTRACT.md#team-statistics-010-dev7)）。
- **计数规则（经引擎审查确定）。** 只有落在 Git 所记录版本的属性区（front matter）之内的改动才算属性改动，因此页面开头的嵌套列表或 `Note:` 这样的行也算写作；隐藏的注释块，以及移动或改名后被改写的链接，都不计字数；Git 没有配对的移动或恢复不计入，复制出来的页面（用模板新建、复制的页面）算新建，但不计字数，同一个人当天在同一位置新增又删除的文件不计入；Excalidraw 绘图（文件名以 `.excalidraw.md` 结尾的页面，不分大小写）完全不计入；只有改动了计入页面的提交才计入，因此只改动绘图的提交不计入；草稿决策在开始投票时才算发起；每位审阅人每一轮只算一个结论；`project.contributors` 不计没有对应成员的提交。缓存按时区名称保存，因此夏令时切换后仍然有效；它只写在 Git 忽略的位置（否则只留在内存中，并在诊断记录中留下警告），多次保存依次进行，Notify 卸载时会立即写入尚未保存的内容。

### 开发版 0.1.0-dev.6

#### 共享核心


[Showing lines 1-159 of 603 (50.0KB limit). Use offset=160 to continue.]