# Orbit in Obsidian 仓库 Agent 指南

[English](AGENTS.md) | 简体中文

本说明适用于 GitHub 仓库 Orbit in Obsidian（`Orbit-Labs-AI/Orbit-in-Obsidian`）中的所有工作。Orbit 现在以一个插件的形式交付：包目录为 `Obsidian/orbit/`、插件 ID 为 `orbit`、版本号见 `Obsidian/orbit/manifest.json`、最低 Obsidian 版本为 `1.15.0`，同一个安装包同时服务个人空间（本人与 Agent）和团队空间，不再有分开的团队版和个人版。修改必须限制在分配给你的工作范围内，保留已有提交和无关的工作树修改；多人共享检出目录时，只提交你自己的文件路径。

## 产品与架构边界

- 一个插件，两种空间。不要把新功能做成独立插件、独立版本或单独安装器。一个空间是否显示团队概念，由空间记录和声明的生效条件决定，而不是靠换安装包。在个人空间中只显示本人及其 Agent，不出现同事名单、任务分配控件或成员登录提示。
- 分层与允许的导入。源码分层及每层允许的导入方向定义在 `Obsidian/orbit/scripts/policy.ts` 中，并记录在[架构说明](docs/architecture.zh-CN.md)里。修改导入后必须运行 `npm run check:boundaries`。
  - 模块位于 `Obsidian/orbit/src/modules/<module-id>/`，不能直接导入另一个模块目录中的文件。共享逻辑放在 `src/contracts/`、`src/shared/`、`src/ui/` 或已声明的贡献项里。
  - 模块之间只通过已声明的操作、事件与信号、设置、记录集合和贡献项交互。内核规则放在 `src/kernel/`，契约放在 `src/contracts/`，不依赖 DOM 和 Node 的纯函数放在 `src/shared/`，基于 Preact 与 Signals 的界面放在 `src/ui/`，后台工作线程（包括基于 Pi Durable 的 AlphainO）放在 `src/workers/`。
  - 运行时注册表是 `src/modules/index.ts`：在模块的 `features.ts` 里写一行功能声明本身不会让模块运行。新增或迁移模块契约时，要在 `src/modules/index.ts` 中接入（仅遥测走专用使用数据注册路径），并保持注册表和参考页检查通过。
- 桌面隔离与仓库读取。Node.js 内置模块、子进程和 Electron 接口只允许出现在 `src/platform/desktop/`，并由 `src/platform/` 动态加载，使移动端类型检查（`Obsidian/orbit/tsconfig.mobile.json`，由 `npm run typecheck` 执行）不会引入 Node 类型。直接调用 Obsidian 读取方法（`vault.read`、`vault.cachedRead`、`vault.readBinary`、`vault.adapter.read`、`vault.adapter.readBinary`）只允许出现在 `Obsidian/orbit/scripts/policy.ts` 列出的读取器文件中。
- 不留第二套实现，不写桩代码，不加新旧开关。迁移一项行为时连同它的测试一起移动，并在同一次修改里删除被取代的旧代码。不编造数据，不添加掩盖失败的隐藏兼容补丁，也不为让分支变绿而削弱检查。对统一之前的团队开发版和个人版最后一个发行版的历史记录保留一次性迁移读取器；不要恢复旧版本同时写入的双写兼容。
- 代码风格与注释。使用严格 TypeScript，采用 Node.js 能原生剥离类型的语法，相对导入带 `.ts` 扩展名，标识符用英文。用内聚、类型安全的模块和共享组件代替重复代码。代码默认不写注释：规则应当落在类型、测试标题、静态检查或运行时守卫里；只有当某个算法或不变量单靠代码无法读懂时，才允许写一句简短注释。
- 插件旁边的旧文件夹。`Obsidian/` 下已退休的插件和共享包目录（如 `orbit-collab-core`、`orbit-personal`、`orbit-board`）以及共享安装辅助代码（如 `Obsidian/orbit-core/build/install-lib.mjs`）仍然存在，服务于旧版测试、迁移读取器或历史发布。不要把它们当成现行产品，也不要把新功能接进去，除非你的任务明确负责迁移读取器或旧版构建代码。

## 语言、界面文案与双语文件

- 工作语言与标识符。源码标识符、文件名、提交信息、拉取请求标题、标签、议题文字以及 Agent 之间的沟通一律使用英文。凡使用消息键的地方，消息键保持英文。
- 界面文字紧挨代码写成双语。契约、功能声明、设置项和界面中的用户可见标签使用 `{ en: "...", zh: "..." }` 这类双语对，由 `npm run check:registry` 和 `npm run check:docs` 对照 `Obsidian/orbit/registry/words.jsonl` 术语表检查。严格遵循 `words.jsonl` 的规范词：Orbit in Obsidian / Orbit，vault / 仓库（指仓库时绝不写“库”或“知识库”；Git 仓库写“Git 仓库”），note / 笔记，personal workspace / 个人空间，team workspace / 团队空间，module / 模块 与 plugin / 插件 分清，background job / 后台工作（绝不写“后台任务”），Word document / Word 文档。不要把 “Orbit Team”、“Orbit Personal”、“Orbit Collab”、“个人版” 或 “协作版” 当作当前产品的名称使用；这些词只允许出现在历史介绍中。
- 单一全局语言设置。Orbit 只用一个语言设置（`ui.language`：默认跟随 Obsidian，也可选简体中文或英文）统一控制视图、命令、卡片、示意图和导出弹窗。不要在某个模块内部再加第二个语言开关。
- 每份项目文档都是英中成对文件。先写英文，再在同一提交里写出完整、自然的简体中文 `<name>.zh-CN.md`，与 `<name>.md` 并排存放。现行双语文档的块类型序列必须一致，每个块的数字排序结果一致（链接目标地址不计），每个块内行内代码片段排序后完全一致，代码围栏块内容逐字节相同（校验函数为 `Obsidian/orbit/scripts/docs/pairs.ts` 中的 `pairSites`）。Mermaid 图里显示的文字使用页面的语言，节点、连线、顺序和数字保持一致。像母语者一样自然翻译正文，不要留下机翻占位、口语俚语或 AI 套话。
- 现行文档的位置。

  | 内容 | 现行位置 | 规则 |
  | --- | --- | --- |
  | 文档总入口 | `docs/README.md` 与 `docs/README.zh-CN.md` | 个人使用安全的入口地图：不含团队专属词汇，不链接团队、维护者或旧 `docs/human/` 页面；不要手工修改指南起止 HTML 注释之间的内容 |
  | 模块 Wiki | `docs/wiki/`（`README.md` 总枢纽、第 `01-` 至 `07-` 章、`api-operations-index.md`、`tutorials.md`、`architecture.md`，各带 `.zh-CN.md` 配对文件） | 完整的 63 模块文档并交叉链接到 `docs/reference/`；每个操作、命令、设置和平台结论都要对照代码核实 |
  | 分步指南与清单 | `docs/guide/*.md` 配对文件及 `docs/guide/pages.json` | 归属由 `pages.json` 中的功能小节管理；运行 `npm run docs` 重新生成 `docs/README.md`、`docs/team.md` 和 `docs/maintainers.md` 上的入口索引 |
  | 模块与平台参考 | `docs/reference/` | 由契约和 `features.ts` 通过 `npm run docs:reference` 生成，不要手工编辑生成文件 |
  | 架构与操作指南页 | `docs/architecture.md`、`docs/install.md`、`docs/update.md`、`docs/privacy.md`、`docs/troubleshooting.md`、`docs/faq.md`、`docs/releases.md`、`docs/release-notes/<version>.md`、`docs/team.md`、`docs/maintainers.md`（全部成对） | 保持必需锚点稳定（例如对应页面里的 `#platform-status` 和 `#manual-installation`、隐私页的 `#usage-data`、发布说明里的 `#known-issues-and-what-is-not-ready-yet` 和 `#verification-status`） |
  | 根目录项目文档 | `README.md`、`CONTRIBUTING.md`、`GOVERNANCE.md`、`ROADMAP.md`、`SUPPORT.md`、`AGENTS.md`（各带 `.zh-CN.md`）及根目录 `MAINTAINERS.md` 对 | 保持各页的角色、平台状态与治理说明一致；`MAINTAINERS.md` 名单只按维护者治理流程修改 |

- 已归档的旧文档。统一之前的旧文档保存在 `docs/archive/` 下：原 `docs/agent/orbit-collab/` 归档到 `docs/archive/legacy-dev23/agent-orbit-collab/`，原 `docs/human/` 归档到 `docs/archive/legacy-dev23/human-orbit-collab/`，由双语的 `docs/archive/README.md` 与 `docs/archive/README.zh-CN.md` 索引。归档快照是历史记录：不要为了描述新行为去改写它们，不要在现行指南里链接它们，也不要为新内容复活旧指南路径。新增或调整归档材料时同步更新 `docs/archive/README.md` 配对文件。现行文档不能链接到已经不存在的 `docs/human/` 或 `docs/agent/orbit-collab/` 旧路径。
- 拉取请求、更新日志与发布说明。拉取请求使用 [.github/pull_request_template.md](.github/pull_request_template.md)，完整简体中文放在英文下方。GitHub Release 说明同样先放完整英文、下方放完整简体中文，内容取自 `docs/release-notes/<version>.md` 配对文件。每一处用户可见修改都在 [CHANGELOG.md](CHANGELOG.md) 与 [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md) 的 `## Unreleased` 下记录一次，遵循[更新日志规范](docs/releases.zh-CN.md#更新日志)。正式打标签前，发布小节使用严格标题 `## [<version>] — <YYYY-MM-DD>`，两份日志日期一致且正文非空。`docs/archive/` 里的历史快照不按现行页面的规则补写或补译。
- 什么修改对应更新哪些页面。功能、行为、界面、命令、设置或 Agent 桥接发生变化时，在同一轮里同步更新：它的 `features.ts` 行、`src/contracts/` 中的契约声明、涉及指南归属或设置时的 `docs/guide/pages.json`、相关的 `docs/guide/` 与 `docs/wiki/` 页面、重新生成的 `docs/reference/`、相关的根或包 README 双语对，以及两份更新日志。遵循 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md) 与[检查、钩子与持续集成](docs/contributing-checks.zh-CN.md)。不要为了让文档缺漏蒙混过关而放宽入口页、双语对或注册表检查。
- 技能文件与点分名称检查。Orbit 自带的双语技能直接放在 `Obsidian/orbit/skills/` 下，共八对：`orbit`、`answer-call`、`work-on-task`、`write-note`、`discuss`、`look-after-vault`、`work-with-agents` 和 `remember`（各含 `.md` 与 `.zh-CN.md`）。它们由 `Obsidian/orbit/test/docs/skills.test.ts` 测试（YAML 头信息、`<!-- with: mod -->` 与 `<!-- note: mod -->` 标记、结构一致，以及合法的已声明点分 ID）。`npm run check:docs` 还会拒绝 `docs/guide/` 和 `Obsidian/orbit/skills/` Markdown 里未声明的点分操作、命令或设置 ID。不要编辑 `Obsidian/orbit/skills/obsidian-skills/`，那是带有自身来源与许可证的外部 MIT 技能合集。

## 分支、提交与发布

- 分支。集成分支是 `next`；从最新的 `origin/next` 切出主题分支，拉取请求面向 `next`，并关联[开发里程碑](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)中的相关议题。`main` 只存放已发布的正式版本，正式版发布拉取请求用合并提交合入；正式版发布后将 `main` 合并回 `next`。`orbit-collab` 和 `orbit-personal` 是旧产品线分支，不是统一插件修改的目标分支。未经 `@yhyfhgs` 明确授权，不合并进 `main`，不发布版本，不改变仓库可见性。
- 提交标题与署名尾注。提交标题采用 `<type>(<scope>): <summary>`，纯 ASCII，最长 120 个字符，范围为全小写（`[a-z][a-z0-9-]*`，单模块修改优先用模块 ID），类型取自 `feat`、`fix`、`perf`、`refactor`、`docs`、`test`、`chore`、`build`、`ci`、`style`、`revert`。`scripts/repo-check.mjs` 对非合并提交强制检查该格式。Agent 参与修改的提交携带如下尾注：

  ```text
  Assisted-by: <agent>:<model>
  ```

- 提交卫生与共享检出目录。用明确的路径清单提交聚焦修改（`git add -- <paths>` 或 `git commit -- <paths>`）。可能有多个会话共用同一检出目录或切换分支：提交前先看 `git status`，切换分支前提交或妥善保留自己的工作，不要提交或丢弃别人工作树的修改。不要 rebase、reset、强制推送或 amend 已推送的提交；保留合并提交。多部分议题用 `Refs #N` 关联，不要过早关闭父议题。主题分支合入后删除。
- 拉取请求与审阅。面向 `next` 提交聚焦的拉取请求，行为修改附带测试，正文写明真实运行的验证命令和结果。必需的标签与审阅流程见 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md)（除非仓库变量 `PULL_REQUEST_CHECKS` 设为 `off`，否则非草稿拉取请求会自动运行 `Verify` 检查；需要完整检查时先加 `state: ready`，再加 `ci: cross-platform`）。按旧版发布策略，纯治理文件修改不能单独构成一次发布；`AGENTS.md` 这类共享文件可以随正式版一起改，但不能单独作为发布。
- 受保护修改必须针对确切提交头审阅。任何可能丢失、覆盖或泄露用户数据，修改存储、迁移、删除或撤销，涉及同步、权限、受保护文件或隐私，向设备外发送数据，产生费用或改变费用上限，或修改共享内核契约的修改，都需要修复前会失败的针对性测试、未参与编写的独立审阅者（另一个人；Agent 编写的代码则由另一个模型家族）对确切提交头进行审阅，并针对该提交头给出批准。一揽子批准不能放行之后的修改。
- 版本号、标签与发布。统一插件的版本号只在 `Obsidian/orbit/manifest.json` 中维护。当前接受的格式为 `0.1.<N>` 和 `0.1.<N>-dev.<M>`（`Obsidian/orbit/scripts/release.ts` 中的 `orbitVersion`）；未经 `@yhyfhgs` 针对确切版本号书面批准，不提高中间或首位数字。统一标签采用 `orbit-v<version>`（`-dev.` 标签打在 `next` 第一父提交历史上，正式标签打在 `main` 上具有两个父提交的合并提交上）。标签核验和打包由 `scripts/release-draft.mjs` 与手动触发的 `.github/workflows/draft-release.yml` 处理，完整规则见 [docs/releases.md](docs/releases.zh-CN.md)。不移动、删除或重建已发布标签。社区目录构建省略遥测（不开 `--usage`）并遵循目录命名规则。仓库转为公开之前必须关闭 AlphainO 来源与 MIT 授权门槛：见[公开前发布门槛](GOVERNANCE.zh-CN.md#公开前发布门槛)。

## 检查与测试

在仓库根目录运行检查。要求 Node.js 版本满足 `>=22.19.0`（`package.json` 的 engines 字段；CI 与打包工作流使用 Node.js `26`），依赖用 `npm ci --ignore-scripts --no-audit --no-fund` 安装，并用 `node scripts/repo-check.mjs install` 安装 Git 钩子。在 Swarm 已链接依赖的工作树里不要运行 `npm install`，也不要编辑链接进来的包。

```sh
npm run typecheck
npm run check:boundaries
npm run check:craft
npm run check:settings
npm run check:look
npm run check:budgets
npm run check:notices
npm run check:docs
npm run check:registry
npm run check:public
node Obsidian/orbit/scripts/docs.ts --check --release
npm run build
```

- 在修改旁运行有针对性的测试。单元与集成测试是 `Obsidian/orbit/test/` 下的 `.ts` 文件，直接用 Node 类型剥离通过 `node --test` 执行。一次调用传入多个相关文件（`node --test path/one.test.ts path/two.test.ts`），不要拆成许多零碎进程反复启动。`npm test` 运行 `Obsidian/orbit/scripts/test.ts`；`npm run test:changed` 和 `npm run test:apps` 分别选择修改相关或真实 Obsidian 应用测试组。不要用相等断言直接比较整个 DOM 元素或大对象，失败时可能打印出巨大的对象图。
- 重量级与真实 Obsidian 检查在隔离环境中运行。浏览器、多尺寸几何、重磁盘 Git 以及完整 Obsidian 端到端检查，使用隔离测试框架（`Obsidian/orbit/test/e2e/app.ts` 及 `Obsidian/orbit/test/` 下的辅助工具），在虚构仓库和隔离的 Obsidian 配置档案里运行，不在日常使用的仓库或配置档案上执行。全量测试套件留给合并之后和定时 CI，不要每次小编辑前都重复跑。
- Git 与 CI 检查。`scripts/repo-check.mjs` 支持 `staged`（pre-commit 钩子）、`message FILE`（commit-msg 钩子）、`range BASE HEAD`（检查疑似密钥、生成文件、用 `git diff --check` 查空白问题，并对不规范提交标题给出警告）以及 `title SUBJECT`。用 `node --test scripts/release-policy.test.mjs` 验证旧版发布策略，用 `node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs` 验证发布打包测试。旧版 CI 编排由 `scripts/ci.mjs` 和 `scripts/ci.test.mjs` 检查。
- 如实报告结果。写明你实际运行的命令与结果，包括跳过的测试、在基线分支上也失败的既有红色测试，以及未验证的平台（例如 Windows 硬件、实体 iPhone/iPad 或暂停的 Android）。被跳过的 CI 任务或未运行的本地检查都不算通过。提交前运行 `git diff --check`。

## 安全、密钥与许可证

- 仓库安全是底线。不在个人主力仓库、团队正式共享仓库或 TeamHub 中测试。不对真实仓库打开 `obsidian://` 链接，除非任务明确要求否则不往仓库里安装；优先对含 `.obsidian/` 的虚构测试仓库使用 `node Obsidian/orbit/install.mjs "<vault>" --dry-run`。隔离开发期间不要触碰其他项目的检出目录、`TeamHub` 或 `~/.codex/worktrees`。
- 默认只做离线和虚构数据测试。测试不能产生付费模型调用，不能修改真实 GitHub 仓库，也不能使用真实用户笔记。使用虚构测试数据和本地替身。在测试要证明的就是精确文本匹配时，保留非英文测试夹具、Unicode 匹配语法和用户数据的原始字符串。
- 保护密钥与私密内容。不提交密钥、令牌、`.env` 文件、私钥、个人配置、提示词或回答历史、会话日志或测试产物。密钥放在 Obsidian 密钥存储（`app.secretStorage`）或仓库之外的外部程序密钥存储中，不写入仓库文件、Git 跟踪的配置、提示词、日志或同步记录。`scripts/repo-check.mjs` 会拦截疑似密钥字符串以及生成或本地产物（例如编译后的 `main.js`、`.obsidian` 或 `node_modules`）。
- 许可证、来源与声明。Orbit 自身代码采用 MIT 许可证（`LICENSE`）。第三方依赖与改编代码必须保持许可证兼容，并通过 `npm run notices` 与 `npm run check:notices` 保持声明文件最新（`Obsidian/orbit/THIRD_PARTY_NOTICES.txt` 与根目录 `THIRD_PARTY_NOTICES.md` 配对文件）。只有在其作者 Alphainfix 已记录的授权覆盖他本人代码的前提下才可改编 AlphainO，且每个改编文件都要在来源台账中列明出处与提交号，不能混入未经授权的第三方 copyleft 代码（例如未经许可的 Beaver 包）；公开发布前同时验证 `npm run check:public` 和严格的来源台账命令。每次分发都要保留版权与许可证声明。
- 品牌与仓库元数据。产品展示名只放在 `Obsidian/orbit/src/kernel/brand.ts` 的 `PRODUCT_NAME` 一处。保持插件 ID `orbit`、包目录 `Obsidian/orbit` 和记录文件名稳定，让设备升级无需重建配置。Orbit Labs 本地规范检出目录名为 `Orbit in Obsidian`（本地用空格，GitHub 仓库名保留连字符）。未经负责人明确指示，不改变仓库可见性。
