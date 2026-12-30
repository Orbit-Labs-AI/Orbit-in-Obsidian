# 参与 Orbit in Obsidian 开发

[English](CONTRIBUTING.md) | 简体中文

向 `next` 提交拉取请求，每次只修复一个问题、添加一项功能或修改一处相关文档。个人空间和团队空间使用同一个插件，源码在 `Obsidian/orbit/`。只有正式版才合入 `main`。编码 Agent 还须遵守 [AGENTS.md](AGENTS.zh-CN.md)。

## 什么时候先开议题

先搜索已有议题。小范围的独立修复和文档更正可以直接提交拉取请求。缺陷涉及数据、权限、迁移或公开契约时，先开议题。涉及设计修改时，先看[哪些情况需要提案](GOVERNANCE.zh-CN.md#拉取请求与设计提案流程)。

请使用[议题模板](.github/ISSUE_TEMPLATE/)，删去密钥、真实仓库路径和私密笔记。发现安全漏洞请[私下报告](.github/SECURITY.md)。

- 报告问题时，写明 Orbit 和 Obsidian 的版本、平台、同步方式、带编号的复现步骤、预期结果和实际结果。
- 建议新功能时，说明想完成什么任务、使用个人空间还是团队空间，举例说明期望的结果，并列出试过的替代办法。

## 从克隆到试用插件

你需要 Git 和 Node.js 22.19 或更高版本（持续集成使用 Node.js 26）。克隆 Git 仓库，安装依赖和 Git 钩子，再从最新的 `origin/next` 创建分支。请把示例分支名换成自己的分支名。

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts --no-audit --no-fund
node scripts/repo-check.mjs install
git switch -c fix/task-due-date origin/next
```

[本地钩子](docs/contributing-checks.zh-CN.md#本地钩子与仓库检查)检查是否误交密钥或生成文件、是否存在空白错误、目标分支是否正确，以及提交标题是否合规。

新建一个用完即可删除的 Obsidian 测试仓库，里面要有 `.obsidian` 文件夹和虚构的笔记。不要在日常使用的个人仓库或共享仓库中测试。将下方的路径换成测试仓库路径，在 Git 仓库根目录构建 Orbit、运行一项测试并预览安装结果。

```sh
npm run typecheck
npm run check:boundaries
npm run check:registry
npm run check:docs
npm run build
npm test -- test/kernel/declarations.test.ts
node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run
```

构建会把 `main.js`、`manifest.json` 和 `styles.css` 写入 Git 忽略的 `Obsidian/orbit/dist/`。如需输出到其他目录，在构建命令末尾加上 `-- --out <dir>`。只有确实要装进这个临时仓库时才去掉 `--dry-run`。

## 修改哪些文件，怎样验证

按[代码架构](docs/architecture.zh-CN.md)选择修改所在的层。每次修改行为，都要在 `Obsidian/orbit/test/` 下新增或更新相应测试。用本地测试数据离线运行，不调用付费模型，不修改真实的 GitHub 仓库。

更新模块的 `features.ts` 和契约，再按[修改内容查找要更新的页面](docs/contributing-checks.zh-CN.md#改动对应要更新的页面)。修改声明后，运行 `npm run docs:reference` 和 `npm run docs`，一并提交生成结果。界面文案、README 和文档先写英文，再写完整的简体中文，在同一次提交中交付。用户能看到的每项修改在[两份更新日志](docs/releases.zh-CN.md#更新日志)中各记一次。

1. 用 `npm test -- <file or filter>` 运行指定测试。每个测试文件在独立进程里直接测试 TypeScript 源码。
2. 用 `npm run test:changed -- --base origin/next` 按导入关系选择受影响的测试。这个命令不检查注册表和文档，请按上面的示例另行运行这两项检查。
3. 按修改内容补充[其他检查](docs/contributing-checks.zh-CN.md#验证命令)。要验证桌面端行为，运行 `npm run test:apps`。它只构建一次，然后在隔离的 Obsidian 桌面端配置和测试仓库中执行应用检查。用 `node scripts/ci.mjs origin/next` 在本地预演持续集成检查。

## 提交与拉取请求的标题

标题用纯 ASCII 写成 `type(scope): summary`，最长 120 个字符。范围用小写，须符合 `[a-z][a-z0-9-]*`，优先选用模块 ID。例如：`fix(task): preserve due date on reopen`。

可用的类型有 `feat`、`fix`、`perf`、`refactor`、`docs`、`test`、`chore`、`build`、`ci`、`style` 和 `revert`。

## Agent 协助的修改

只要 AI 编码 Agent 参与起草或修改，就要在该次提交信息末尾注明工具和模型：

```text
Assisted-by: <agent>:<model>
```

发起拉取请求的人对每一行内容负责。请求审阅前，检查差异是否涉及隐私或许可问题、内容是否准确、是否夹带无关修改。运行相应检查并亲自验证行为。由 Agent 起草、尚未经过人工核对的指南，在标题下保留 `> [!CAUTION]` 提示。

Agent 不得批准自己的拉取请求、发布版本、应用远程分支规则集，也不得为了通过构建而放宽检查。

## 提交之前

检查差异里是否混入密钥、真实路径、私密笔记或临时文件。按[拉取请求模板](.github/pull_request_template.md)先写英文，下面附完整简体中文。用 `Refs #123` 关联议题，避免只完成一部分就关闭议题。说明风险、兼容性影响和 Agent 参与情况，列出实际运行的命令和结果、跳过的检查及未验证的平台。

## 审阅与合并

1. 查看[持续集成的触发条件](docs/contributing-checks.zh-CN.md#持续集成)。仅提交拉取请求不会启动 `Verify`。需要在 Windows 和 macOS 上验证时，由维护者发起检查。确认必需的检查确已通过；跳过不算通过。另见[托管检查的运行情况](GOVERNANCE.zh-CN.md#公开前发布门槛)。
2. 我们争取在 7 天内给出初步答复。涉及依赖或[受保护范围](GOVERNANCE.zh-CN.md#受保护与高风险的修改)的修改可能需要更久。开始审阅后不要强制推送。
3. 检查与审阅通过后，由[维护者](MAINTAINERS.zh-CN.md)以合并提交的方式合入。合入后删除主题分支。

请遵守[行为准则](.github/CODE_OF_CONDUCT.md)。求助渠道和平台支持情况见[支持与求助](SUPPORT.zh-CN.md)。只提交你有权按 [MIT 许可证](LICENSE) 分发的内容。
