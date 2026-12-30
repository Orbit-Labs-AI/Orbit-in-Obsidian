# 检查、钩子与持续集成

[English](contributing-checks.md) | 简体中文

本页补充 [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md) 的细节：怎样添加测试，每条命令检查什么，Git 钩子会拦下什么，GitHub 上运行什么，以及文档和标签怎样维护。

## 如何添加测试

请使用 Node.js 22.19 或更高版本。刚克隆项目并切换到 `next` 后，在仓库根目录运行一次 `npm ci --ignore-scripts --no-audit --no-fund`。下面的示例不需要 Obsidian 仓库。

在 `Obsidian/orbit/test/` 下找到相关测试，把新用例加在一起。如果需要新文件，按源码的目录结构放置，以 `.test.ts` 结尾，测试程序会自动找到它，无需登记。比如，设备对重音符号的编码方式可能不同，但应当认出同一个文件夹。新建 `Obsidian/orbit/test/shared/folder-key.test.ts` 来验证这一点：

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { folderKey } from "../../src/shared/home.ts";

test("folder names match across case and accent encodings", () => {
  assert.equal(folderKey("Notes/Cafe\u0301"), folderKey("notes/café"));
});
```

在仓库根目录运行 `npm test -- test/shared/folder-key.test.ts`。`--` 后的路径从 `Obsidian/orbit/` 算起。把第二个文件夹名改成 `notes/tea`，再运行一次，看看断言如何失败。还原文件夹名后，确认测试通过。

修复缺陷时，先写能复现问题的测试，确认它在修改源码前确实失败。用断言检查用户能察觉的结果。修复后再跑一次该文件，然后运行 `npm run test:changed -- --base origin/next`，把测试和修复一起提交。请用虚构笔记和 `Obsidian/orbit/test/kit/` 下的工具。只有需要真实 Obsidian 窗口的用例才写进 `*.app.check.ts`，用 `npm run test:apps` 在隔离环境中运行。

## 验证命令

以下命令均在仓库根目录运行。

| 命令 | 检查内容 |
| --- | --- |
| `npm run typecheck` | 对 `Obsidian/orbit/` 执行 TypeScript 检查，并运行不含 Node 类型的移动端检查 `scripts/mobile.ts` |
| `npm run check:boundaries` | 检查分层规则、模块之间不互相导入、桌面端代码隔离，以及只有核对过隐私的读取器能读取仓库（`scripts/policy.ts`） |
| `npm run check:craft` | 检查代码健康：`Obsidian/orbit/scripts/craft.json` 里的各项数量都不能增加（用不到的代码、重复代码块、循环依赖、没有释放的资源、宽松类型、模块级状态） |
| `npm run check:settings` | 检查设置声明、双语文案、命令与页面元数据 |
| `npm run check:look` | 检查生成的外观样式表是否与源映射和变量一致 |
| `npm run check:registry` | 检查模块注册表、功能声明、来源映射与词汇表 |
| `npm run check:docs` | 检查指南清单、自动生成的索引表、双语配对、链接、锚点、加粗间距、声明的名称与设置值 |
| `npm run check:budgets` | 构建 `manifest.json`、`main.js` 和 `styles.css`，拒绝未知产物，列出各部分体积，并检查 `THIRD_PARTY_NOTICES.txt` |
| `npm run check:notices` | 检查 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` 是否与打包依赖和批准的许可证一致 |
| `npm run check:public` | 检查是否具备公开的条件：来源台账、分发包与分支规则集 |
| `npm run build` | 将统一插件构建到 `Obsidian/orbit/dist/`（可传 `-- --out <dir>` 指定目录） |
| `npm test -- <file>` | 直接在 TypeScript 源码上运行 `Obsidian/orbit/test/` 下指定的测试（使用本地测试数据，不联网、不调用付费模型） |
| `npm run test:changed -- --base <ref>` | 与 `<ref>` 比较，运行静态检查和所有受影响的测试，包括耗时较长的测试 |
| `npm run test:apps` | 构建一次 Orbit，并在全新的 Obsidian 配置和虚构仓库中运行每个 `*.app.check.ts` |
| `git diff --check` | 检查尾随空白与冲突标记 |

`npm run check:craft` 会对照 `Obsidian/orbit/scripts/craft.json` 比较当前数量，只在某项超过清单时报错。`npm run check:craft -- --renew` 会把清单改写为当前数量，通常在减少之后运行。`npm run docs` 重新生成指南索引表和设置值，`npm run docs:reference` 重新生成 `docs/reference/` 下的操作参考。

## 本地钩子与仓库检查

执行一次 `node scripts/repo-check.mjs install` 会把 `orbit-repo-check.mjs`、`pre-commit` 和 `commit-msg` 复制到共享的 Git 钩子目录，对所有工作树生效。安装器会拒绝自定义的 `core.hooksPath` 或存在冲突的文件；替换前请先比对现有副本。

钩子执行以下规则：

- 拒绝直接向长期分支（`main`、`next`、`orbit-collab` 和 `orbit-personal`）提交。
- 要求提交标题为纯 ASCII 的 `type(scope): summary`，不超过 120 个字符，作用域小写。标准的 Git revert 和 reapply 标题可以包裹合规标题或合并标题。
- 扫描暂存文件和提交信息，拦截疑似密钥、私钥、子模块、空白错误以及新增的生成文件（例如 `main.js`、日志、压缩包、`node_modules` 或 `.obsidian`）。
- 测试数据中的 URL 密码可以使用占位符（`pass`、`password`、`secret`、`token`、`$NAME`、`${...}`）或保留域名（`example.invalid`、`example.com`、`example.net`、`example.org`、`*.test`、`localhost`）。刻意保留异常空白或冲突标记的测试文件须在 `.gitattributes` 中声明 `-whitespace conflict-marker-size=99`。

运行 `node scripts/repo-check.mjs range BASE HEAD`（且 `BASE` 是 `HEAD` 的祖先）可以扫描整个提交范围。已推送的提交若未通过检查，不要重写历史：从目标分支另开干净分支，只重新应用修正后的修改。如密钥泄露，应立即吊销。

本地钩子不会拦截 revert、cherry-pick、无冲突合并、未跟踪文件、其他克隆或直接推送。远端保护在应用仓库规则集之后生效（见[治理规则](../GOVERNANCE.zh-CN.md#公开前发布门槛)）。

## 持续集成

GitHub 上的检查叫 `Verify`。做什么，就运行什么：

| 你做什么 | 会运行什么 |
| --- | --- |
| 向 `next` 提交非草稿拉取请求，重新打开它，向它推送提交，或者标记为可审阅 | Linux 上的 `Fast checks`，以及受这次修改影响的测试分组（`kernel`、`modules`、`ui-1`、`ui-2`、`ui-3`、`rest`） |
| 给这样的拉取请求先加 `state: ready` 标签，再加 `ci: cross-platform` | 完整的一轮，包括 Windows 和 macOS |
| 推送 `ci/next` | Linux 上的 `Fast checks` 和全部插件包测试 |
| 推送 `ci/package` | 构建插件，在 Windows 和 Linux 上运行安装程序，在 Windows 上运行受平台影响的 Obsidian 用例 |
| 推送 `ci/package-all` | 在 Ubuntu 和 Windows 上分别运行所有 Obsidian 用例 |
| 推送 `ci/package-try` | 只在 Windows 上运行：安装程序，以及 68 个计费分钟的预算里放得下的几组 Obsidian 用例 |
| 手动启动 `next-daily.yml`（`workflow_dispatch`） | 在 `ubuntu-latest` 和 `windows-latest` 上运行完整检查，以及所有插件包测试分组 |

工作流 `verify.yml`、`windows-app.yml` 和 `next-daily.yml` 在 `.github/workflows/` 里。

### 拉取请求

`Fast checks` 检查提交标题与提交范围、许可证和来源台账。修改涉及文档、注册表、类型、分层边界、设置、代码健康、可复现构建、体积预算或测试时，也会检查这些内容。它使用 Node.js 26，超过 6 分钟就会中止。即使只改了文档，也会运行读取这些文档的测试。

所有选中的任务都成功，`Verify` 才能通过。同一拉取请求开始新一轮检查时，会取消上一轮。草稿、只修改标题或正文、添加无关标签都不会启动检查；跳过检查不代表 `Verify` 通过。

维护者可以把仓库变量 `PULL_REQUEST_CHECKS` 设为 `off`，暂停自动检查；没有设置这个变量时，自动检查是开启的。暂停期间，标签仍然有效。

只有 `ci: cross-platform` 能启动 Windows 和 macOS 检查，涉及平台的修改也不例外，而且只在添加标签的那一刻启动。保留标签不会让后续提交再次触发检查；要检查新版本，请移除后重新添加。只有确实需要这两个系统的修改才使用它。请把付费 Actions 预算保持为 0，并禁止超额支出；当前的额度和费率见 [GitHub 共享计算额度](https://docs.github.com/en/billing/concepts/product-billing/github-actions)。

### 整轮测试与安装包

推送 `ci/next` 时，插件包测试分成几部分并行运行。`Verify` 汇总各部分的报告，拒绝遗漏或重复的文件，并确认每一部分测试的是同一个干净提交。新的推送会取消较早的运行。推送 `ci/package` 构建出的插件保留 7 天。

安装程序任务运行 `Obsidian/orbit/test/e2e/installer-app.mjs`。它为插件打包，解压 `orbit-installer.zip`，再装进虚构的仓库：在 Windows 上用 `install.ps1` 和 `Install-Orbit.cmd`，在 Linux 上用 `install.sh`，也包括没有终端的情况。它覆盖：

- 首次装进一个空仓库，路径里有空格和中文，然后用同一个压缩包再装一次；
- 在旧版本上更新，保留设置和其他插件；
- 仓库里还有旧插件开着；
- 压缩包损坏，以及中途失败后恢复原状；
- `curl` 不能用、发布地址也连不上时的安装。

### 在自己的电脑上预演

取回最新的 `next`，在干净的主题分支上运行 `node scripts/ci.mjs origin/next`，就能预演同样的检查。设置 `PR_TITLE` 可以校验拟用的拉取请求标题。`node scripts/ci.mjs --phase daily` 运行完整的平台检查。

## 语言与文档规范

标识符、文件名、分支名、提交信息、拉取请求标题与仓库元数据以英文为源语言。Orbit 界面默认跟随 Obsidian 的语言，也可以在**界面语言**设置中改为**简体中文**或**英文**；笔记内容不会被翻译。

仓库里面向人阅读的内容都有英文和简体中文两个版本，且结构与内容一致：

| 内容 | 英文 | 简体中文 |
| --- | --- | --- |
| 根目录文档、指南与 README | `<name>.md` | 同级 `<name>.zh-CN.md` |
| 更新日志 | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| 拉取请求、发布说明与 `.github/` 双语文件 | 位于前半部分 | 位于 `---` 分隔线下方 |

- 在同一提交内完成完整翻译：标题、列表项、表格行、数字、链接与代码块保持相同顺序与数量。
- 在标题正下方放置对应语言的互链；中文页面在中文目标存在时链接中文页面。
- 中文加粗文本若起止于标点且紧邻字母，请在星号外侧留空格，确保 GitHub 正确渲染加粗。
- 反引号用于代码标识符与路径，加粗用于与界面词表完全一致的文字。
- 在更新日志以外的活跃文档中，Orbit 版本号字符串只出现在 `allowsVersionStrings`（见 `Obsidian/orbit-collab-core/test/rule-docs-names.test.mjs`）允许的文件里：`README`、`THIRD_PARTY_NOTICES`、`ROADMAP`、`docs/install`、`docs/update`、`docs/faq`、`docs/releases`、`docs/team`、`docs/maintainers`、`docs/release-notes/` 以及已退休插件的 README；其余文件只在标题为 `Older builds`（或 `旧版本`）的小节下出现。
- 不要编辑或翻译 `docs/archive/`；已废止的页面移入该目录，并注明替代它的页面。
- 禁止链接私密团队仓库；示例使用虚构名称。
- 配图使用存放在 `docs/assets/` 下的 SVG（或压缩 PNG），通过 `<picture>` 同时提供浅色和深色版本，并附带说明性替代文本。
- 保留非英文的回归测试数据，匹配用的字节不能改动。
- 编辑任何双语配对后运行 `npm run check:docs`；它会检查结构、数字、代码片段、链接和锚点。

### 改动对应要更新的页面

| 你的修改 | 需要更新 |
| --- | --- |
| `Obsidian/orbit/` 中用户可见的行为 | `docs/guide/pages.json` 分配的页面（双语） |
| 功能状态、契约或设置 | `Obsidian/orbit/src/modules/<module>/features.ts` 和 `Obsidian/orbit/src/contracts/<module>.ts`，然后运行 `npm run docs` |
| 模块结构或分层边界 | `docs/architecture.md` 与 `docs/architecture.zh-CN.md`，以及包说明 `Obsidian/orbit/README.md` 及其配对页 |
| 贡献、检查或仓库规则 | `CONTRIBUTING.md`、本页或 `GOVERNANCE.md`（及其 `.zh-CN.md` 配对页） |
| 版本、更新日志或发布流程 | `docs/releases.md` 与 `docs/releases.zh-CN.md` |
| 求助渠道或安全报告流程 | `SUPPORT.md` 或 `.github/SECURITY.md` |

说明：`docs/README*.md`、`docs/team*.md` 和 `docs/maintainers*.md` 中位于 `<!-- guide:start -->` 与 `<!-- guide:end -->` 之间的区块由脚本生成。请保留这两个标记，修改指南后运行 `node Obsidian/orbit/scripts/docs.ts`。

## 议题与拉取请求标签

标签定义在 [`/.github/labels.json`](../.github/labels.json)，分为六组：`zone:`、`kind:`、`risk:`、`size:`、`state:` 和 `ci:`。规模标签按增删行数计算，排除生成的 `main.js` 与依赖锁文件。

使用以下命令预览或同步标签（不会删除无关标签）：

```sh
node --test scripts/labels.test.mjs
node scripts/labels.mjs
node scripts/labels.mjs --apply
```

## 设计原则

- 一个内核，模块隔离：共用的行为只写在 `src/kernel/`、`src/contracts/`、`src/shared/` 或 `src/ui/` 中一次。模块之间通过声明的操作、事件和扩展点通信。
- 单一数据源：名称、文案、默认值与上限只声明一处，由检查脚本核对生成文件与源是否一致。
- 跨设备兼容：不同设备会先后更新。新版本读取旧记录，旧版本忽略未知字段而不报错；设备专属状态留在按设备拆分的文件里。例外须经维护者批准，并在更新日志的 Major changes 首位写明。
- 失败即止：操作无法安全继续时，明确停止并说明原因，不做静默降级。
- 无隐藏成本：没有明确需要不引入运行时依赖，依赖许可证须通过批准（`npm run check:notices`），测试始终离线运行。
