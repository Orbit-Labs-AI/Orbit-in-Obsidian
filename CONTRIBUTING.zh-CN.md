# 参与 Orbit in Obsidian 贡献

[English](CONTRIBUTING.md) | 简体中文

感谢你参与 Orbit in Obsidian。所有当前开发都面向 `next` 分支上的统一插件 `Obsidian/orbit/`。每个拉取请求应聚焦一项明确改动，保持中英文同步，并附带可复现的验证结果。编程 Agent 还须遵守 [AGENTS.zh-CN.md](AGENTS.zh-CN.md)。

## 十分钟跑通一次改动

你需要 Git、Node.js 22.19 或更新版本（见 `package.json`；持续集成使用 Node.js 26），以及一个专门新建的虚构 Obsidian 仓库（切勿在个人或共享仓库中测试）。

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
git switch next
npm ci --ignore-scripts --no-audit --no-fund
node scripts/repo-check.mjs install
```

最后一条命令安装共享 Git 钩子（`pre-commit`、`commit-msg`），检查凭据、空白、生成文件、目标分支与提交标题。

检查、构建、测试并预览安装到已有 `.obsidian` 目录的测试仓库：

```sh
npm run typecheck
npm run check:boundaries
npm run check:registry
npm run check:docs
npm run build
npm test -- test/kernel/declarations.test.ts
node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run
```

`npm run build` 会将 `main.js`、`manifest.json`、`styles.css` 和 `THIRD_PARTY_NOTICES.txt` 输出到 `Obsidian/orbit/dist/`（已被 Git 忽略）。如需输出到其他位置，请传入 `-- --out <dir>`。仅在一次性测试仓库中才去掉 `--dry-run`。

分层与允许导入方向见 [代码架构](docs/architecture.zh-CN.md)。

## 什么样的改动是合格的

- 目标单一：每个拉取请求只解决一个修复、功能或文档更新。用 `Refs #123` 关联上级议题，避免提前关闭包含多项工作的议题。
- 测试紧随改动：行为变更需在 `Obsidian/orbit/test/` 下新增或更新测试。测试只使用本地虚构夹具，不发起付费模型调用。
- 中英文同步：文档、README 和界面文案必须先写英文，再在同一提交内完成完整的简体中文翻译。详见 [检查、钩子与持续集成](docs/contributing-checks.zh-CN.md#语言与文档规范)。
- 提交与拉取请求标题：使用纯 ASCII 的 `type(scope): summary`，不超过 120 个字符，作用域小写（修改单个模块时优先使用模块名）。允许的类型包括 `feat`、`fix`、`perf`、`refactor`、`docs`、`test`、`chore`、`build`、`ci`、`style` 和 `revert`。示例：`fix(task): preserve due date on reopen`。
- 单一数据源：新增或修改功能及契约时，同步更新 `Obsidian/orbit/src/modules/<module>/features.ts`、`Obsidian/orbit/src/contracts/<module>.ts` 和 `docs/guide/pages.json`，并运行 `npm run check:registry` 与 `npm run check:docs`。

## Agent 协助的改动

由 AI 编程 Agent 起草或修改的提交必须在提交信息末尾附上工具与模型标记：

```text
Assisted-by: <agent>:<model>
```

发起拉取请求的贡献者本人须对每一行改动负责：检查隐私、许可协议、事实准确性与多余变更，运行相关检查并亲自验证行为后再请求审阅。Agent 撰写的指南在人工复核前，须在标题下方保留 `> [!CAUTION]` 提示。

## 审阅与合并

1. 使用 [拉取请求模板](.github/pull_request_template.md) 向 `next` 提交拉取请求。
2. 确认 `Verify` 检查通过。对于非草稿拉取请求，如需同时在 Windows 和 macOS 上验证，维护者可先添加 `state: ready` 标签，再添加 `ci: cross-platform` 标签。
3. 等待审阅。我们的目标是在 7 天内给出首次分诊或审阅反馈；涉及存储、迁移、同步、删除、权限、隐私、外部请求或依赖项的改动需要更细致的审查，耗时可能更长。
4. 审阅开始后不要强制推送覆盖历史。检查和审阅完成后，维护者以合并提交的方式合入，之后即可删除主题分支。

## 提交之前

- 检查差异中是否混入凭据、真实仓库路径、私人笔记或临时文件。
- 行为变化时，在同一提交更新相关文档及双语更新日志的 `## Unreleased` 小节（见 [发布说明](docs/releases.zh-CN.md)）。
- 如实记录运行过的命令与结果，包括跳过的平台和未验证的行为。

## 检查面向 next 的改动

见 [持续集成](docs/contributing-checks.zh-CN.md#持续集成)（`Verify` 与 `node scripts/ci.mjs origin/next`）。

## 语言与文档规则

见 [语言与文档规范](docs/contributing-checks.zh-CN.md#语言与文档规范)。

### 改了什么就更新哪一页

见 [改动对应要更新的页面](docs/contributing-checks.zh-CN.md#改动对应要更新的页面)。

## 更多贡献指南

| 指南 | 用途 |
| --- | --- |
| [代码架构](docs/architecture.zh-CN.md) | 代码分层、模块隔离图示与构建体积预算 |
| [检查、钩子与持续集成](docs/contributing-checks.zh-CN.md) | 文档规范、本地钩子、CI 任务、标签与设计原则 |
| [治理规则](GOVERNANCE.zh-CN.md) | 决策机制、受保护范围、成为维护者与公开前门槛 |
| [维护者名单](MAINTAINERS.zh-CN.md) | 当前维护者、仓库区域与联系渠道 |
| [支持与求助](SUPPORT.zh-CN.md) | 提问渠道、问题报告与平台支持状态 |
| [安全策略](.github/SECURITY.md) | 私密报告漏洞的方式与响应目标 |
| [行为准则](.github/CODE_OF_CONDUCT.md) | 协作行为要求与私密处理机制 |

所有贡献均以本仓库的 [MIT 协议](LICENSE) 提供。请勿提交你无权按该协议分发的材料。
