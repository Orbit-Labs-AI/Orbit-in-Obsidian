# 更新日志

[English](./CHANGELOG.md) | 简体中文

Orbit in Obsidian 个人效率版的所有重要变更都记录在这里。版本规则见仓库的[发布流程](../../docs/releases.zh-CN.md)。

更早的版本：[0.0.1 至 0.0.8](CHANGELOG-0.0.zh-CN.md)。0.1.0 之前，本产品名为 Orbit Collab，其个人效率版名为 Orbit Personal。

## Unreleased

### 变更

- **仓库**：拉取请求、更新日志、发布说明、议题表单和文档都先写英文，再给出完整的中文。`AGENTS.md`、`CONTRIBUTING.md` 和 `docs/releases.md` 旁边都有中文版。

## 0.0.11 — 2026-12-08

Orbit in Obsidian 个人效率版 0.0.11 可以复制评论中的一段文字或整条评论的 Markdown，Agent 适配器也能安全地重试回复；同时修复了在历史中定位评论、评论存储、窄侧栏中的页面审阅标题、Diagrams 复制嵌入图片、Split View 的收起按钮和结构选择的问题。

### 新增

- **Orbit in Obsidian 个人效率版**（`orbit-personal`）、**Orbit Notify**（`orbit-notify`）：可以拖选评论文字复制其中一段；在页边卡片、讨论串或通知中点 **复制评论**，可复制整条评论或回复的原始 Markdown。
- **Orbit in Obsidian 个人效率版**（`orbit-personal`）：`comment.reply` 可以带上小写 UUIDv4 格式的 `requestId` 以及 `expectedTopicHeads` 和 `expectedSourceHash`，Agent 适配器在同一设备上重试回复时不会重复写入，也不会记到别的 Agent 名下；同一 ID 换了署名、正文或回复对象会返回 `CONFLICT`。

### 修复

- **Orbit Split View**（`orbit-split-explorer`）：栏头最左侧隐藏的收起按钮不再占位，文件夹图标从边缘开始排列；指针靠近栏头左边缘或键盘聚焦时它仍会出现。
- **Orbit in Obsidian 个人效率版**（`orbit-personal`）：结构选择中，在列表唯一的一项上按 ← 会直接扩到所在章节；以前会先选中只含这一项的列表，行范围完全相同，看起来像没有扩大。
- **Orbit in Obsidian 个人效率版**（`orbit-personal`）：定位评论时跳过读不到正文的历史快照，末尾快照无法读取时不再反复定位同一条评论、拖慢编辑器。
- **Orbit Notify**（`orbit-notify`）：窄侧栏中的页面审阅标题和文件夹路径会完整换行，没有空格的长文件名也一样。
- **Orbit in Obsidian 个人效率版**（`orbit-personal`）：评论存储不再把月份文件夹或写入中的临时文件当作无法读取的评论文件搁置，被删除的搁置文件也会移出列表。
- **Orbit Diagrams**（`orbit-diagrams`）：右键点击笔记内嵌入的非 PNG/JPEG 图片（SVG、WebP、GIF、AVIF、BMP、TIFF）并选择“复制图片”时，经共享模块 `orbit-core/ui/image-clipboard.js` 离屏 2× 栅格化为合法 PNG 再写入剪贴板，修复 Obsidian 1.15 弹出“Unable to copy to your clipboard”的问题；Mermaid、Pele 与热力图图表的悬停工具栏和全尺寸弹窗同步新增一键复制 2× 高清 PNG 按钮。

## 0.0.10 — 2026-12-04

Orbit in Obsidian 个人效率版扩展为八个插件（六个离线核心插件 + 两个可选网络插件），同时将原有五个核心插件的源码体积缩减超过 40%：引入结构化 JSONL 任务库与内联详情栏、单人选择记录（Choice Log）、免 Git 的文档生命周期与附件自动登记、离线图表、可独立运行的 Orbit PDF，以及可选的个人项目面板与链接卡片——所有数据仍统一保存在单个 `Orbit/` 目录中，不包含任何账号或多人概念。

### 亮点

- **结构化任务库与主从详情看板**：新任务按设备写入 `Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl`（旧版 `Orbit/任务.md` 自动无损迁移一次）；Board 新增任务内联详情栏、**选择记录** 标签页、**评论** 标签页及跨插件路由跳转。
- **选择记录（Choice Log）**：在 `Orbit/data/choices/<uuid>.json` 记录个人选型、备选方案、权衡结论与回看提醒日期，支持通过 ` ```orbit-choice ` 代码块嵌入笔记，并在 Board 与 Notify 中跟踪到期回看。
- **文档生命周期与附件自动登记**：归档或恢复笔记前预览反向链接、关联任务与附件影响（不依赖 Git），自动维护 `Orbit/data/attachments.json` 并支持孤立附件清理。
- **六个离线核心 + 两个可选网络插件**：离线核心新增 `orbit-diagrams`（Pele 与 Obsidian 内置 Mermaid 渲染，零 UI Kit 样式开销）；可选网络插件 `orbit-projects`（基于 `Orbit/projects.json` 与 `Orbit/data/publications/` 的 GitHub Issue/PR 管理与脱敏发布）和 `orbit-tweet-card`（链接卡片，保留 Fake-IP `198.18.0.0/15` 防护与零 UI Kit 样式开销）可通过 `install.mjs --with-network` 按需安装。
- **独立运行的 Orbit PDF**：即使未启用 Orbit in Obsidian 个人效率版，Orbit PDF 也可独立导出 PDF，自动跟随 Obsidian 界面语言。

### 新增

- **Orbit in Obsidian 个人效率版**：结构化任务库（`Orbit/data/tasks/`）、选择记录（`Orbit/data/choices/`）、文档生命周期与附件自动登记（`Orbit/data/attachments.json`、`Orbit/data/doc-meta.json`）、共享路由 `OrbitRouter`（`app[Symbol.for("orbit.shared.v1")].router`），以及扩展的 Agent 请求操作（`choice.*`、`lifecycle.*`、`document.*`、`comment.query`、`comment.capture`、`comment.add`、`comment.edit`、`comment.resolve`、`comment.reattach`、`comment.open`）。
- **Orbit Diagrams**（`orbit-diagrams`）：在阅读视图与实时预览中离线渲染 Mermaid 与 Pele 图表，不携带任何 UI Kit 样式。
- **Orbit Projects**（`orbit-projects`，可选 `--with-network`）：个人项目工作区，配置保存在 `Orbit/projects.json`，支持查看 GitHub Issue/PR 与行内 diff、在 `Orbit/data/publications/` 生成脱敏发布记录，并接入 Notify 收件箱。
- **Orbit Cards**（`orbit-tweet-card`，可选 `--with-network`）：将 X/Twitter 与网页链接渲染为本地缓存卡片，严格拦截内网与 Fake-IP 地址，零 UI Kit 样式开销。
- **Orbit Notify**：提供 `registerProvider` / `ProvidedRows` 扩展接口（接入选择记录回看提醒与可选项目提醒）、异步缓冲的活动日志与统计写入、行签名差异更新及按标签页惰性加载。

### 修复

- **历史与评论**：隔离不同笔记共享提交 SHA 时的历史文本缓存键（`path\0id`，`BUG-280`）；修复 `GitSource.follow()` 在仓库定位完成前跳过 HEAD 监听的问题（`BUG-281`）；打通 `CommentInterface` 刷新与跳转的历史跟踪锚点（`BUG-282`）；修复文件恢复的 UTF-8 字节上限判断与 Obsidian Sync 循环 `relatedpath` 终止条件（`BUG-300`）；消除切换语言时重复注册 `file-menu` 与重复触发 `orbit-personal:loaded`（`BUG-283`、`BUG-297`）。
- **任务、审阅与 Markdown**：修复本地时区日期计算与 `YYYY-MM-DD` 截止日期严格校验（`BUG-295`）；串行化 `WorkspaceService` 写入与销毁清理（`BUG-293`）；审阅状态先写属性再发提醒（`BUG-294`）；消除 `safe-markdown.js` 重复 HTML 转义（`BUG-301`）；修复个人库中 `Private/` 与 `Archive/` 路径误拦截（`BUG-101`、`BUG-291`）；补全 `Orbit/README.md` 目录说明（`BUG-296`）。
- **Board、Notify、Split View、PDF 与扩展插件**：两轮审计与实机隐藏 E2E 累计修复 68 项问题：消除 Notify 异常 HTML 解析的 ReDoS 风险（`BUG-279`）；修复统计待审阅计数过期（`BUG-285`）、Board 审阅列表移除残留（`BUG-284`）、Notify 评论跳转成功后再标已读（`BUG-290`）、`reveal.js` 与 `reviews-panel.js` 定时器/样式泄漏（`BUG-299`）、PDF 开放页码范围 `"3-"`（`BUG-286`）、PDF 样式缓存失效（`BUG-287`）、PDF `/tmp` 预览关闭竞态（`BUG-288`）、PDF 弹出窗口 DOM 与语言同步（`BUG-298`）、OC-25 独立运行 PDF（`BUG-302`）、Split View 审阅/就绪/布局/命令修复（`BUG-292`）、惰性多语言词库加载（`BUG-289`）、`ensureFolder`/`plainTitle` 去重（`BUG-304`）、`install.mjs` 允许个人版 `orbit-projects`（`BUG-305`）、README 仓库克隆路径（`BUG-303`），以及任务库 UUIDv4/CRLF/并发、选择记录实时代码块、文档生命周期 `vault.rename` 归档与附件登记、通知选择提醒与评论无障碍行、PDF 打印就绪与取消、图表 SVG ID 隔离、项目面板 XSS 与安全渲染、链接卡片 IPv6/DNS 重绑定 SSRF 与缓存保护等第二轮及实机 E2E 专项加固。

## 0.0.9 — 2026-12-04

你的笔记有了评论和历史：你和你的 Agent 可以在任意段落上评论，每篇笔记都在评论栏中显示它的评论，并有一个按钮打开它的历史；历史页面列出 Git、Obsidian Sync 和文件恢复保存的每个版本。新库会打开一次简短的新手指南。

### 亮点

- **评论**：选中一段内容，或用结构模式选择整个段落、列表、代码块、表格、公式或图片，在旁边的评论栏中写下评论。在评论中回复、编辑、解决、重新打开和删除；评论侧栏列出一篇笔记的评论，并可筛选。
- **历史**：**查看这篇笔记的历史** 把 Git、Obsidian Sync 和文件恢复保存的版本排在一条时间线上，对比与 Orbit in Obsidian 团队协作版的修改记录一样详细。
- **Agent**：Agent 可以通过请求通道代你评论、回复、解决和重新打开；它们的评论带有 @Harness/Model 和 @Agent 标签，你的评论显示“你”。

### 新增

- **Orbit in Obsidian 个人效率版**：笔记评论，每次改动一个文件，保存在 `Orbit/data/comments/` 下，所以你的两台设备不会写同一个文件。在 Obsidian 中重命名或移动笔记时，评论会跟随笔记。放进回收站的笔记，或被 Git、Obsidian Sync 移走又带回的笔记，都会保留它的评论，即使它回到归档之前的位置也一样。命令：**评论选中的文字**（Mod+Shift+M）、**评论一个结构**（Mod+Shift+K）、**评论当前文档**、**在侧栏中查看评论** 和 **展开或收起页边评论**。
- **Orbit in Obsidian 个人效率版**：每篇笔记都有评论栏，顶部有两个页面按钮：这篇笔记的评论和它的历史；窄窗格中评论栏收起为这两个按钮。
- **Orbit in Obsidian 个人效率版**：笔记的历史页面：Git 提交（重命名前后都算）和尚未提交的改动、Obsidian Sync 的版本、文件恢复的快照，排在一条时间线上，每个版本标出来源并可按来源筛选。没有任何版本的笔记会说明怎样才能有历史。可以从笔记菜单、文件列表菜单或命令列表打开。
- **Orbit in Obsidian 个人效率版**：Orbit in Obsidian 个人效率版第一次在库里启动时打开新手指南：已安装的插件和你的第一步。升级时不会打扰你；**打开新手指南** 命令和设置中的 **新手指南** 可以再次打开它。
- **Notify**：新增 **评论** 分页，列出 Agent 在你笔记上写的评论和回复，未读的在前，并显示所选内容及位置；**回复** 以你的身份回答，**解决** 解决评论，点击一行会打开笔记并选中那段内容。
- **Orbit in Obsidian 个人效率版**：结构选择可以把多个块组合成一条评论：Shift 点击、拖选或 Shift 加方向键添加块，左方向键选中外层的列表、标注块或章节，点击不再结束选择。
- **Orbit in Obsidian 个人效率版**：左侧功能区新增一个按钮，打开并聚焦评论侧栏；Notify 的铃铛按钮现在也会聚焦它的页面。
- **Orbit in Obsidian 个人效率版**：右侧栏默认包含 Notify 和评论侧栏，每台设备只添加一次；反向链接、出链和大纲不再在每次启动时回来，你主动打开的会保留。
- **Orbit in Obsidian 个人效率版**：评论卡片中的引用按笔记当前的文字渲染，表格保留表头，标注块保留标题，图片也会显示；长引用点击、按 Enter 或空格，或点 **展开完整内容**，就在原处展开全文，超过 4000 字也能看全。
- **Orbit in Obsidian 个人效率版**：评论会沿着笔记在 Git、Obsidian Sync 和文件恢复中的历史跟踪它的段落：段落被改写后评论仍留在原处，所选文字被整个改写时评论改为覆盖它所在的整个块，并由一个标签显示 **评论后已改动** 或 **跟踪已结束**；**查看改动** 对比评论时与现在的段落，**查看此后的修改记录** 从评论所在的版本打开笔记的历史页面。

### 变更

- **Orbit in Obsidian 个人效率版**：安装程序仍会拒绝装有 Orbit in Obsidian 团队协作版的 Orbit Comments 的库，尽管 Orbit in Obsidian 个人效率版现在有自己的评论。
- **Orbit Split View**：打开对话框、菜单或建议列表时，栏与栏之间的分隔条和栏标记会退出 Tab 顺序，Tab 只在对话框内移动。在只显示另一个文件夹的栏中定位某一项时，会切换该栏并显示这一项。
- **Board**：在 **新建任务** 中，子任务行的 **添加** 在输入标题之前不再是 Tab 停留点；在标题中按 Enter 同样可以添加。
- **Notify**：在 **评论** 分页中，回复下方的 **发送** 要等写了内容后才可用。
- **Board、Notify、PDF**：放不下全部标签的标签行，点箭头会翻到下一个隐藏的标签。
- **Orbit in Obsidian 个人效率版**：结构框在页面滚动、静止、调整大小或拆分窗格时保持不动，与文字保持距离，边框细、底色柔和；每次选中结构后都会出现评论按钮，嵌入的笔记和第三层列表项都可以作为一个结构选中，已评论结构的竖条位于文字旁边。
- **Orbit in Obsidian 个人效率版**：评论侧栏顶部改为两行：笔记标题一行，下面一行是状态筛选、**我的**、**智能体**、**已脱离** 三个开关和就地展开的搜索；侧栏较窄时三个开关收进 ⋯ 菜单。
- **Orbit in Obsidian 个人效率版**：打开评论侧栏时，笔记的历史和评论两个页面按钮在指针靠近时保持原位，这时评论按钮会打开侧栏。
- **Orbit in Obsidian 个人效率版**：被评论的段落被删除，或在没有历史的笔记中被改写后，评论显示为已脱离并保留原段落，不再被放到附近无关的文字上；所在笔记已不存在的评论串可以打开，显示保存的段落并说明笔记已不存在。
- **Orbit Split View**：收起栏的按钮默认隐藏，指针靠近栏头左侧或键盘聚焦时才出现，已收起的栏始终显示它。
- **面向开发者与 Agent**：新增请求 `comment.threads`、`comment.thread`、`comment.select`、`comment.post`、`comment.reply` 和 `comment.state`，参数、返回和错误代码与 Orbit in Obsidian 团队协作版相同；写入时要写明 Agent（`{"harness", "model"}`），改动要带上读到的 `expectedHeads`。评论记录使用 Orbit in Obsidian 团队协作版的统一格式（每条记录都有写作者、出处和范围）。
- **面向开发者与 Agent**：Orbit in Obsidian 个人效率版只为读取笔记的历史启动一个程序：`git`，且只用读取命令；构建时会拒绝其他任何模块或插件包提到 `child_process`。评论界面来自共享的 `orbit-core/comments`，并配有个人版适配器；插件包恰好包含 `docs/design.md` 列出的共享模块。
- **面向开发者与 Agent**：`comment.threads` 的 `path` 写的是笔记以前的路径（重命名或归档移动之前）时，也能找到它的评论，返回的是笔记当前的路径。
- **面向开发者与 Agent**：共享核心从 Orbit in Obsidian 团队协作版合并后的代码树同步。离线测试从 64 个增加到 105 个，`e2e/` 中的隐藏端到端场景覆盖历史页面、评论、新手指南、评论栏、评论线程和从 0.0.8 升级。
- **面向开发者与 Agent**：事件 `orbit-comments:open-thread`（参数 `{ topicId, path }`）会打开笔记中的讨论，并在评论侧栏中显示它的卡片；共享核心与 `orbit-collab` 9df24a1f（Orbit in Obsidian 团队协作版 0.1.0-dev.19）相同，`orbit-core/collab/identities.js` 加入 `docs/design.md` 列出的共享模块。
- **面向开发者与 Agent**：`comment.thread` 和 `comment.threads` 在 `anchor.follow` 中给出跟踪结果（`state`、`rule`、`since`、`changed`、`widened`）；Orbit in Obsidian 个人效率版用自己的历史为共享接口 `registerHistorySource` 提供版本（`plugins/orbit-personal/src/history-source.js` 中的 `historyVersionSource`），共享的跟踪程序从每台设备为每条评论保存的检查点开始，每次最多读取 32 个版本；隐藏场景 `follow` 检查跨两个 Git 版本改写的段落。

### 说明

- **从 0.0.8 升级**：用这个版本的 `install.mjs` 覆盖安装 0.0.8。你的任务、审阅、待办、Split View 状态和设置保持不变，存储布局不变，`Orbit/` 下的文件不会被改写。之后仍可退回 0.0.8，它会忽略 `Orbit/data/comments/`。
- 每篇笔记都可以评论，归档和私人文件夹中的笔记也可以；只有 `Orbit/` 下 Orbit 自己的文件不能评论。
- Obsidian Sync 的版本通过 Obsidian 自己的 Sync 插件读取，这个接口不是公开接口；它针对 Obsidian 1.15 检查过，没有用真实的 Sync 账号检查。
