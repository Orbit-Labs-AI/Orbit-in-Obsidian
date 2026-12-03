# 更新日志

[English](CHANGELOG.md) | 简体中文

## Unreleased

面向 Orbit Collab 0.1.0（尚未发布；以下改动属于它的开发版，最新为 0.1.0-dev.17）。管理员无需等待成员更新即可使用全部管理权限；Orbit Identity 增加正文宽度滑块。开发版 0.1.0-dev.4 增加智能体可读的诊断记录和存储目录，空闲时做更少的工作，并保护只由维护者修改的文件夹。开发版 0.1.0-dev.5 新增 Orbit Projects（把项目文件夹绑定到 GitHub 仓库），把 Tweet Card 改名为 Orbit Cards 并纳入套件构建，并带来文件夹负责人与权限、新手指南、团队动态、任务关系与白板、无法索引的笔记单独搁置，以及每次同步、扫描和重绘更少的工作。开发版 0.1.0-dev.6 带来套件控件共用的界面组件库、带列表、表格、看板和白板布局并可就地编辑的紧凑看板、一句话说清发生了什么的团队动态流、在标签页中查看笔记的改动、Orbit Sync 在成员设备提交时执行的编辑规则、像图片一样调整宽度的卡片，以及列出等你审阅的页面的“待审阅”列表。开发版 0.1.0-dev.7 为团队动态加入统计面板：依据 Git 历史和 Identity 的记录，按成员和整个仓库逐日计算的数字、公开透明的活跃度评分、一年的热力图、趋势、成员排行和协作关系图等，放在每位成员可以自行排列的组件面板上，并为智能体提供请求 `notify.stats`；界面组件库加入小组件和图表。开发版 0.1.0-dev.8 在协作与个人套件之间抽取共享基础层 `Obsidian/orbit-core/` 与三模式 `app.orbit` 能力注册表，完善基于全 DAG 历史、SSH 签名与清单 SHA-256 校验的本地 `.obsidian/` 回滚及安全 Markdown / SSRF 防护，将日常 `perf` 日志分流至本地 `.git/orbit-sync/diagnostics/`，彻底退役 `tasks.base` 与 `bases-view.js`，并为全部十个插件带来独立运行隔离与性能/渲染修复。开发版 0.1.0-dev.9 围绕成员各自的 Git 同步身份重构升级 Orbit Projects（支持 `source: "auto"` 一键关联、文件夹绑定弹窗以及 GitHub REST `User-Agent` 与 403 细分诊断），移除分栏视图失效的内联筛选按钮，完成全套件 4.8 倍至 348 倍热路径性能提速（稳态同步 Git 子进程降至零），修复 Obsidian 1.15 Pele 包装、待审阅单文件刷新与启动竞态等缺陷，并在 `docs/` 下建立中英文双语产品与智能体文档库。开发版 0.1.0-dev.10 把分栏视图的文件浏览核心、统计面板、任务关系图以及界面组件库的图表和小组件只在 `Obsidian/orbit-core/` 中保留一份，与 Orbit Personal 逐字节共用，只重新构建 Identity、Board、Notify 和分栏视图，并让分栏视图在移动笔记后修复链接时正确读取使用 CRLF 换行符的笔记。开发版 0.1.0-dev.11 只重新构建 Identity：设备在库实际使用的存储中记录自己的构建，存储布局切换后也会重新记录。开发版 0.1.0-dev.12（Feature 16）让每个加载提示都会结束、每个视图先显示再读取，插件加载时只做注册，记录写入约 0.4 秒后就提交，团队设置的信任按每个提交当时有效的维护者判断且从不删除文件或关闭插件，重绘 Orbit Projects 并把审阅请求送进 Orbit 通知、加入一步操作，并为套件带来每个文档一份的组件库样式表、变更总线和启动调度器。开发版 0.1.0-dev.13 让成员任务列表和个人看板改用相对链接，并支持维护者自动修复移动后的成员文件夹记录。开发版 0.1.0-dev.14 用选择器优先级替换全部插件样式表中的 `!important`（Diagrams 的 `decorate` 清除 Pele 缩放按钮行内样式），为每处 `-webkit-line-clamp` 补齐标准 `line-clamp`，并消除 Diagrams、Cards 和 Identity 中的动态 `RegExp` 与动态属性遍历告警。开发版 0.1.0-dev.15 在代码中修复 pi-lens 扫描剩余的审计告警，并把已核查的豁免改用 opengrep 规则 ID；成员看不到变化。开发版 0.1.0-dev.16 把 Orbit Cards 被拒绝的网页请求记为信息而不是警告，并把已发布的 `main` 合入构建。

### 已发布开发构建的来源

下方已有的 dev.6–dev.10、dev.12、dev.15、dev.16 与 dev.17 条目对应这些来自 `orbit-collab` 的已发布预发布版本，不是合入 `main` 的正式版本发布 PR。这些构建保留包版本号 0.0.9，另用构建标识区分；0.1.0 尚未正式发布。上一个正式版仍是 [0.0.9（PR #91）](https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/91)。此处日期采用标签的 +08:00 日历日期，而非 UTC 发布日期。各链接的发布说明均包含验证记录；这些构建都没有发布 PR。

- [0.1.0-dev.17 — 2026-12-03](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.17)，标签提交 `d11ce1e1ccea06fe98efb2d2ae535a567a6e344f`。
- [0.1.0-dev.16 — 2026-12-03](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.16)，标签提交 `22be958758912eb2cb4ea675aeefde9b913db0bd`。
- [0.1.0-dev.15 — 2026-12-03](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.15)，标签提交 `2b5af4021f0959b4ba710b9b21aae2e4d3e55504`。
- [0.1.0-dev.12 — 2026-11-22](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.12)，标签提交 `189b218baea0b33b19fabf5573392be57080983d`。
- [0.1.0-dev.10 — 2026-11-16](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.10)，标签提交 `f8817c8f44cd217faf7929188fe0c981d46678b0`。
- [0.1.0-dev.9 — 2026-11-15](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.9)，标签提交 `ba5a2b305a7301c7330bda8936647185f4369a97`。
- [0.1.0-dev.8 — 2026-11-14](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.8)，标签提交 `34591a5b04deae5f3efdc1686e6678d5f7a1a8e1`。
- [0.1.0-dev.7 — 2026-11-14](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.7)，标签提交 `de4b279e924bb4e084e61903cf16ccf938dedd04`。
- [0.1.0-dev.6 — 2026-11-11](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-collab-v0.1.0-dev.6)，标签提交 `7f999be5cc8cf3a64783e6848a74156ba2ca2475`。

### 开发版 0.1.0-dev.17

0.1.0 的页面属性模型（2026-12-03）。套件构建 `0.0.9+2026.12.03-dev.17`（Identity 的 `BUILD` 为 `2026.12.03-dev.17`）；插件版本号保持 0.0.9 时的版本。在维护者对库做一次迁移之前，早先版本写下的页面在早先版本中照常可用。

#### 变更

- **人工区页面只有七个属性。** `added`、`updated`、`Author`、`Owner`、`Agent`、`Reviewer` 和 `Types`。`Author` 列出创建或编辑过页面的人；Agent 写给人看的页面统一用 `agent` 这一个身份。`Owner` 是唯一的负责人：创建者；由 Agent 创建时是操作者。`Agent` 写作 `<Harness> · <Model>`，例如 `Pi · Opus 5.5`（早先的 `claude-code:claude-opus-5-5` 会变成 `Claude Code · Opus 5.5`）。`Reviewer` 只写人。`Types` 在主视图的页面取 `Guide`、`Plan`、`Design`、`Meeting`、`Report`、`Content`、`Board`、`Note` 之一，日志里取 `Changelog` 或 `Log`，Agent 文档里取 `Research` 或 `Summary`。
- **页面属性里不再放插件状态。** 审阅的状态、轮次和决策保存在审阅决策中，并体现在页面第一行：`> [!<类型>|orbit-review-<决策 ID>] Agent 撰写 · …`，类型随状态变化（等待审阅为红色，要求修改为黄色，已修改为蓝色，已通过为绿色）。看板页面按路径识别，不再需要 `orbit_kind`、`orbit_member` 或 `orbit_folder_token`。新页面写 `Owner`，不再写 `orbit_owner`；新的任务页和看板页只有 `added`、`updated`、`Author: []` 和 `Owner`。
- **Orbit Split View 读取 `Types`。** `Log` 和 `Changelog` 让页面进入「日志」视图，`Research` 和 `Summary` 进入「Agent 文档」视图；其他类型让页面留在主视图，即使它在这类文件夹里。把页面标为日志或 Agent 文档会写入 `Types`；迁移之前，`orbit/log` 和 `orbit/agent` 标签仍然有效。
- **生成的文件更少。** 存储只在根目录写 README。已了结的历史更早打包：已关闭的决策和已解决的讨论 7 天后（容量紧张时 3 天），已删除的记录 3 天后（1 天），即使其中的决策尚未关闭；Identity 除启动后外每天也会压缩一次。

#### 新增

- **`document.owner`** 把页面转交给另一位成员：负责人可以转交，维护者随时可以。
- **`document.create` 接受 `authorship`**：`agent`（默认）写 `Author: [agent]`；`operator` 写操作者，用于之后由人继续编辑的页面。
- **一次性迁移。** `document.normalizeAll` 加 `final: true`（先试运行；在每台设备都运行本版本后由维护者执行一次）把 `orbit_owner` 改为 `Owner`，把 `orbit_reviewers` 改为 `Reviewer`，删除 `origin`、`status`、审阅字段和看板字段，把 `orbit/log` 和 `orbit/agent` 标签改为 `Types`，并按决策给每条审阅提示行加上钩子和颜色。在没有近期设备运行更早版本后，**维护**会列出存储各文件夹中自动生成的 README 供删除。

- **属性面板中的人员。** `Author`、`Reviewer` 和 `Owner` 显示为成员头像并带选择器：`Author` 可选成员和 Agent 身份，`Reviewer` 只能选成员（也可用 `document.reviewers`），`Owner` 只能是一位成员，只有负责人或维护者可以更改。
- **页面属性齐全。** 新建的人工区页面和成员看板页都带全七个属性：`Author` 和 `Owner`（创建者）、`Reviewer`（负责人）、`Agent: []` 和 `Types: []`；迁移也会这样补全。
- **不再有 `orbit_notify_round`。** **重新发送本页提及**改为在页面上添加一条评论，再次提及本页的成员；迁移会删除这个属性。
- **不再新增页面属性。** 插件若在属性模型中新增键，规则测试会失败。

#### 兼容

- 迁移之前，Identity、Board、Notify、Orbit Sync 的提交检查和 Split View 都同时读取两种写法，保留现有页面中的早先字段，并按早先方式处理早先版本审阅的页面（带 `orbit_reviewers` 的 `origin: agent` 页面），因此仍在 0.1.0-dev.16 的成员看到的审阅和看板与之前相同。

### 开发版 0.1.0-dev.16

诊断跟进（2026-12-03）。套件构建 `0.0.9+2026.12.03-dev.16`（Identity 的 `BUILD` 为 `2026.12.03-dev.16`）；每个插件都以新的标识重新构建，插件版本号保持 0.0.9 时的版本。成员看不到变化。

#### 修复

- **Orbit Cards 不再把被拒绝的网页卡片报为警告。** 地址解析到私有或保留网段（包括 fake-IP DNS 使用的 `198.18.0.0/15`）的网页卡片仍保持未加载，并显示原因和**重试**；它的诊断事件 `tweet-card.fetch-refused` 改为信息级，fake-IP 代理之后的设备不再塞满紧急诊断。请求出错仍记为警告。

#### 面向开发者和智能体

- 已发布的 `main` 合回 `orbit-collab`（Translator 0.7.4、Orbit Personal 0.0.8、几款 Pi 工具的发布以及仓库的 `.jscpd.json`）；套件源码没有随之改动。

### 开发版 0.1.0-dev.15

静态检查跟进（2026-12-03）：pi-lens 改为报告 opengrep 规则 ID，此前几轮写下的 Semgrep 豁免因此不再生效。套件构建 `0.0.9+2026.12.03-dev.15`（Identity 的 `BUILD` 为 `2026.12.03-dev.15`）；每个插件都以新的标识重新构建，插件版本号保持 0.0.9 时的版本。成员看不到变化。

#### 面向开发者和智能体

- **固定的格式字符串。** Orbit 分栏视图的启动与钩子失败、Orbit Sync 的核心插件与设置失败，改为把插件、阶段或钩子作为参数传给 `console.error`，不再用它们拼接格式字符串。
- **能用普通代码时，不再用数据构造正则表达式。** 列表项续行的缩进用一个最多遍历其宽度个空格的循环去掉，块锚点（`^id`）通过比较每行的结尾来查找，不再按宽度或按 ID 编译模式。
- **按新规则 ID 写豁免。** 已核查的豁免（成员编写的模板与规则模式、已转义的引用、端到端场景、Notify 读取库自身 `.git` 与插件目录下的路径、由常量拼成的存储路径）改用 opengrep 规则 ID；在代码中修复的两处不再需要豁免。
- 为固定格式字符串，Orbit Sync 的字节预算提高 56 字节。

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

- **共享界面组件库。** 新增 `ui-kit.js`：按钮、悬停时展开名称的图标按钮、带滑动指示块的分段控件、放不下时收进“更多”菜单的单行工具栏、可展开的搜索框、筛选标签、带分区、选项行和开关的弹出面板、按同一网格对齐的列表行、可折叠分组、状态与优先级图标、头像组、加载指示和空状态，并统一相对时间的写法（刚刚、5 分钟前、昨天 14:20）；Identity 的样式表补充了相应的样式变量和固定在顶部的表头。弹出面板关闭后不留下任何监听；对话框里的弹出面板按 Escape 只关闭面板，对话框保持打开（[共享界面模块](CONTRACT.md#shared-ui-modules)）。
- **界面组件库新增。** `button()` 支持末尾图标（用于菜单按钮），展开类按钮在 `aria-expanded` 为 true 时显示展开状态（已有按钮在它打开的弹出面板显示期间也一样），`inlineLink()` 绘制可在句中换行的链接，`valueChip()` 绘制不带字段名的筛选标签，`avatarFilter()` 绘制用成员头像筛选视图的一行按钮（含 +n 和清除）。
- **界面组件：“更多”单击即可打开。** 工具栏把控件收进“更多”时，不再在按下“更多”的同时移动这个按钮；此前的移动会丢掉这次点击和焦点，窄宽度下（看板页首、团队动态、改动视图）用鼠标点击“更多”没有反应。
- **共享控件统一为组件库。** 讨论串（展开按钮、回应计数，以及改为组件库小号链接的撤销、展开全文和其余回复）、日期选择器的快捷选项、选择器的标签（组件库的值标签）和底栏、成员选择器的底栏、审阅步骤和变更历史、两步删除按钮、提醒对话框、评论浮窗的关闭按钮以及 Bases 中的 Orbit 看板视图，都改用组件库的按钮、链接、弹出面板选项、标签和列表行；对话框底栏右侧依次是取消和主要操作。稳定的 `data-action`、`data-field`、`data-option`、`data-source`、`data-step`、`data-tab` 和 `data-scope` 标记供测试和新手指南截图使用。
- **笔记的改动在标签页中查看。** 查看成员改动的视图（`changes.js`）全部重做：在笔记旁的标签页中打开，工具栏只有一行（用组件库的成员头像筛选按编辑者筛选，+n 列表在选择时保持打开；自上次查看 / 7 天 / 全部；正文 / 含属性；单栏 / 并排；以及“在笔记中高亮”）；左侧是像 Git 图一样的历史栏（每次修改一个节点，用修改者的颜色，显示时间、改动量和一句话摘要；两位成员在同一时段的修改分到两条支线，之后再汇合；按住 Shift 点击可选择一段范围）；右侧的对比更清楚：只有一列行号、彩色竖条、词级标记代替整行删除线，未改动的段落每点一次展开 20 行，每处改动标出所在的标题，属性的改动显示为一行属性标签。长笔记和长历史也不卡：历史栏每次显示 30 个节点，对比先绘制可见部分，只在视图打开时读取 Git。
- **改动视图只注册一次。** Orbit Identity、Comments 和 Notify 各自打包一份 `changes.js`；`registerChangesView(plugin)` 让先加载的插件注册视图，该插件卸载时交给下一个仍在运行的插件，最后一个卸载后不留下任何注册。
- **审阅页面等谁处理，只有一条规则。** `review-state.js` 的 `waitsFor` 和 `reviewRequester`：没有成员作者的页面被要求修改后，等待发起审阅的成员处理。Identity 的审阅行带有 `requester` 和 `waiting`，因此看板的“审阅”页签、Orbit Split View 的“待审阅”和审阅待办统计的是同一批页面；审阅范围或 Identity 的排除文件夹变化时，它们会重新查询。
- **测试工具。** 新增场景 `kit`、`changes`、`sweep`、`undo` 和 `access-sync`（[测试指南](./docs/testing.md)）；`e2e/guide.mjs` 在同样隔离的环境中为成员新手指南生成带编号标注的截图，`ORBIT_E2E_PORT_BASE` 可以移动一次运行使用的十个调试端口，让两次运行同时进行；测试实例启用插件后会关闭 Obsidian 1.15 单独打开的设置窗口，对话框和菜单因此在笔记库窗口中打开。

#### Orbit Identity

- **全套件按钮与控件重新设计。** Identity 的样式表承载组件库：按钮有六种样式（主要、次要、柔和、安静、危险、链接）和三种尺寸（24、28、32 像素；原默认为 30 像素），带 1 像素边框和轻微阴影的浮起外观，焦点框与控件之间留 1 像素间隙，并支持按下状态、加载指示和快捷键提示。浅色和深色主题都使用主题自身的颜色；系统要求减少动态效果时，只有加载指示仍在转动。
- **换行的元信息行不再以“·”开头。** 各 Orbit 插件元信息行的分隔点现在跟在前一项之后，换行后的下一行都从文字开始（例如 Orbit Sync 的面板和冲突卡片、决策、项目和通知中）；一行能放下时外观不变。
- **对话框和设置统一为组件库。** 身份与成员、我的成员名片、新建笔记、成员资料、文档优先级与权限、负责人与权限对话框和提示条、新手指南（关闭按钮改为“关闭指南”）、维护报告、设置页和提醒对话框（“打开条目”和“标为已读”并排）都改用组件库的按钮，底栏顺序统一。
- **设置页的说明与实际一致。** 页脚改为：协作日志在存储文件变化和 Git 更新时刷新，另外每分钟检查一次，窗口隐藏时暂停；窗口获得焦点时只重新读取 Git 身份（原来仍写着每 5 秒检查一次）。“启用规则”说明：启用后，Orbit Sync 会把不允许的修改留在成员的设备上，这类页面也不能发布。
- **“历史”页签名称统一。** “负责人与权限”中的页签显示为「历史」，与文档一致（原为「历史记录」）；英文界面为“Edit history”。
- **已通过页面的再次审阅。** 审阅：Agent 更新了已通过的页面后，用 `review.request` 重新请求审阅，页面回到“待审阅”并进入新的一轮。页面的审阅人和所有可以编辑该页面的人都可以这样做。

#### Orbit Board

- **紧凑的看板。** 两行页首（带计数的页签、搜索、**筛选**、**显示**、布局切换、看板菜单和主要操作；第二行是成员头像、**与我相关**、已启用筛选的标签和进度）在较窄时收进**更多**，不再换行。**显示**（布局，按状态、负责人、优先级、项目分组或不分组，排序及顺序，字段，密度，**显示已完成**、**显示已取消**，以及维护者设备上的**设为团队默认**）和**筛选**（状态、优先级、负责人、标签、项目和截止日期，每个字段可多选）取代原来的显示设置。
- **四种布局。** **列表**（默认：34 px 高的行排在可折叠的分组中）、**表格**（表头固定在顶部，点击列标题排序）、**看板**（按列排列的紧凑卡片）和**白板**；状态、优先级、截止日期和负责人可在弹出层中就地修改，只重绘这一行。在表格中拖动只调整顺序或设为子任务，从不更改任何字段；行内待办不能拖动；白板上没有位置的任务放在已摆放的卡片旁边，从不压在卡片上。
- **按设备记住。** 布局、分组、排序、字段、密度、筛选、**含 @all**、讨论状态和折叠的分组，按页签和账号保存在 Obsidian 的本地存储中，从不写入 `data.json`，成员的设备不再互相覆盖各自的选择；本机没有选择的项使用团队默认。成员的个人看板链接和指向某个讨论的链接只在这一次访问中清除该页签的筛选。
- **各版本都能读的共享视图。** 共享视图的每个筛选字段只保存一个取值；有多个取值的筛选以及负责人和截止日期筛选只保留在本机，保存对话框会列出它们。
- **其他页签改为行。** “提及”“审阅”“决策”和“讨论”页显示为可折叠分组中的行，常用操作在指针移到行上时出现；**提及显示为头像**、在泳道之间拖动审阅卡片以及“讨论”页的筛选栏已移除。
- **行上的文件夹规则。** Orbit Identity 执行文件夹负责人规则时，存放在成员无权编辑的笔记中的任务，其修改控件仍然显示但处于禁用状态，提示中列出负责人。
- **对话框。** 任务、决策、保存视图和扫描范围对话框使用组件库的按钮和统一的页脚，字段带有 `data-field`；带关联文档的任务，其详情和任务对话框又能正常显示（自 0.1.0-dev.5 起无法显示）。
- **Bases 视图统一为组件库。** Base 中的 Orbit 看板视图改用组件库的列表行显示任务笔记：带颜色的状态名称（原来显示状态的原始 ID）、负责人，以及悬停时出现的“打开任务笔记”按钮。

#### Orbit Decisions

- **按钮统一为组件库。** 卡片、决策对话框、浏览决策、新建决策、快速投票和撤销提示中的每个按钮都改用组件库的按钮；底栏左侧是备选操作，右侧依次是取消和主要操作；删除按钮第一次点击后变为红色填充；被取代的决策顶部提示中，新决策的标题改为随句子换行的链接。

#### Orbit Comments

- **控件统一为组件库。** 选中文字时出现的评论按钮改为组件库的主要按钮（在说明阅读视图的选区无法使用时为次要按钮）；页边栏顶栏（**未解决／全部**改为分段控件）、便签上的“重新选择范围”“收起”和“撤销”、新评论的“取消”和“发送”（保存时显示加载指示）、评论浮窗以及源码模式中的评论计数都改用组件库；讨论串中的撤销、其余回复和折叠链接为组件库的小号链接。
- **阅读视图中不再把后面的内容往下推。** 段落评论按钮固定在所在段落的右下角，不再浮动在段落之后。
- **页边的“查看其他成员的修改”按钮改为打开标签页。** 点击后在笔记旁的标签页中打开重新设计的改动视图，不再弹出对话框。

#### Orbit Notify

- **团队动态全新设计。** 一条按时间倒序、默认按日期分组（也可按成员或文件夹）且分组可折叠的动态流，使用组件库：每一行是一句话，文件夹和时间对齐成列，第二行写明改了什么；新增评论、投票、决策、任务、审阅、附件和移动（默认不显示）；不再出现抽象的行（批量文件合为一行可展开，笼统或重名的名称带上文件夹，移动过的页面显示现在的位置，已归档的页面不再列出，已删除的页面只以删除列出一次，同一成员的删除合为一行）；一行工具栏包含时间范围（新增 30 天）、搜索、成员和类型筛选、分组、全部折叠、刷新和全部标为已看，筛选以标签显示在第二行并记在本设备上。
- **团队动态只在有内容时于启动时打开。**
- **收件箱顶部合为一行组件库工具栏，每一行带有 `data-kind`。**
- **正常启动不再记录 `notify.failed` 警告。**
- **重新发送提及遵守文件夹规则。**
- **“查看改动”改为打开标签页。** 团队动态中的“查看改动”在标签页中打开该页面的改动视图，从所选范围内的改动开始。
- **收件箱的分区在条目结束处结束。**
- **更新之后，隐藏着的通知面板不再阻止 Orbit 通知和 Orbit Sync 重新加载。** 以前它们会停在旧版本，直到重新启动 Obsidian（0.1.0-dev.5 及更早）。

#### Orbit Sync

- **提交时执行编辑规则。** 团队启用文件夹负责人与编辑规则时，成员设备上的 Orbit Sync 不再同步规则不允许的修改：修改原样留在笔记里，同步状态显示「N 处修改没有权限，未同步」，并提供申请编辑和放弃我的修改；负责人授权或关闭 `enforce` 后会自动同步。拉取照常合并进这些笔记（打开的笔记也一样），冲突记录留在设备上，等修改同步时一起发布。投票、评论、审阅步骤、Notify 的再次发送提及以及有权进行的重命名带来的链接更新照常同步，按写入者的确切字节识别。只有维护者提交的 `access.json` 才算数；规则文件损坏时不保留任何修改，并在状态中指出；Git 无法读取规则时沿用最后读到的规则，重启后也一样（`.git/orbit-sync/access-last.json`），这一步出错时宁可保留规则不允许的修改，也不把它同步出去。维护者能看到旧版本设备推送的越过规则的提交，检查位置在重启后仍然保留；`sync.access` 列出并处理被保留的修改。`access.js` 增加 `restricts(rules, path)`（[提交时执行编辑规则](CONTRACT.md#edit-rules-at-commit-time)）。
- **修复 0.1.0-dev.5 中拉取合并进打开的笔记时的三个问题。** Obsidian 在拉取期间保存、你又继续输入时，冲突记录会丢失；Obsidian 保存后立即撤销或删除的文字会被写回；合并结果写入时你输入的文字会被替换。现在只计入被重新加载移出编辑器的保存，冲突记录来自最后一次完整合并；写入前在同一步中检查每个打开的窗格，最多尝试三次，否则把拉取的改动留到下一次提交前合并。
- **等待输入停顿的合并有了上限，也不再移走笔记。** 拉取要改写的笔记中输入法正在输入时，拉取会稍等几秒（连续最多 10 秒）；等待输入停顿的合并两分钟后列在状态中并提供“立即合并”（`sync.access` 的 `merge`），十分钟后改为通过文件合并；拉取再次修改这篇笔记时，先完成等待中的合并，笔记也从不被移到一旁。
- **离线不再算作错误。** 因为网络断开而失败的获取或推送只记录为信息，不再记为错误。
- **状态面板统一为组件库。** 面板中的按钮改用组件库的按钮，左侧为“暂停 1 小时”（或“恢复”），右侧为主要操作“立即同步”；确认删除为红色按钮，放弃修改的确认在处理时显示加载指示；面板的各项操作带有 `data-action` 标记。

#### Orbit Split View

- Orbit Split View 的“待审阅”统计该栏文件夹中所有等成员审阅的页面，与看板审阅页签列出的一致（由 Identity 的 `api.reviews` 判定，包括下一轮的已修改页面和等作者处理的要求修改），审阅步骤、移动、重命名、删除、同步以及 Identity 审阅范围的变化在一两秒内跟上，且不遍历整个仓库；点击后只列出这些页面、替代文件树，关闭后文件树恢复原样；没有 Orbit Identity 时开关隐藏。
- Orbit Split View 文件夹行的提示文字也列出来自上级文件夹的负责人（“继承自 …”），依据 Identity 的有效规则，在指针移到那一行时计算。
- 每栏用于新建笔记的按钮带有 `data-action="new"`，供测试和新手指南截图使用。

#### Diagrams

- **按钮与套件一致。** 全尺寸按钮放在图表上的小浮动按钮组中（不使用 Pele 时也一样），全尺寸视图的缩放按钮为 28 像素的图标按钮，设置中的**恢复**为 28 像素的次要按钮；悬停、按下和焦点状态都与组件库一致，未启用 Orbit Identity 时也是如此。

#### Orbit Cards

- **像图片一样调整卡片宽度。** 拖动卡片边缘的细手柄；宽度保存在链接文字中（`[文字|480](网址 "card")`），每台设备显示的大小都相同。双击手柄恢复默认宽度，卡片菜单新增 加宽、变窄、恢复默认宽度。卡片不会超出笔记正文栏，宽度也不小于 280 像素（X 帖子）或 240 像素（GitHub 与网页卡片）；0.1.0-dev.5 以默认宽度显示调整过的卡片。
- **实时预览中对齐。** 带文字链接的卡片从正文栏边缘开始，不再排在 Obsidian 的外链图标之后。
- **编辑权限。** 团队启用负责人规则后，成员没有编辑权限的笔记中，卡片不显示宽度手柄；卡片菜单中的切换和宽度选项不可用，并注明负责人，笔记不会被改动。

#### Orbit Projects

- **支持仓库和提交卡片。** 启用 Orbit Projects 时，Orbit Cards 中仓库、提交和拉取请求子页面（`/pull/12/files`）的卡片通过成员自己的 GitHub 连接显示详情，不再显示“暂时无法加载此链接。”；每个地址每小时最多请求一次，其余时间从本设备缓存读取，缓存中的提交不含改动的文件列表。
- **发布的页面默认放到给人看的页面所在的位置。** 绑定没有指定文件夹时，“发布到仓库”对以中文为主的页面建议 `docs/human/zh-CN/<名称>.md`，否则建议 `docs/human/en-US/<名称>.md`；路径仍可修改，绑定指定的文件夹仍然优先。
- **发布遵守负责人规则。** 团队启用规则后，成员不能发布自己没有编辑权限的页面（发布会在页面上写入 `orbit_published`）：提示中写明负责人，也不会向 GitHub 发送任何请求。
- **卡片宽度不随页面发布。** 发布时连同 `"card"` 标题一起去掉卡片宽度（链接文字末尾的 `|480`）；其他链接的文字不变，转义的 `\|` 保留。
- **Orbit Projects 写入套件清单。** `suite.json` 列出 `orbit-projects` 0.0.1，发布检查把它作为第十个插件定版本、列出并打标签（基线 0.0.0）；套件版本和其他插件的版本不变。按九个插件写的发布记录仍然有效。
- **控件统一为组件库。** 页签以及范围和状态选择改用组件库的分段控件，筛选框改用组件库的搜索框，列表、条目、**连接 GitHub**、**发布到仓库**和设置中的每个按钮都改用组件库的按钮；议题和拉取请求的状态显示为“未关闭”或“已关闭”。

### 开发版 0.1.0-dev.5

#### 共享核心

- **日志从本机缓存加载。** 每个存储文件夹的已解析日志文件保存在 `<config>/plugins/orbit-identity/journal-cache/`，每个文件夹一个文件（一个月的事件是一个文件，只有该月有变化时才重写）。启动时，大小和修改时间未变的文件不再读取；缓存中的值通过与文件相同的检查，损坏的缓存被忽略，启动约 15 秒后在后台把每个取自缓存的文件再读一遍并比对。`Journal.resetCache()` 删除缓存并重新读取全部文件；`Journal.dispose()` 停止后台工作。
- **每次加载和写入的文件操作更少。** 列出一个文件夹只读一次目录，不再对每个条目取一次 stat；新增和变化的文件每批 32 个并行读取；物理路径检查按文件夹进行（符号链接仍逐个检查）；索引尚未见到的文件保留适配器的 stat，不会读两遍；没有变化的加载不改变 `revision()`；`mutate` 写入的事件直接并入此前的加载，不再重新列目录。
- **共享的冻结副本。** `list()` 和 `get()` 在记录变化之前向每个调用方返回同一个冻结副本，不再每次深拷贝。
- **诊断记录有上限。** 每次写入时每个事件只写最慢的三条 perf 记录，其余计入 `perf.summary`；当月文件的 perf 记录写到 3 MiB 为止，错误写到 4 MiB 为止；设备删除自己三个月以前的月份文件；跨越设备睡眠的 perf 记录被丢弃。
- **诊断记录屏蔽凭据。** 记录保存前，URL 中的用户信息部分替换为 `<credentials>`，GitHub 令牌替换为 `<token>`，Git 的错误信息不会把令牌带进共享日志。
- **文档生命周期记录只写 Git 无法给出的事实。** Identity 只记录这一种情况：被删除页面的 `orbit_document_id` 仍在另一页面中，即页面移到了那里；删除、恢复和相同文件的移动由 Git 推导，不再写入，批量删除不再产生记录。已有记录照常读取，每批 32 个。
- **账号状态。** 写入失败后自动重试；`forever` 指定永不过期、永不裁剪的键和前缀；一次写入只合并它改动的键，设备不再回读自己刚写的文件。
- **决策格式 2 下的投票结果。** 截止后有两分钟宽限期（`counting`）才确定结果，投票最多顺延三次，之后等待发起人处理，“其他”不会作为一个答案胜出。格式 1 不变。
- **存储位置。** 存储布局和目录新增 `explorer`（Orbit Split View 的历史）和 `boards`（白板位置）。
- **一篇出错的笔记不再让整个看板停住。** 无法索引的笔记（冲突标记、无效日期、文件过大、重复的任务 ID）会被单独搁置：它上一次正确的条目保留，`workspace.quarantined()` 会列出它，只有这篇笔记拒绝写入。
- **没有变化的扫描不再有开销。** 只有条目、文档或诊断确实变化时，`workspace.revision` 才增加、`orbit-workspace:changed` 才触发；扫描不再复制条目；新增 `workspace.has(id)` 和 `workspace.recordsRevision`。
- **“与我相关”只有一个定义。** 新增 `relevance.js`；条目带有 `ownMentions` 和 `broadcast`；`@name.md` 不再算作提及；`workspace.query` 的 `member` 使用同一规则。
- **不再读取共享的索引文件。** 已归档和已删除的 ID 改从历史记录恢复；设备本地的快照只保留基线需要的内容；新设备第一次扫描不写任何记录。
- **任务历史保持精简。** 较长的记录文本改存摘要，记录使用紧凑 JSON，意图记录只带补丁；`workspace.compactHistory({dryRun})` 可把旧记录一次性整理进历史包。
- **成员任务文件自动分卷。** 关闭超过 30 天的任务连同子任务移到任务文件旁的 `已完成任务 <YYYY> Q<n>.md`；重新打开的任务会回到原文件。
- **`document.create` 按笔记类型写属性。** Agent 文件只写日期，不再写人员字段。
- **创建任务时可指定关联任务和子任务。** 任务保存 `related`（文档任务为 `orbit_related`），每条记录带有 `relatedIds`；`task.create` 接受 `children` 并逐个报告结果；关系检查只针对本次新增的连线，已有环的旧任务仍可编辑。
- **白板位置。** 新增 `board-layout.js`、`workspace.boardLayout()` 和 `setBoardLayout()`；每台设备在 `state/boards/default/` 下有自己的位置文件，并提供事件 `orbit-board-layout:changed`。
- **看板写入的属性使用规范格式。** 成员任务页、分卷页、存储说明页、`document.create` 和属性修改都按 `properties.js` 的规范格式写入。
- **没有零散记录文件夹时也能读取历史包。** 压缩会留下一条 `history-compacted` 记录，旧版本因此仍能读到历史包。
- **任务关系模块。** 新增核心模块 `task-graph.js`（关系连线、新连线检查、循环连线、分层布局），供看板的关系和白板使用。
- **导航（`reveal.js`）。** `newLeaf` 接受打开方式（`reuse`、`current`、`tab`、`split`、`window`）；复用尚未载入的后台标签页；目标所在的折叠标题和折叠标注块会展开；下一帧再确认滚动位置；新增 `clickMode` 和 `openPlace`。
- **修改高亮（`changes.js`）。** `revealChange` 在笔记当前的对应段落打开，接受 `path`（已移动的笔记）、`newLeaf` 和调用方的 `git` 读取器；没有留下任何修改行时返回 `false`。
- **Git 读取（`git-history.js`）。** 长期使用的读取器保留回答（`remember`）；`log` 可限定路径；`graph` 让可达性计算不必逐对调用 Git；`folderHistory` 一次遍历读取多个文件的历史。
- **动态分析（`activity.js`）。** 只含协作事件的批次只比较事件文件夹；提及行文本函数改名为 `mentionText`。
- **投递（`notifications.js`）。** 刷新只复制当前读者的数据，保存时只校验并复制一次；删除不再使用的 `setRead`、`markRead`、`markUnread` 和 `markAllRead`。
- **摘录。** `excerpt.js` 导出 `lineStarts` 和 `lineAt`，供导航、动态来源和 Notify 的摘录共用。
- **字段控件。** `pickers.js` 删除未使用的 `relationList` 和 `dateTimeField`，并导出统一的 `PRIORITY_TONES`；日期选择器把“周天”识别为星期日；Bases 视图在指派失败时提示错误，并检查指派是否仍是打开选择器时的成员。
- **构建与测试环境。** `build.mjs` 打包所有带 `src/plugin.js` 的插件，现在也包括 Orbit Projects 和 Orbit Cards，`--out` 按插件 ID 命名各自的文件夹；新的 `windowed-list.js` 让长列表每次显示 30 行；端到端测试环境新增与 TeamHub 当前结构一致的测试库、从旧版本升级用的 `--from <ref>`、本地的 GitHub API 替身和八个场景（[测试指南](./docs/testing.md)）。

#### Orbit Identity

- 修复：存储事件和 Git 头变化再次即时刷新日志，队友的记录在一秒内出现，不再等 60 秒轮询（一个重名的 `storeChanged` 方法曾让它们失效）。
- 启动更快：首次读取日志等到布局就绪；窗口获得焦点时只读取 Git 身份；距上次刷新不到两秒的写入不再额外刷新；成员列表每个日志版本只算一次；提及装饰只观察属性区和笔记标题；Orbit Notify 运行时备用提醒计数不再计算。
- 所有 Identity 写入者使用同一种规范的 front matter 形式（即 Obsidian 自己的写法，`properties.plan`、`serialize`），`created` 排在 `updated` 之后，黄金用例与 TeamHub 工具共用。
- 新增：规范全部文档属性（`document.normalizeAll`），由维护者以一次提交应用；`api.properties.plan(text, { path })` 供 Orbit Sync 使用；维护者的设备把缺少的属性类型补进 `.obsidian/types.json`。
- 新增：重建缓存并清理（`maintenance.status`、`maintenance.clean`），以及供维护者使用的 `history.compact`。
- 审阅的一步把属性和横幅一次写入；定位辅助函数接受定位选项（`newLeaf`、`leaf`）。
- 新增：负责人与权限：维护者在 `<Tools>/obsidian/access.json` 中设置文件夹的负责人、编辑者和职责；成员没有编辑权限的笔记显示负责人和“申请编辑”，启用后为只读；按编辑会话显示历史；实时块 ` ```orbit-access `；`api.access` 和 `access.*` 请求。
- 新增：新手指南（新成员自动看到一次）和命令“打开新手指南”；团队设置 `guidePage`。
- 变更：任务和提及的提醒采用统一的“与我相关”定义；“其他”领先的投票请发起人决定，宽限期内不发送提醒；被搁置的笔记在状态栏中指出；新增请求 `board.layout.get`、`board.layout.set`；新增属性 `orbit_related`、`orbit_published`，排在顺序末尾。

#### Orbit Board

- 看板的“与我相关”对任务和提及采用 `relevance.js`，审阅、决策和讨论各有明确规则；已转为任务或已关联的提及不再出现在“提及”页；**含 @all**（按设备保存）可加入面向所有人的提及。
- 看板列表每次显示 30 行（`windowed-list.js`），折叠的提及分组在第一次展开时才生成，页签只在其数据或视图变化时重绘（每个数据版本只读取一次快照）。
- 配合 Identity 的隔离功能，看板保持可写，并在一行警告中列出无法读取的笔记。
- 创建和编辑任务时新增“关系”区（父任务、子任务、关联任务、前置任务），“任务”页新增白板布局，位置按设备保存并通过存储区共享。

#### Orbit Decisions

- Decisions 能识别列表项、引用、标注块和 `~~~` 围栏中的决策块；已归档页面中的决策块会让决策保持有效（不按推导归档）。
- 多选选票在停顿 1.5 秒、离开选项或关闭对话框时只保存一次；保存过程中的点击不再丢失；保存选票时核对被替换的版本。
- Agent 以 `insert.line: 0` 插入以及斜杠菜单都能识别字节顺序标记后的属性区。
- 决策卡片只在显示内容变化时重绘；卡片、对话框和列表在每个日志版本共用一份选票、评论和决策列表（`trajectory.js` 的 `journalListing`、`decisionRecords`）。
- 审阅轨迹和决策变更历史只在自己的记录变化时重新加载，不再随每次日志变化重新加载。
- Decisions 的打包文件从 `delete-button.js` 取用删除按钮，不再打包评论服务。
- Decisions 在决策格式 2 下把截止后的宽限期显示为“计票中”（不可投票，结束时刷新），延长最多三次，“其他”领先时由发起人选择结果；格式 1 不变。
- 变更历史中计算得出的延长最多三次，每一步在宽限期后判定，并显示“计票中”和“「其他」领先，等待发起人决定”。

#### Orbit Comments

- **评论服务增量刷新。** `CommentsService` 每次协作日志变化只列出一次评论和回应，只在笔记、锚点、位置提示或成员名单变化时重新定位讨论，通过 Obsidian 的缓存读取笔记，服务异常期间保留上次的位置，并新增 `document(path)`、`topicsOn(path)` 和 `index()`。
- **移动的段落保留锚点。** `resolveAnchor` 不再让旧位置前后文字相接的点胜过在别处原样找到的引用。
- **位置提示文件更少。** 已存依据能重现的提示会被删除而不是重写；只确认偏移时保留 `at`；`at` 晚于该讨论最新的提示；任何设备都会删除早于最新手动选定范围的提示、已解决或已打包讨论的提示（检查时不载入包），以及设备记录中已不存在的设备留下的旧提示。提示的设备 ID 改为取自 Identity 的设备 ID。
- **更小的打包和纯函数主题工具。** `deleteButton` 移到 `delete-button.js`，主题工具移到 `comment-topics.js`（原处仍导出）；`discussion.js` 不再引入评论服务。移除了 `panel` 占位、`maxVisible` 和 `onOpen` 选项以及 `startReattach`。
- **讨论开销更小。** 输入框在首次使用时才创建，讨论只因自身的评论和回应重绘，事件刷新合并处理，长评论的折叠一次排版完成。
- **渲染的 Markdown 不再闪空。** `liveMarkdown` 在下一次渲染发布前保留当前内容。

#### Orbit Notify

- **团队动态。** Notify（使用 `git-history.js` 的 `markdownLog`）在打开视图时只读取一次 Markdown 改动的 Git 记录，不写入；上次访问保存在账号状态中（`visit:head`、`visit:at`，永不过期）。
- **收件箱。** 各栏随滚动加载，点击会落到卡片所说的位置，每台设备可以选择通知在哪里打开，每次同步的开销更小（见 [Orbit Notify 的更新日志](../orbit-notify/CHANGELOG.zh-CN.md)）。

#### Orbit Sync

- **拉取不再和打开的编辑器抢写。** 每次拉取之后，合并被替换的版本、拉取到的版本以及编辑器当前和期间保存过的内容，并通过编辑器写入；重叠处保留输入并写入冲突记录。
- **大量删除要等确认。** 一次删除超过 100 个已跟踪的文件且内容没有在同一次修改中再出现时，要等用户确认或恢复；`sync.deletions`。
- **私有文件夹和符号链接从不提交**，无论忽略规则怎么写。
- **远程历史被改写、上游被改指向别处、暂存区有未合并的文件时周期会停下**，并各有说明；残留的锁文件要求没有 Git 进程在运行，也可以是引用上的锁；会修改仓库的本地命令不再有超时中断。
- **更稳妥的合并。** 同一行两处修改的间隔规则、围栏代码块只按行合并、重复的属性键、相同的新增行只出现一次、带引号的列表项。
- **Obsidian Git 不会和它同时运行**；无法加载的插件更新会回退到上一版构建。
- **按非合并提交判断信任**；无法确定账号的设备只暂留修改。
- **更快。** 先推送、周期结束后再应用团队设置、空闲间隔逐步变长、从文件读取引用、每天一次维护和提交图，暂留的文件、输入、合并和重新加载检查的开销更小。
- **`.gitignore` 区块以 `<配置文件夹>/*` 开头**，丢了 END 行时会被修复；共享的配置文件只有一份清单。
- **`sync.cleanup` 和命令「清理同步的本机文件」**；没有结束时间、已超过一天的暂停会提醒。
- **白板位置和 Split View 的历史** 和其他存储状态一样合并提交，并且从不产生冲突记录：每台设备的文件以那台设备的版本为准。
- **语言文件。** Orbit Sync 的保护规则和私有文件夹文案从 `orbit-sync/src/protection.js` 移到 `locales/sync.js`。

#### Orbit Split View

- Orbit Split View 在每一栏最近选中的文件夹中新建笔记和文件夹（焦点在某一栏时，通过 Obsidian 自带命令、Templater、白板和 Base 新建也一样），成员新建的项目不会落在仓库根目录或受保护路径中；栏中没有唯一文件夹时弹出文件夹选择框。
- 在 `.split-explorer` 受保护或规则为团队设置的成员设备上，Orbit Split View 不再写会被 Orbit Sync 撤回的规则行；日志和 Agent 文档在每台设备上都通过笔记标签设置。
- Orbit Split View 的历史移入协作存储（`log/explorer/`），每台设备保留三个月，并减少重命名记录；从未使用过智能体栏的设备默认收起它；任何列表都不显示的文件的仓库事件不再触发重新分类或排序。
- Orbit Split View 在上栏和中栏新增“待审阅”开关，在原处列出与 Board 审阅页签计数一致、等你处理的日志和 Agent 文档，显示数量，并提供命令“显示待我审阅的页面”。
- Orbit Split View 在新建、移动、重命名和删除前先询问 Orbit Identity 的文件夹负责人与权限，右键菜单提供“负责人与权限…”和“打开项目工作区”，在文件夹那一行的提示中显示负责人，并按标准顺序写入新属性。

#### Diagrams

- Diagrams 的团队设置遵循 Orbit Sync 的 `policy: keys`；使用 Pele 时全尺寸按钮由每次绘制添加，不再监视整个页面；Mermaid 图表的排布减少了重排；文件夹图不再一直空白，Mermaid 下弹出窗口中的热力图也能绘制。

#### Orbit Cards

- Tweet Card 改名为 Orbit Cards，并纳入套件构建（源码在 `tweet-card/src/`，打包为 `main.js`）；插件 ID、设置和 X 卡片保持不变。
- 标题为 "card" 的链接可显示为 GitHub Issue、PR、仓库和提交卡片（启用 Orbit Projects 时由它提供）以及其他 https 网页卡片；粘贴网址时生成短链接，在空行粘贴时成为卡片链接；每张卡片的菜单都能把它切换回链接。
- 只在卡片接近可见区域时请求，网页只请求公开的 https 地址；新增仅限本设备的开关可停止所有请求；卡片缓存从 `data.json` 移到独立的 `cache.json`；减少重复获取和重绘。

#### Orbit Projects

- 新插件 Orbit Projects 把项目文件夹绑定到 GitHub 仓库（`Tools/obsidian/projects.json`，由维护者维护）：成员在项目视图中查看议题和拉取请求，内容来自 GitHub 的 HTML 并只保留文字，用自己的 GitHub 账号审阅，并把最终页面以拉取请求发布；GitHub 的内容不会写入库（[套件中的 Orbit Projects](CONTRACT.md#orbit-projects-in-the-suite)）。

### 截至开发版 0.1.0-dev.4

- **仓库结构（TeamHub 重组）。** 成员文件夹无论在哪里都按绑定找到，缺少时由 Identity 的 `memberRoot` 和 `weeklyFolder` 决定位置；任何 `<别名> (@<账号>)` 文件夹中的成员任务列表和个人看板都能识别；看板的 `projectRoot` 取代固定的 `项目`（[member folder layout](CONTRACT.md#identity-and-member-controls)，英文）。
- **新的在前与任务时间（Feature 8）。** 成员任务元数据新增 `createdAt`、`createdBy`、`updatedAt` 和 `updatedBy`（旧版本保留但不读取）；新任务块和状态变更放在所在分组的最上方；桥接接口的默认顺序值为 `−Date.now()`；`workspace.query` 新的在前；看板“任务”页的排序 `created`（最新在前）成为默认值，决策列表和备用提醒也是新的在前（[Member task documents](CONTRACT.md#member-task-documents)，英文）。
- **所有版本都能读取的管理员写入。** `Journal.mutate()` 不再写入 0.0.9 的 `admin: true` 标记。管理员修改他人的决策、评论（`text` 以外的任何字段）或任务的 `permission`/`editors` 时，写成以记录所有者名义的普通事件，0.0.3 起的所有版本都接受这种形式；所有检查仍以管理员本人为操作者。管理员等待限制（`adminReady`、`assertAdminReady`、“需等所有成员升级到 0.0.9”）已移除。0.0.9 的标记事件仍可读取。
- **管理员回执。** 写入此类事件之前，日志先写 `log/admin/<YYYY-MM>/<事件 ID>.json`（布局 1：`admin/<事件 ID>.json`），只含 `schema`、`event`、`entity`、`entityId`、`admin`、`owner`、`at`。回执只有与已加载的事件和记录所有者一致时才算数；`Journal.authorOf(eventId)` 给出管理员，`get`/`list` 返回的副本在历史中带 `by: "<管理员>"`，日志自己的事件保持原样，打包和回写不受影响。回执不打包、不随删除清除；无法读取的回执只产生提示，不会成为诊断错误。旧版本不读取该文件夹，显示所有者为作者。
- **更多管理权限。** 管理员可以彻底删除他人的评论和讨论、软删除并恢复、重新选择范围、解决或重新打开任何讨论；仍然不能改动他人的评论内容、投票、表情回应或成员卡片。讨论界面（`discussion.js`）向管理员提供他人评论的删除、彻底删除和恢复。
- **视图和通知中的归属。** `trajectory.js` 与 `review.js` 显示 `by || actor` 并带“管理员”标记。`activity.js` 在同一提交中读取事件的管理员回执，所有者会收到管理员的修改通知，管理员不会收到自己操作的通知。
- **正文宽度。** 新增 `text-width.js`（Orbit Identity 的状态栏滑块，见 Identity 的更新日志）。`properties.js` 把 `editor-width` 列为可选的数字属性，规范属性时保留并排在最后。
- **通知审查。** `reminders.js`：待验收的任务提醒其所有者验收（类别 `assignment`，原因“等待你验收”，`notifications.js` 的 `ACCEPTANCE`），不再提醒执行人。`activity.js` 读取提交说明，发送者的提交带 `Assisted-by:` 时标记条目（`agent: true`）；通过 Agent 桥写入的内容由 Orbit Sync 提交，无法标记。`notify-sections.js` 把 `decision-ended` 归为动态（`NEWS_CATEGORIES`，动态 → 通知）。没有新的记录格式或类别。
- **评论栏跟随视图**（Orbit Comments 页边，见其更新日志）。
- **Split Explorer 更名为 Orbit Split View。** 左侧栏有三个窗格：上栏和中栏各有自己的一级文件夹（分组由团队设置 `switcher` 决定），下栏是智能体区，每栏只有一行文件夹图标和操作按钮；成员根目录（`团队`）按 Orbit Collab 的绑定展开成员自己的文件夹，名称以日期开头的项目按从新到旧排列（`newestFirst`）；不论哪一类，以匹配的最后一行为准）仍属于原来的区和文件夹，不出现在列表中，由标题栏的两个按钮打开各自的视图。API 版本为 3，新增 `kindOf(path)`；历史记录仍使用类型 `fold`。Identity 中两条提到 Split Explorer 的界面文字改为 Orbit Split View（[Orbit Split View in the suite](CONTRACT.md#orbit-split-view-in-the-suite)，英文；见 Orbit Split View 的更新日志）。
- **Obsidian 1.15 下的 Diagrams。** Obsidian 1.15 改用 Pele 而不是 Mermaid 绘制图表；Diagrams 用 CSS 让它们沿用 Mermaid 版本的 Orbit 主题，自己绘制热力图，缩放按钮只在悬停时显示（见 Diagrams 的更新日志）。
- **存储根目录两种拼写都可以（0.1.0-dev.4）。** 布局 2 的根目录可以是 `collaboration/` 或 `Collaboration/`：TeamHub 重组的第 2 阶段用只改大小写的重命名改名，某台设备的磁盘上可能暂时保留旧拼写。`store-layout.js` 采用仓库根目录下对应子文件夹的拼写（`resolveStoreRoot`、`followRoot`；没有时为 `collaboration`），比较存储路径的第一段时不区分大小写（`within`、`canonicalPath`、`spelledLike`），并像跟随标记文件一样跟随根目录的重命名。`MARKER` 现在是读取时计算的属性（`markerPath()`），`layoutAt(adapter, names?)` 接受根目录的子项名称。代码不会重命名这个文件夹，`store.json` 的格式不变。Git 动态按提交时的拼写读取事件和管理员回执的路径（[Store layouts](CONTRACT.md#store-layouts)，英文）。
- **智能体文件夹的名称（0.1.0-dev.4）。** 新的 `vault-paths.js` 认识 TeamHub 首字母大写的智能体文件夹（`Attachments/`、`Collaboration/`、`Guides/`、`Memory/`、`Templates/`、`Tools/`）及其旧名称，并向仓库查询实际存在的拼写。Identity 和 Notify 在 `Tools/obsidian/` 或 `tools/obsidian/` 中读取 `sync.json`。范围中指向智能体文件夹的条目（例如 `tools`）也排除另一种拼写（`Tools/`），默认范围同时列出两种拼写（[Agent folder names](CONTRACT.md#agent-folder-names)，英文）。
- **存储中的诊断记录（0.1.0-dev.4）。** 新的 `diagnostics.js`：每个 Obsidian 应用有一个汇集器（`app.orbitDiagnostics`，版本 1），以 JSON 对象收集所有套件插件的错误、警告和慢操作，从不包含笔记文本。存储和设备确定后，由 Identity 为它提供写入器：记录追加到 `<存储>/log/diagnostics/<YYYY-MM>/<账号>--<设备>.jsonl`（布局 1：`diagnostics/<YYYY-MM>/`），每个文件只有一个写入者，一台设备的文件每月写到 4 MiB 后不再增长。日志加载、工作区扫描、历史加载、每条 Git 命令（`git.<命令>`）、后台失败、看板重绘和 Notify 刷新都会报告给它；重复出现的失败只记录一次。记录保存之前，仓库的绝对路径替换为 `<vault>`，主目录替换为 `~`，电子邮件地址替换为 `<email>`，消息和调用栈中也是如此（`configure` 以 `base` 接收仓库路径）（[Diagnostics](CONTRACT.md#diagnostics)，英文）。
- **存储目录（0.1.0-dev.4）。** 新的 `store-catalog.js`：`<存储>/catalog.json` 列出存储中的每个位置，包括路径、格式、格式版本、写入者、保留方式、是否经 Git 共享以及内容，并列出设备本地的文件。维护者的设备在内容不同时写入它；其中不含时间，并以规范的根目录名（`collaboration/`）指称存储，因此两种拼写的设备写出相同的文本（[Store catalog](CONTRACT.md#store-catalog)，英文）。
- **桥接请求（0.1.0-dev.4）。** Identity 响应 `diagnostics.recent`、`diagnostics.stats`、`diagnostics.flush` 和 `store.catalog`（[agent interface](CONTRACT.md#agent-querywrite-interface)，英文）。
- **索引快照留在本设备（0.1.0-dev.4）。** Identity 的索引快照（每位成员约 0.5 MB）以前在每次观察后重写 `state/index/<账号>.json`，并推送给每位成员：TeamHub 两天内因此产生 276 个提交。现在它以紧凑 JSON 保存在 `<配置目录>/plugins/orbit-identity/index/<账号>.json`。共享文件不再写入；只有当它更新时才作为基线读取，因为同一账号另一台设备上的旧版本可能仍在写入它（[index snapshots](CONTRACT.md#index-snapshots-and-observation-history)，英文）。
- **历史只记录变化的部分（0.1.0-dev.4）。** 对已变化条目的观察只保留条目 ID 和变化的字段（前后两侧都是），记录带有 `changes: "fields"`；新出现或离开的条目仍保留完整投影。与该账号对此条目的最新记录相同的变化不会再写一次。读取方只比较两侧都有的字段，因此所有版本都能读取这些记录。`history-store.js` 新增 `changedPair`、`sameChange` 和 `HistoryStore#latest`，`HistoryStore(adapter, {cache, logger})` 把条目保存在设备本地的缓存（`history-entries.json`）中，因此每次会话只读取尚未见过的历史文件。
- **按事件刷新（0.1.0-dev.4）。** Identity 不再每 5 秒列出一次日志、团队和设备文件。存储文件事件每到一批就刷新一次（第一个事件后 400 毫秒；刷新进行中到达的事件会在其后再触发一次），Git HEAD 移动时也会刷新。保留 60 秒一次的轮询作为后备，窗口隐藏时停止。`watchHead` 现在是每个仓库共享的一个轮询器（`globalThis.__orbitHeadWatchers1`），供 Identity、Comments 和 Notify 使用，窗口隐藏时停止。
- **合并重绘（0.1.0-dev.4）。** 新的 `schedule.js`（`frameBatched`）：一次变化会触发多个事件，看板视图和决策卡片对它们只在每个动画帧重绘一次。
- **开发版的更新待办（0.1.0-dev.4）。** `build` 以 `-dev` 或 `-dev.N` 结尾的发布记录，在本设备的 Identity 运行该构建或更新的构建后即完成（`api.build`，格式为 `<版本>+<BUILD>`；本构建为 `0.0.9+2026.11.09-dev.4`）。更早的版本只比较 `plugins`，因此 0.1.0-dev.4 的记录是 `orbit-collab-v0.0.10.json`（[release records](CONTRACT.md#release-records)，英文）。
- **测量结果（0.1.0-dev.4）。** 在一个隔离的 Obsidian 1.15 会话中、使用 TeamHub 存储的副本测得：加载后的 JavaScript 堆小 4–10%，拉取 50 个事件少用约 12% 的渲染进程时间，Notify 滚动时最慢的一帧从 17 毫秒降到 9 毫秒。加载和首次渲染耗时不变；构建包增大 2.8%。
- **Orbit Sync 保护维护者的文件夹，空闲时开销更低（0.1.0-dev.4）。** `<Tools>/obsidian/protection.json` 列出只由维护者修改的路径；在成员的设备上，Orbit Sync 把对它们的修改另存，而不是提交。空闲设备启动的 Git 进程少得多，仅存储状态的变化最多等 60 秒合成一个提交，诊断文件按行取并集合并（见 Orbit Sync 的更新日志和 [Orbit Sync](CONTRACT.md#orbit-sync)，英文）。
- **Orbit Split View：按标签识别日志、统一视图、“移动到…”和一级文件夹保护（0.1.0-dev.4）**（见其更新日志和 [Orbit Split View in the suite](CONTRACT.md#orbit-split-view-in-the-suite)，英文）。
- **Diagrams 和 Tweet Card 做更少的工作（0.1.0-dev.4）。** 使用 Pele 时，Diagrams 只在图表接近可见区域时才绘制，并复用 Mermaid 的绘制结果；Tweet Card 在实时预览中只读取候选行，在阅读视图中只在卡片接近可见区域时才获取未缓存的帖子（见它们的更新日志）。
- **扫描、重绘和刷新更快（0.1.0-dev.4）。** 工作区增量扫描、物理路径检查结果复用 2 秒（仓库新建、删除、重命名时作废）、按路径索引的移动记录、讨论按日志版本共用一份评论列表（`api.journalRevision()`），以及 Notify 动态中保留的 Git 祖先关系回答。在 TeamHub 的副本上测得：扫描 0.3–2.8 秒 → 30–60 毫秒，看板“提及”重绘 0.9–1.0 秒 → 0.1 秒，Notify 刷新 110 → 40 毫秒（[范围](CONTRACT.md)）。

## 0.0.9 — 2026-10-29

「Feature 3」轮：看板所有页签默认“与我相关”，提及和讨论默认折叠并按最新通知或评论排序；同步时通知列表不再抽动；团队维护者成为管理员；成员可以保留自己的外观；待办卡片可以直接处理任务、投票和审阅，未结束的决策都有待办。

- **未结束的决策都有待办。** 页面没有成员作者时，`reminders.js` 把 `page-revise` 提醒交给其审阅决策的所有者；没有截止时间的决策在所有可投票成员都投票后，向所有者发出 `decision-close`。`notifications.js` 和 `notify-sections.js` 认识这一新类别；Identity 的 `reminders.list` 只把它列给写明 `accept` 的调用方。
- **管理员。** 团队的维护者（Orbit Sync 验证过的名单，没有时取 `tools/obsidian/sync.json` 的 `maintainers`；TeamHub 中为 `yhyfhgs`）是管理员。`permissions.js` 新增 `configurePermissions({ isAdmin })` 和 `isAdmin(login)`：管理员通过 `canEdit`（有冲突的记录除外）、`canChangePolicy` 和 `assertCanEdit`，因此可以修改他人的任务、文档（包括受保护的文档）及其权限；`canEdit(record, actor, { admin: false })` 让后台工作只按成员本人的权限进行。
- **管理员事件。** 管理员修改他人的决策或评论（只限 `resolved` 状态：管理员从不改动他人的文字），或修改他人任务的权限与编辑者时，事件带上新的信封字段 `admin: true`；`project()` 只在评论、决策和任务的后续事件中接受它。0.0.9 之前的版本读不了这样的记录，所以 `Journal.mutate()` 只在日志选项 `adminReady()` 表明每位成员都用上 0.0.9 或更高版本后才写入（否则提示「管理员修改他人内容需要等每位成员都用上 Orbit Collab 0.0.9 或更高版本（尚未更新：…）」）。不带标记的事件的判断与以前完全相同。
- **管理员归档、恢复和删除决策。** `archive`、`unarchive` 和 `purge` 允许管理员处理他人的决策，`restore` 允许管理员撤销任何人的删除。任何版本都不检查标记和删除记录的写入者，所以这些操作无需等待。
- **讨论中的管理员。** `topicState(kind, record, comments, { admins })` 和 `discussionTopics` 把管理员算作任务和决策讨论的负责人，因此管理员可以用一条已解决的结束说明关闭这些讨论（这是管理员自己的记录，所有版本都能读取）。对其他成员发起的文档讨论串，话题带有 `adminResolve: { allowed, waiting }`，管理员通过管理员事件解决或重新打开它的首条评论。共享的讨论界面（`discussion.js`）为每位负责人提供**解决整个讨论**，并在文档讨论串的首条评论上为管理员提供解决和重新打开；编辑和删除仍只属于作者。
- **Git 动态读取管理员事件。** `activity.js` 接受日志所接受的事件上的 `admin: true` 标记，管理员的修改不会让成员看到“无法读取事件文件”的提示。
- **迁移存储保留改过的页面。** 迁移到结构 2 和整理旧文件夹时，只删除 Orbit 生成的 README 页面或 `tasks.base`；新的 `store-pages.js` 保存存储自身页面的文本，比较时不计 front matter 和链接目标。有人写过或改过的页面（例如手写的根 README）会移到结构 2 中的对应位置，并取代那里由 Orbit 生成的页面；若那里是另一份不同的页面，则保留原处并列出。旧文件夹中由 Orbit 生成的页面遇到结构 2 已有的页面时，不再算作重名。
- **被移动笔记的链接保持有效。** 迁移和整理之后，被移动的 Markdown 笔记中不再能解析的相对链接会改为指向目标的新位置（Markdown 链接和嵌入，以及以 `./` 或 `../` 开头的 wikilink）。找不到任何目标的链接保持原样，结果中会列出它们（`unresolved`），并给出改写的链接数（`relinked`）。
- **结构 2 中历史打包的 README。** 它指向历史 README 的链接现在可以在结构 2 中解析（`../../history/README.md`）。

## 0.0.8 — 2026-10-29

「Bug Fix 4」轮：重新写过的提及会再次通知，也可以有意重新发送；修复存储结构 2 的两个问题。

- **重新写过的提及再次通知。** 每条提及默认仍只通知一次。现在，一行新的提及如果与所有被删除的提及行都不相似（相似度低于 0.8），即使读者被提及的次数没有增加，也算新的提及。删掉后重新写过的段落（如更新通知、周报）会再次通知它提及的成员，改错别字则不会。`orbit_notify_rewrites: false` 让页面只在提及次数增加时通知。
- **重新发送提及。** 调高页面的 `orbit_notify_round`，页面中的每条提及会再通知一次（每轮一次），前提是调高它的成员有权限：页面的所有者和贡献者、团队维护者（`analyzeBatch` 新增的 `maintainers`），以及 `orbit_notify_senders` 列出的成员（`all` 表示所有成员）。每位读者的设备都按修改前的页面判断（`mayResend`）。属性模型新增 `orbit_notify_round`（数字）、`orbit_notify_senders`（多值文本，按集合合并）和 `orbit_notify_rewrites`（复选框）。
- **存储结构 2 下的成员文件夹。** 扫描范围排除 `collaboration/` 时（默认范围就是如此），成员文件夹操作不再报“成员文件夹路径已被扫描范围排除”：存储中的归属映射文件不受扫描范围的排除。在这类仓库中，依赖它们的任务创建也恢复正常。
- **存储迁移后的历史打包。** 被存储迁移打断的打包会在新结构中重新运行，不再一直显示“Orbit 未能打包较早的任务历史记录”直到重启。

## 0.0.7 — 2026-10-29

「Feature 2」轮，按维护者 2026-10-29 的审阅决定：负责人可以一次解决整段讨论，新的子任务跟随父任务所在的列，逾期的待办排在最前，TeamHub 中 Tweet Card 的两项设置按设备保存，许可证的版权人改为 Orbit Labs。

- **负责人关闭讨论。** `topicState` 还返回 `responsible`（任务的所有者和负责人、决策的所有者）和 `closedBy`：任务或决策主题的最新评论是负责人已解决的根评论时，即使其他成员的对话仍未解决，主题也算已解决；之后的任何新评论（包括回复）都会重新打开它。看板的**解决讨论**只写负责人自己的评论（先解决其未解决的根评论；除非其中一条已是最新的评论，再添加一条已解决的结束说明），所以 0.0.7 之前的版本读取这些记录不会出错；在这些版本中，每段对话都解决后主题才显示为已解决。
- **子任务跟随所在列。** 通过拖动或**设为子任务…**成为子任务的任务，会像在列之间移动一样，取新所在列在当前分组字段上的值；**未分配**和**其他负责人**不会改变它的负责人。
- **逾期待办在前。** Notify 待办的各分区先列出已逾期的待办，其余按时间从新到旧。
- **Tweet Card 按设备保存。** TeamHub 把 `settings.cacheSize` 和 `settings.refreshHours` 与帖子缓存一起留在各自的设备上（`tools/obsidian/sync.json` 中的 `local`；端到端测试环境与之一致）。Tweet Card 的文件没有变化。
- **许可证。** 仓库的 `LICENSE`（每个构建都内嵌它）和 README 中的署名改为 Orbit Labs，不再是“Orbit Labs contributors”。Translator、Pi Metrics 和 Rich Markdown 的副本在它们下次发布时修改。

## 0.0.6 — 2026-10-29

「Feature 2」轮：存储可以迁到仓库根目录，Tweet Card 加入套件，贡献者随净改动更新，看板和通知重新整理，成员可以看清他人改了什么。

- **存储结构 2（由团队开关启用）。** 协作存储可以从 `Agent/collaboration/` 迁移到仓库根目录的 `collaboration/`，按 `team/`、`records/`、`log/`、`state/`、`reports/` 分组，日志事件和历史观察记录按月份存放（`store-layout.js`、`store-move.js`）。所有存储路径都按仓库当前结构解析，`collaboration/store.json` 出现后立即切换；每位成员最近活跃的每台设备都运行 0.0.6 后（中途停止的迁移总能完成），拍板成员在 Identity 的团队设置中迁移存储（`store.migrate`），一次提交完成；0.0.6 设备会整理旧版本仍写入旧文件夹的文件。结构 1 保持不变。
- **Tweet Card 加入套件**，成为第九个插件，以其最后一次单独发布的 0.0.4 为基线。它跟随 Orbit Identity 的语言和 Orbit Sync 的团队设置，团队设置立即生效。`tweet-card` 分支不再接收新工作。
- **贡献者随净改动更新**（`identity-extension.js`）：编辑过程与 `revertedFrontmatter` 在成员恢复原文时撤回 Author 条目和 `updated`；`contributionTarget` 返回 `people`、`dates` 或 `null`，智能体分区的笔记和范围之外的笔记只更新日期、不写 Author。Orbit Sync 的属性合并保留较晚的 `updated`，并把一方删除的列表字段按集合合并。
- **讨论与任务。** `discussionTopics` 为每种主题返回 `resolved` 和 `roots`（`topicState`），任务、提及和决策的讨论在看板上可以解决。成员任务在可选列表 `mentions` 中保存关联的提及（`workspace.linkMention`，请求 `task.link` 和 `task.unlink`）；Identity 的提醒把已关联的提及视为已处理。
- **Notify 的分区**（`notify-sections.js`）：待办保留任务、决策、审阅以及同步冲突与更新；动态保留提及、评论、修改和通知。同一页面、同一编辑者在未读期间只有一条修改记录，只有当编辑者的修改确实被撤销（笔记内容恢复到其第一次修改之前）时才撤回，并附带它显示的改动（`row.change`）；编辑等待由 4 分钟缩短为 1 分钟；他人完成你创建的任务时新增 `task` 记录。
- **文档改动**（`changes.js`、`diff.js`）：`revealChange` 在笔记中高亮一次修改新增的内容，`openChanges` 打开差异视图，`diff.js` 提供修改提醒、摘录和差异视图共用的行与词级差异。界面组件新增可排序的列表行和分区面板。
- **作者。** 每个套件插件的作者都是 Orbit Labs。

## 0.0.5 — 2026-10-27

「Feature 1」轮：Diagrams 加入套件，笔记打开时插件更新也能加载，套件有了自己的版本号。

- **Diagrams 加入套件。** Obsidian 插件 Diagrams（`orbit-diagrams`，曾单独发布为 0.0.1）从本版起随 Orbit Collab 发布，版本为 0.0.2。Orbit Identity 和 Orbit Sync 运行时，它跟随套件的语言和团队设置。与 Split Explorer 一样，它的 `main.js` 就是源码，不使用核心模块（[Diagrams in the suite](CONTRACT.md#diagrams-in-the-suite)，英文）。
- **笔记打开时插件更新也能加载。** Orbit Sync 的空闲检查不再把 Obsidian 自己的输入区域（标签页标题、页内标题、属性、查找栏）当作未保存的文字，因此同步来的插件构建会在下次停下操作时重新加载，而不是只能等到重启。新增的一条状态文字位于共享翻译（`locales/sync-config.js`），因此每个打包插件的构建都多了这一行。
- **套件版本（新增 `suite.json`）。** Orbit Collab 有了自己的版本：`suite.json` 记录每次套件发布的版本、日期和其中每个插件的版本，本包的版本与套件版本相同。插件只在发布的文件有变化时升版本；Identity 携带套件版本，设备记录因此写出套件构建号。发布策略检查以上全部规则（[Orbit Collab 的版本（英文）](../../docs/releases.md#orbit-collab-versions)）。
- **Agent 桥接不再损坏大段文字。** `agent.mjs` 不再通过 Obsidian CLI 传送请求。Obsidian 的 CLI 服务端把长参数分段解码（macOS 上每段 8 KiB），跨两段的字符会变成 U+FFFD，请求却仍报告成功：2026-10-27 一次 42 KB 的 `document.create` 把 `操作` 写成了 `操` 加三个 U+FFFD 字符。现在桥接程序按严格的 UTF-8 读取请求（无效字节直接拒绝），交给 Obsidian 一份私有临时副本，只发送 ASCII 代码；这段代码先校验副本的 SHA-256，插件才收到请求；不一致时以代码 `damaged` 失败，不写入任何内容。已安装的插件版本即可使用：更新 Orbit Tools 检出即可，无需更新插件（见[传输（英文）](CONTRACT.md#agent-querywrite-interface)）。
- **状态栏顺序固定、不再重复。** 每个插件为自己的状态栏条目设置 CSS 顺序：文档优先级标记紧跟笔记的条目，Orbit 分组位于右端（身份、待办计数、Orbit Sync），重新加载后也不变。Notify 新增的**待办**计数就是其待办标签页的未完成列表，由 `todoList(…, {record: false})` 计算，不写入任何数据；Identity 的提醒计数（`reminders.js`，现为**提醒：{count}**）成为备用显示，Notify 运行时隐藏。Orbit Sync 同步这台设备时，Obsidian Git 的状态栏条目会隐藏。改名的提醒文字位于共享翻译（`locales/identity.js`），因此每个打包插件的构建都会变化。
- **桥接结果改为文件返回。** 桥接程序的结果也不再经过 CLI 的输出：Obsidian 在请求副本旁边最后、原子地写出结果文件，桥接程序最多等两分钟读取它。2026-10-27 慢请求（多行任务修改、带链接更新的改名）尚在运行时，CLI 已无输出返回，桥接程序报告没有结果，实际写入却已成功。

## 0.0.4 — 2026-10-26

第 6 轮（“Bug Fix 3”）：作者随编辑更新，文档属性遵循统一的标准模型，链接跟随改名的笔记，评论只保留它原本的那段文字，重复的通知合并为一条。

- **文档属性（新增 `properties.js`）。** 整个套件共用一个模型：属性的标准顺序、Obsidian 属性类型、每类笔记（人工笔记、Agent 页面、成员看板页面、智能体文件）应带的属性，以及并入标准字段的遗留字段。Orbit 每处写入 front matter 时都保持标准顺序，Identity 以 `api.properties` 提供这个模型。
- **改名的文档（新增 `path-moves.js`）。** 根据 Git 的改名检测和本次会话中的改名（包括文件夹）推导文档去了哪里，不向仓库写入任何内容。Identity 以 `api.moves`（`resolve`、`history`、`list`）提供它，并触发 `orbit-moves:changed`；`GitHistory.renames(base, head)` 列出 Git 记录的改名。先改名、再随文件夹移动的笔记也能找到。移动按 Git 的拓扑顺序、再按本次会话的顺序排列，绝不依据成员的时钟。
- **贡献者。** `documentPermission` 改为遵循笔记的文档策略（默认整个团队），所以任何可以编辑笔记的人都能修改它的作者。`identity-extension.js` 在编辑后把编辑者加入 `Author`，把新笔记的属性直接写进创建的文本，并新增 `setAuthors` 和 `normalizeDocument`；`properties.migrate` 把有效的旧登录名并入已有的 `Author`，并且只移除 `status: approved`；审阅服务也按标准顺序写入。
- **关联跟随移动。** 工作区按当前路径返回任务的关联文档和来源文档，让每台设备只修复本机成员自己的任务笔记（移动后、收到新的移动时、启动时以及父任务改名后），只在自动信息行中被改写的链接指向同名文件时才跟随它，并按标准顺序写入 front matter。观察历史忽略自动生成的信息行，并按当前路径比较关联文档，所以移动不算改动。决策历史和审阅轨迹（`trajectory.js`）会列出页面移动。
- **评论保留原文。** `comment-anchor.js` 在每一种按内容找回位置的情况下，都把加在被评论文字边缘的文字排除在外。新的 `selected` 位置提示（`anchor-hints.js`）保存成员选定的范围，之后写入的旧文字提示不会推翻它；`comments.js` 跟随改名的笔记，并新增 `changeRange` 和 `canChangeRange`。
- **更安静的动态。** `activity.js` 忽略只改链接目标的改动（也就是页面移动时 Obsidian 自动改写的内容），批量汇总只统计真正的正文修改，一次修改中每位发送者在每个页面只生成一条提及，并把对同一文档的评论归为一组。`notifications.js` 把同一组中尚未阅读的编辑、评论和 Agent 条目在 24 小时内合并，只弹一次横幅；提及和分配仍有自己的条目和横幅。
- **front matter 合并。** Orbit Sync 的合并从属性模型中取得按集合合并和取较晚日期的字段，因此两台设备上修改的贡献者列表和更新日期会直接合并，不产生冲突。

## 0.0.3 — 2026-10-23

第 5 轮（“Bug Fix 2”）：同一 GitHub 账号在每台设备上看到相同的 Orbit 状态，团队共用一套配置，编辑完成后才通知，Split Explorer 加入套件。

- **账号状态（新增 `account-state.js`）。** 同一 GitHub 账号的所有设备必须一致的内容保存在 `Agent/collaboration/accounts/<login>/<namespace>--<device>.json`：每个账号、插件和设备各一个文件，因此 Git 不会在其上产生冲突，读取时按“最新写入优先”合并。Identity 把提醒回执存在这里，在一台设备上标为已读，所有设备上都标为已读；Notify 存放已读、已归档的待办、稍后提醒和已送达的横幅；Orbit Sync 存放你打开的标签页。每台设备会把它早先保存在本机的回执和标记迁移过来一次，旧文件保持不变。这些文件不含笔记或评论文字，但每位成员都能读到。
- **编辑会话（新增 `editing.js`）。** Orbit Sync 在每个提交中用 `Orbit-Editing` 尾注标明你正在输入的章节。你的文字仍在几秒内同步，但其他成员只会在你完成后收到一次通知（在该处 2 分钟没有输入，或离开该章节、关闭笔记），而不是每次同步都收到。其他人会在笔记上看到“@x 正在编辑”。
- **每台设备上的动态历史相同。** 动态把提交分组为编辑改动，动态行的 ID 和时间取自提交（`groupChanges`、限定范围的 `analyzeBatch`，以及能读取父提交、提交说明和按路径限定差异的 `git-history.js`），因此同一账号的两台设备或一台新设备显示完全相同的动态行。新设备会安静地载入最近 30 天的动态；本版本首次运行时会重建一次历史。Notify 的 `data.json` 升级为 schema 3，收件箱只在显示时合并。
- **发布记录。** 维护者安装某个版本时提交 `Agent/collaboration/releases/<tool>-v<version>.json`；每位成员会收到一条动态和一条更新待办，可复制记录中的 Agent 提示词；设备运行该版本后，待办自动完成。只有记录历史中的每个提交（包括合并提交）都由维护者完成时，记录才有效。
- **团队设置与布局的基础支持。** 除身份和设备绑定外，插件设置都是团队设置：Orbit Sync 通过各插件的 `onExternalSettingsChange()`（Identity、Board、Comments、Notify、Split Explorer）即时应用，并通过 `api.teamSettings(id)` 和 `orbit-sync:team-settings` 告诉插件由谁管理；成员看到的共享控件处于锁定状态。Identity 新增 `api.preferences()` 和 `orbit-identity:preferences` 事件，并在启动时最先创建设备 ID。维护者的侧栏成为团队布局（`tools/obsidian/layout.json`），在启动时应用。
- **隔离的端到端测试环境**（`e2e/`，`pnpm run test:e2e`）：两位成员以及同一账号的第二台设备分别运行在独立的 Obsidian 实例中，连接本地裸远程仓库和合成仓库，从不使用团队仓库。见[测试指南（英文）](./docs/testing.md)；它发现 Obsidian 1.14.4 没有 `app:quit` 命令。
- **开发规范**见[开发规范（英文）](./docs/development.md)：每一轮先收集证据，并行工作前先定好协议，隔离测试，然后安装、发送分发通知并写双语修复记录。
- **Split Explorer 加入套件**，成为第七个插件，从 0.0.3 起通过 `orbit-collab` 发布。

## 0.0.2 — 2026-10-22

Orbit 协作套件共享核心的首个发布：为六个 Obsidian 插件提供同一套协作日志协议、Markdown 工作区服务、构建器与离线检查。

### 第 4 轮（2026-10-22）

- **处处使用同一导航规则（R1、R1b）。** 点击提及、编辑、审阅或文档评论，会在确切位置打开笔记并短暂高亮；评论还会展开其页边便签并高亮该条评论。任务和决策以及其上的评论会打开详情，并滚动到该评论。只有导航成功后条目才标为已读；位置变化时按内容重新找到，内容已不存在时在附近打开并说明。新增共享模块 `reveal.js`（`revealInNote`、`flashElement`、内容键），`reminders.js` 新增 `openReminderTarget`、`revealPage`、`revealSource` 和 `revealThread`。
- **待办保持原位（R1a）。** 阅读待办只清除圆点，不移动条目。每行的**归档**以及完成类操作（**完成**、**转为任务**、**去投票**、**结束投票**、审阅意见）会把它移入**已归档**组，保留 30 天，可**恢复**。在别处完成的工作会带状态标签（**已完成**、**已结束**、**已不再分配给你**、**已删除**）留在列表中，直到你归档。Orbit Sync 的冲突显示为**同步冲突**待办。
- **摘录与笔记中的渲染一致（R7）。** 新增 `excerpt.js`：Notify 摘录、看板提及卡片、任务原文和评论引文都显示整块内容，去缩进并补齐代码围栏和公式，缩进不再导致 Markdown 或 LaTeX 渲染失败。编辑摘录显示整个变更块，只在安全处高亮新增文字；只删除了文字的编辑以删除线显示被删的文字。提及行和编辑行带内容键（`lineKey`、`blockKey`），编辑行还带 `endLine` 和 `base`。
- **评论跟随文字（R4、R7）。** 评论的下划线随所评段落移动，不受其前后或内部的换行和编辑影响；修改段落时评论目标随之改变，删除段落会留下一个点，撤销可恢复。文字变化后按引文和上下文（含中文）查找讨论串，而不再只接受唯一的完全匹配；各设备通过 `Agent/collaboration/anchors/` 中的提示共享段落移动后的位置（新增 `anchor-hints.js`）。`resolveAnchor` 接受提示和严格模式。
- **不再有评论侧栏（R5）。** Comments 侧栏视图已移除：讨论串显示在页边，放不下页边时显示在段落旁的浮层中；看板的**讨论**页像“提及”页一样按文档分组列出全部讨论串，并提供**未解决／已解决／全部**和**当前笔记**筛选。
- **字段控件（R2、R3、R8）。** 新增 `pickers.js`：任务字段使用符合其用途的控件，例如**前置任务**的多选任务选择器、父任务和关联决策的标签块、标签词条、项目组合框以及周期字段。**已归档**成为一种状态；排序值、“已归档”复选框和重复的“关联笔记”字段已移除；**关联文档**成为基本字段。Board 和 Decisions 中的所有多行编辑框都使用实时预览编辑器（`live-editor.js`）。
- **新插件 Orbit Sync（R6）。** 桌面端 Git 同步：在一个周期内提交、获取、合并和推送，合并同时修改且不留冲突标记，双方改了同一处文字时保留冲突记录并提供解决界面，可为 Agent 暂停（通过 `agent.mjs` 的 `sync.*` 请求），接管 Obsidian Git，并同步团队的插件设置、主题、代码片段和插件构建。`build.mjs` 把它作为第六个插件构建。

### 变更

- 扫描器：在已列出的提及或请求容器内（通过 `orbit_assignees` 或第一行提及指派的文档、标题提到成员的章节、列表项、引用块），正文块不再重复列出；其中提到的人并入该容器的 `assignees`。复选框任务、已固定的块和 `#decision` 请求仍单独提取，并入的人员绝不会加到任务上。
- 扫描器生成的标题会去掉开头提及留下的分隔符（`- @alice ：每天…` 的标题为 `每天…`）。
- `discussion.js`：讨论串可折叠（`renderDiscussion` 新增选项 `collapsed`、`peek` 和 `foldStyle`，句柄新增方法 `compose()`、`fold(bool)` 和 getter `isFolded`），`showComposer` 默认值改为 `false`，`maxVisible` 只作为 `peek` 的链接式别名保留。每一行都使用同一网格，左侧是 24 px 的头像列；每级回复缩进一个头像列，最多缩进两级，输入框一行显示写评论者本人的头像。本人评论的操作收在**更多操作**（⋯）中。
- `discussion.js`：删除评论分两级。**删除**是软删除（`deleted: true`，文字仍保留在协作日志中），之后 8 秒内该行显示**已删除 · 撤销**；此后仍有回复的评论保留为灰色的“此评论已删除”占位，回复仍嵌套在它下方，评论作者可以**恢复**。**永久删除**会在行内先确认，并说明哪些内容会消失，然后用删除回执把该评论连同回复一起隐藏，同样可以**撤销**。所有视图共用撤销时限，在时限结束前，被删空的讨论串会以占位卡片留在原处。旧版本写下、仍有有效回复的 `deleted: true` 评论现在也显示为占位。已归档决策的讨论只读。
- `notifications.js`：每个横幅都写明对象。标题是第一条的页面、任务或决策（约 40 个字符），正文说明谁做了什么，再附一行背景信息（截止日期、优先级、审阅轮次、段落或改动行数）；预览只额外加入纯文本的正文摘录（最多 120 个字符）。收件箱标题用引号标出对象。`NotificationDelivery` 新增 `setRead`、`markUnread` 以及 `facts` 和 `preview` 选项。同一任务的指派和截止提醒与该任务的 `assigned-task` 动态共用一个合并组（`task:<id>`）。
- `activity.js`：读取成员任务文档中的任务块，任务的负责人新加入读者时生成一条 `assigned-task` 动态（类型 `assignment`）；被删除回执隐藏的记录不再产生动态；编辑类动态记录新增和删除的行数（`added`、`removed`）。此前版本的 Notify 会拒绝带这两个字段的条目。
- `workspace.promote(id, values, {notes})` 接受“转为任务”对话框中的值（`title`、`description`、`assignees`、`priority`、`due`、`labels`、`project`、`cycle`、`status`）。任务内容依次包含说明和原文块的副本。未固定的原文会先被固定，这样之后修改提及时任务仍与它保持关联；固定失败时，原因写入 `notes`，转换照常进行。Agent 请求 `task.accept` 接受同样的 `values`。
- 提醒随 Agent 页面审阅变化（`page-review`、`page-rereview` 和 `page-revise`，带 `review` 和 `round`），一次审阅只对应一条待办：审阅决策不再产生投票、草稿或到期提醒，页面的审阅提醒就是这次审阅唯一的待办和提醒横幅。处于审阅中的页面通过 `orbit_review_decision` 关联的决策，以及标题以 `审阅：` 开头、选项恰好为 `approve` 和 `revise` 的决策，都算作审阅决策。其他决策仍照常提醒投票。已转为任务或已被决策关联的提及／请求，以及已归档的决策，不再单独产生提醒。
- `discussion.js`（连同 `live-editor.js`、`comment-render.js` 和 `comment-panel.js`）现在也打包进 Orbit Decisions，供其使用 `deleteButton`；经由 `discussion.js`，该构建也包含 `comments.js`。
- `build.mjs`：带 `styles/` 文件夹的插件（Board）按文件名顺序由 `styles/*.css` 生成 `styles.css`；`--check` 会检查它。
- `i18n.js` 在 `locales/notify.js` 之前查找新增的 `locales/reviews.js`。
- 历史记录（`workspace.js`）：扫描只记录有意义的变化，通过 `observedItem` 比较（字段、文字、路径；不含版本头、哈希、行号、排序值、作者或派生的上下级关系，也不含成员任务的元数据行和同步进来的评论），没有这类变化时既不写历史也不写索引。每次合并写入一条 `source-observation`：在最近一次改变待写内容的扫描 60 秒后写入，最迟在第一次这类扫描 10 分钟后写入；其中只有变化条目的精简投影，只由这些条目的负责人和所有者（没有时为所在文档的作者）的设备记录，并略去本设备已用显式操作记录过的任务。没有稳定标识的条目（`source.stable: false`）只在其 ID 不变时记录，不记录其出现或移除（编辑未固定的提及就会产生这两种变化）。设备的首个索引只记录与它相关、有稳定标识的条目。移入归档目录时，先写待写的观察记录再写归档记录；插件卸载时会启动待写的合并。每条记录先写成 `<id>.json.tmp` 再改名，崩溃不会留下写了一半的记录；打包时会删除超过一天的临时文件。记录格式不变。在 TeamHub 历史记录的副本上，四天的 650 条观察记录（26.4 MB）变为 14 条（643 KB，大部分来自旧版本尚未写入的字段），索引写入从 650 次降为 80 次。
- `workspace.history(id, limit)`（以及 Agent 请求 `history.query`）不再有文件数上限：首次调用时建立索引，之后只读新增文件和匹配记录的正文，也读取历史记录包。
- 协作日志（`core.js`）改为增量加载：事件、删除回执、标记和历史记录包索引文件只解析一次，文件状态不变时重复使用（Identity 把 Obsidian 的文件索引作为 `fileStat` 传入；没有文件状态的文件每次重新读取，内容不变时沿用缓存）；投影按记录缓存，加载不会重叠，变更签名改由 ID 构成，不再把所有事件序列化。50,000 个松散事件时，无变化的重新加载约 3 毫秒，此前约 500 毫秒。协作日志的大小不再导致加载失败：取消了 10,000 个文件和 10,000 个事件的检查。
- 协作日志容量：只有活跃条目（可见记录的松散事件）达到 50,000 条时才停止写入新事件，提示会说明该怎么做。达到上限后仍可结束决策、解决或软删除评论，让主题得以完结；删除、归档、恢复和打包也仍可进行，其中删除和打包能腾出空间。`Journal` 构造函数可用 `limits: {activeEvents}` 为测试改小上限。单条记录拒绝第 1,001 个事件（“This item has reached 1,000 changes and is now read-only. Copy it into a new item to continue.”）。事件更多的记录也不会导致加载失败：超过 1,000 个事件时只读并给出提示，超过 5,000 个时只略去这一条记录并给出提示（`Journal.notices()`）。投影耗时与记录的事件数成线性关系。删除回执仍最多列出 10,000 条记录。
- `Journal.restore` 在移除回执之前，先把所恢复记录所在主题的打包事件写回松散文件，内容与原文件逐字节相同，让所有设备和版本都能再次看到。
- 打包与写入：只有当某个历史记录包把一条松散事件列在同一主题下时，该事件才视为已打包、只需移除；否则打包流程会写入新的历史记录包，因此恢复的删除记录会重新作为讨论串列出和载入，修复旧版本所做的恢复也不会反复进行。写入已打包的主题（编辑、回复、投票、回应、删除或恢复；归档只写入标记）之前，会先把该主题的打包事件按先父后子的顺序逐字节写回松散文件，让活跃主题对所有版本都完整可见；下一次打包只会移除这些副本。
- `activity.js`：新增的事件文件若与其在历史记录包中的副本相同（由恢复、修复、补全或写入已打包主题时写回），不再产生动态；它仍可作为本批新事件的前序事件。没有任何历史记录包包含的迟到事件照常提示。此功能需要调用方传入的 `journal` 对象包含 `packedEvent`（Identity 的 `api.packedEvent`）；对尚无历史记录包索引列出的记录，它每批最多刷新一次协作日志。
- 决策提醒依据计算出的投票状态：投票过了截止时间后，所有者不再每天收到到期提醒（`expired`）；投票截止时，所有者和有资格的成员收到一次 `decision-ended`（“投票已截止，点击查看结果”，从不写出结果），投票等待拍板成员处理时，拍板成员改为收到 `decision-tie` 或 `decision-unanswered`。决策提醒把投票的截止时间作为 `due`。
- `activity.js`：多选投票结束时，即使没有结论也会产生 `decision-result` 动态（各选项的票数就是结果）。
- `notifications.js`：说明原因的决策提醒（`decision-tie`、`decision-unanswered`、没有发送人的 `decision-edited`，以及旧版本的 `expired`）显示为“决策{item}：{reason}”，原因中的 `{date}` 显示该行的 `due`；不再使用“请结束投票”的文字。新类别 `decision-ended` 显示为“决策{item}已截止，点击查看结果”。
- 记录标记：决策的归档标记会在它的其他标记中正确识别，标记的 `flag` 必须是字符串，中文界面把标记称为“记录标记”而不是“归档标记”。

### 新增

- 只隐藏的删除：`Journal.purge(kind, id, {expectedHeads})` 和 Identity 的 `api.purge` 用不含内容的回执 `Agent/collaboration/purged/<uuid>.json`（`{schema: 1, id, actor, at, entities}`）隐藏你自己的评论（连同其回复及这些评论的回应；文档根评论连同整个讨论串）或决策（连同其选票和讨论）。事件文件仍保留在仓库和 Git 中。加载时把回执所列记录的所有事件放在一边，拒绝再写入这些记录，任务指向已删除决策的链接保持失效但不阻止编辑。`restore(receiptId)`、`hidden(kind, id)` 和 `receiptList()` 用于撤销和列出删除（Identity 的 `api.restore`、`api.hidden`、`api.receipts`；Agent 请求 `journal.receipts` 和 `journal.restore`）。删除或恢复后，Identity 会重写任务的评论投影，恢复决策时还会重新创建其引用笔记。
- 归档：`Journal.archive("decision", id, {expectedHeads})` 和 `unarchive(kind, id)`（Identity 的 `api.archive`、`api.unarchive`）在 `Agent/collaboration/flags/<uuid>.json` 写入或移除一个不含内容的标记。已归档的决策带有 `record.archived`，仍可查看，但拒绝对它及其选票、讨论和回应的任何修改。
- `CommentsService.remove(id, {expectedHeads})`、`undo(id)` 和 `pendingUndo(ids)`；`comments.js` 导出 `recentDeletion` 和 `UNDO_MS`；Comments API 新增 `remove` 和 `reveal`；`discussion.js` 导出两步删除按钮 `deleteButton`，供 Decisions 使用。
- Agent 页面审阅：`review-state.js` 从 front matter 读取页面的审阅状态（待审阅、需修改、已修改、已通过），Identity 的 `ReviewService`（`review.js`，以 `api.reviews` 提供 `list`、`get`、`transition`、`timeline` 和 `ensureDecision`）推动状态变化，重写红色的“Agent 撰写”横幅，并使审阅决策保持同步。其时间线汇集页面的 Git 提交、状态变化、审阅意见和文档评论。新增事件 `orbit-reviews:changed`，以及 Agent 请求 `review.list`、`review.timeline`、`review.request` 和 `review.revised`。
- `trajectory.js`：Board、Decisions 和 Notify 共用的审阅界面（状态和轮次标签、操作按钮），以及审阅轨迹：类似 Git 提交图、每人一条轨道的历史（`openTrajectory`、`renderTrajectory`）。同一张图也显示决策的变更历史（`decisionTimeline`、`openDecisionHistory`）：每次重新开始投票开启新的一轮，修改显示字段差异。
- `date-picker.js`：`openDatePicker` 和 `dateField`，弹出层支持输入日期（`10-28`、`明天`、`下周一`、`in 2 weeks`）、快捷选择和周一开始的月历，只保存明确的选择。
- `git-history.js` 新增 `fileLog(path, limit)`：单个页面的提交，含提交说明、`Assisted-by` 标记和行数统计。
- 成员任务元数据 `links`（最多 20 个关联文档），在易读信息行中显示为 `文档：`。
- `build.mjs --out <dir>` 为隔离的测试仓库写入开发副本（`main.js`、`manifest.json`、`styles.css`），不触碰源码仓库中的文件。
- 共享的 Orbit UI 组件库（`orbit-ui-*` 类）位于 Identity 的 `styles.css` 中，另含共享的**日期选择器**（Date picker）和**审阅（共享）**（Reviews (shared)）两节；Board、Decisions、Comments 和 Notify 都使用它。
- `locales/ui-dialogs.js`（`i18n.js` 最先查找它）和 `locales/reviews.js`。
- `renderPerson` 为每个头像和提及标签设置 `data-initials`。
- `notifications.js` 导出 `plainText`、`plainTitle`、`quote` 和 `contextText`；`activity.js` 导出 `lineKey`。
- `history-store.js`：`observedItem`、`involved`、`stable` 和 `HistoryStore`（带索引的读取器和打包器）。历史记录包位于 `Agent/collaboration/history/packs/`（正文 `<uuid>.json`，索引 `<uuid>.index.json`）：每台设备只打包自己写下、超过 30 天的记录，满 200 条才打包，每次启动最多一次；两份历史记录包文件都读回核对、且 Git 不忽略它们时，才删除对应的单条记录文件。此前的版本不会读取历史记录包。
- 协作日志分层存储：已完结的主题（已结束或草稿状态的决策、已解决或已软删除的文档讨论串、删除记录，各连同其记录；任务的讨论串始终保留为松散文件）在完结 180 天后（删除记录 30 天后，空间紧张时更早）从 `events/` 移入 `Agent/collaboration/packs/` 中的历史记录包（正文 `<uuid>.json`，索引 `<uuid>.index.json`）。启动时只读取索引；需要某些记录时才读取正文，共享记录的主题会一起载入，对已打包记录的 `get` 未命中时会在后台载入。`Journal` 新增 `compact({now})`、`thaw(spec)`、`coldTopics(spec)`、`isCold(kind, id)`、`capacity()`、`packedEvent(id, key, batch)`、`notices()` 及构造选项 `fileStat` 和 `checkIgnore`；`core.js` 导出 `gitIgnores`。写入前会先载入涉及的已打包记录；载入后出现诊断问题时，这次载入会被撤销。打包可承受崩溃（历史记录包文件先以临时文件名写入再改名，一次打包的所有历史记录包都读回核对后才移除松散文件，移除时从记录最新的事件往前，残留的临时文件一天后删除），也可安全合并（重复的历史记录包按事件 ID 去重）；Git 忽略历史记录包文件夹时，打包会在移除任何文件之前停止。无法读取的历史记录包文件会被跳过并给出提示，不再阻塞协作日志。此前的版本不会读取历史记录包；打包前的等待时间足够长，旧版本只会看到整个已完结的主题消失，旧版本迟到的编辑或新增内容所在的主题会由下一次打包完整写回，它所做的恢复也会写回。`review.js` 读取审阅决策前会先载入已打包的决策，因此几个月后重新打开的审阅仍沿用原决策。
- 决策格式 2（`core.js`）：所有者可以直接修改决策定义（`title`、`options`、`mode`、`allowOther`、`eligible`、`quorum`、`closesAt`；保留的选项沿用原 ID，新选项使用该决策从未用过的 ID），新增可选的决策字段 `links`（最多 50 个任务、页面和决策；任务和页面的关系为 `link`，决策的关系为 `supersedes`、`follows` 或 `related`），以及带拍板成员选择 `choice` 的 `tiebreak` 标记（`Journal.tiebreak(id, choice)`；以投票最近一次开始后、拍板成员最早写入的标记作为 `record.tiebreak`）。所有当前版本都能读取这些数据；只有团队设置为决策格式 2 时，`mutate` 和标记写入才会写入它们（否则提示“团队尚未开启决策编辑。”），格式 1 下不改变任何内容的空 `links` 不写入事件。此前的版本会拒绝格式 2 的数据，因此要等每位成员都更新后，团队才切换格式。
- 团队设置和设备就绪记录的格式：`Journal` 构造选项新增 `team`（Identity 的 `team()`，即 `{tieBreaker, decisionFormat}`）；`core.js` 导出 `validateTeam`、`validateDevice`、`TEAM_PATH`、`DEVICES_ROOT`、`TEAM_DEFAULTS`、`DECISION_FORMAT`、`DEFINITION`、`RECHECK_FIELDS`、`LINK_RELATIONS` 和 `definitionChangedAt`。
- `tallyDecision` 新增 `ballots[i].at`、`ballots[i].preEdit`、`editedAt`、`void`（当前定义不再接受的选票及原因：`eligibility`、`deadline`、`option-removed`、`other-disabled` 或 `mode`）和 `result`（`kind`、`winner` 或 `tied`、`empty`、`belowQuorum`）；其余字段含义不变。只有修改投票所问的内容（`RECHECK_FIELDS`：`title`、`options`、`mode`、`allowOther`）才会把之前的选票标为 `preEdit`；修改截止时间、最少人数或投票人名单不会。
- 新增提醒：给拍板成员（未指定时为所有者）的 `decision-tie` 和 `decision-unanswered`，给所有者和有资格成员的 `decision-ended`，以及给选票受修改影响的投票人的 `decision-edited`；所有者修改投票中决策所问的内容时，Git 动态为有资格的成员产生 `decision-edited` 行。Git 动态按先父后子的顺序应用决策事件的前序事件，时间相同的事件不再导致结果或修改判断错误。
- 计算出的投票状态：截止时间到达时不会写入任何内容。`decisionState(record, ballots, {team, now})`（与 `voteDeadline`、`TALLY_FIELDS`、`EXTENSION_DAYS` 一同导出）返回 `{phase, deadline, extensions, unanswered, tally, result, outcome, decidedBy, waiting, conflicted}`：`phase` 为 `draft`、`voting`、`ended` 或 `closed`；在决策格式 2 下，截止时无人投票或投票人数不足的投票每次顺延 3 天，直到当前时间之后的第一个截止时间；所有者在决定截止的那一步之后修改了计票相关的内容时，投票在修改时截止；已截止的单选投票以票数最高的唯一选项为 `outcome`，平票时以拍板成员的选择为 `outcome`。选票计入到截止时间为止（`tallyDecision(..., {deadline})`；格式 2 下顺延期间 `mutate` 也接受选票）；打包时，草稿、已结束的投票，以及已截止且无需任何人处理的投票都算已完结；每条拍板记录都按其自身的时间判断投票当时是否已截止，因此结果与设备何时加载无关。`Journal.tiebreak` 要求投票已截止（“投票尚未截止，还没有需要拍板的平票。”“所有者已经结束了这次投票。”）。
- 拍板记录只在其选择仍处于平票、且写于投票最近一次开始和最近一次定义修改之后（`tiebreakSince`）时才有效；有效记录中以最新的为准，已失效的记录不妨碍写入新的拍板记录。设备时钟偏慢时，`mutate` 也会把重新开始投票或修改定义的事件时间排在该投票最近一条可能有效的拍板记录（拍板成员写入的，`latestTiebreakAt`）之后，把选票时间排在该投票最近一次修改所问内容之后、截止时间之前（`stampAfter`，选项 `notBefore`）。两台所有者设备留下的 `status`、`outcome` 或 `closesAt` 冲突，可用 `resolve: true` 并给出这些冲突字段来解决；选择定义字段的某个已有版本时，格式 1 下也可以。`core.js` 导出 `tiebreakSince`、`latestWith` 和 `stampAfter`；团队设置可以带有 `changedBy` 和 `changedAt`。

### 修复

- 不再扫描 Excalidraw 绘图（`*.excalidraw.md`，或 front matter 含 `excalidraw-plugin` 的笔记）中的任务和提及。
- `@orbit/sdk` 之类的包名和路径不再被识别为提及。
- 协作日志不再在 10,000 个事件（包括已隐藏的事件）时停止接受写入；单条记录的上限改为在写入时检查：此前让记录超过 1,000 个事件的那次写入会成功，随后所有人的下一次加载都会失败。
- 历史记录读取器不再在 10,001 个文件处停止（“History exceeds the bounded reader capacity”），也不再每次调用都读取全部文件。

### 此前的变更

- 协议新增全员提及：`markdown.js` 导出 `BROADCAST_TOKENS` 和 `isBroadcastToken`；`mentionSpans` 为 `@all`、`@所有人` 和 `@everyone` 返回 `{login: "", all: true}` 形式的全员提及片段，`mentions` 和 `resolveAssignments` 将其展开为名册中的全部成员。
- `CommentsService` 只打包进 Orbit Comments，由它注册到 Identity 新增的服务槽位（`api.registerCommentsProvider`）；未启用时 `api.comments` 为 `null`。新增工作区事件 `orbit-identity:loaded`、`orbit-comments:ready` 和 `orbit-comments:unload`。Comments API 新增 `renderDiscussion`、`openDiscussion` 和 `topics`，Board 和 Decisions 的所有讨论都通过它们显示；`renderDiscussion` 接受 `onToggle(open)`，`openDiscussion` 的返回函数带有 `root`。讨论和输入框样式从 Identity 的样式表移到 Orbit Comments。
- 重载后或在另一设备上，文档讨论绑定到捕获路径上的页面（或其唯一的 `orbit_document_id`），即使该页面已修改；范围仍只关联到唯一、完全相同的引用及上下文。
- 为 Orbit Notify 新增只读 Git 历史读取器（`git-history.js`）和动态分类器（`activity.js`），它们只运行 `rev-parse`、`cat-file`、`merge-base`、`log`、`diff` 和 `blame`，从不写入 Git。
- 提醒按对象使用稳定 ID，每行带有 `category`，并新增等待审阅的 Agent 页面（`orbit_reviewers`）的 `page` 类型；启用 Orbit Notify 时，**查看我的提醒**会打开其收件箱。Notify 的投递状态升级到 schema 2（回执、合并时间、Git 读取位置和收件箱）。
- `agent.mjs` 将 `notify.*` 请求（`notify.review`、`notify.list`）交给 Orbit Notify。

- 归档内容在所有 Orbit 插件中都视为不存在：含 `Archive` 路径段或被 Obsidian“已排除的文件”覆盖（`metadataCache.isUserIgnored`）的路径，不会进入扫描、查询、候选、计数、提及补全、评论、讨论页、提醒、通知或 Canvas 导出。`markdown.js` 新增共享辅助函数 `archivedPath`、`hiddenPath` 和 `protectedPath`。
- 来源被删除或移出范围（移入归档、“已排除的文件”、隐藏或排除的文件夹）时，其记录立即移出实时索引，扫描进行中也是如此。移入归档在历史中只记一条精简的 `moved-to-archive` 观察，仅含记录 `ids`；观察者的索引在 `archived` 中保留这些 ID，因此重启后其讨论仍保持隐藏，`history.query` 也能匹配它们。
- `discussionTopics` 接受 `archived(topicKind, id)` 判断函数，`api.comments.archived(kind, id)` 报告来源已移入归档的讨论。讨论页和评论侧栏不再显示它们，日志条目保留不变。
- 成员任务文件是 Orbit 管理的看板数据：新的 `任务与待办.md` 或 `个人看板.md` 使用 `orbit_kind: personal-tasks`／`personal-board`、`Author: []` 和一行中性的“由 Orbit 自动维护”提示，不再写 `origin: agent` 和 Agent 横幅。Identity 为当前成员自动创建这两个文件，新笔记署名会跳过它们；排除规则覆盖它们时会在状态栏说明。
- 由于 Split Explorer 可能列出隐藏（点开头）路径，扫描器、成员文件夹和所有笔记库事件处理现在都忽略它们；旧版 `.orbit-collab/events` 的镜像仍是显式处理。
- 新范围（尚无 `settings.json`）还排除 `templates`、`attachments`、`tools`、`memory`、`guides`、`materials` 和 `collaboration`。已配置的范围永不改动。
- 单个拉丁单词的别名在头像中显示前两个字母（FHGS → FH）。

- 讨论直接在每张卡片下方、任务详情中及 Comments 侧栏中行内展开，不再使用相邻面板和右边缘面板。输入框是 Obsidian 自带的嵌入式 Markdown 编辑器（实时预览模式，通过功能检测启用，`live-editor.js`），回退方案是自动增高的文本框加实时预览；Cmd/Ctrl+Enter 发布，Escape 收起，不打断中文输入法输入。回复是按层级缩进的扁平行，较长的讨论可折叠到 **展开全部 N 条评论** 之后；只有草稿撰写期间主题或身份发生变化时才显示审阅提示。
- 提及的归属改为按结构确定：标题、列表项、段落、标注块首行或整篇文档上的 @提及覆盖整个块，只是继承提及的子块不再作为单独条目；其中的待办仍是嵌套在该块下的任务。记录新增 `source.structure`、`source.headings`、`source.headingLink`、`childIds` 及跨文件统计的已完成／总数 `progress`；`values.priority` 来自文档的 `orbit_priority` 或 Tasks 优先级表情。标注块标题去掉 `[!type]` 标记。
- 每项成员任务下新增一行易读信息（父任务、负责人、优先级、截止日期、来源链接），并将任务评论以 `@login · 时间：内容` 列表项投影在 `评论：` 下，按时间排序，回复缩进，已删除评论隐藏。标签固定为中文，时间使用团队时间（UTC+08:00），各设备写入的字节完全相同。每次日志刷新时按任务更新投影，并发编辑后自动重试，不弹出提示；移动状态不再留下多余空行。
- 接受提及时，如果接受者是负责人，任务记入其本人文档；未分配的子任务存放在父任务所在的任务文档中。已接受的任务保留 `sourceHeading`，用于来源链接。
- 在实时预览（别名标签）、源码模式和阅读视图中高亮成员提及。`personColor` 为每位名册成员分配十种精选色相之一，所有插件的头像、提及标签和评论下划线共用；`personInitials` 使用别名的第一个汉字或各单词首字母。已打开的笔记不再阻止别名文件夹重命名：先保存未保存的编辑器，再自动重试重命名。
- 新增 `PRIORITIES`、`normalizePriority`、`canChangePolicy`、`documentPolicy`（未设置权限时为 `team`）、`documentPriority` 和 `documentLogins`，用于任务与文档的优先级／权限。`discussionTopics` 生成的 Posts 主题新增 `kind`、`topicKind`、`path`、`headings`、`authors`、`mentioned`、`commentCount`、`lastActivity`、`latest` 和 `relevance`。
- 补全中文词典：扫描器、成员任务文档、日志、评论协议、Canvas 及 Bases 视图消息均已翻译，并移除过时的 Board 键。日常和后台事件绝不弹出 Notice。`npm run check` 现在对每个共享模块和词典文件做语法检查。

- 在 Identity 现有提醒上增加 Orbit Notify 原生横幅轻量适配器，复用生成的 pi-notify 模块，提供右侧栏收件箱、延后及按接收人区分的本地持久去重；评论提醒增加已知通知人和评论导航。不提供 Git 传输或居中回退，原生系统与多设备验收仍独立于离线检查。

- 新增本人 `reaction` 记录（`like`／`dislike`／`neutral`），保持评论／成员身份不可变，独立检查预期头事件，因果合并并发根，支持本人明确解决冲突／撤回及去重计数。扩展 CommentsService／Identity 请求，不修改他人评论或投票。
- 文档／任务／决策的撰写和讨论共用仅最新代次的原生 Markdown／LaTeX 渲染。新增宿主外部 CM6 选区／装饰、精确或拒绝的阅读映射、成员色叠层下划线、不抢焦点的即时选区操作及建议 `Mod+Shift+M`；清理覆盖渲染资源、覆盖线和监听。新增离线回归夹具，不声称真实宿主验收。

- 新增初始 Orbit Comments 构建及 Identity 管理的评论 API：文档／范围锚点和根解决／重开扩展现有日志，不改写旧事件。不可变主题／父评论 ID、来源／身份／范围／版本检查及本人明确重新关联保护漂移、重复锚点和重命名／重载歧义。复用讨论渲染器，在 Board Posts 汇集文档／提及线程；文档评论绝不改写任意来源或扩大已有范围。补充离线来源竞态、所有权、生命周期及聚合夹具，宿主验收仍需单独进行。

- 定义规范的多贡献者 `Author`、有权威性的 `Author: []`、只追加的 `document.author` 及独立明确的 `orbit_owner`。旧标量 `orbit_author` 仅在 `Author` 缺失时兼容读取；贡献者绝不获得所有权。原生人工创建写入日期／Author／所有者，不添加人员标签；Agent `document.create` 默认空贡献者列表，操作者只作审计记录。
- 扩展协议，说明显式 `orbit_kind: document-task`、frontmatter `orbit_assignees`／`orbit_status`／`orbit_due`／`orbit_decision`、整篇文档身份及受保护的 `document.update`。保留正文、编辑审阅 `status: review` 及 `Author`（包括 `[]`）；工作流更新记录审计操作者，不追加贡献者。显式追加贡献者使用 `document.author`。不推断状态／结果、不自动转换任务、不猜测截止日期；行内重复规则仍交给可选 Tasks API。
- 新增 Identity 管理的 ReminderService，提供本地收件箱、常驻状态计数／提示、**Show my reminders**、`reminders.list` 和 `reminders.ack`，不自动弹出提醒 Notice。根据本地可用共享数据，为当前操作者生成指派、缺失截止日期、三天内到期／逾期每日提醒、审阅、决策参与及评论提及提醒。已指派且未归档的文档，即使执行状态已完成／已取消，仍保留待审阅提醒。
- 明确文档／选区评论提及规则：要求可选 CommentsService 提供已验证、允许的来源绑定，且根评论未解决、无冲突，不推断来源重新关联或编辑。提醒列表 `kind` 增加 `document`，通过可选 `orbit-comments` API 打开；`task`／`decision` 仍通过 Board／Decisions 打开，整篇文档任务／审阅提醒仍使用 `task`。
- 说明操作者／范围失效及诊断错误会立即清空并重新渲染可见收件箱，避免保留旧操作者内容。明确操作的错误／验证 Notice 与提醒分开保留。
- 说明设备本地 `reminders.json` 已展示／已确认回执及每日／版本键。`remindersEnabled` 默认为 `true`，控制新条目状态提示及其 `shown` 回执记录，不影响收件箱、待处理计数或共享状态。已有应用内提醒，但不提供推送／邮件／离线远程投递、共享确认状态或已验证多设备验收。0.0.2 保持未发布，验证／发布门槛不变。

- 说明默认中文的共享界面词典及 Identity 本地英文切换，保留英文协议／源码标识和用户内容。新增决策优先级元数据，仅所有者可更新，进行中卡片显示边框，并使用受生命周期管理的 Markdown 预览。
- 扩展共享协议，加入可选决策优先级／权限／编辑者及决策／回复评论。旧记录缺省为 `none`／`team`；决策仅所有者管理、选票／评论仅本人编辑的规则不变。权限是本地保护，不是 ACL。
- 使用作为权威来源的成员任务 Markdown，包含受管理块／状态分节，保留早期任务笔记／日志任务／历史。显式提升提及会创建独立任务，不转换或移动原文；结构化标题／列表和唯一别名提供上下文，不编造作者。
- 说明四个主要任务列表及辅助待规划／已取消、提及行、分组决策及 Posts 线程；嵌套回复复用同一行内讨论模块和视图草稿 Map。
- 说明新范围默认覆盖安全笔记库而保留已有配置，以及带个人看板链接的受保护 `<alias> (@<login>)` 成员／周报文件夹。别名重命名使用 Obsidian 更新链接的 `app.fileManager.renameFile`，不覆盖／接管手写目标，保留所有权／部分操作记录。Git 传输仍是外部 Obsidian Git 配置，不是集成同步功能。

- 阻止通过 Board／Bases 完成重复任务笔记；行内 Tasks 重复规则仍交给其 API。不论输出顺序如何，已完成原条目保留 ID；新条目清除复制的身份／状态标记，并阻止含糊的多行重复任务操作。

### 0.0.2 迭代

- 三个插件协同进入 0.0.2 开发迭代，保持 API v1 及 Identity 管理的单一日志／工作区服务。发布和发布策略登记仍是独立门槛。
- 新增 Git noreply 自行加入、可选的表格第一列反引号登录名解析、本地首字母／选择器及 `@` 补全；不读取角色或冒充加入。原生新笔记署名要求捕获 `Vault.create` 意图、未跟踪路径及没有作者字段，不依据外部创建／启动补填或猜测历史作者。Agent `document.create` 是显式入口。
- 新增确定性的监控文件夹 Markdown 扫描，遵守受保护路径及 Identity／Obsidian 排除设置。保留原生待办；提及／请求提升须显式接受，创建独立任务而不转换来源，不是模型／AI 推理。
- 创建带稳定主锚点的成员受管理任务块，保留早期逐任务 frontmatter／Bases 笔记。新增紧凑 Board 列表／分列、成员进度及任务／候选项／决策页签；使用 Tasks 7.2+ 遵守重复规则的切换，缺少 API 时阻止完成重复任务。Bases 自定义视图通过功能检测启用；标准表格覆盖任务笔记，不是逐复选框行。
- 新增斜杠决策／投票建议及 Board／Agent 草案提案。定义即使处于草案状态也不可变，修改问题须新建提案；开放、结束及应用已记录结果仍是独立、明确的所有者操作。
- 新数据移到 `Agent/collaboration/` 下的 `events/`、`index/`、`history/`、`tasks/`、`decisions/`、`members.json`、`settings.json` 及 `tasks.base`；保留并读取旧 `.orbit-collab/events/`，逐字节镜像，相同 UUID 的相同事件去重。索引是派生数据，历史保持仅追加。
- 原生编辑使用完整文档哈希保护，持久评论／决策链接写入前固定持久 ID。外部观察使用 `observedBy` 与 `actor: null`，不伪造作者。
- 新增本地 `agent.mjs --vault <exact-registered-name> --path <absolute-vault-root> --input request.json` 桥接，需要运行中的 Obsidian、其 CLI 及当前插件；协议详情统一放在 `CONTRACT.md`。
- 更新等价双语指南和离线检查命令；回归扩充期间不固定测试数量，也不声称通过。宿主交互、原生渲染和跨设备同步仍未经验证，不声称 Git 同步、认证、完整 Linear／Notion 对等或已经发布。

- 新增 [JSON Canvas 1.0（英文）](https://jsoncanvas.org/spec/1.0/) 导出，来源是 Board 筛选后的 Tasks 或 Mentions & requests，不含 Decisions：将 1–200 个查询所得的唯一 ID 保存为新的 `Agent/collaboration/canvases/<uuid>.canvas`，绝不覆盖已有画布。原生文件卡片链接 Markdown／现有块锚点，无锚点时显示整篇笔记；旧任务使用文字说明，已纳入项之间的依赖变为边。导出不固定来源，也不写入任务。
- 提供 Identity 请求 `{ operation: 'workspace.canvas', ids, title }` 和 Board `api.exportCanvas(ids, { title })`，标题为可选字符串。布局、说明文字和分组都是快照，移动／编辑说明卡片不会分配成员或改变任务状态。编辑关联文件使用原生 Markdown 与正常索引。查看须启用 Canvas 核心插件，不使用未公开的 Canvas API。说明快照隐私及部分成功后的重试处理。
- 创建意图绑定实际创建的 `TFile` 和捕获的操作者，仅在同一文件重命名时转移，删除／替换时清除。外部导入不能通过复用路径继承意图；使用 `Vault.create` 的本地导入器仍视为本地创建者，应保留原件及原作者。
- 无效的共享范围在修复并重新验证前持续阻止操作；拒绝通过物理路径别名进入受保护的来源文件夹或越出笔记库根目录。在源处理回调内重新检查实际 `TFile`、路径／当前路径查找结果、范围及操作者，并防止重复的未固定 ID 与已固定的同类项冲突。
- 决策应用在最终任务写入时重新检查提供者／所有者／决策头事件，不保证分布式事务。公开的 `refresh({ identity: true })` 向 Identity 刷新实现转发选项。
- 要求对当前集成源码重新检查，不在 README 中固定数量，也不暗示本次升级已通过。要求保持 Obsidian 桌面版 1.5.0、可选 Tasks 和功能检测式原生 Bases。宿主 UI／Canvas／Tasks／Bases 交互及跨设备同步仍未经验证。仍是 0.0.2 Unreleased，不表示发布或发布策略批准。

### 初始实现（0.0.1，本地）

- 新增供独立 Identity、Board、Decisions 插件使用的协议 v1，以及无依赖的可重复构建。
- 新增具名不可变事件、因果字段合并、显式冲突和本人选票／评论编辑保护。
- 保留并发首次选票及成员卡片，阻止过期界面操作，并在落盘前拒绝超容量写入。
- 新增离线核心、适配器及安装器检查，并说明信任、时钟、同步、容量和发布限制。
