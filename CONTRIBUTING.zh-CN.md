# 参与 Orbit in Obsidian 贡献

[English](CONTRIBUTING.md) | 简体中文

Orbit in Obsidian 是一个同时服务个人空间和团队空间的 Obsidian 插件。当前所有开发都面向 `next` 分支上的统一插件包 `Obsidian/orbit/`；`main` 只保留已发布的版本。每个拉取请求应只做一项明确的修改，保持中英文同步，并附带可运行的验证结果。编码 Agent 还须遵守 [AGENTS.zh-CN.md](AGENTS.zh-CN.md)。

## 从克隆到可运行的修改

你需要 Git、Node.js 22.19 或更新版本（见 `package.json`；持续集成使用 Node.js 26），以及一个新建的虚构 Obsidian 测试仓库。不要在个人或共享仓库中测试。

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
git switch next
npm ci --ignore-scripts --no-audit --no-fund
node scripts/repo-check.mjs install
```

最后一条命令安装共享 Git 钩子（`pre-commit`、`commit-msg`），用来检查密钥、空白、生成文件、目标分支和提交标题。

构建插件、运行一项快速测试，并预览安装到带 `.obsidian` 目录的虚构测试仓库：

```sh
npm run typecheck
npm run check:boundaries
npm run check:registry
npm run check:docs
npm run build
npm test -- test/kernel/declarations.test.ts
node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run
```

`npm run build` 会把 `main.js`、`manifest.json` 和 `styles.css`（如有）写入 `Obsidian/orbit/dist/`（已被 Git 忽略）；传入 `-- --out <dir>` 可写入其他位置。仅在一次性测试仓库中才去掉 `--dry-run`。

源码分层和 `check:boundaries` 执行的导入规则见 [代码架构](docs/architecture.zh-CN.md)，完整检查矩阵见[检查、钩子与持续集成](docs/contributing-checks.zh-CN.md)。

## 什么样的修改是合格的

- 目标单一：每个拉取请求只做一项修复、功能或文档修改。用 `Refs #123` 关联上级议题，避免提前关闭包含多项工作的议题。
- 测试紧随修改：每项行为修改都要在 `Obsidian/orbit/test/` 下新增或更新测试。测试使用本地夹具离线运行，不发起付费模型调用。
- 中英文同步：文档、README 和界面文案先写英文，并在同一提交内完成完整的简体中文翻译。具体规则见[语言与文档规范](docs/contributing-checks.zh-CN.md#语言与文档规范)。
- 标题：提交与拉取请求标题使用纯 ASCII 的 `type(scope): summary`，不超过 120 个字符，作用域小写；修改单个模块时优先使用模块名。允许的类型有 `feat`、`fix`、`perf`、`refactor`、`docs`、`test`、`chore`、`build`、`ci`、`style` 和 `revert`。示例：`fix(task): preserve due date on reopen`。
- 单一数据源：修改功能、契约或设置时，同步更新 `Obsidian/orbit/src/modules/<module>/features.ts` 和 `Obsidian/orbit/src/contracts/<module>.ts`，然后运行 `npm run check:registry` 和 `npm run check:docs`。行为变化还须更新 `docs/guide/pages.json` 指定的指南页面。

## 测试金字塔

先运行足以证明本次修改的最窄检查，其余交给持续集成：

1. 快速测试：`npm test -- <file or filter>` 直接在 TypeScript 源码上运行 `Obsidian/orbit/test/` 中指定的测试文件，每个文件独立进程。多数行为测试属于这一层。
2. 受影响的测试：`npm run test:changed -- --base origin/next` 沿导入关系选出本次修改涉及的测试，并包含注册表和文档检查。
3. 静态检查：`npm run typecheck`、`check:boundaries`、`check:craft`、`check:settings`、`check:look`、`check:registry`、`check:docs`、`check:budgets` 和 `check:notices` 保证类型、分层、声明登记与文档保持一致；`check:public` 负责公开前就绪检查。
4. 应用检查：`npm run test:apps` 构建一次 Orbit，并在全新的 Obsidian 配置和虚构测试仓库中运行 `*.app.check.ts` 检查。它需要 Obsidian 桌面端；请使用隔离测试环境，不要使用真实仓库。
5. 持续集成：`Verify` 运行 Linux 检查和选定的测试分组；`ci: cross-platform` 额外运行 Windows 和 macOS。可用 `node scripts/ci.mjs origin/next` 在本地预览同一套检查。

## Agent 协助的修改

由 AI 编码 Agent 起草或修改的提交必须在提交信息中附上工具与模型标记：

```text
Assisted-by: <agent>:<model>
```

发起拉取请求的人类贡献者须对每一行负责：检查差异中的隐私、许可、准确性和多余修改，运行相关检查并亲自验证行为后再请求审阅。Agent 不是决策者，不能批准自己的拉取请求或发布版本，也不能为了让构建通过而弱化检查。未经人工核对的 Agent 起草指南页面，须在标题下保留 `> [!CAUTION]` 提示。

## 审阅与合并

1. 使用 [拉取请求模板](.github/pull_request_template.md) 向 `next` 提交拉取请求。
2. 确认 `Verify` 检查通过。对于非草稿拉取请求，如需同时在 Windows 和 macOS 上验证，维护者可先添加 `state: ready`，再添加 `ci: cross-platform`。
3. 等待审阅。我们的目标是在 7 天内给出首次分诊或审阅反馈；涉及存储、迁移、同步、删除、权限、隐私、对外请求或依赖的修改需要更仔细的检查，耗时会更长。
4. 审阅开始后不要强制推送覆盖历史。检查和审阅完成后，维护者以合并提交的方式合入，之后即可删除主题分支。

## 议题与拉取请求

- 先搜索已有议题，并使用 `.github/ISSUE_TEMPLATE/` 中的表单提交问题报告和功能建议。
- 问题报告写明 Orbit 版本、Obsidian 版本与平台、仓库同步方式，以及带编号的复现步骤、预期结果和实际结果。删除密钥、真实仓库路径和私人笔记。
- 功能建议说明要完成的任务、仓库类型（个人或团队）、一个可核对的好结果示例，以及你试过的替代办法。
- 拉取请求只做一项修改，用 `Refs #123` 关联议题，写明风险与兼容性影响，列出实际运行的命令及结果，并说明是否有 Agent 协助。

## 提交之前

- 检查差异中是否混入密钥、真实仓库路径、私人笔记或临时文件。
- 行为变化时，更新受影响的文档以及双语更新日志 `## Unreleased` 小节下的条目（见[发布说明](docs/releases.zh-CN.md)）。
- 如实记录实际运行的命令及其结果，包括跳过的平台和未验证的行为。

## 语言与文档规则

见[语言与文档规范](docs/contributing-checks.zh-CN.md#语言与文档规范)。

### 改了什么就更新哪一页

见[改动对应要更新的页面](docs/contributing-checks.zh-CN.md#改动对应要更新的页面)。

## 更多贡献指南

| 指南 | 用途 |
| --- | --- |
| [代码架构](docs/architecture.zh-CN.md) | 源码分层、模块隔离与导入边界 |
| [检查、钩子与持续集成](docs/contributing-checks.zh-CN.md) | 检查矩阵、文档规范、钩子、CI 与标签 |
| [治理规则](GOVERNANCE.zh-CN.md) | 决策机制、受保护范围、维护者与公开前要求 |
| [维护者名单](MAINTAINERS.zh-CN.md) | 当前维护者、仓库区域与联系渠道 |
| [支持与求助](SUPPORT.zh-CN.md) | 求助渠道、问题报告与平台支持状态 |
| [安全策略](.github/SECURITY.md) | 私密报告漏洞的方式与响应目标 |
| [行为准则](.github/CODE_OF_CONDUCT.md) | 协作行为要求与私密处理机制 |

所有贡献均按本仓库的 [MIT 协议](LICENSE) 提供。不要提交你无权按该协议分发的材料。
