# Orbit in Obsidian 仓库 Agent 指南

[English](AGENTS.md) | 简体中文

在 `Orbit-Labs-AI/Orbit-in-Obsidian` 中，只做分配给你的修改。编辑前和提交前都要查看 `git status`，尤其是共用检出目录时。保留已有提交和无关修改。切换分支前先保存自己的工作，不要提交或丢弃别人的修改。

## 产品与架构边界

- 插件只有一个，目录为 `Obsidian/orbit/`。保持插件 ID `orbit`、包目录和记录文件名不变。清单记录版本号和最低 Obsidian 版本（`1.15.0`）。显示名称只在 `Obsidian/orbit/src/kernel/brand.ts` 的 `PRODUCT_NAME` 中定义。本地检出目录名为 `Orbit in Obsidian`，保留空格。
- 根据空间记录和声明的生效条件决定显示哪些内容。个人空间只显示本人及其 Agent，不显示同事名单、任务分配控件或团队登录提示。不要另做插件、单独的版本或独立安装器。
- 遵循[代码架构](docs/architecture.zh-CN.md)和 `Obsidian/orbit/scripts/policy.ts` 的规定。模块不能导入其他模块目录中的文件。需要复用的逻辑放在契约、共享纯函数、界面组件或已声明的扩展点中。模块之间只通过声明的操作、事件、信号、设置、记录集合和扩展点配合。
- 运行时模块要在 `src/modules/index.ts` 中注册，不能只写 `features.ts`。可选的使用数据模块在 `src/modules/usage.ts` 中注册。修改导入后运行 `npm run check:boundaries`。
- Node.js 内置模块、子进程和 Electron 接口只能放在 `src/platform/desktop/` 中，由 `src/platform/` 动态加载。运行 `npm run typecheck`，其中包括移动端检查。只有规则列出的读取器才能直接调用 `vault.read`、`vault.cachedRead`、`vault.readBinary`、`vault.adapter.read` 或 `vault.adapter.readBinary`。
- 使用严格 TypeScript，语法须允许 Node.js 直接剥离类型。标识符用英文，相对导入带 `.ts` 扩展名。优先复用类型安全的组件。用类型、测试标题、静态检查或运行时检查表达规则。只有算法或不变量难以从代码中读懂时才写简短注释。
- 迁移行为时一并迁移测试，在同一次修改中删除被替换的代码。不要保留并行实现、桩代码或新旧切换开关，不编造数据，不用兼容处理掩盖失败，不放宽检查。
- 为早期团队开发版和最后一个个人版保留一次性迁移读取器，不恢复新旧版本同时写入的机制。除非负责迁移或旧版构建，否则不要改动 `orbit-collab-core`、`orbit-personal`、`orbit-board` 等旧包和 `Obsidian/orbit-core/build/install-lib.mjs` 等共用迁移代码。

## 语言、界面文案与双语文件

文件名、消息键、提交信息、拉取请求标题、标签、议题和 Agent 之间的沟通使用英文。面向用户的文案就近写在代码中，格式为 `{ en: "...", zh: "..." }`。视图、命令、卡片、示意图和导出弹窗统一使用 `ui.language`。默认跟随 Obsidian，也可选择简体中文或英文。不要在模块内另设语言开关。

遵照[术语表](Obsidian/orbit/registry/words.jsonl)：vault 译为仓库（不用“库”或“知识库”；Git repository 译为 Git 仓库），note 译为笔记，personal workspace 和 team workspace 分别译为个人空间和团队空间，module 和 plugin 分别译为模块和插件，background job 译为后台工作（不用“后台任务”），Word document 译为 Word 文档。产品名用 Orbit in Obsidian 或 Orbit。Orbit Team、Orbit Personal、Orbit Collab、个人版和协作版仅用于介绍历史。

先写英文，再写完整、自然的简体中文，两个文件并排存放，在同一次提交中交付（`<name>.md` 和 `<name>.zh-CN.md`）。不要留下占位文字、俚语或套话。遵循[语言与文档规范](docs/contributing-checks.zh-CN.md#语言与文档规范)和[双语检查规则](Obsidian/orbit/scripts/docs/pairs.ts)：各块类型和顺序一致，每块中的数字（不含链接目标）和行内代码片段分别排序后相同，围栏代码块逐字节相同。Mermaid 图只翻译显示的文字，节点、连线、顺序和数字保持不变。

| 文档 | 维护要求 |
| --- | --- |
| 入口页 | `docs/README.md` 不含团队专用词，不链接团队、维护者或旧版页面。该页与 `docs/team.md`、`docs/maintainers.md` 中的指南索引用 `npm run docs` 生成，不要手工编辑生成区。 |
| Wiki | 覆盖[注册表](Obsidian/orbit/registry/modules.jsonl)中的每个模块，并链接到 `docs/reference/`。逐项对照代码核实操作、命令、设置和平台说明。[Wiki 首页](docs/wiki/README.zh-CN.md)链接的[代码架构](docs/architecture.zh-CN.md)位于 Wiki 目录之外。 |
| 功能与接口 | 行为、命令、设置或 Agent 桥接发生变化时，按[修改内容查找要更新的页面](docs/contributing-checks.zh-CN.md#改动对应要更新的页面)。同步更新 `docs/guide/pages.json` 中的指南归属或设置、相关指南、Wiki 和 README。用 `npm run docs:reference` 重新生成 `docs/reference/`，不要手工编辑。 |
| 项目与发布文档 | 各页的角色、治理规则和平台状态须一致。修改 `MAINTAINERS.md` 只走[治理流程](GOVERNANCE.zh-CN.md)。保持 `#platform-status`、`#manual-installation`、`#usage-data`、`#known-issues-and-what-is-not-ready-yet` 和 `#verification-status` 等锚点不变。 |
| 归档 | 保持 `docs/archive/` 下的历史快照原样。新增或移动材料时更新双语归档索引。现行指南不链接历史快照，也不要重新启用 `docs/human/` 或 `docs/agent/orbit-collab/`。 |

Orbit 自带的八对技能文件保存在 `Obsidian/orbit/skills/`。运行 `Obsidian/orbit/test/docs/skills.test.ts`，检查文件头、`<!-- with: mod -->` 和 `<!-- note: mod -->` 标记、结构和已声明的 ID。指南、Wiki 和技能文件中的点分操作名、命令名和设置名必须已声明。不要编辑 `Obsidian/orbit/skills/obsidian-skills/` 下按 MIT 许可引入的外部技能集。

## 分支、提交与发布

- 从最新的 `origin/next` 创建分支，向 `next` 提交拉取请求，不要以 `orbit-collab` 或 `orbit-personal` 为目标。用 `Refs #N` 关联[开发里程碑中的议题](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)。保留合并提交。不对已推送的历史执行变基、重置、强制推送或修改原提交。合入后删除主题分支。
- 提交时明确指定路径（`git add -- <paths>` 或 `git commit -- <paths>`）。遵循[提交与拉取请求规范](CONTRIBUTING.zh-CN.md)，包括 `Assisted-by: <agent>:<model>` 尾注。提交信息钩子强制检查标题格式；`range BASE HEAD` 对不合规的标题只给出警告。
- 使用[拉取请求模板](.github/pull_request_template.md)，按[持续集成要求](docs/contributing-checks.zh-CN.md#持续集成)依次添加标签。拉取请求和 GitHub Release 正文先放英文，下面附完整简体中文。用户能看到的每项修改在[两份更新日志](docs/releases.zh-CN.md#更新日志)中各记一次。发布说明取自 `docs/release-notes/<version>.md` 及其中文文件。
- [受保护的修改](GOVERNANCE.zh-CN.md#受保护与高风险的修改)须有修复前会失败的测试，并针对分支的最新提交独立审阅并明确批准。Agent 编写的代码由另一模型家族审阅。已有批准不适用于后续提交。
- 遵循[发布流程](docs/releases.zh-CN.md)和[公开前发布门槛](GOVERNANCE.zh-CN.md#公开前发布门槛)。未经 `@yhyfhgs` 明确授权，不合入 `main`，不发布版本，不改变 Git 仓库可见性。提高版本号第一段或第二段的数字，须取得针对具体版本号的书面批准。不得移动、删除或重建已发布的标签。只改治理文件不能触发旧版发布。

## 检查与测试

在 Git 仓库根目录按[开发环境配置说明](CONTRIBUTING.zh-CN.md#从克隆到试用插件)和[验证命令](docs/contributing-checks.zh-CN.md#验证命令)操作。Swarm 工作树已链接依赖时，不要运行 `npm ci` 或 `npm install`，也不要编辑链接进来的包。

- 每项行为修改都要测试。相关测试文件合并运行，例如 `node --test path/one.test.ts path/two.test.ts`。不要对整个 DOM 元素或大型对象断言相等，否则失败时可能输出庞大的对象图。
- 浏览器、多尺寸布局、频繁读写磁盘的 Git 测试和 Obsidian 测试都要隔离运行，使用虚构的测试仓库和独立配置。使用 `Obsidian/orbit/test/e2e/app.ts` 和相关辅助工具。全量测试留到合入后和定时持续集成时运行。
- 发布工具用[发布测试](docs/releases.zh-CN.md#发布检查)验证，持续集成的修改用 `scripts/ci.test.mjs` 验证。提交前运行 `git diff --check`。如实报告实际命令和结果、跳过的测试、基线分支上也会失败的测试及未验证的平台。跳过或未运行的检查不算通过。

## 安全、密钥与许可证

- 使用离线测试数据和本地模拟服务。测试文本时保留非英文样例、Unicode 匹配规则和原始字符串。不要使用真实笔记或付费模型，不要修改真实的 GitHub 仓库，不在个人或生产仓库中测试。不对真实仓库打开 `obsidian://` 链接。不要触碰 `TeamHub`、其他项目或 `~/.codex/worktrees`。只有任务明确要求时才安装插件，其他情况按贡献指南预览安装。
- 将密钥保存在 Obsidian 密钥存储（`app.secretStorage`）或仓库外的程序密钥存储中。不写入仓库文件、Git 跟踪的配置、提示词、日志或同步记录。不提交密钥、`.env` 文件、个人配置、提示词或回答历史、会话日志、构建和测试产物。
- Orbit 采用 MIT 许可证。每次分发都要保留版权和许可声明。修改依赖后检查许可证兼容性，运行 `npm run notices` 和 `npm run check:notices`。只在已有授权范围内改编 Alphainfix 本人编写的代码。把每个改编文件、出处和提交号记入[来源台账](docs/provenance.zh-CN.md)。不得混入未经许可的第三方 copyleft 代码，包括未获批准的 Beaver 包。公开发布前运行 `npm run check:public` 核对台账。
