# 检查、钩子与持续集成

[English](contributing-checks.md) | 简体中文

本页承接 [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md)，集中说明验证命令、本地 Git 钩子、持续集成、标签、文档规范与设计原则。

## 验证命令

以下命令均在仓库根目录运行。

| 命令 | 检查内容 |
| --- | --- |
| `npm run typecheck` | 对 `Obsidian/orbit/` 执行 TypeScript 检查，并运行不含 Node 类型的移动端检查（`tsconfig.mobile.json`） |
| `npm run check:boundaries` | 检查分层规则、禁止模块间互导、桌面端隔离与隐私读取器（`scripts/policy.ts`） |
| `npm run check:craft` | 检查代码健康棘轮（循环依赖、未达代码、重复段、宽松类型、文件级状态） |
| `npm run check:settings` | 检查设置声明、双语文案、命令与页面元数据 |
| `npm run check:look` | 检查生成的样式表是否与其源一致 |
| `npm run check:registry` | 检查模块注册表、功能声明、来源映射与词汇表 |
| `npm run check:docs` | 检查指南清单、自动生成的索引表、双语配对、链接、锚点、加粗间距与代码标识符 |
| `npm run check:budgets` | 检查构建产物（`manifest.json`、`main.js`、`styles.css`）、列出各部分体积，并核对第三方声明 |
| `npm run check:notices` | 检查 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` 是否与打包依赖一致 |
| `npm run check:public` | 公开前就绪检查：来源台账、分发规则与分支规则集 |
| `npm run build` | 将统一插件构建到 `Obsidian/orbit/dist/`（可传 `-- --out <dir>` 指定目录） |
| `npm test -- <file>` | 运行 `Obsidian/orbit/test/` 下的指定测试（使用本地夹具，不联网、不调用付费模型） |
| `npm run test:changed -- --base <ref>` | 仅运行受相对 `<ref>` 改动影响的测试 |
| `git diff --check` | 检查尾随空白与冲突标记 |

说明：当前集成分支上的 `npm run check:craft` 会报告 `Obsidian/orbit/src/` 中若干既有存量问题；提交时请确认自己的改动未引入新的违规项。

## 本地钩子与仓库检查

执行一次 `node scripts/repo-check.mjs install` 会把 `orbit-repo-check.mjs`、`pre-commit` 和 `commit-msg` 复制到共享的 Git 钩子目录，对所有工作树生效。安装器会拒绝自定义的 `core.hooksPath` 或已有冲突文件；升级前请先比对现有副本。

钩子执行以下规则：

- 拒绝直接向长期分支（`main`、`next`、`orbit-collab` 和 `orbit-personal`）提交。
- 要求提交标题为纯 ASCII 的 `type(scope): summary`，不超过 120 个字符，作用域小写。标准的 Git revert 与 reapply 标题可包裹合规标题或合并标题。
- 扫描暂存文件与提交信息，拦截疑似凭据、私钥、子模块、空白错误与新增生成文件（例如 `main.js`、日志、压缩包、`node_modules` 或 `.obsidian`）。
- 测试夹具中的 URL 密码可使用占位符（`pass`、`password`、`secret`、`token`、`$NAME`、`${...}`）或保留域名（`example.invalid`、`example.com`、`example.net`、`example.org`、`*.test`、`localhost`）。刻意保留异常空白或冲突标记的夹具须在 `.gitattributes` 中声明 `-whitespace conflict-marker-size=99`。

运行 `node scripts/repo-check.mjs range BASE HEAD`（需 Git 2.41 或更新版本，且 `BASE` 为 `HEAD` 的祖先）可扫描整个提交范围。若已推送的提交未通过检查，请不要重写历史：从目标分支另开干净分支，仅重新应用修正后的改动。如凭据泄露，应立即吊销。

本地钩子不会拦截 revert、cherry-pick、无冲突合并、未跟踪文件、其他克隆副本或直接推送。远端保护将在仓库公开后依赖分支规则集生效（见 [治理规则](../GOVERNANCE.zh-CN.md#公开前发布门槛)）。

## 持续集成

发布流程每半小时最多将 `ci/next` 分支推进一次，指向最新发布的 `next`。推送 `ci/next` 会以只读 Linux 检查（`Verify`）运行 `.github/workflows/verify.yml`，并取消 `ci/next` 上尚未结束的旧运行；若检出时该提交已与 `next` 不符，则跳过这次过期的运行。`Verify` 核对各测试组的 `round.json` 报告是否对应同一提交，如有文件遗漏或重复则检查失败。首次运行还会覆盖现有旧版插件套件的完整基线，此后根据自上次 `ci/next` 提交以来的全部改动选择旧版测试。

- `Fast checks` 在 `ubuntu-latest`（Node.js 26、超时 6 分钟）上运行 `node scripts/ci.mjs --phase fast`，检查提交范围、文档、注册表、边界、代码健康、体积预算与可复现构建，并写入 `test_groups`、`test_mode` 和 `windows_checks` 输出。
- `Tests (<group>)` 并行运行 `test_groups` 指定的 Linux 测试组。
- `Verify` 汇总所有必选任务结果。

每个检查通过的安装包只会推进一次 `ci/package` 分支，用于构建并暂存安装包产物（保留 7 天），并调用 `.github/workflows/windows-app.yml` 运行 Obsidian 应用检查：Ubuntu 用按实测时间划分的十三个分片运行全部用例，Windows 只用四个分片运行标记为平台敏感的用例（文件与名称、Git 与同步、接手、导出、附件与回收站、程序启动与重启、密钥链、窗口与弹出窗口，以及独立任务中的安装程序）。推送 `ci/package-try` 会用同一工作流在每个系统运行一个选定分片，并只在 Windows 运行安装程序任务；推送 `ci/package-all` 会在两个系统上运行全部用例。
安装程序任务运行 `Obsidian/orbit/test/e2e/installer-app.mjs`：它用 `Obsidian/installer/package-release.mjs` 为暂存的插件打包，解压 `orbit-installer.zip`，并在 Windows（`install.ps1` 与 `Install-Orbit.cmd`）和 Linux（`install.sh`，包括没有终端的情况）上对合成库运行安装程序。它覆盖：首次安装到路径含空格和中文的空库、同一压缩包再次安装、在旧版本上更新且保留设置和其他插件、仍启用旧插件的库、损坏的压缩包、中途失败后的回滚，以及 `curl` 不可用且发布地址不可达时的安装。

对于面向 `next` 的非草稿拉取请求，请先添加 `state: ready`，再添加 `ci: cross-platform` 以触发 `Verify`：`Fast checks`、所选插件包测试分组（`kernel`、`modules`、`ui-1`、`ui-2`、`ui-3`、`rest`）、在 `windows-latest` 上运行的 `windows`，以及在 `macos-latest` 上运行的 `cross-platform`。向主题分支推送普通提交、修改标题或正文、切换草稿状态或添加其他标签都不会触发这些检查；若在 `state: ready` 之前先添加 `ci: cross-platform`，也不会触发检查。改动后如需重新检查，请先移除再重新添加 `ci: cross-platform`。

在拉取最新 `next` 后的干净主题分支上，可用 `node scripts/ci.mjs origin/next` 在本地预览相同检查。设置环境变量 `PR_TITLE` 可校验拟用标题。

请将付费 Actions 预算保持为 0 并禁止超额支出。仅在改动需要 Windows 和 macOS 验证时使用 `ci: cross-platform`。最新额度和费率见 [GitHub Actions 共享额度](https://docs.github.com/en/billing/concepts/product-billing/github-actions)。

## 语言与文档规范

标识符、文件名、分支名、提交信息、拉取请求标题与仓库元数据均以英文为源语言。Obsidian 界面支持英文与简体中文，默认显示中文。

面向人类阅读的所有文档均须同时提供英文和简体中文，且结构与内容一致：

| 内容 | 英文 | 简体中文 |
| --- | --- | --- |
| 根目录文档、指南与 README | `<name>.md` | 同级 `<name>.zh-CN.md` |
| 旧版成员指南 | `docs/human/en-US/` | `docs/human/zh-CN/` 下对应路径 |
| 更新日志 | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| 拉取请求、发布说明与 `.github/` 双语文件 | 位于前半部分 | 位于 `---` 分隔线下方 |

- 在同一提交内完成完整翻译：标题、列表项、表格行、数字、链接与代码块保持相同顺序与数量。
- 在标题正下方放置对应语言的互链；中文页面优先链接中文页面。
- 中文加粗文本若起止于标点且紧邻文字，请在星号外侧留空格，确保 GitHub 正确渲染加粗。
- 反引号仅用于代码标识符与路径，加粗仅用于与界面词表完全一致的文字。
- 在更新日志以外的活跃文档中，仅在名为 `Older builds`（或 `旧版本`）的标题下出现 Orbit 版本号字符串，以通过名称检查。
- 不要编辑或翻译 `docs/archive/`；已废止的页面移入该目录并注明替代文档。
- 禁止链接私人团队仓库；示例统一使用虚构名称。
- 配图使用 SVG（或压缩 PNG）存于 `docs/assets/`，通过 `<picture>` 同时提供浅色与深色版本并附带替代文本。
- 保留非英文回归测试夹具与精确匹配字节。

### 改动对应要更新的页面

| 你的改动 | 需要更新 |
| --- | --- |
| `Obsidian/orbit/` 中用户可见的行为 | `docs/guide/pages.json` 指定的指南页面（双语） |
| 功能状态、契约或设置 | `Obsidian/orbit/src/modules/<module>/features.ts` 与 `Obsidian/orbit/src/contracts/<module>.ts`，然后运行 `npm run docs` |
| 模块结构或分层边界 | `docs/architecture.md` 与 `docs/architecture.zh-CN.md`（若有模块 README 则一并更新） |
| 贡献、检查或仓库规则 | `CONTRIBUTING.md`、本页或 `GOVERNANCE.md`（含 `.zh-CN.md`） |
| 版本号、更新日志或发布流程 | `docs/releases.md` 与 `docs/releases.zh-CN.md` |
| 求助渠道或安全报告流程 | `SUPPORT.md` 或 `.github/SECURITY.md` |

说明：`docs/README*.md`、`docs/team*.md` 和 `docs/maintainers*.md` 中位于 `<!-- guide:start -->` 与 `<!-- guide:end -->` 之间的区块由脚本生成。请保留这两枚标记，修改指南后运行 `node Obsidian/orbit/scripts/docs.ts`。

## 议题与拉取请求标签

标签定义在 [`/.github/labels.json`](../.github/labels.json)，分为六组：`zone:`、`kind:`、`risk:`、`size:`、`state:` 和 `ci:`。规模标签按增删行数计算，排除生成的 `main.js` 与依赖锁文件。

使用以下命令离线测试、预览或同步标签（不会删除无关标签）：

```sh
node --test scripts/labels.test.mjs
node scripts/labels.mjs
node scripts/labels.mjs --apply
```

## 设计原则

- 精简内核，模块隔离：共享能力只写在 `src/kernel/`、`src/contracts/`、`src/shared/` 或 `src/ui/` 中一次。模块之间通过声明的操作、事件和扩展点通信。
- 单一数据源：名称、文案、默认值与上限只定义一处，由检查脚本核对生成副本与源是否一致。
- 跨设备兼容：不同设备会先后更新。新版本需能读取旧记录，旧版本能忽略未知字段而不报错；设备专属状态放在按设备拆分的文件中。例外须经维护者批准，并在更新日志的 Major changes 首位写明。
- 失败即止：操作无法安全继续时明确停止并说明原因，不做静默降级。
- 无隐藏成本：无明确需求不引入运行时依赖，依赖协议须通过许可清单检查（`npm run check:notices`），测试始终离线运行。
