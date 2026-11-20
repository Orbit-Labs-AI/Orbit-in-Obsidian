# 更新日志

Orbit Personal 的所有重要变更都记录在这里。版本规则见仓库的[发布流程](../../docs/releases.md)（英文）。

## 0.0.6 — 2026-11-15

Orbit Personal 完成与 `Obsidian/orbit-core/` 的单一源码合流，使界面特性、分区文件列表与性能优化在协作、个人和本地离线三种模式下自动同步复用，移除 Split View 多余的工具栏按钮，并大幅提升统计面板与任务看板的响应速度。

### 变更

- **全模式共享的 `orbit-core` 单一源码架构。** 将统计面板视图与组件（`orbit-core/stats/{stats-view,stats-widgets}.js`）、共享图表与微件（`orbit-core/ui/{ui-charts,ui-widgets}.js`）、任务图引擎（`orbit-core/tasks/task-graph.js`）以及 Split Explorer 核心与样式（`orbit-core/split-explorer/*.js`、`orbit-core/styles/split-explorer.css`）统一收口至 `Obsidian/orbit-core/`；将 `orbit-split-explorer/src/`、`orbit-notify/src/` 与 `core/task-graph.js` 中的重复实现精简为轻量模式适配层，新增跨发布分支同步脚本 `scripts/sync-orbit-core.mjs`（`npm run sync:core`），并在 `test/build-and-core.test.mjs` 中加入防影子副本回归校验。

### 修复

- **Orbit Split View 面板栏与文件夹切换条。** 直接复用 `orbit-core` 最新的 `SplitExplorerCorePlugin` 界面与前缀树分类缓存：移除各分区栏多余的 `...`（`more-horizontal`）与失效的筛选按钮（`search`），统一为面板右键菜单控制与带溢出提示的横向滚动文件夹切换条，并在 `relinkMoved` 中保留 `CRLF` 换行与 `orbit_kind: tasks` 任务页保护。
- **统计面板与采集器提速（`orbit-notify`）。** 升级至支持单组件增量刷新（`ctx.onUpdate`）、序列切片缓存（`sliceMemo`）和局部尺寸监听重绘（`scopedChart`）的共享统计面板，并接入 `orbit-core/stats/stats.js` 的字符码级快速字数扫描器；新增免深拷贝的 `ChangeStats.readView()` 与基于 `ChangeLog.filesVersion` 的 `ChangeStats.totals()` 缓存，消除 `stats-data.js` 按天重复分配数组的开销，按工作区修订号缓存 `taskFacts`，并在 `noteShown()` 中提前过滤过期的磁盘状态检查。
- **Orbit Board 筛选与分组提速（`orbit-board`）。** 在同一任务快照和筛选条件下缓存 `OrbitBoardView.visibleTasks()`，避免单次刷新中重复筛选和排序；将 `taskGroups()` 的分组扫描从 `O(G * N)` 改为单次遍历的 `O(N)` 分桶。

## 0.0.5 — 2026-11-14

Orbit Personal 迁移到共享的 `Obsidian/orbit-core/` 基础层（`personal` 模式），加固了构建脚本与安装器，将 Orbit Split View 拆分为模块化源码，并在五个插件中修复了多项安全、稳定性与界面问题。

### 变更

- **统一 `orbit-core` 基础层。** 移除 `core/` 和插件（`orbit-board` 的选择器/行内编辑器、`orbit-personal` 的正文宽度）中重复的工具、界面、图表、Markdown、统计、诊断、本地化与按设备状态模块，改为以 `personal` 能力模式统一接入 `Obsidian/orbit-core/`。保留个人版常量 `core/constants.js`、供 `orbit-pdf` 使用的 `core/pdf-i18n.js`，以及完全不变的 `plugins/orbit-pdf/src/**` 源码。
- **确定性构建与词条覆盖校验。** `build.mjs` 改为调用 `orbit-core/build/bundler.mjs`，生成不依赖 Git 提交哈希的可复现 `SUITE_BUILD` 标记（确保 `build.mjs --check` 在多次提交间一致），支持展开运算符 `...require(...)` 词法识别，按模块收集共享 CSS 层，继续禁止 `child_process` 与共享库禁用词，并通过 `evaluateBundleTranslators` 校验每个打包产物注册的翻译词条是否覆盖所有 `t()` 调用（`orbit-split-explorer` 也已接入个人版 `common` 词典，并在 `orbit-core/locales/personal/{board,tasks}.js` 补全了看板 `Rank` 与动态任务/范围校验错误的中文翻译）。
- **安装器安全加固（`install.mjs`）。** 接入 `orbit-core/build/install-lib.mjs`（以及发布压缩包离线运行的等效逻辑），校验目标路径必须留在库目录规范路径之内，拒绝库目录、配置目录、插件目录及目标文件为符号链接，并通过暂存替换与备份回滚实现原子更新、保留 `data.json`。
- **Orbit Split View（`orbit-split-explorer`）模块化。** 将原有的单文件 `main.js` 拆分为 17 个 `src/*.js` 模块纳入统一构建，并采用 `orbit-core` 的 frontmatter 与属性排序（`PERSONAL_PROPERTY_ORDER`）。
- **新增离线单元测试。** 新增 `test/build-and-core.test.mjs`、`test/board-and-notify.test.mjs` 和 `test/split-explorer.test.mjs`，与可独立运行的 `Obsidian/orbit-core/test/*.test.*` 测试集共同覆盖核心逻辑。

### 修复

- **Markdown 与协议安全过滤。** 基于 `orbit-core/markdown/safe-markdown.js` 新增 `core/safe-markdown.js`，转义嵌套围栏代码块外的原始 HTML，并剥离不安全属性与协议（如 `obsidian://`、`javascript:` 与不安全的 `data:`）。
- **UTF-8 状态体积限制与 Agent 请求桥。** `ReplicatedState`（`orbit-core/storage/account-state.js`）在不要求登录的前提下对中日韩文本按 UTF-8 字节长度执行上限保护，并在只读溢出时停止后台重试。`agent.mjs` 改用加固后的 `orbit-core/node/agent.mjs` 请求桥（`runCli('personal')`）。
- **任务解析、回滚与乐观检查冲突提示。** `core/personal-tasks.js` 准确屏蔽代码围栏并保留换行符，修复新追加任务后接空行时的 `[ \t]*\r?$` 匹配缺陷，增加任务块头冲突校验和 `rankUsed` 活跃清单优先排序，并在 `moveTaskBlocks` 源列表写入失败时回滚新建的季度归档页；Orbit Board 在乐观检查冲突时保留完整格式的提示文本。
- **Board、Notify 与 Split View 的渲染与交互修复。**
  - **Orbit Board：** `renderLanes` 增量复用分组与卡片 DOM 节点，白板连线 SVG 增量更新并在销毁时清理动画帧（`wbCleanup`）。
  - **Orbit Notify：** 在版本计数不变时缓存 `Stats.statsData`，销毁视图时取消 `resize` 动画帧，使用 `MessageChannel` 让出事件循环，在个人版保留 `allowNamed: true` 关键词规则，并修复 `rollingOf` 缺少 `Math.round(total)` 导致与 `scoreOf(...).score` 不一致的问题。
  - **Orbit Split View：** `relinkMoved` 安全跳过多反引号代码围栏、行内代码、数学公式与注释；归档优先使用 `vault.rename` 并将批量并发上限控制为 8；增量更新 `paneFolders` 与文件缓存；在 `styles.css` 中补全筛选按钮激活态样式并精确限定统一视图隐藏标签页后的拖拽条选择器；补全 `./constants` 导入；在无界面环境下保护 `Notice` 与 `window` 调用；支持审阅列表 `End` 键分页及历史列表增量刷新。

### 说明

- 已通过语法检查（`npm run check`）、确定性构建校验（`build.mjs --check`）、个人版单元测试（`test/*.test.mjs`）、共享层 `orbit-core` 测试（`Obsidian/orbit-core/test/*.test.*`）和仓库发布策略检查（`scripts/release-policy`）。`0.0.5` 尚未在本轮完成隔离 Obsidian 桌面实机回归。

## 0.0.4 — 2026-11-14

个人动态增加了第二个视图：库的统计面板，在你自己的设备上统计。

### 新增

- **个人动态里的统计。** 工具栏开头的切换（**动态 | 统计**）显示近 7 天、30 天、90 天或 1 年的组件面板：你写的字数、你改动的页面、改动次数、外部写入的字数、完成的任务和审阅，每项都附与上一期相比的变化；过去一年的活跃热力图；某项指标的趋势；关联文件夹；活跃文件夹；关键词；活跃时段；写作来源（我和外部）；仓库概览；活跃度算法；以及每日明细。点击某一天即可聚焦这一天。鼠标指针在组件上时，滚轮也能滚动面板。
- **活跃度**（0–100）：写作 40、外部 10、审阅 15、任务 20、节奏 15 分，各自对照公开的每周参考值和每日上限。面板会用本期的数字展示计算公式，并说明活跃度反映投入的多少，不代表工作的质量。
- **自己的面板。** **编辑布局** 可以重新排列、调整大小和移除组件；**添加组件** 把它们加回来，**恢复默认** 回到最初的面板。组件的菜单可以选择指标、把数字显示为表格，每日明细还可以复制为 CSV。这些选择只保存在这台设备上。
- **按行计算字数。** Orbit Notify 现在按笔记各行的可见文字，比较每次改动前后的笔记，计算这次改动增删的字数。在编辑器里打开的笔记和最近改动或打开的 64 篇笔记，只计算改变的字（改一个词就是一个词；加粗、链接、勾选任务框和重新编号列表都不计字数）；其他笔记按改动的整行计算；绘图不计字数。计数按天保存在动态日志旁边（`stats/<YYYY-MM>.json`，当前月份和它之前的 13 个月），连同每天的关键词，从不保存正文。
- **按页面计数的关键词。** 关键词按写到它的页面计数：同一页同一天不管出现多少次都只算一次，页面名称里的词也算作这一页的。只有页面名称里有它、或者至少三个不同页面的正文里有它的词才会显示，所以一篇长文或导入的文件自己的内容不会出现；泛用词（比如“可以”“问题”）、数字、版本号和文件名里的编号都不计入。组件的 ⓘ 说明了这条规则。
- Agent 请求 `notify.stats` 返回近 7、30、90 或 365 天的统计。

### 修复

- **启动时的个人动态。** Obsidian 启动时如果个人动态是当前标签页，它会显示“Obsidian 载入仓库后，改动记录才会开始。”，直到你点击刷新才恢复（0.0.3 也是如此）。现在它先显示正在加载，然后显示列表或统计面板，面板从此也会跟着新的数字更新。
- **刚输入完就退出。** 开着 Orbit Notify 时，如果在编辑器保存刚输入的内容之前退出 Obsidian，窗口会关闭，但 Obsidian 在 macOS 上仍在运行（0.0.3 也是如此）。现在 Obsidian 会立即退出，最后输入的字在个人动态和统计里仍然算作你写的。

### 说明

- 数字按设备统计，你各台设备的数字不会相加。活跃度只计算有真实字数的日子，即一台设备上统计第一次运行之后的日子。更早的日子没有字数：有日志记录的日子来自动态日志，再往前的日子来自笔记的文件时间，只有后者在每日明细里标上 ≈；热力图按改动的页面数显示这些日子。由文件时间估算的日子不计入任何数字和与上一期的比较，也不计入活跃文件夹、活跃时段、关联文件夹和关键词。
- 面板和组件与 Orbit Collab 的统计面板是同一套代码，配上 Orbit Personal 自己的模型：没有排名，也没有可以切换的查看对象。

## 0.0.3 — 2026-11-13

Orbit Personal 增加了第五个插件 Orbit PDF：导出的 PDF 与屏幕上的笔记外观一致，并保留中文。

### 亮点

- **Orbit PDF。** 笔记菜单、“文件”菜单和命令列表里的 **导出为 PDF** 现在打开 Orbit PDF。它用你的主题、CSS 片段和字体，按阅读视图的版式渲染笔记，并在保存之前把最终的 PDF 显示在选项旁边。
- **中文、日文和韩文保留在文件里。** 在 macOS 上，Obsidian 自带的导出可能丢失这些文字，因为应用用一种隐藏的系统字体显示它们，而 PDF 无法保存这种字体。Orbit PDF 在每个字体列表后面补上公开的字体。

### 新增

- 导出对话框：预览就是结果，每次修改后重新生成；页码范围可以输入（`2-5, 8`），也可以在预览里单击页面来设置；纸张有 A3 到 A5、B5、Letter、Legal、Tabloid、自定义大小和单张长页；页边距；缩放比例，或与笔记视图相同的换行。
- 页眉和页脚各有三个位置：不显示、笔记标题、日期、页码、页码和总页数，或你自己的文字。
- 由标题生成书签，链接在 PDF 内可用，指向其他笔记的链接在 Obsidian 中打开。
- 在标题或分隔线处分页；图片、表格和代码块不跨页；过宽的表格和公式缩小到页面之内。
- 笔记属性、展开已折叠的标注、浅色或深色页面，以及正文字体和中文、日文、韩文的字体。
- 文件列表菜单里的 **导出为 PDF…**，可用于一篇笔记、一组选中的笔记和一个文件夹：合并为一个 PDF，或每篇笔记一个 PDF。
- 插件上的 `exportFile()`，供脚本使用。

### 变更

- 安装器和发布包现在包含五个插件。`--enable` 会把 Orbit PDF 和其他插件一起启用。

### 说明

- Orbit PDF 使用 Obsidian 自带导出的隐藏窗口和打印请求。它们不属于 Obsidian 公开的插件接口。Obsidian 1.15.1 改变了打开这种窗口的方式，Orbit PDF 两种方式都支持。
- 已在 macOS 上隔离的 Obsidian 1.15.1 和合成库里检查；同一份代码在加入 Orbit Personal 之前在 Obsidian 1.15.0 上运行过。Windows 和 Linux 没有检查。

## 0.0.2 — 2026-11-13

Orbit Personal 的每个部分都改成只给一个人用：任何地方都不出现人名，在库里保存的内容都在 `Orbit/` 这一个文件夹里。

### 亮点

- **任何地方都没有“人”。** 任务没有负责人、所有者和创建者；审阅没有审阅人名单；通知没有发送者；动态视图没有名单。“与我相关”筛选、`@` 处理和其他多人共用的痕迹，都从界面、插件写入的文件和 Agent 请求里去掉了。
- **只有一个文件夹：`Orbit/`。** 你的任务清单是 `Orbit/任务.md`；只给插件读的数据在 `Orbit/data/`。不再使用 `Collaboration/` 和 `<名字> (@me)/` 文件夹。
- **自己的源码。** Orbit Personal 不再用补丁从 Orbit Collab 的快照构建。它有自己的 `core/` 和 `plugins/`，规则写在 `docs/design.md` 里。

### 变更

- 记录服务的插件 ID 改为 `orbit-personal`（原来是 `orbit-identity`）。四个插件都使用 Orbit Personal 的版本号。
- 存储：`Orbit/store.json` 标明存储位置；`Orbit/data/` 保存扫描范围、任务改动记录（`history/<YYYY-MM>/<设备>.jsonl`）、Split View 的历史（`explorer/`）和按设备保存的状态文件（`state/<名称>--<设备>.json`）。每台设备只写带有自己设备 ID 的文件。诊断只留在本设备，放在记录服务的插件文件夹里。
- 任务：一个任务有标题、描述、状态、优先级、截止日期、标签、项目、周期、父任务、相关任务、前置任务和关联文档，除此之外没有别的字段。任务清单按属性 `orbit_kind: tasks` 查找。任务改动记录只记改了什么，不记是谁改的。
- Board：只有「任务」和「审阅」两个标签页。原来按人筛选的一排按钮换成一个开关：**笔记中的复选框**。没有负责人、所有者和权限的字段、列、分组和筛选；没有关联决策、讨论和共享视图。
- 审阅：页面属性里有 `status: review` 时等待审阅；`orbit_review` 表示进行到哪一步（`pending`、`changes-requested`、`revised`、`approved`），`orbit_reviewed` 记录通过的日期。每一步只改这几个属性。不再需要 `orbit_reviewers` 和 `origin` 属性。
- Notify：面板有「待办」和「通知」两个标签页。动态视图直接读取改动日志，显示「我」和「外部」两种来源，没有名单。保存的状态里没有账号。
- Split View：没有维护者、访问规则和成员文件夹；审阅列表里有「批准」和「需修改」按钮。
- Agent 请求：新增 `review.get`、`review.approve`、`review.changes`、`scope.get` 和 `scope.set`；`task.link` 和 `task.unlink` 的参数是任务和文档路径。与人、决策、评论和共享设置有关的请求都已去掉。
- 笔记里超过 300 个字符的复选框只能在笔记里改名：在 Board 里改名不会再截掉这一行的结尾。标题没有变化的改名不会动这一行。
- 当启动因扫描上限或无法使用的扫描范围文件而停下时，仍然可以在 Board 里或由 Agent 设置扫描范围；设置后启动继续。
- 任务改动记录保留 24 个月；每台设备只删除自己的旧文件。
- Notify 把“哪些横幅已发送”和 Agent 发来的通知保存在本设备的文件里（插件文件夹下的 `delivery/<设备>.json`）。它的 `data.json` 只保存设置，所以同步工具在设备之间同步这个文件时，不会再用一台设备的通知覆盖另一台的。
- 归档一条待办只归档这一条：任务换了新的截止日期，或页面再次等待审阅时，会生成新的待办。
- 扫描时跳过 `Orbit/`、隐藏文件夹和在 Obsidian 里排除的文件。不再按名称跳过名为 `archive` 或 `private` 的文件夹，也不再跳过固定的那几个顶层文件夹。
- `install.mjs`：去掉 `--tasks`（任务清单是 `Orbit/任务.md`）；`--exclude` 写入扫描范围；库里有不是 Orbit 创建的 `Orbit` 文件夹时拒绝安装。
- 界面文字里出现禁用词（team、member、assignee、owner、author、mention、permission、decision、vote、comment 及其中文说法）时，`build.mjs` 拒绝构建。

### 从 0.0.1 升级

- 安装脚本用 `orbit-personal` 替换插件文件夹 `orbit-identity`，并带上语言、提醒、正文宽度设置和已排除的文件夹。
- 插件第一次启动时，把任务移到 `Orbit/任务.md` 和季度页（不带记录人名的字段），把 Split View 的历史移到 `Orbit/data/explorer/`，把导出的画布移到 `Orbit/画布/`（并改写成不提任何人、指向任务当前位置的形式）。旧任务文档按它们自己的属性查找，被移动过或旧存储损坏时也能找到。
- 使用 Obsidian Sync 时，设备在创建存储或移动旧记录之前最多等 Sync 一分钟，第一次启动时总会等待，这样它收到的是另一台设备的结果，而不是重复一遍。
- 旧版本的文件夹如果还有你自己的文件，并且位于 `Orbit/` 里面，会被移到库的顶层，其中的笔记可以重新被读取。`Collaboration/` 和旧任务文件夹里由 Orbit 创建的文件移到库里的 `.trash` 文件夹，只含 Orbit 文件的文件夹整个移走；你自己放进去的文件留在原处。
- 0.0.1 的已读标记和稍后提醒不会带过来。第一次启动时已经存在的待办视为已知，升级不会弹出横幅。
- 0.0.1 留下的个人动态标签页会变成新的个人动态标签页。

### 移除

- 文件和界面里的固定账号 `me`、对 `@` 的解析、选人控件和头像。
- 决策、评论、讨论、帖子、团队设置、设备就绪状态、文件夹负责人、成员文件夹、版本更新提示，以及所有读取 Git 的代码。
- `upstream/`、`upstream.json`、`patches.mjs`、`edition.mjs` 和 `vendor.mjs`。

### 说明

- 在 macOS 上隔离的 Obsidian 1.15.0 里，用先运行过已发布的 0.0.1 的合成库检查：两次完整运行（0.0.1、安装脚本升级、本版本的首次启动和重启），以及一次只检查设置页的短启动。Windows、Linux、移动端，以及多台设备配合真实同步服务的情况未检查。
- 发布前的一次独立审阅发现十处缺陷，本版本已全部修复。

## 0.0.1 — 2026-11-13

首个版本：给个人 Obsidian 库用的 Orbit 套件，基于 Orbit Collab 0.1.0-dev.6 构建。

### 亮点

- **给一个人用的四个插件。** Orbit Board（任务和审阅）、Orbit Notify（待办、到期横幅、Agent 通知）、Orbit Split View（文件列表分成 Human 和 Agent 两部分），以及它们背后的记录服务，显示为 Orbit Personal。
- **没有身份系统，也不用 Git。** 一个固定的本地账号 `me`。库不必是仓库，任何插件都无法启动进程。
- **个人动态。** 动态视图列出自上次查看以来库内的改动，数据来自保存在本机的改动日志：你自己的修改显示为「我」，其余（Agent、同步、Obsidian 关闭期间的修改）显示为「外部」。

### 新增

- `build.mjs` 用未经改动的上游源码快照（`upstream/`，记录在 `upstream.json`）和 `patches.mjs` 里的精确文本补丁构建四个插件；补丁不再匹配、某个包含有 `child_process`、或某条用词替换不再对应上游文本时，构建停止。
- `vendor.mjs` 从 `orbit-collab` 分支的一个提交复制上游快照，并用 SHA-256 验证。
- `install.mjs` 把插件安装到库里，保留所有 `data.json`，在没有记录库的库里把记录库标记在 `Collaboration/`，并可通过选项指定任务文件夹、项目文件夹和排除的文件夹。
- Orbit Notify 的改动日志（`src/local-history.js`）：Obsidian 运行时看到的改动，以及启动时把库和上次记录的状态比较得出的改动，按设备分文件夹保留 120 天，不含文字。Obsidian 退出时会写入尚未落盘的批次。
- 库设置了 Obsidian Sync 时，记录服务在一台设备首次启动时先等 Sync 没有待下载的文件，再登记账号并创建任务文件夹。
- Agent 请求桥 `agent.mjs` 原样随构建提供。

### 相对 Orbit Collab 的变更

- 扫描笔记时只读取复选框任务：`@名字` 不是提及，`#decision` 标签不是决策请求。
- 笔记不会被添加作者属性；文档优先级和权限控件、文件夹负责人、提及选择器和入门指南都不包含。
- 看板只有「任务」和「审阅」标签页。任务对话框不显示讨论、关联决策和编辑权限。
- 对个人任务清单里即将到期和已逾期的任务，即使没有负责人，Notify 也会生成待办；没有截止日期的任务不生成待办。收件箱只列出任务、审阅和通知。
- 新库从首次启动起就把记录保存在 `Collaboration/`（记录库结构 2）；任务文件夹默认创建在 `Orbit/` 下。
- Split View 的每个窗格一开始显示它的全部文件夹，改动历史保留 24 个月，没有「负责人与权限」菜单项。

### 修复

- 在 Obsidian 1.15 上，Split View 能删除清空后的旧历史文件夹；这个版本的 Obsidian 拒绝非递归地删除文件夹（上游构建会在每次启动时记录一条错误）。

### 说明

- 一个库要么运行 Orbit Personal，要么运行 Orbit Collab：插件 ID 相同，库里有 Orbit Sync、Orbit Decisions、Orbit Comments 或 Orbit Projects 时安装脚本会拒绝安装。
- 在 macOS 上隔离的 Obsidian 1.15.0 里用合成库检查过一次；Windows、Linux 和移动端未检查。
