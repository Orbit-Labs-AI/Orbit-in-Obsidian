# 参与 Orbit in Obsidian 的开发

[English](CONTRIBUTING.md) | 简体中文

感谢你帮助改进 Orbit in Obsidian。每次改动只做一件事，保留已有的历史，并让每个包都有清楚的安装说明和能运行的测试。AI 编程 Agent 还要遵守 [AGENTS.zh-CN.md](AGENTS.zh-CN.md)。

## 报告问题

在 GitHub 上新建议题，用[问题报告](.github/ISSUE_TEMPLATE/bug_report.yml)或[功能建议](.github/ISSUE_TEMPLATE/feature_request.yml)的表单，英文或中文都可以。问题报告要写明：你期望什么、实际发生了什么、怎样重现；用的是哪个版本、版本号是多少（在 Obsidian 的“设置 → 第三方插件”里能看到每个插件的版本号）；操作系统和 Obsidian 的版本。不要粘贴凭据、私人知识库的笔记内容或个人配置，改用文字描述，或者先遮掉。

## 开发环境

需要 Node.js 22.19 或更高版本。没有要安装的 npm 依赖，测试也不需要网络。在 `orbit-collab` 分支上，从仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
git diff --check
```

在 `orbit-personal` 分支上：

```sh
cd Obsidian/orbit-personal
npm run check
npm test
```

插件在 Obsidian 里的表现，只在隔离的端到端测试环境里检查：它自己启动 Obsidian，用虚构的知识库（[测试指南](Obsidian/orbit-collab-core/docs/testing.zh-CN.md)）；绝不在共享或个人的知识库里检查。[开发约定](Obsidian/orbit-collab-core/docs/development.zh-CN.md)说明各台设备先后更新时怎样保持兼容、哪些规则由测试把关，以及各项上限。

## 检查面向 next 的改动

获取最新的 `next` 后，在工作区干净的主题分支上用 Node.js 26 运行 `node scripts/ci.mjs origin/next`。该命令检查已提交的改动。通过 `PR_TITLE` 指定拟用的标题；否则检查最后一次非合并提交的标题。只读的 `Verify` 任务运行相同命令。新提交会取消旧任务。维护者可添加 `ci: cross-platform` 标签，额外检查 Windows 和 macOS。

日志列出合并基点和选中的检查。只改指南时检查文档，不重新构建。现有套件的源码改动会检查 JavaScript 语法、模块边界、字节上限、已提交的插件包、两次全新构建、受影响包的测试以及静态导入涉及改动文件的所有现有测试。用 `npm ci --ignore-scripts --no-audit --no-fund` 安装根目录 npm 包锁定的依赖。CI 使用其类型、边界、预算、构建和选测脚本；如果改动涉及脚本、包清单、锁文件或 TypeScript 配置，则运行完整的 `npm test`。未知的依赖许可证须经审查。

截至 2026-12-29，免费组织每月共享的 [GitHub 计算额度](https://docs.github.com/en/billing/concepts/product-billing/github-actions)是 12 美元。标准 Linux、Windows 和 macOS 运行器每分钟分别计 0.006、0.010 和 0.062 美元。按每个任务 6 分钟的上限计算，200 个 Linux 任务用去 7.20 美元，另加 5 对 Windows 和 macOS 任务用去 2.16 美元。其余工作可用 2.64 美元，但不保证额度仍有结余。组织应维持 Actions 零付费预算并禁止超额支出。

## 本地检查和分支保护

在新克隆中从已审阅的版本运行一次 `node scripts/repo-check.mjs install`。它将检查脚本、`pre-commit` 和 `commit-msg` 复制到共享的 Git 钩子目录。所有工作树都会使用这些副本，即便所在分支没有这个脚本。已自定义 `core.hooksPath` 或存在冲突文件时，安装程序会停止。更新前请先将已安装的副本与审阅过的版本比较，再进行替换。

在主题分支提交。用纯 ASCII 写 `type(scope): summary`，最多 120 个字符，作用域全小写，类型从 `feat`、`fix`、`perf`、`refactor`、`docs`、`test`、`chore`、`build`、`ci`、`style` 或 `revert` 中选择，例如 `fix(core): preserve the original file`。提交钩子和拉取请求标题严格执行这一格式，而提交范围检查对分支历史中不合格式的标题只发出警告。Git 自动生成的撤销和重新应用标题可以包裹符合规范的原始标题或合并标题。钩子拒绝向 `main`、`next`、`orbit-collab` 和 `orbit-personal` 直接提交，检查暂存区中疑似凭据、空白字符问题及新生成的构建产物。测试中的 URL 密码可以使用占位符 `pass`、`password`、`secret`、`token`、`$NAME` 或 `${...}`，或使用保留主机名，如 `example.invalid`、`example.com`、`example.net`、`example.org`、`*.test` 和 `localhost`。故意损坏、包含冲突标记或行尾空格的测试样本，可在 `.gitattributes` 中声明 `-whitespace conflict-marker-size=99`。已纳入版本控制的插件包仍须与源码一致。

以 `HEAD` 的祖先提交为 `BASE`，运行 `node scripts/repo-check.mjs range BASE HEAD`。任何一次提交中有疑似凭据、新生成的文件或子模块，包括后续已删除的文件，或者提交说明中有疑似凭据，该命令都会拒绝。空白字符问题和冲突标记只在 `BASE` 到 `HEAD` 的差异上检查一次，后续提交已修复的问题不计。提交范围检查需要 Git 2.41 或更高版本。已推送的改动被拒绝时不要改写历史，请从目标分支另建干净的主题分支，只重新应用修正过的改动。如果泄露了凭据，第一步是撤销凭据。钩子不会拦截撤销、拣选和无冲突的合并，也看不到未跟踪的文件、其他克隆或直接推送，请亲自审阅改动。

本地钩子无法保护远端。公开前请安排另一位维护者审阅，并确认所有向 `next` 提交的拉取请求都运行 `Verify` 任务。用 `node scripts/rulesets.mjs` 预览规则。仓库公开后，管理员可运行 `node scripts/rulesets.mjs --apply`，要求经审阅后使用合并提交，禁止删除分支和强制推送，并要求 `next` 通过上述检查。

## 语言与文档规则

英文是源语言：标识符、文件名、分支名、提交说明、拉取请求标题和项目元数据只用英文。界面有两种语言，默认中文。

仓库里其他给人读的内容都有英文和简体中文两份，内容相同：

| 内容 | 英文 | 中文 |
| --- | --- | --- |
| 文档和 README | `<name>.md` | 旁边的 `<name>.zh-CN.md` |
| 成员指南 | `docs/human/en-US/` | `docs/human/zh-CN/` 下的同一路径 |
| 更新日志 | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| 拉取请求、发布说明和 `.github/` 里的模板 | 在前 | 在后，写在同一篇里 |

- 先写完英文，再全部译成简体中文：标题、列表项、表格行、数字、链接和代码块都相同，顺序也相同。摘要不算翻译。
- 两种语言在同一次提交里修改。拉取请求缺少中文，或者中文内容不全，就还不能审阅。
- 中文里的命令、设置和按钮，用中文界面上的叫法（`Obsidian/orbit-core/locales/`）。代码、路径和文件名保持原样。
- 标题下面紧跟另一种语言的链接。中文页链接到其他页面的中文版；没有中文版时，在链接后注明“（英文）”。
- 一件事只写在一处。页面只写现在成立的内容，其他页面链接过去。什么时候改了什么，写在更新日志里。
- `docs/archive/` 存放已经不成立的文档。这些文档不翻译、不更新，其他页面也不以它们为依据。
- 页面描述的行为、命令、默认值、要求、设置或限制有改动时，在同一次提交里更新页面。要更新哪一页，见[下面的表格](#改了什么就更新哪一页)。
- 反引号只用于代码里有的内容；粗体只用于界面上显示的文字，一字不差。Orbit 的版本号只在“旧版本”标题下出现。
- 由 Agent 撰写的指南，在标题下面用 `> [!CAUTION]` 一行写明这一点，直到有人审阅过。
- 页面不链接到团队的知识库里，示例使用虚构的名字。
- 在 `orbit-collab` 上，测试 `rule-docs-*.test.mjs` 检查页面有没有缺少翻译，以及链接、名称、命令和设置是否正确。

作为回归测试或匹配数据的中文文本是有意保留的，必须逐字节保持不变。

### 改了什么就更新哪一页

统一插件（`Obsidian/orbit/`）：

| 你改动的 | 要更新的 |
| --- | --- |
| 人看到的或能做的 | [`docs/guide/pages.json`](docs/guide/pages.json) 为该功能写明的小节，中英文同时更新 |
| 名称、设置、操作或拒绝理由 | 它的声明（`Obsidian/orbit/src/contracts/<module>.ts`），不手工改页面；打包时用 `npm run docs:reference` 更新参考文档，再用 `npm run docs:reference -- --check` 核对 |
| 模块怎样构建，或者它的边界 | 该模块的 README（`Obsidian/orbit/src/modules/<module>/README.md` 和 `README.zh-CN.md`） |

十插件团队协作版（`orbit-collab`），在这些插件移出仓库前适用：

| 你改动的 | 要更新的 |
| --- | --- |
| 成员看到的或能做的：视图、菜单、命令、设置、消息 | 对应主题的[指南](docs/team.zh-CN.md#给成员)。指南里的表格列出所有命令和设置 |
| 只有维护者做的事：团队设置、受保护的文件、插件发布、签名 | [维护者指南](docs/human/zh-CN/orbit-collab/maintainers.md)，以及[团队文件](docs/agent/orbit-collab/contract/team-files.zh-CN.md)的契约页 |
| 共享记录、设备之间的规则、错误代码、插件向其他插件提供的内容 | 对应主题的[契约页](docs/maintainers.zh-CN.md#契约) |
| 谁可以做某件事，或者撤销会收回什么 | [权限](docs/agent/orbit-collab/contract/rights.zh-CN.md)，以及对应主题的[契约页](docs/maintainers.zh-CN.md#契约) |
| Agent 发送的请求：参数、回答、拒绝的情形 | [桥接参考](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/agent-bridge-reference.zh-CN.md) |
| 包、插件、启动、变更和打包怎样配合 | [架构](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/architecture.zh-CN.md) |
| 界面组件库里的组件 | [界面组件库](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/ui-kit.zh-CN.md) |
| 代码对 Obsidian、Electron、Git 或 GitHub 的依赖 | [平台说明](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/platform-notes.zh-CN.md) |
| 构建、测试、上限、由测试把关的规则 | [开发规范](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/Obsidian/orbit-collab-core/docs/development.zh-CN.md)或[测试指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/Obsidian/orbit-collab-core/docs/testing.zh-CN.md) |
| 安装程序、插件列表、运行 Orbit 的要求 | [README.zh-CN.md](README.zh-CN.md) 和指南[开始使用 Orbit in Obsidian](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/human/zh-CN/orbit-collab/index.md) |
| 一个包做什么、需要什么、包含什么 | 这个包的 README |
| 版本号、更新日志、发布检查 | [发布流程](docs/releases.zh-CN.md) |
| 有哪些页面 | [全部文档](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/README.zh-CN.md)。不再成立的页面移到 `docs/archive/`，由那里的 README 写明被什么取代 |

个人效率版的说明在它自己的 [README](Obsidian/orbit-personal/README.zh-CN.md)、[设计](Obsidian/orbit-personal/docs/design.md)（英文）和[开发指南](Obsidian/orbit-personal/docs/development.md)（英文）里。

在 `Obsidian/orbit/` 中新增或修改功能时，更新 `Obsidian/orbit/src/modules/<module>/features.ts` 中的功能行、`Obsidian/orbit/src/contracts/<module>.ts` 中的契约、`docs/guide/pages.json` 中的归属以及测试标签，然后在仓库根目录运行 `npm run check:registry` 和 `npm run check:docs`。

## 设计与迭代准则

### 设计

- 核心只有一份，插件保持轻薄：共用的行为只写一次，放在 `Obsidian/orbit-core`（两个版本共用）或 `Obsidian/orbit-collab-core`（团队协作版）。插件注册自己的视图，绘制自己的界面，保存自己的记录。另一个版本需要的文件用同步脚本带过去，绝不手工复制。
- 事实只有一个来源：名称、措辞、默认值和上限都只定义一次；凡是生成的副本，都有检查拿它和来源比对。
- 各台设备之间保持兼容：成员更新的时间有先有后。每个构建版本都能读取上一个版本的记录，旧版本会忽略新格式而不报错；同一成员的几台设备都要写的内容，每台设备各写一个文件。例外要由维护者决定，并在更新日志的“重大更新”里最先说明。
- 拿不准就不放行：插件无法安全地完成工作时，停下来并说明原因，不悄悄换成别的做法。
- 没有隐藏的代价：没有明确的需要，不增加运行时依赖；测试使用本地样本，绝不调用付费模型。

### 迭代与发布

- 统一插件在 `next` 上开发。只有修复现有团队协作版或个人效率版时，才以 `orbit-collab` 或 `orbit-personal` 为目标。从目标分支建立主题分支，经常提交小范围改动，合并后删除主题分支。
- 凡是改动行为、命令、配置或文档的拉取请求，都要在所属版本更新日志的 `## Unreleased` 下加上自己的条目，只记录一次，中英文都写（[更新日志的结构](docs/releases.zh-CN.md#更新日志)）。
- 只有测试过的版本发布拉取请求才能进入 `main`，每次只发布一个版本。版本号、维护者对里程碑的批准、检查、标签和发布说明，见[发布流程](docs/releases.zh-CN.md)。

## 在 next 上跟踪工作

`next` 将团队协作版和个人效率版整合为同一个插件，供个人库和团队库使用。每个改动分别向 `next` 提交拉取请求。用 `Refs #123` 关联[开发里程碑](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)中的上级议题，完成其中一部分时不关闭整个议题。维护者用标签标明分区、类型、风险、规模和审阅状态。规模由新增和删除的行数合计，不计生成的 `main.js` 包和依赖锁文件。

维护者用 `node scripts/labels.mjs` 预览[标签](.github/labels.json)的改动，用 `node scripts/labels.mjs --apply` 通过 GitHub CLI 应用。其他标签不受影响。用 `node --test scripts/labels.test.mjs` 离线测试这两种模式。

## 提交之前

- 每次改动只做一件事；不改写已有的提交，不丢弃别人的本地改动。
- 用英文写清楚提交说明，提到贡献者时用 GitHub 账号。
- 拉取请求先写英文，再在下面给出完整的中文翻译，格式见模板。受影响的页面和更新日志在同一次提交里更新两种语言。
- 检查差异里有没有密钥、个人数据和临时文件。
- 运行适用的检查，如实报告结果，包括跳过的和没有验证的行为。

请按[拉取请求模板](.github/pull_request_template.md)用双语写明摘要、风险、验证命令和验证结果。

## 公开仓库前的发布检查表

在将仓库可见性改为公开或提交到 Obsidian 第三方插件市场前，先完成以下每一项检查。

- AlphainO 权属与 PR #23：取得并归档书面 MIT 许可同意，同时确认不再包含 Beaver 或第三方传染性开源代码（否则改为净室实现）；关闭或合并 PR #23 前须先获得维护者的明确批准。
- 社区分发构建与显示名称：确认社区市场构建不含客户端遥测代码，并将显示名称“Orbit in Obsidian”集中在唯一来源定义，以便在提交到 Obsidian 第三方插件市场前统一改名。
- 公开前就绪检查：运行 `npm run check:public`，确认权属来源、社区分发构建及 `.github/rulesets/` 校验全部通过。
- 仅限公开仓库的分支规则集：先用 `node scripts/rulesets.mjs` 预览 `.github/rulesets/`，仅在仓库正式公开后再运行 `node scripts/rulesets.mjs --apply`。
- 拉取请求评论清理：公开仓库前检查 PR #87，移除或脱敏其覆写说明评论中遗留的内部本机路径。

## 许可证

贡献的内容按仓库的 [MIT 许可证](LICENSE)提供。保留版权和许可声明，不要加入你无权按这些条款分发的内容。
